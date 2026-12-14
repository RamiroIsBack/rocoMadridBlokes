import { useState, useEffect, useCallback } from 'react'
import { colorPorNumeroBloque } from '../utils/compeColorScale'
import ApuntarResultadoModal from '../components/ApuntarResultadoModal'
import FueraDeTiempoModal from '../components/FueraDeTiempoModal'
import { useCompletions } from '../hooks/useCompletions'
import cartelCompe from '../assets/cartel-compe-1fase-26-27.jpg'
import mapaEquipacion from '../assets/mapa-equipacion.jpg'
import './CompePage.css'

const CLUB_URL = import.meta.env.VITE_CLUB_WORDPRESS_URL || 'https://rocomadrid.com/club'

function getAuthHeaders() {
  const nonce = window.blokesSiteData?.clubNonce || window.blokesSiteData?.nonce || ''
  return nonce ? { 'X-WP-Nonce': nonce } : {}
}

async function api(method, path, body) {
  const res = await fetch(`${CLUB_URL}/wp-json/progreso/v1${path}`, {
    method, credentials: 'include',
    headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    // 22/11 ("nadie sin categoría"): /compe/resultado devuelve 'falta_categoria' cuando es el
    // primer top de alguien sin categoría todavía — Apuntar/Recepción lo distinguen por el
    // code, no por el texto, para enseñar un aviso claro en vez del error genérico.
    const err = new Error(json?.message || `Error ${res.status}`)
    err.code = json?.code
    // 02/12: /compe/participante-rapido devuelve 409 duplicate_candidates con
    // data.candidatesDirectas — Recepción lo necesita para enseñar "¿Es esta persona?".
    err.data = json?.data
    throw err
  }
  return json
}

const PUEDE_RECEPCION = ['profesor', 'gestion', 'socio', 'tablet']
// 23/11 06:57 (Ramiro): la categoría ya no se elige aquí con un desplegable — sale, si falta,
// dentro del mismo diálogo de apuntar (ApuntarResultadoModal). "En ningún otro sitio se puede
// cambiar una vez elegida" — el único sitio para corregirla es Organización → Compe →
// Participantes.

function fechaRangoCompe(compDate, compEndDate) {
  const opts = { day: 'numeric', month: 'long' }
  const ini = new Date(`${compDate}T00:00:00`).toLocaleDateString('es-ES', opts)
  if (!compEndDate || compEndDate === compDate) return ini
  const fin = new Date(`${compEndDate}T00:00:00`).toLocaleDateString('es-ES', opts)
  return `${ini} – ${fin}`
}
// 6/12: fecha corta para el selector de compes del Mapa final — "7 dic." en vez de la fecha
// larga que ya usa fechaRangoCompe (pensada para un rango, no para una sola fecha en un <option>).
function fechaCortaCompe(fecha) {
  if (!fecha) return ''
  return new Date(`${fecha}T00:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
}
function cuentaAtrasCompe(compDate, compEndDate) {
  const ahora = new Date()
  const inicio = new Date(`${compDate}T00:00:00`)
  const fin = new Date(`${compEndDate || compDate}T23:59:59`)
  if (ahora > fin) return 'Ya celebrada'
  if (ahora >= inicio) return '¡Empieza hoy!'
  const dias = Math.ceil((inicio - ahora) / 86400000)
  return dias === 1 ? 'Empieza mañana' : `Empieza en ${dias} días`
}

const CATEGORIA_LABEL_TEMPORADA = { masculina: 'Masculina', femenina: 'Femenina', infantil: 'Infantil' }

// Clasificación de temporada (nota 23/11 06:50, punto 6: "en la app, Compe → «Clasificación de
// la temporada»") — pública, no depende de que haya una compe activa: cada compe NO de prueba
// es una "prueba" numerada por fecha, sumadas por categoría. Mismo endpoint que usa la tele.
function CompeTemporadaView({ onVolver }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    api('GET', '/compe/clasificacion-temporada')
      .then(r => setData(r.data))
      .catch(e => setError(e.message))
  }, [])

  return (
    <div className="compe-page">
      <button type="button" className="compe-page__tele-link" onClick={onVolver}>← Volver a la compe</button>
      <h1>Clasificación de temporada</h1>
      <p className="compe-page__muted">
        Suma de puntos de cada compe de la temporada (las de prueba no cuentan). Solo cuenta
        quien participa con su propia cuenta — un pase de día sin cuenta no se puede seguir de
        una prueba a la siguiente.
      </p>
      {error && <p className="compe-page__error">{error}</p>}
      {!data && !error && <p className="compe-page__muted">Cargando…</p>}
      {data && data.pruebas.length === 0 && <p className="compe-page__muted">Todavía no hay ninguna prueba de la temporada.</p>}
      {data && data.pruebas.length > 0 && data.categorias.map(cat => (
        <section key={cat.id} className="compe-temporada-cat">
          <h2>{CATEGORIA_LABEL_TEMPORADA[cat.id] || cat.nombre}</h2>
          {cat.clasificacion.length === 0 ? (
            <p className="compe-page__muted">Todavía nadie en esta categoría.</p>
          ) : (
            <div className="compe-temporada-scroll">
              <table className="compe-temporada-tabla">
                <thead>
                  <tr>
                    <th>#</th><th>Nombre</th>
                    {data.pruebas.map(p => <th key={p.numero}>Prueba {p.numero}</th>)}
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {cat.clasificacion.map((f, i) => (
                    <tr key={`${f.clave}-${i}`}>
                      <td>{f.puesto}{f.empatado ? '=' : ''}</td><td>{f.nombreMostrar}</td>
                      {f.puntosPorPrueba.map((pts, j) => <td key={j}>{pts}</td>)}
                      <td><strong>{f.total}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  )
}

const CATEGORIA_TABS_FINAL = [
  { id: 'masculina', label: 'Masculina' },
  { id: 'femenina', label: 'Femenina' },
  { id: 'infantil', label: 'Infantil' },
  { id: 'mapa', label: 'Mapa' },
]

// 5/12 (Ramiro): compe ya apagada — clasificación final visible de entrada, sin botones, con
// pestañas como las de la tele (Masculina/Femenina/Infantil/Mapa) pero que NO rotan solas: cada
// uno se queda en la que toque. Mismo endpoint público que ya usa la tele (/compe/clasificacion),
// nunca depende de sesión.
// 6/12 (Ramiro): el botón "Clasificación de temporada" se quita de aquí — con esta vista ya se
// ve la clasificación final con pestañas, el botón (que llevaba a OTRA vista entera,
// CompeTemporadaView) solo confundía. Sigue existiendo en los otros 3 sitios donde SÍ hace
// falta (compe activa / próxima / sin sesión — ninguno tiene ya una vista final que lo sustituya).
function CompeTerminadaView({ estado }) {
  const [tab, setTab] = useState('masculina')
  const [clasif, setClasif] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    api('GET', `/compe/clasificacion?competitionId=${estado.competitionId}`)
      .then(r => setClasif(r.data))
      .catch(e => setError(e.message))
  }, [estado.competitionId])

  // 6/12 (Ramiro, "preparar para cuando haya varias compes"): columna "Acumulado" — suma de
  // puntos de TODAS las compes de la temporada, mismo dato (y mismo endpoint) que ya usa
  // CompeTemporadaView/la tele (/compe/clasificacion-temporada) — se pide aparte, en paralelo,
  // nunca bloquea la tabla de ESTA compe si tarda o falla. "pruebas" (nombre+fecha de cada
  // compe real) se reutiliza también para el selector de la pestaña Mapa, de aquí abajo.
  const [temporada, setTemporada] = useState(null)
  useEffect(() => {
    api('GET', '/compe/clasificacion-temporada')
      .then(r => setTemporada(r.data))
      .catch(() => {}) // la columna/selector simplemente no aparecen si esto falla
  }, [])
  const acumuladoPorClave = {}
  ;(temporada?.categorias || []).forEach(cat => {
    (cat.clasificacion || []).forEach(f => { acumuladoPorClave[f.clave] = f.total })
  })

  const catActual = clasif?.categorias?.find(c => c.id === tab)

  return (
    <div className="compe-page">
      <h1>{estado.nombre}</h1>
      <p className="compe-page__muted">Clasificación final — la compe ya ha terminado.</p>
      <div className="compe-tabs">
        {CATEGORIA_TABS_FINAL.map(t => (
          <button key={t.id} className={`compe-tab${tab === t.id ? ' compe-tab--activo' : ''}`} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      {error && <p className="compe-page__error">{error}</p>}
      {!clasif && !error && <p className="compe-page__muted">Cargando…</p>}
      {tab !== 'mapa' && clasif && (
        catActual && catActual.clasificacion.length > 0 ? (
          <div className="compe-temporada-scroll">
            <table className="compe-temporada-tabla">
              <thead><tr><th>#</th><th>Nombre</th><th>Puntos</th><th>Acumulado</th></tr></thead>
              <tbody>
                {catActual.clasificacion.map((f, i) => (
                  <tr key={`${f.clave}-${i}`}>
                    <td>{f.puesto}{f.empatado ? '=' : ''}</td><td>{f.nombreMostrar}</td><td><strong>{f.puntos}</strong></td>
                    <td>{acumuladoPorClave[f.clave] ?? f.puntos}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="compe-page__muted">Nadie en esta categoría.</p>
        )
      )}
      {tab === 'mapa' && <CompeMapaFinal pruebas={temporada?.pruebas || []} competitionIdInicial={estado.competitionId} />}
    </div>
  )
}

// Mapa final (5/12): las mismas 2 piezas que había arriba durante la compe (mapa con los
// números + fichas de cada bloque), pero en una página normal, no en la tele — así que en vez
// de medir el hueco con JS (patrón de CompeClasificacionLive, pensado para un recuadro de alto
// fijo) el envoltorio es sencillamente del ancho real de la imagen (`width: min(600px, 100%)`,
// la imagen al 100% de ESE envoltorio) y las burbujas se colocan en % sobre él — nunca se puede
// desincronizar del dibujo porque es literalmente su caja, en cualquier ancho de pantalla.
// 6/12 (Ramiro, "preparar para cuando haya varias compes"): ya no recibe los bloques listos
// (antes venían de estado.bloques, que /compe/estado solo da de LA MÁS RECIENTE) — ahora pide
// los suyos por competitionId, como cualquier otra pieza de esta ronda que ya trabaja "self-
// contained" (ver /compe/clasificacion, que ya los da por competitionId desde el 5/12). El
// selector usa "pruebas" (nombre+fecha de cada compe real, mismo dato que ya pedía la tabla de
// puntos de aquí arriba) — con la más reciente preseleccionada (estado.competitionId, que
// /compe/estado ya resuelve así).
function CompeMapaFinal({ pruebas, competitionIdInicial }) {
  const [competitionId, setCompetitionId] = useState(competitionIdInicial)
  const [bloques, setBloques] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    if (!competitionId) return
    setBloques(null)
    api('GET', `/compe/clasificacion?competitionId=${competitionId}`)
      .then(r => setBloques(r.data?.bloques || []))
      .catch(e => setError(e.message))
  }, [competitionId])

  const totalBloques = (bloques || []).length
  const conPosicion = (bloques || []).filter(b => b.xPct != null && b.yPct != null)
  // Preseleccionada la más reciente = la última de "pruebas" (viene ordenado por fecha ASC
  // desde el backend) — el desplegable solo aparece si hubo más de una compe real.
  const opciones = (pruebas || []).slice().reverse()

  return (
    <div className="compe-mapa-final">
      {opciones.length > 1 && (
        <label className="compe-mapa-final__selector">
          Compe
          <select value={competitionId || ''} onChange={e => setCompetitionId(Number(e.target.value))}>
            {opciones.map(p => (
              <option key={p.id} value={p.id}>{p.nombre} — {fechaCortaCompe(p.fecha)}</option>
            ))}
          </select>
        </label>
      )}
      {error && <p className="compe-page__error">{error}</p>}
      {!bloques && !error && <p className="compe-page__muted">Cargando…</p>}
      {conPosicion.length > 0 && (
        <div className="compe-mapa-final__frame">
          <img src={mapaEquipacion} alt="Mapa del rocódromo" className="compe-mapa-final__img" />
          {conPosicion.map(b => {
            const color = colorPorNumeroBloque(b.numero, totalBloques)
            return (
              <span
                key={b.compBlockId} className="compe-mapa-final__bloque"
                style={{ left: `${b.xPct}%`, top: `${b.yPct}%`, background: color.bg, color: color.text }}
              >
                {b.numero}
              </span>
            )
          })}
        </div>
      )}
      <div className="compe-mapa-final__fichas">
        {(bloques || []).map(b => {
          const color = colorPorNumeroBloque(b.numero, totalBloques)
          return (
            <div key={b.compBlockId} className="compe-mapa-final__ficha">
              <span className="compe-mapa-final__ficha-num" style={{ background: color.bg, color: color.text }}>{b.numero}</span>
              <span className="compe-mapa-final__ficha-dato"><small>Tops</small>{b.tops}</span>
              <span className="compe-mapa-final__ficha-dato"><small>Bonus</small>{b.bonus}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// "La compe en Blokes" (NOTAS_PARA_CODE_compe_en_blokes.md). Parte 1: apuntar top/zona/intentos.
// Parte 4 (Ramiro, 07/11 08:46/08:48): recepción apuntando por otra persona (profe/Eva/socio) +
// participante rápido sin cuenta. Sin validación en la app (Ramiro, 07/11 más tarde): todo lo
// apuntado cuenta al momento, lo valida la palabra de los compañeros, no la app — en la tablet
// (rol "tablet", incluido en PUEDE_RECEPCION) cada uno busca su propio nombre en "Recepción" y
// apunta, sin PIN.
export default function CompePage() {
  const sd = window.blokesSiteData || {}
  const puedeRecepcion = PUEDE_RECEPCION.includes(sd.userRole)
  // La tablet no tiene "yo" (igual que en Colección/Progreso, cowork 08/11 21:50) — con rol
  // tablet solo tiene sentido Recepción, nunca "Apuntar" (apuntarse tops a sí misma).
  const esTablet = sd.userRole === 'tablet'
  const [estado, setEstado] = useState(null)
  const [proxima, setProxima] = useState(null)
  const [misResultados, setMisResultados] = useState({})
  const [ventana, setVentana] = useState(null)
  const [totalPuntos, setTotalPuntos] = useState(0)
  const [tab, setTab] = useState(esTablet ? 'recepcion' : 'apuntar')
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState(null)
  const [guardando, setGuardando] = useState(false)
  // 23/11 06:51/06:52: "ningún camino puede apuntar un bloque sin decir si es top o bonus" —
  // tocar un bloque SIEMPRE abre este diálogo único, nunca se guarda nada por adelantado.
  // { compBlockId, numero, mostrarCategoria, resultadoElegido }
  const [pidiendoResultado, setPidiendoResultado] = useState(null)
  const [mostrarTemporada, setMostrarTemporada] = useState(false)
  // 30/11 (Ramiro): aviso al apuntar fuera de la ventana de 2h — se guarda igual, pero no cuenta
  // para la compe (sí para ligas/estadísticas al acabar). Tras probarlo, un texto suelto en la
  // página no se notaba — ahora es un diálogo modal, solo se cierra con la X o "Entendido".
  const [avisoTiempo, setAvisoTiempo] = useState(null) // { numero, resultado } | null
  // 30/11 20:25 (Ramiro, punto 3): confirmación bien visible tras apuntar — antes aquí no salía
  // ninguna (solo en Recepción).
  const [avisoApuntado, setAvisoApuntado] = useState(null)
  // 29/11 (Ramiro): valorar con estrella un bloque de la compe, igual que un bloke normal — el
  // mismo hook que ya usa Colección (useCompletions/rateBloke), apunta directo al bloke oculto
  // (blokePostId) del backend, así que la valoración ya se queda puesta cuando se publique.
  const { myRatings, rateBloke } = useCompletions()

  // 30/11 (Ramiro, bug): "Llevas X pts" sumaba r.data.puntos a mano tras cada apuntar, sin mirar
  // si ese resultado contaba de verdad para la compe (fuera de la ventana de 2h, el backend ya
  // no lo suma) — el número se desincronizaba del servidor. Mejor pedirlo de nuevo siempre:
  // nunca hay que confiar en sumar puntos a mano en el cliente.
  const cargarMisResultados = useCallback((competitionId) => {
    return api('GET', `/compe/mis-resultados?competitionId=${competitionId}`)
      .then(rr => { setMisResultados(rr.data || {}); setVentana(rr.ventana || null); setTotalPuntos(rr.totalPuntos || 0) })
  }, [])

  const cargar = useCallback(() => {
    setLoading(true)
    api('GET', '/compe/estado')
      .then(r => {
        setEstado(r.data)
        if (r.data?.activo && sd.isLoggedIn) {
          return cargarMisResultados(r.data.competitionId)
        }
        // Sin compe activa: en vez de un callejón sin salida durante los días previos, se
        // enseña la próxima compe real (si hay) con fecha y cuenta atrás (cowork, 11/11 05:40).
        if (!r.data?.activo) {
          return api('GET', '/compe/proxima').then(rr => setProxima(rr.data || null)).catch(() => {})
        }
      })
      .catch(e => setErr(e.message))
      .finally(() => setLoading(false))
  }, [sd.isLoggedIn, cargarMisResultados])

  useEffect(() => { cargar() }, [cargar])

  const abrirModal = b => setPidiendoResultado({ compBlockId: b.compBlockId, blokePostId: b.blokePostId, numero: b.numero, mostrarCategoria: false, resultadoElegido: null })
  const cerrarModal = () => setPidiendoResultado(null)

  async function intentarGuardar(resultado, categoria) {
    const p = pidiendoResultado
    if (!p) return
    setGuardando(true)
    try {
      // 30/11 20:25 (URGENTE, bug del bloque 17): origen para el historial — aquí siempre "móvil"
      // (autoservicio de uno mismo, nunca tablet ni Recepción, esas son otras pantallas/funciones).
      const r = await api('POST', '/compe/resultado', { compBlockId: p.compBlockId, resultado, origen: 'movil', ...(categoria ? { categoria } : {}) })
      setPidiendoResultado(null)
      // 30/11 (Ramiro, bug): antes se sumaba r.data.puntos a mano al total, sin mirar si contaba
      // de verdad para la compe — se recarga del servidor en vez de sumar aquí, así nunca puede
      // desincronizarse.
      await cargarMisResultados(estado.competitionId)
      // 30/11 (Ramiro): avisa al mapa de la cabecera (App.jsx) para que vuelva a pedir sus datos
      // — si no, el nº de tops/bonus de cada bloque se queda desactualizado hasta un F5.
      window.dispatchEvent(new CustomEvent('blokes:compe-resultado-cambiado'))
      // 30/11 20:25, punto 3: confirmación bien visible tras guardar, mismo formato en los 3
      // sitios donde se puede apuntar.
      if (resultado !== 'ninguno') {
        setAvisoApuntado(`✓ Apuntado: ${resultado === 'top' ? 'TOP' : 'BONUS'} en el bloque ${p.numero}`)
        setTimeout(() => setAvisoApuntado(null), 4000)
      }
      // 20:25, punto 4: el aviso de "fuera de tiempo" es solo para un resultado NUEVO — corregir
      // o quitar uno que ya existía nunca lo enseña (r.data.eraNuevo lo dice el servidor).
      if (resultado !== 'ninguno' && r?.data?.fueraDeVentana && r?.data?.eraNuevo) {
        setAvisoTiempo({ numero: p.numero, resultado })
      }
    } catch (e) {
      if (e.code === 'falta_categoria') setPidiendoResultado({ ...p, mostrarCategoria: true, resultadoElegido: resultado })
      else setErr(e.message)
    } finally {
      setGuardando(false)
    }
  }
  const elegirResultado = resultado => intentarGuardar(resultado, null)
  const elegirCategoria = categoria => intentarGuardar(pidiendoResultado?.resultadoElegido, categoria)
  const quitarResultado = () => intentarGuardar('ninguno', null)

  if (mostrarTemporada) return <CompeTemporadaView onVolver={() => setMostrarTemporada(false)} />

  if (loading) return <div className="compe-page compe-page--loading">Cargando…</div>

  if (err && !estado) return <div className="compe-page"><p className="compe-page__error">{err}</p></div>

  if (!estado?.activo) {
    // 5/12 (Ramiro): la compe 7 ya se apagó — en vez de un callejón sin salida (o la cuenta
    // atrás de la "próxima"), si el servidor dice que fue una compe de verdad ya terminada
    // (estado.terminada), se ve su clasificación final de entrada, sin tocar ningún botón.
    if (estado?.terminada) {
      return <CompeTerminadaView estado={estado} />
    }
    return (
      <div className="compe-page">
        <button type="button" className="compe-page__tele-link" onClick={() => setMostrarTemporada(true)}>🏅 Clasificación de temporada</button>
        {proxima ? (
          <div className="compe-precompe">
            <p className="compe-precompe__proximamente">Próximamente</p>
            <img src={cartelCompe} alt={proxima.nombre} className="compe-precompe__cartel" />
            <h1>{proxima.nombre}</h1>
            <p className="compe-precompe__fechas">{fechaRangoCompe(proxima.compDate, proxima.compEndDate)}</p>
            <p className="compe-precompe__cuenta">{cuentaAtrasCompe(proxima.compDate, proxima.compEndDate)}</p>
            <div className="compe-precompe__que-hacer">
              <h2>Qué hay que hacer</h2>
              <ul>
                <li>Instala la app desde <a href="https://rocomadrid.com/app">rocomadrid.com/app</a> para apuntar tus tops desde el móvil.</li>
                <li>El día de la compe, apunta tu Top/Zona en cuanto lo consigas — o pide ayuda en recepción.</li>
                <li>Norma de honor: para que cuente, que te haya visto un compañero o un profe.</li>
              </ul>
            </div>
          </div>
        ) : (
          <>
            <h1>Compe</h1>
            <p className="compe-page__muted">No hay ninguna compe activa ahora mismo. Vuelve cuando empiece.</p>
          </>
        )}
      </div>
    )
  }

  if (!sd.isLoggedIn) {
    return (
      <div className="compe-page">
        <h1>{estado.nombre}</h1>
        <p className="compe-page__muted">Entra con tu cuenta para apuntar tus resultados.</p>
        <a className="compe-page__login" href={sd.loginUrl}>Entrar</a>
        <button type="button" className="compe-page__tele-link" style={{ display: 'block', marginTop: 10 }} onClick={() => setMostrarTemporada(true)}>🏅 Clasificación de temporada</button>
      </div>
    )
  }

  return (
    <div className="compe-page">
      <h1>{estado.nombre}</h1>
      <button type="button" className="compe-page__tele-link" onClick={() => setMostrarTemporada(true)}>🏅 Clasificación de temporada</button>
      <p className="compe-page__muted">
        Norma de honor: lo que apuntes cuenta al momento — que un compañero o profe te haya visto hacerlo.
      </p>
      {ventana && (
        <p className={`compe-ventana${ventana.cerrada ? ' compe-ventana--cerrada' : ''}`}>
          {ventana.cerrada
            ? 'Tu ventana de 2 h para esta compe ya se cerró — lo que apuntes de más cuenta para ligas, no para la compe.'
            : `Te quedan ${ventana.minutosRestantes} min de tu ventana de 2 h.`}
        </p>
      )}
      {avisoTiempo && (
        <FueraDeTiempoModal
          numero={avisoTiempo.numero} resultado={avisoTiempo.resultado}
          onCerrar={() => setAvisoTiempo(null)}
        />
      )}
      {avisoApuntado && <p className="compe-page__puntos" style={{ fontWeight: 700 }}>{avisoApuntado}</p>}
      {err && <p className="compe-page__error">{err}</p>}
      {pidiendoResultado && (
        <ApuntarResultadoModal
          numero={pidiendoResultado.numero}
          nombre={sd.userName || 'ti'}
          mostrarCategoria={pidiendoResultado.mostrarCategoria}
          resultadoActual={misResultados[pidiendoResultado.compBlockId]?.top ? 'top' : misResultados[pidiendoResultado.compBlockId]?.zona ? 'bonus' : null}
          onElegirResultado={elegirResultado}
          onElegirCategoria={elegirCategoria}
          onQuitar={quitarResultado}
          onCerrar={cerrarModal}
          busy={guardando}
          starActive={!!(pidiendoResultado.blokePostId && myRatings[String(pidiendoResultado.blokePostId)])}
          onToggleStar={pidiendoResultado.blokePostId ? () => rateBloke(pidiendoResultado.blokePostId, 'star_1') : undefined}
        />
      )}

      {puedeRecepcion && !esTablet && (
        <div className="compe-tabs">
          <button className={`compe-tab${tab === 'apuntar' ? ' compe-tab--activo' : ''}`} onClick={() => setTab('apuntar')}>Apuntar</button>
          <button className={`compe-tab${tab === 'recepcion' ? ' compe-tab--activo' : ''}`} onClick={() => setTab('recepcion')}>Recepción</button>
        </div>
      )}

      {tab === 'apuntar' && !esTablet && (
        <>
          <p className="compe-page__puntos">Llevas <strong>{totalPuntos}</strong> pts en esta compe.</p>
          <div className="compe-page__grid">
          {estado.bloques.map(b => (
            <BloqueBoton
              key={b.compBlockId}
              bloque={b}
              totalBloques={estado.bloques.length}
              resultado={misResultados[b.compBlockId]}
              onAbrir={() => abrirModal(b)}
            />
          ))}
          </div>
        </>
      )}
      {(tab === 'recepcion' || esTablet) && puedeRecepcion && (
        <RecepcionTab bloques={estado.bloques} competitionId={estado.competitionId} />
      )}
    </div>
  )
}

// Recepción (Ramiro, 07/11 08:46: "Eva o cualquier profe con la app en modo tablet/ordenador en
// recepción puede apuntar los bloques por otra persona") — busca a quien lo ha hecho (cuenta
// real o un participante rápido ya creado), o lo crea sin cuenta si viene con pase de día, y
// apunta por él/ella. En la tablet del Roco (rol "tablet") es también donde cada participante
// busca su propio nombre y se apunta a sí mismo, sin PIN (Ramiro, 07/11: sin validación en la
// app, cuenta al momento).
function RecepcionTab({ bloques, competitionId }) {
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState(null)
  const [buscando, setBuscando] = useState(false)
  const [seleccionado, setSeleccionado] = useState(null) // { tipo, id, nombreMostrar }
  const [misResultados, setMisResultados] = useState({})
  const [totalPuntos, setTotalPuntos] = useState(0)
  // 23/11 06:57: solo de lectura, para el aviso de "tiene resultados pero sin categoría" — ya
  // no se puede cambiar aquí, el único sitio es Organización → Compe → Participantes.
  const [categoriaActual, setCategoriaActual] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [err, setErr] = useState(null)
  const [crearNombre, setCrearNombre] = useState('')
  const [crearTelefono, setCrearTelefono] = useState('')
  const [crearEmail, setCrearEmail] = useState('')
  const [creando, setCreando] = useState(false)
  const [mostrarCrear, setMostrarCrear] = useState(false)
  // 02/12 URGENTE (caso "JorgePri" × 5 en 45 min cuando ya existía Jorge Prieto): antes de
  // crear un participante rápido, el backend avisa si ya hay alguien con un nombre parecido
  // (cuenta real, alias, o mismo nombre ya apuntado en esta compe) — esto guarda esa lista para
  // enseñar "¿Es esta persona?" en vez de crear a ciegas.
  const [dupesRapido, setDupesRapido] = useState(null)
  const [aviso, setAviso] = useState(null)
  // 23/11 06:51/06:52: mismo diálogo único que en Apuntar — { compBlockId, numero,
  // mostrarCategoria, resultadoElegido }, nunca se guarda nada sin decir top/bonus.
  const [pidiendoResultado, setPidiendoResultado] = useState(null)
  // 30/11 (Ramiro): diálogo modal "fuera de tiempo" — { numero, resultado, nombre } | null.
  const [avisoTiempo, setAvisoTiempo] = useState(null)
  // 2/12 (Ramiro, URGENTE, compe 7): olvidos de recepción fuera de la ventana de 2 h que sí
  // deben contar — solo un socio puede forzarlo, y solo aquí en Recepción (donde se ve el
  // detalle por bloque de la persona elegida).
  const esSocio = window.blokesSiteData?.userRole === 'socio'
  const [forzandoCompBlockId, setForzandoCompBlockId] = useState(null)

  function volverABuscar() {
    setSeleccionado(null); setMisResultados({}); setTotalPuntos(0); setCategoriaActual(null); setQ(''); setResultados(null); setPidiendoResultado(null)
  }

  // Tablet de autoservicio (Ramiro, 07/11 16:35/16:36): esta misma pestaña la usa tanto
  // recepción (apunta por varios bloques de la misma persona) como cada participante en la
  // tablet compartida — para que el siguiente no apunte sin querer en la cuenta del anterior,
  // vuelve sola a la búsqueda a los 60 s sin tocar nada mientras hay alguien elegido.
  useEffect(() => {
    if (!seleccionado) return
    const id = setTimeout(volverABuscar, 60000)
    return () => clearTimeout(id)
  }, [seleccionado, misResultados])

  async function buscar(silencioso = false) {
    if (q.trim().length < 2) { if (!silencioso) setErr('Escribe al menos 2 caracteres.'); return }
    setBuscando(true); if (!silencioso) setErr(null)
    try {
      const r = await api('GET', `/compe/buscar-participante?q=${encodeURIComponent(q.trim())}&competitionId=${competitionId}`)
      setResultados(r.data || [])
    } catch (e) {
      if (!silencioso) setErr(e.message)
    } finally {
      setBuscando(false)
    }
  }

  // Cowork, 08/11 11:15: que busque sola mientras se escribe (desde 2 letras), no solo con el
  // botón — más rápido en la tablet. El botón y Enter (buscar() sin debounce) siguen ahí.
  useEffect(() => {
    if (q.trim().length < 2) { setResultados(null); return }
    const id = setTimeout(() => buscar(true), 350)
    return () => clearTimeout(id)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps

  // 30/11 (Ramiro, bug): "Lleva X pts" sumaba a mano, sin mirar la ventana de 2h — se pide de
  // nuevo al servidor tras cada apuntar/quitar (igual que tras elegir a la persona), nunca más
  // una suma local.
  const cargarMisResultadosPara = useCallback(seleccionadoActual => {
    const p = seleccionadoActual
    if (!p) return Promise.resolve()
    const param = p.tipo === 'rapido' ? `subjectParticipanteRapidoId=${p.id}` : `subjectUserId=${p.id}`
    return api('GET', `/compe/mis-resultados?competitionId=${competitionId}&${param}`)
      .then(r => {
        setMisResultados(r.data || {})
        setTotalPuntos(r.totalPuntos || 0)
        setCategoriaActual(r.categoria || null)
      })
  }, [competitionId])

  // 2/12 (Ramiro, URGENTE, compe 7): hace que un resultado ya apuntado fuera de la ventana de
  // 2 h cuente igual para la clasificación — nunca reapunta nada (la ventana se mide por
  // created_at y reapuntar no la cambiaría).
  async function forzarDentroTiempo(compBlockId) {
    if (!seleccionado) return
    setForzandoCompBlockId(compBlockId)
    try {
      await api('POST', '/compe/resultado/forzar-dentro-tiempo', {
        competitionId, compBlockId,
        participanteTipo: seleccionado.tipo === 'rapido' ? 'rapido' : 'user',
        participanteId: seleccionado.id, forzado: true,
      })
      await cargarMisResultadosPara(seleccionado)
      setAviso(`✓ Bloque ${bloques.find(b => b.compBlockId === compBlockId)?.numero ?? ''} ya cuenta para la clasificación.`)
      setTimeout(() => setAviso(null), 3000)
    } catch (e) {
      setErr(e.message)
    } finally {
      setForzandoCompBlockId(null)
    }
  }

  async function elegir(p) {
    setSeleccionado(p)
    setErr(null)
    try {
      await cargarMisResultadosPara(p)
    } catch (e) {
      setErr(e.message)
    }
  }

  async function crearRapido(force = false) {
    if (!crearNombre.trim()) { setErr('Pon el nombre.'); return }
    setCreando(true); setErr(null)
    try {
      const r = await api('POST', '/compe/participante-rapido', {
        competitionId, nombre: crearNombre.trim(), telefono: crearTelefono.trim(), email: crearEmail.trim(), force,
      })
      await elegir({ tipo: 'rapido', id: r.data.id, nombreMostrar: r.data.nombreMostrar })
      setMostrarCrear(false); setCrearNombre(''); setCrearTelefono(''); setCrearEmail(''); setDupesRapido(null)
    } catch (e) {
      // 02/12: antes de crear a ciegas, si el backend encuentra a alguien con un nombre
      // parecido (cuenta real, alias, o ya apuntado en esta compe) enseña la lista en vez del
      // error genérico — "Es esta persona" apunta directo sobre ella, sin crear nada nuevo.
      if (e.code === 'duplicate_candidates' && e.data?.candidatesDirectas?.length) {
        setDupesRapido(e.data.candidatesDirectas)
      } else {
        setErr(e.message)
      }
    } finally {
      setCreando(false)
    }
  }

  async function elegirDupeRapido(c) {
    await elegir({ tipo: c.tipo, id: c.id, nombreMostrar: c.nombre })
    setMostrarCrear(false); setDupesRapido(null); setCrearNombre(''); setCrearTelefono(''); setCrearEmail('')
  }

  const abrirModalPara = b => setPidiendoResultado({ compBlockId: b.compBlockId, numero: b.numero, mostrarCategoria: false, resultadoElegido: null })
  const cerrarModalPara = () => setPidiendoResultado(null)

  async function intentarGuardarPara(resultado, categoria) {
    const p = pidiendoResultado
    if (!p) return
    setGuardando(true)
    try {
      const target = seleccionado.tipo === 'rapido' ? { targetParticipanteRapidoId: seleccionado.id } : { targetUserId: seleccionado.id }
      // 30/11 20:25 (URGENTE, bug del bloque 17): origen para el historial — aquí siempre
      // "recepcion" (esta pestaña apunta por otra persona, con o sin tablet compartida).
      const r = await api('POST', '/compe/resultado', { compBlockId: p.compBlockId, resultado, origen: 'recepcion', ...target, ...(categoria ? { categoria } : {}) })
      const puntosDespues = resultado === 'ninguno' ? 0 : (r?.data?.puntos ?? 0)
      if (categoria) setCategoriaActual(categoria)
      setPidiendoResultado(null)
      // 30/11 (Ramiro, bug): "Lleva X pts" sumaba r.data.puntos a mano, sin mirar si contaba de
      // verdad para la compe — se recarga del servidor en vez de sumar aquí.
      await cargarMisResultadosPara(seleccionado)
      // 30/11 (Ramiro): avisa al mapa de la cabecera (App.jsx) para que vuelva a pedir sus datos
      // — si no, el nº de tops/bonus de cada bloque se queda desactualizado hasta un F5.
      window.dispatchEvent(new CustomEvent('blokes:compe-resultado-cambiado'))
      // Aviso de confirmación (cowork, 08/11 11:15). 30/11 20:25, punto 3: formato bien visible
      // y el mismo en los 3 sitios. Punto 4: el diálogo de "fuera de tiempo" es SOLO para un
      // resultado NUEVO — corregir o quitar uno que ya existía nunca lo enseña.
      if (resultado !== 'ninguno') {
        setAviso(`✓ Apuntado: ${resultado === 'top' ? 'TOP' : 'BONUS'} en el bloque ${p.numero} para ${seleccionado.nombreMostrar} · +${puntosDespues} pts`)
        setTimeout(() => setAviso(null), 3000)
        if (r?.data?.fueraDeVentana && r?.data?.eraNuevo) {
          setAvisoTiempo({ numero: p.numero, resultado, nombre: seleccionado.nombreMostrar })
        }
      }
      // Cowork, 09/11 05:30: "los profes loguean los tops de varios usuarios, un profe suele
      // apuntar varios bloques seguidos a la misma persona" — ya NO vuelve sola a la búsqueda
      // tras guardar (eso era para la tablet de autoservicio, que apunta un único bloque por
      // persona); se queda en la misma persona hasta que se pulse "Otra persona", o hasta los
      // 60 s sin tocar nada (el temporizador de abajo).
    } catch (e) {
      if (e.code === 'falta_categoria') setPidiendoResultado({ ...p, mostrarCategoria: true, resultadoElegido: resultado })
      else setErr(e.message)
    } finally {
      setGuardando(false)
    }
  }
  const elegirResultadoPara = resultado => intentarGuardarPara(resultado, null)
  const elegirCategoriaPara = categoria => intentarGuardarPara(pidiendoResultado?.resultadoElegido, categoria)
  const quitarResultadoPara = () => intentarGuardarPara('ninguno', null)

  if (seleccionado) {
    return (
      <div>
        <div className="compe-recepcion-persona">
          <p className="compe-page__muted" style={{ margin: 0 }}>
            Apuntando por <strong>{seleccionado.nombreMostrar}</strong>
          </p>
          <button type="button" className="compe-recepcion-otra" onClick={volverABuscar}>Otra persona</button>
        </div>
        <p className="compe-page__puntos">
          {categoriaActual ? <>Categoría: <strong>{categoriaActual}</strong> · </> : null}
          Lleva <strong>{totalPuntos}</strong> pts en esta compe.
        </p>
        {/* 22/11 ("nadie sin categoría"): ya no se puede apuntar un primer resultado sin
            categoría, pero alguien de ANTES de este cambio puede tener resultados sin ella —
            aviso solo aquí (en Recepción), nunca en la tele ni en el Apuntar de cada uno. */}
        {!categoriaActual && Object.keys(misResultados).length > 0 && (
          <p className="compe-page__error">⚠️ Ya tiene resultados apuntados pero sin categoría — no sale en la clasificación de la tele. Corrígelo en Organización → Compe → Participantes.</p>
        )}
        {pidiendoResultado && (
          <ApuntarResultadoModal
            numero={pidiendoResultado.numero}
            nombre={seleccionado.nombreMostrar}
            mostrarCategoria={pidiendoResultado.mostrarCategoria}
            resultadoActual={misResultados[pidiendoResultado.compBlockId]?.top ? 'top' : misResultados[pidiendoResultado.compBlockId]?.zona ? 'bonus' : null}
            onElegirResultado={elegirResultadoPara}
            onElegirCategoria={elegirCategoriaPara}
            onQuitar={quitarResultadoPara}
            onCerrar={cerrarModalPara}
            busy={guardando}
          />
        )}
        {avisoTiempo && (
          <FueraDeTiempoModal
            numero={avisoTiempo.numero} resultado={avisoTiempo.resultado} nombre={avisoTiempo.nombre}
            onCerrar={() => setAvisoTiempo(null)}
          />
        )}
        {aviso && <p className="compe-recepcion-aviso">{aviso}</p>}
        {err && <p className="compe-page__error">{err}</p>}
        <div className="compe-page__grid">
          {bloques.map(b => (
            <BloqueBoton
              key={b.compBlockId}
              bloque={b}
              totalBloques={bloques.length}
              resultado={misResultados[b.compBlockId]}
              onAbrir={() => abrirModalPara(b)}
            />
          ))}
        </div>
        {/* 2/12 (Ramiro, URGENTE, compe 7): olvidos de recepción fuera de la ventana de 2 h —
            solo un socio ve este botón; en cuanto fuerza uno, deja de salir aquí (ya cuenta). */}
        {esSocio && bloques.some(b => misResultados[b.compBlockId]?.fueraDeVentana) && (
          <div className="compe-page__grid" style={{ marginTop: 12 }}>
            <p className="compe-page__muted">Fuera de la ventana de 2 h — solo socios pueden hacer que cuenten igual:</p>
            <ul className="compe-recepcion-lista">
              {bloques.filter(b => misResultados[b.compBlockId]?.fueraDeVentana).map(b => (
                <li key={b.compBlockId}>
                  Bloque {b.numero} — {misResultados[b.compBlockId].top ? 'Top' : 'Bonus'}{' '}
                  <button
                    type="button" className="compe-intentos-link"
                    disabled={forzandoCompBlockId === b.compBlockId}
                    onClick={() => forzarDentroTiempo(b.compBlockId)}
                  >
                    {forzandoCompBlockId === b.compBlockId ? 'Guardando…' : 'Contar igual'}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    )
  }

  return (
    <div>
      {aviso && <p className="compe-recepcion-aviso">{aviso}</p>}
      <label className="compe-grp-field">
        <input
          className="compe-recepcion-input" type="text" value={q} autoFocus
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') buscar() }}
          placeholder="Nombre de quien lo ha hecho…"
        />
      </label>
      <button className="compe-bloque__guardar" disabled={buscando} onClick={() => buscar()}>{buscando ? 'Buscando…' : 'Buscar'}</button>
      {err && <p className="compe-page__error">{err}</p>}

      {resultados !== null && (
        resultados.length === 0 ? (
          <p className="compe-page__muted">Nadie coincide con «{q}».</p>
        ) : (
          <ul className="compe-recepcion-lista">
            {resultados.map((p, i) => (
              <li key={i}>
                <button type="button" className="compe-recepcion-resultado" onClick={() => elegir(p)}>{p.nombreMostrar}</button>
              </li>
            ))}
          </ul>
        )
      )}

      {!mostrarCrear ? (
        <button type="button" className="compe-intentos-link" onClick={() => { setMostrarCrear(true); setCrearNombre(q); setDupesRapido(null) }}>
          No está en la lista — pase de día sin cuenta
        </button>
      ) : (
        <div className="compe-page__grid" style={{ marginTop: 12 }}>
          <label className="compe-grp-field">Nombre
            <input className="compe-recepcion-input" type="text" value={crearNombre} onChange={e => { setCrearNombre(e.target.value); setDupesRapido(null) }} />
          </label>
          <label className="compe-grp-field">Teléfono (opcional)
            <input className="compe-recepcion-input" type="text" value={crearTelefono} onChange={e => setCrearTelefono(e.target.value)} />
          </label>
          <label className="compe-grp-field">Email (opcional)
            <input className="compe-recepcion-input" type="email" value={crearEmail} onChange={e => setCrearEmail(e.target.value)} />
          </label>
          {/* 02/12 URGENTE: "¿Es esta persona?" antes de crear un duplicado — un click apunta
              directo sobre la que ya existe, sin crear nada nuevo. */}
          {dupesRapido && dupesRapido.length > 0 && (
            <div className="compe-page__grid" style={{ gridColumn: '1 / -1' }}>
              <p className="compe-page__muted">Ya hay alguien con un nombre parecido — ¿es esta persona?</p>
              <ul className="compe-recepcion-lista">
                {dupesRapido.map((c, i) => (
                  <li key={i}>
                    <button type="button" className="compe-recepcion-resultado" onClick={() => elegirDupeRapido(c)}>{c.nombre}</button>
                  </li>
                ))}
              </ul>
              <button type="button" className="compe-intentos-link" onClick={() => crearRapido(true)} disabled={creando}>
                No es ninguna — crear de todas formas
              </button>
            </div>
          )}
          {!dupesRapido && (
            <button className="compe-bloque__guardar" disabled={creando} onClick={() => crearRapido()}>{creando ? 'Creando…' : 'Crear y apuntar'}</button>
          )}
        </div>
      )}
    </div>
  )
}

// 23/11 06:51 ("un único diálogo modal" para apuntar): el bloque entero es un botón — tocarlo
// abre ApuntarResultadoModal, nunca hay toggles sueltos de Top/Zona aquí. Muestra el resultado
// ya apuntado (si lo hay) y los puntos que vale.
function BloqueBoton({ bloque, totalBloques, resultado, onAbrir }) {
  const color = colorPorNumeroBloque(bloque.numero, totalBloques)
  const estadoTexto = resultado?.top ? `Top · ${resultado.puntos ?? 0} pts` : resultado?.zona ? `Bonus · ${resultado.puntos ?? 0} pts` : 'Sin apuntar'

  return (
    <button type="button" className={`compe-bloque compe-bloque--boton${resultado ? ' compe-bloque--hecho' : ''}`} onClick={onAbrir}>
      <div className="compe-bloque__numero" style={{ background: color.bg, color: color.text }}>{bloque.numero}</div>
      <div className="compe-bloque__cuerpo">
        <span className={`compe-estado${resultado ? ' compe-estado--validado' : ''}`}>{estadoTexto}</span>
      </div>
    </button>
  )
}
