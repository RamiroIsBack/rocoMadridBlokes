import { useState } from 'react'
import { getAdminHeaders } from '../hooks/useWordPressPosts'
import { comprimirVideo, comprimirFoto, obtenerDuracionVideo, DURACION_MAXIMA_SEC, esHeic, convertirHeicAJpg } from './mediaCompress'

// 22/12 (Ramiro, espacio de disco): si falla la compresión de vídeo, antes se subía el original
// tal cual (hasta 100+ MB). Ahora: si el original ya pesa poco, se sube igual; si no, se bloquea
// en vez de llenar el disco.
const MAX_VIDEO_ORIGINAL_SIN_COMPRIMIR = 15 * 1024 * 1024
import './ImageUploader.css'

const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'

function formatoMB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

// Sube con XMLHttpRequest (no fetch) porque es la única forma de tener el progreso REAL de
// subida (xhr.upload.onprogress) para la barra "Subiendo… X%".
function subirConProgreso(url, formData, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v))
    xhr.upload.onprogress = (e) => {
      if (onProgress && e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      let data = null
      try { data = JSON.parse(xhr.responseText) } catch { /* respuesta no-JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data)
      else reject(new Error(data?.message || `Error subiendo (HTTP ${xhr.status})`))
    }
    xhr.onerror = () => reject(new Error('Error de red al subir'))
    xhr.send(formData)
  })
}

// 6/12 punto 3: `alreadyCount` es lo que el bloke ya tiene guardado (al editar) — el contador
// "Medios (N/M)" tiene que verse como (ya guardado + nuevo)/tope, no solo lo elegido en esta
// sesión (antes mostraba "0/2" editando un bloke con 1 vídeo ya guardado).
export default function ImageUploader({ onImagesUploaded, maxImages = 6, alreadyCount = 0 }) {
  const [files, setFiles] = useState([])
  const [previews, setPreviews] = useState([])
  const [isUploading, setIsUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState({})
  const [error, setError] = useState('')
  // 6/12: confirmación de recorte a 60s para vídeos largos — se resuelve desde los botones
  // del diálogo renderizado más abajo (ver pedirConfirmacionRecorte).
  const [dialogoRecorte, setDialogoRecorte] = useState(null)

  const pedirConfirmacionRecorte = (file, duracion) => {
    return new Promise((resolve) => {
      setDialogoRecorte({ nombre: file.name, duracion, resolver: resolve })
    })
  }

  const handleFileChange = async (e) => {
    const selectedFiles = Array.from(e.target.files)
    e.target.value = '' // permite volver a elegir el mismo archivo si se cancela

    // Limit to maxImages, contando lo que ya hay guardado + lo ya elegido en esta sesión
    const limitedFiles = selectedFiles.slice(0, maxImages - alreadyCount - files.length)

    if (limitedFiles.length === 0) {
      setError(`Máximo ${maxImages} imágenes/videos permitidos`)
      return
    }

    const aceptados = []
    for (let file of limitedFiles) {
      if (file.type.startsWith('video/')) {
        try {
          const duracion = await obtenerDuracionVideo(file)
          if (duracion > DURACION_MAXIMA_SEC) {
            const continuar = await pedirConfirmacionRecorte(file, duracion)
            setDialogoRecorte(null)
            if (!continuar) continue
          }
        } catch {
          // No se pudo leer la duración (formato raro) — se acepta igual, se intentará comprimir.
        }
      } else if (esHeic(file)) {
        try {
          file = await convertirHeicAJpg(file)
        } catch {
          setError(`No se pudo convertir "${file.name}" (HEIC). Prueba a exportarlo como JPG antes de subirlo.`)
          continue
        }
      }
      aceptados.push(file)
    }

    if (aceptados.length === 0) return

    // Create previews - handle both images and videos
    const newPreviews = aceptados.map(file => ({
      file,
      preview: URL.createObjectURL(file),
      isVideo: file.type.startsWith('video/')
    }))

    setFiles(prev => [...prev, ...aceptados])
    setPreviews(prev => [...prev, ...newPreviews])
    setError('')
  }

  const removeImage = (index) => {
    // Revoke object URL to prevent memory leak
    URL.revokeObjectURL(previews[index].preview)

    setFiles(prev => prev.filter((_, i) => i !== index))
    setPreviews(prev => prev.filter((_, i) => i !== index))
  }

  const uploadImages = async () => {
    if (files.length === 0) {
      setError('Selecciona al menos una imagen o vídeo')
      return []
    }

    setIsUploading(true)
    setError('')
    const uploadedUrls = []
    const avisos = []

    try {
      for (let i = 0; i < files.length; i++) {
        const original = files[i]
        const isVideoFile = original.type.startsWith('video/')
        let fileASubir = original

        if (isVideoFile) {
          setUploadProgress(prev => ({ ...prev, [i]: { fase: 'comprimiendo', pct: 0, antes: original.size } }))
          try {
            const comprimido = await comprimirVideo(original, {
              maxDurationSec: DURACION_MAXIMA_SEC,
              onProgress: (pct) => setUploadProgress(prev => ({ ...prev, [i]: { fase: 'comprimiendo', pct, antes: original.size } }))
            })
            if (comprimido && comprimido.size > 0) fileASubir = comprimido
          } catch {
            // 22/12: si no se pudo comprimir, YA NO se sube el original sin más (llenaba el
            // disco). Si el original ya pesa poco, se sube igual; si no, se bloquea este archivo.
            if (original.size > MAX_VIDEO_ORIGINAL_SIN_COMPRIMIR) {
              avisos.push(`"${original.name}" no se pudo comprimir y pesa ${formatoMB(original.size)} — no se ha subido. Pide a quien lo grabó que lo recorte o lo comprima antes de subirlo.`)
              setUploadProgress(prev => { const copia = { ...prev }; delete copia[i]; return copia })
              continue
            }
            avisos.push(`No se pudo comprimir "${original.name}" — se sube el original (${formatoMB(original.size)}).`)
          }
        } else {
          try {
            const comprimida = await comprimirFoto(original)
            if (comprimida) fileASubir = comprimida
          } catch {
            // Sin aviso: si falla el redimensionado se sube la foto tal cual, sin bloquear.
          }
        }

        setUploadProgress(prev => ({
          ...prev,
          [i]: { fase: 'subiendo', pct: 0, antes: original.size, despues: fileASubir.size }
        }))

        const formData = new FormData()
        formData.append('file', fileASubir)
        formData.append('title', original.name)
        formData.append('caption', '')
        formData.append('alt_text', '')

        const media = await subirConProgreso(
          `${WORDPRESS_URL}/wp-json/blokes/v1/upload-image`,
          formData,
          getAdminHeaders(),
          (pct) => setUploadProgress(prev => ({ ...prev, [i]: { fase: 'subiendo', pct, antes: original.size, despues: fileASubir.size } }))
        )

        uploadedUrls.push({
          id: media.id,
          url: media.source_url,
          thumbnail: media.media_details?.sizes?.thumbnail?.source_url || media.source_url,
          isVideo: isVideoFile
        })

        setUploadProgress(prev => ({
          ...prev,
          [i]: { fase: 'completado', antes: original.size, despues: fileASubir.size }
        }))
      }

      // Notify parent component
      if (onImagesUploaded) {
        onImagesUploaded(uploadedUrls)
      }

      // Clear files after successful upload
      setFiles([])
      setPreviews([])
      setUploadProgress({})
      if (avisos.length > 0) setError(avisos.join(' '))

      return uploadedUrls
    } catch (err) {
      setError(`Error al subir imágenes: ${err.message}`)
      return []
    } finally {
      setIsUploading(false)
    }
  }

  const clearAll = () => {
    // Revoke all object URLs
    previews.forEach(preview => URL.revokeObjectURL(preview.preview))
    setFiles([])
    setPreviews([])
    setUploadProgress({})
    setError('')
  }

  // Clean up object URLs on unmount
  useState(() => {
    return () => {
      previews.forEach(preview => URL.revokeObjectURL(preview.preview))
    }
  })

  return (
    <div className="image-uploader">
      <div className="image-uploader__header">
        <h3>Medios ({alreadyCount + files.length}/{maxImages})</h3>
        <p className="image-uploader__help">
          Sube hasta {maxImages} imágenes o vídeos combinados. Los vídeos se comprimen automáticamente al subir.
        </p>
      </div>

      {previews.length > 0 && (
        <div className="image-uploader__previews">
          {previews.map((preview, index) => {
            const progreso = uploadProgress[index]
            return (
            <div key={index} className="image-uploader__preview-item">
              {preview.isVideo ? (
                <video
                  src={preview.preview}
                  className="image-uploader__preview-image"
                  muted
                />
              ) : (
                <img
                  src={preview.preview}
                  alt={`Previsualización ${index + 1}`}
                  className="image-uploader__preview-image"
                />
              )}
              <div className="image-uploader__preview-info">
                <span>{preview.file.name}</span>
                <span>
                  {(preview.file.size / 1024 / 1024).toFixed(2)} MB
                </span>
              </div>
              <button
                type="button"
                className="image-uploader__remove-btn"
                onClick={() => removeImage(index)}
                disabled={isUploading}
                aria-label="Eliminar imagen"
              >
                ×
              </button>
              {progreso && (
                <div className="image-uploader__progress">
                  <div className="image-uploader__progress-label">
                    {progreso.fase === 'comprimiendo' && `Comprimiendo… ${Math.round((progreso.pct || 0) * 100)}%`}
                    {progreso.fase === 'subiendo' && `Subiendo… ${Math.round((progreso.pct || 0) * 100)}%`}
                    {progreso.fase === 'completado' && (
                      progreso.despues < progreso.antes
                        ? `Listo: ${formatoMB(progreso.antes)} → ${formatoMB(progreso.despues)}`
                        : 'Listo'
                    )}
                  </div>
                  {progreso.fase !== 'completado' && (
                    <div className="image-uploader__progress-bar">
                      <div
                        className="image-uploader__progress-fill"
                        style={{ width: `${Math.round((progreso.pct || 0) * 100)}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )})}
        </div>
      )}

      {alreadyCount + files.length < maxImages && (
        <div className="image-uploader__upload-area">
          <label className="image-uploader__dropzone">
            <input
              type="file"
              accept="image/*,video/*"
              multiple
              onChange={handleFileChange}
              disabled={isUploading}
              className="image-uploader__file-input"
            />
            <div className="image-uploader__dropzone-icon">📁</div>
            <div className="image-uploader__dropzone-text">
              <strong>Toca aquí</strong> para elegir imágenes o vídeos
            </div>
          </label>
        </div>
      )}

      {error && (
        <div className="image-uploader__error" role="alert">
          {error}
        </div>
      )}

      {dialogoRecorte && (
        <div className="image-uploader__dialog-overlay">
          <div className="image-uploader__dialog">
            <p>
              <strong>{dialogoRecorte.nombre}</strong> dura {Math.round(dialogoRecorte.duracion)}s
              (máximo recomendado {DURACION_MAXIMA_SEC}s).
            </p>
            <p>¿Recortar a los primeros {DURACION_MAXIMA_SEC}s y continuar, o descartar este vídeo?</p>
            <div className="image-uploader__dialog-actions">
              <button
                type="button"
                className="image-uploader__upload-btn"
                onClick={() => dialogoRecorte.resolver(true)}
              >
                Recortar y continuar
              </button>
              <button
                type="button"
                className="image-uploader__clear-btn"
                onClick={() => dialogoRecorte.resolver(false)}
              >
                Descartar este vídeo
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="image-uploader__actions">
        <button
          type="button"
          className="image-uploader__upload-btn"
          onClick={uploadImages}
          disabled={isUploading || files.length === 0}
        >
          {isUploading ? 'Subiendo...' : 'Subir'}
        </button>

        <button
          type="button"
          className="image-uploader__clear-btn"
          onClick={clearAll}
          disabled={isUploading || files.length === 0}
        >
          Limpiar todo
        </button>
      </div>
    </div>
  )
}
