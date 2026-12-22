// 6/12 (Ramiro, espacio en servidor): comprime fotos/vídeos EN EL NAVEGADOR antes de subirlos,
// para no gastar los 2,45 GB que quedan en el plan de SiteGround. Vídeo: WebCodecs (nativo del
// navegador, sin descargar nada) + mp4-muxer (empaqueta el MP4) como camino principal; si el
// navegador no soporta WebCodecs, se carga ffmpeg.wasm de forma perezosa (import() dinámico) solo
// en ese caso, para que su núcleo (~30 MB) nunca entre en el bundle principal de la app.

const MAX_LADO_VIDEO = 1280
const BITRATE_VIDEO = 2_500_000
const BITRATE_AUDIO = 96_000
// 22/12 (Ramiro, los 17 vídeos de diciembre llegaron todos sin comprimir): bajado de 30 a 24 fps
// para reducir en un 20% el número de seeks/frames que hay que extraer uno a uno — en móvil
// (iPhone/Android) ese bucle de seek+draw es el cuello de botella real, no el bitrate de salida.
const FPS_SALIDA = 24
const DURACION_MAXIMA_SEC = 60

export function soportaWebCodecs() {
  try {
    return typeof window !== 'undefined' &&
      'VideoEncoder' in window && 'VideoDecoder' in window && 'AudioEncoder' in window
  } catch {
    return false
  }
}

export function obtenerDuracionVideo(file) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    const url = URL.createObjectURL(file)
    video.src = url
    video.onloadedmetadata = () => {
      const duracion = video.duration
      URL.revokeObjectURL(url)
      if (!isFinite(duracion) || duracion <= 0) reject(new Error('Duración de vídeo no válida'))
      else resolve(duracion)
    }
    video.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('No se pudo leer la duración del vídeo'))
    }
  })
}

function medidasSalida(anchoOrig, altoOrig) {
  const ladoLargo = Math.max(anchoOrig, altoOrig)
  let ancho = anchoOrig
  let alto = altoOrig
  if (ladoLargo > MAX_LADO_VIDEO) {
    const escala = MAX_LADO_VIDEO / ladoLargo
    ancho = Math.round(anchoOrig * escala)
    alto = Math.round(altoOrig * escala)
  }
  // El encoder H.264 exige dimensiones pares.
  ancho -= ancho % 2
  alto -= alto % 2
  return { ancho: Math.max(ancho, 2), alto: Math.max(alto, 2) }
}

function renombrarExtension(nombre, nuevaExt) {
  const base = nombre.replace(/\.[^./\\]+$/, '')
  return `${base}.${nuevaExt}`
}

function esperarEvento(el, evento, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let resuelto = false
    const limpiar = () => { el.removeEventListener(evento, onEvento) }
    const onEvento = () => { if (!resuelto) { resuelto = true; limpiar(); resolve() } }
    el.addEventListener(evento, onEvento)
    setTimeout(() => { if (!resuelto) { resuelto = true; limpiar(); resolve() } }, timeoutMs)
  })
}

// Decodifica la pista de audio del propio archivo de vídeo (si tiene). Si el navegador no puede
// (algunos contenedores/formatos de móvil son menos fiables que otros), se trata como "sin audio"
// en vez de romper toda la compresión — así lo pide el encargo ("o sin audio si no lo tiene").
async function decodificarAudio(file) {
  try {
    const buf = await file.arrayBuffer()
    const Ctx = window.AudioContext || window.webkitAudioContext
    const ctx = new Ctx()
    try {
      const audioBuffer = await ctx.decodeAudioData(buf.slice(0))
      return audioBuffer
    } finally {
      ctx.close().catch(() => {})
    }
  } catch {
    return null
  }
}

async function comprimirVideoWebCodecs(file, { maxDurationSec, onProgress }) {
  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer')

  const video = document.createElement('video')
  video.preload = 'auto'
  video.muted = true
  video.playsInline = true
  const url = URL.createObjectURL(file)
  video.src = url

  try {
    await esperarEvento(video, 'loadeddata', 8000)
    const duracionOrig = video.duration
    if (!isFinite(duracionOrig) || duracionOrig <= 0) throw new Error('Vídeo sin duración legible')

    const { ancho, alto } = medidasSalida(video.videoWidth, video.videoHeight)
    const duracionSalida = Math.min(duracionOrig, maxDurationSec)
    const totalFrames = Math.max(1, Math.floor(duracionSalida * FPS_SALIDA))

    const canvas = document.createElement('canvas')
    canvas.width = ancho
    canvas.height = alto
    const ctx2d = canvas.getContext('2d')

    let audioBuffer = null
    try {
      audioBuffer = await decodificarAudio(file)
    } catch { audioBuffer = null }

    const tieneAudio = !!(audioBuffer && audioBuffer.length > 0 && audioBuffer.numberOfChannels > 0)

    const target = new ArrayBufferTarget()
    // mp4-muxer necesita conocer de antemano si habrá pista de audio (no se puede añadir luego).
    const muxerFinal = new Muxer({
      target,
      video: { codec: 'avc', width: ancho, height: alto, frameRate: FPS_SALIDA },
      ...(tieneAudio
        ? { audio: { codec: 'aac', numberOfChannels: Math.min(audioBuffer.numberOfChannels, 2), sampleRate: audioBuffer.sampleRate } }
        : {}),
      fastStart: 'in-memory'
    })

    let errorEncoder = null
    const videoEncoder = new VideoEncoder({
      output: (chunk, meta) => muxerFinal.addVideoChunk(chunk, meta),
      error: (e) => { errorEncoder = e }
    })
    // 22/12: antes 'avc1.640028' (High profile, nivel 4.0) — algunos encoders de hardware de
    // móvil (sobre todo Android de gama media) no lo soportan y VideoEncoder.configure() lanza
    // NotSupportedError. Baseline nivel 3.1 es el perfil H.264 más compatible y cubre de sobra
    // 1280px de lado largo a 24 fps.
    videoEncoder.configure({
      codec: 'avc1.42001f',
      width: ancho,
      height: alto,
      bitrate: BITRATE_VIDEO,
      framerate: FPS_SALIDA,
      avc: { format: 'avc' }
    })

    const PASO_KEYFRAME = FPS_SALIDA * 2
    for (let i = 0; i < totalFrames; i++) {
      if (errorEncoder) throw errorEncoder
      const t = i / FPS_SALIDA
      video.currentTime = Math.min(t, duracionOrig - 0.001)
      await esperarEvento(video, 'seeked', 2000)
      ctx2d.drawImage(video, 0, 0, ancho, alto)
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(t * 1e6),
        duration: Math.round(1e6 / FPS_SALIDA)
      })
      videoEncoder.encode(frame, { keyFrame: i % PASO_KEYFRAME === 0 })
      frame.close()
      if (onProgress) onProgress(Math.min(0.8, (i / totalFrames) * 0.8))
    }
    await videoEncoder.flush()
    videoEncoder.close()
    if (errorEncoder) throw errorEncoder

    if (tieneAudio) {
      const canales = Math.min(audioBuffer.numberOfChannels, 2)
      const frecuencia = audioBuffer.sampleRate
      const muestrasMax = Math.min(audioBuffer.length, Math.floor(duracionSalida * frecuencia))
      const TAMANO_FRAME = 1024

      let errorAudio = null
      const audioEncoder = new AudioEncoder({
        output: (chunk, meta) => muxerFinal.addAudioChunk(chunk, meta),
        error: (e) => { errorAudio = e }
      })
      audioEncoder.configure({
        codec: 'mp4a.40.2',
        numberOfChannels: canales,
        sampleRate: frecuencia,
        bitrate: BITRATE_AUDIO
      })

      const datosCanal = []
      for (let c = 0; c < canales; c++) datosCanal.push(audioBuffer.getChannelData(c))

      for (let inicio = 0; inicio < muestrasMax; inicio += TAMANO_FRAME) {
        if (errorAudio) throw errorAudio
        const n = Math.min(TAMANO_FRAME, muestrasMax - inicio)
        const planar = new Float32Array(n * canales)
        for (let c = 0; c < canales; c++) {
          planar.set(datosCanal[c].subarray(inicio, inicio + n), c * n)
        }
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: frecuencia,
          numberOfFrames: n,
          numberOfChannels: canales,
          timestamp: Math.round((inicio / frecuencia) * 1e6),
          data: planar
        })
        audioEncoder.encode(audioData)
        audioData.close()
        if (onProgress) onProgress(0.8 + Math.min(0.15, (inicio / muestrasMax) * 0.15))
      }
      await audioEncoder.flush()
      audioEncoder.close()
      if (errorAudio) throw errorAudio
    }

    muxerFinal.finalize()
    if (onProgress) onProgress(1)

    const blob = new Blob([target.buffer], { type: 'video/mp4' })
    return new File([blob], renombrarExtension(file.name, 'mp4'), { type: 'video/mp4' })
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Camino de respaldo: ffmpeg.wasm 0.11.x (worker clásico, sin necesitar SharedArrayBuffer ni
// cabeceras COOP/COEP, que SiteGround no garantiza para esta SPA en subcarpeta de WordPress).
// Import() dinámico a propósito: solo se descarga si WebCodecs no existe en el navegador.
async function comprimirVideoFfmpeg(file, { maxDurationSec, onProgress }) {
  const { createFFmpeg, fetchFile } = await import('@ffmpeg/ffmpeg')
  const ffmpeg = createFFmpeg({ log: false })
  if (onProgress) ffmpeg.setProgress(({ ratio }) => onProgress(Math.min(1, Math.max(0, ratio || 0))))
  await ffmpeg.load()

  const nombreEntrada = 'entrada' + (file.name.match(/\.[^./\\]+$/)?.[0] || '.mp4')
  ffmpeg.FS('writeFile', nombreEntrada, await fetchFile(file))

  await ffmpeg.run(
    '-i', nombreEntrada,
    '-t', String(maxDurationSec),
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-vf', `scale=w=${MAX_LADO_VIDEO}:h=${MAX_LADO_VIDEO}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
    '-c:v', 'libx264',
    '-b:v', `${BITRATE_VIDEO}`,
    '-c:a', 'aac',
    '-b:a', `${BITRATE_AUDIO}`,
    '-movflags', '+faststart',
    'salida.mp4'
  )

  const datos = ffmpeg.FS('readFile', 'salida.mp4')
  ffmpeg.exit()

  const blob = new Blob([datos.buffer], { type: 'video/mp4' })
  return new File([blob], renombrarExtension(file.name, 'mp4'), { type: 'video/mp4' })
}

/**
 * Comprime un vídeo para subirlo. Nunca lanza "hacia fuera" sin intentar los dos caminos:
 * WebCodecs primero, ffmpeg.wasm después. Si ambos fallan, lanza el último error y quien llame
 * debe subir el archivo original (ver ImageUploader.jsx).
 */
export async function comprimirVideo(file, { maxDurationSec = DURACION_MAXIMA_SEC, onProgress } = {}) {
  if (soportaWebCodecs()) {
    try {
      return await comprimirVideoWebCodecs(file, { maxDurationSec, onProgress })
    } catch (errWebCodecs) {
      // 22/12: antes este error se perdía sin más (se sube el original sin saber por qué falló
      // la compresión). Lo dejamos en consola para poder diagnosticarlo la próxima vez.
      console.error('[comprimirVideo] WebCodecs falló, probando ffmpeg.wasm:', errWebCodecs?.name, errWebCodecs?.message)
      try {
        return await comprimirVideoFfmpeg(file, { maxDurationSec, onProgress })
      } catch (errFfmpeg) {
        console.error('[comprimirVideo] ffmpeg.wasm también falló:', errFfmpeg?.name, errFfmpeg?.message)
        throw errWebCodecs
      }
    }
  }
  try {
    return await comprimirVideoFfmpeg(file, { maxDurationSec, onProgress })
  } catch (errFfmpeg) {
    console.error('[comprimirVideo] ffmpeg.wasm falló (sin WebCodecs):', errFfmpeg?.name, errFfmpeg?.message)
    throw errFfmpeg
  }
}

/**
 * Redimensiona una foto en el propio navegador (canvas) a un lado largo máximo, exportando
 * JPEG a la calidad indicada. Si el resultado no es más pequeño que el original (fotos ya
 * pequeñas), se devuelve el archivo original sin tocar.
 */
export function comprimirFoto(file, { maxLado = 1600, calidad = 0.78 } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      try {
        const { naturalWidth: anchoOrig, naturalHeight: altoOrig } = img
        const ladoLargo = Math.max(anchoOrig, altoOrig)
        let ancho = anchoOrig
        let alto = altoOrig
        if (ladoLargo > maxLado) {
          const escala = maxLado / ladoLargo
          ancho = Math.round(anchoOrig * escala)
          alto = Math.round(altoOrig * escala)
        }
        const canvas = document.createElement('canvas')
        canvas.width = ancho
        canvas.height = alto
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, ancho, alto)
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url)
          if (!blob || blob.size >= file.size) {
            resolve(file)
            return
          }
          resolve(new File([blob], renombrarExtension(file.name, 'jpg'), { type: 'image/jpeg' }))
        }, 'image/jpeg', calidad)
      } catch (err) {
        URL.revokeObjectURL(url)
        reject(err)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('No se pudo leer la imagen'))
    }
    img.src = url
  })
}

// 22/12 (Ramiro, 4 HEIC de 16 MB que el navegador no mostraba): el <canvas> de comprimirFoto no
// puede leer HEIC fuera de Safari (no hay decodificador nativo), así que hay que pasarlo a JPEG
// ANTES de intentar comprimir. heic2any se carga perezosa (import() dinámico) solo si hace falta.
export function esHeic(file) {
  const tipo = (file.type || '').toLowerCase()
  if (tipo === 'image/heic' || tipo === 'image/heif') return true
  if (tipo === '') return /\.hei[cf]$/i.test(file.name || '')
  return false
}

export async function convertirHeicAJpg(file) {
  const heic2any = (await import('heic2any')).default
  const blob = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 })
  const salida = Array.isArray(blob) ? blob[0] : blob
  return new File([salida], renombrarExtension(file.name, 'jpg'), { type: 'image/jpeg' })
}

export { DURACION_MAXIMA_SEC }
