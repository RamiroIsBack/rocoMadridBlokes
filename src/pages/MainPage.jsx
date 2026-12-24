import { useState, useMemo, useCallback, useEffect } from 'react'
import { useWordPressPosts } from '../hooks/useWordPressPosts'
import { useCompletions } from '../hooks/useCompletions'
import FilterBar from '../components/FilterBar'
import EventCard from '../components/EventCard'
import LoadingSpinner from '../components/LoadingSpinner'
import CelebrationDialog from '../components/CelebrationDialog'
import OnboardingTutorial, { tutorialSeen } from '../components/OnboardingTutorial'
import IdentityPicker from '../components/IdentityPicker'
import ApuntarResultadoModal from '../components/ApuntarResultadoModal'
import FueraDeTiempoModal from '../components/FueraDeTiempoModal'
import EntrarParaCompeModal from '../components/EntrarParaCompeModal'
import { colorPorNumeroBloque } from '../utils/compeColorScale'
import { compararPorDiaYNumero } from '../utils/ordenBlokes'

const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'

const COLECCION_TUTORIAL_KEY = 'blokes_tutorial_seen_coleccion'
const COLECCION_SLIDES = [
  { icon: '🧗', title: '¡Bienvenido a Los blokes!', text: 'Aquí están todos los blokes del rocódromo. Filtra por sala o color y descubre los problemas de cada zona.' },
  { title: 'Marca lo que has hecho', text: 'Toca aquí para marcar este bloke como completado. Así vas construyendo tu progreso.', target: '[data-tutorial="done-btn"]' },
  { title: 'Valora tus favoritos', text: 'Toca la estrella para destacar los blokes que más te hayan gustado.', target: '[data-tutorial="star-btn"]' },
]

const CLUB_URL = import.meta.env.VITE_CLUB_WORDPRESS_URL || 'https://rocomadrid.com/club'

function getAuthHeadersCompe() {
  const nonce = window.blokesSiteData?.clubNonce || window.blokesSiteData?.nonce || ''
  return nonce ? { 'X-WP-Nonce': nonce } : {}
}

// Apunta el resultado de un bloque de compe para quien eligió el picker "¿quién lo ha hecho?"
// (Ramiro, 09/11: en modo tablet, tocar un bloque de la compe tiene que hacer lo mismo que un
// bloke normal — abrir el picker — en vez de llevar a /compe).
// 23/11 06:51/06:52 ("ningún camino puede apuntar un bloque sin decir si es top o bonus"):
// `resultado` ('top' | 'bonus' | 'ninguno' para quitar) es siempre explícito, elegido en
// ApuntarResultadoModal — ya no se asume "top" solo por tocar el bloque. Si el backend
// devuelve 'falta_categoria' (primer resultado de alguien sin categoría y sin sub de Menores
// que la ponga sola), no se ha apuntado nada todavía — el modal pide la categoría y reintenta.
async function apuntarCompeParaIdentidad(compBlockId, identity, resultado, categoria) {
  // 23/11 15:45 punto 2 (cowork): el buscador de "¿Quién eres?" no encontraba a quien se apuntó
  // solo para la compe (sin cuenta, dado de alta en Recepción) — kind: 'rapido' es ese caso.
  // 23/11 15:45 punto 3: con sesión propia (no tablet) no se pasa ningún target — el backend
  // apunta a quien tiene la sesión, igual que ya hace el "Apuntar" de uno mismo en /compe.
  const target = identity.kind === 'ph' ? { targetPlaceholderId: identity.placeholder_id }
    : identity.kind === 'rapido' ? { targetParticipanteRapidoId: identity.participante_rapido_id }
    : identity.kind === 'self' ? {}
    : { targetUserId: identity.user_id }
  // 30/11 20:25 (URGENTE, bug del bloque 17): historial de cada resultado — de dónde viene cada
  // cambio. En Los Blokes es la propia sesión la que marca tablet o móvil, nunca la identidad
  // (identity.kind === 'self' solo pasa en NO-tablet; en tablet siempre viene del picker).
  const origen = window.blokesSiteData?.userRole === 'tablet' ? 'tablet' : 'movil'
  const res = await fetch(`${CLUB_URL}/wp-json/progreso/v1/compe/resultado`, {
    method: 'POST', credentials: 'include',
    headers: { ...getAuthHeadersCompe(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ compBlockId, resultado, origen, ...target, ...(categoria ? { categoria } : {}) }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    const err = new Error(json?.message || `Error ${res.status}`)
    err.code = json?.code
    // 1/12 (Ramiro): para poder distinguir un 401 (sesión caducada a media visita) y pedir
    // entrar en vez de fallar en silencio — ver el catch de intentarGuardar, más abajo.
    err.status = res.status
    throw err
  }
  // 30/11 (Ramiro): avisa al mapa de la cabecera (App.jsx) para que vuelva a pedir sus datos —
  // si no, el nº de tops/bonus de cada bloque se queda desactualizado hasta un F5.
  window.dispatchEvent(new CustomEvent('blokes:compe-resultado-cambiado'))
  return json
}

// Modo compe (NOTAS_PARA_CODE_compe_en_blokes.md, Ramiro 07/11 08:46: "Colección solo con los 16
// bloques de la compe, sin foto") — propia e independiente de la carga normal de blokes/
// completions: si esto falla, Colección sigue funcionando como siempre, solo no sale el aviso.
function useCompeEstado() {
  const [estado, setEstado] = useState(null)
  useEffect(() => {
    // Vista previa del modo compe para un vídeo tutorial (Ramiro 12/11 16:15, NOTAS_PARA_CODE_
    // compe_en_blokes.md): ?previewCompeId=<id de una compe de prueba> en la URL — el backend
    // solo la atiende si quien pide tiene sesión de socio. Cowork, 21/11 18:30: esto no
    // funcionaba todavía con dos fallos iguales a los que ya se arreglaron en
    // CompeDirectoPage.jsx (20/11 09:45 punto 1) pero no aquí — solo leía `?previewCompe=` (sin
    // "Id", nunca el que de verdad se usa) y el fetch no mandaba ni credentials ni el nonce de
    // socio, así que aunque hubiera sesión llegaba como visitante anónimo y el backend no
    // enseñaba la compe de prueba. Mismo arreglo que allí.
    const qs = new URLSearchParams(window.location.search)
    const previewId = qs.get('previewCompeId') || qs.get('previewCompe')
    const previewHeaders = previewId && window.blokesSiteData?.clubNonce ? { 'X-WP-Nonce': window.blokesSiteData.clubNonce } : {}
    const previewFetchOpts = previewId ? { credentials: 'include', headers: previewHeaders } : {}
    const url = `${CLUB_URL}/wp-json/progreso/v1/compe/estado${previewId ? `?previewCompeId=${encodeURIComponent(previewId)}` : ''}`
    fetch(url, previewFetchOpts)
      .then(r => r.ok ? r.json() : null)
      .then(j => setEstado(j?.data || null))
      .catch(() => {})
  }, [])
  return estado
}

// Resalta la subzona en el mapa de la cabecera (App.jsx) al tocar "dónde está" — un evento
// suelto en vez de un estado compartido porque el mapa vive en otro componente (Ramiro, 09/11
// 05:45, punto opcional).
function resaltarSubsala(subzona) {
  if (subzona) window.dispatchEvent(new CustomEvent('blokes:resaltar-subsala', { detail: subzona }))
}

// Cuenta atrás de la ventana de 2 h del usuario, fija encima de las tarjetas (30/11, Ramiro) —
// componente aparte para que el segundero (setInterval de 1 s) no vuelva a renderizar toda la
// rejilla de tarjetas/imágenes cada segundo. `ventana` viene de /compe/mis-resultados (mismo
// helper que la clasificación: primer resultado, top o bonus, mismo día); `pedidaEnMs` es
// Date.now() en el momento en que se pidió, para calcular el paso del tiempo con el reloj del
// propio móvil (nunca con su hora absoluta, que puede estar desajustada) en vez de con el reloj
// del servidor directamente.
function CompeVentanaBanner({ ventana, pedidaEnMs }) {
  const [ahoraMs, setAhoraMs] = useState(() => Date.now())
  const activa = ventana && ventana.finTs != null && pedidaEnMs != null
  useEffect(() => {
    if (!activa) return
    const id = setInterval(() => setAhoraMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [activa, ventana?.finTs, pedidaEnMs])

  if (!ventana) {
    return <p className="compe-ventana-sticky compe-ventana-sticky--espera">Tus 2 h empiezan con tu primer top o bonus.</p>
  }
  if (!activa) return null

  const segundosIniciales = ventana.finTs - ventana.ahoraTs
  const transcurridos = Math.floor((ahoraMs - pedidaEnMs) / 1000)
  const segundos = Math.max(0, segundosIniciales - transcurridos)

  if (segundos <= 0) {
    return (
      <p className="compe-ventana-sticky compe-ventana-sticky--acabada">
        ⏱ Tu tiempo de compe ha terminado — lo que apuntes ahora cuenta para tus estadísticas y ligas, no para la compe 😉
      </p>
    )
  }
  const h = Math.floor(segundos / 3600)
  const m = Math.floor((segundos % 3600) / 60)
  const s = segundos % 60
  const texto = h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
  const nivel = segundos <= 300 ? 'rojo' : segundos <= 600 ? 'ambar' : segundos <= 1200 ? 'medio' : 'normal'
  return (
    <p className={`compe-ventana-sticky compe-ventana-sticky--${nivel}`}>
      ⏱ Te quedan {texto} de compe
    </p>
  )
}

// Colección en modo compe: SOLO los 16 bloques, número y color, nunca la foto (se enseña al
// apagar el modo) — para que nadie sepa cómo son antes de probarlos. En rol "tablet" (Ramiro,
// 09/11: "lo mismo que sin compe") tocar un bloque abre el mismo picker "¿quién lo ha hecho?"
// de Colección en vez de llevar a /compe, y el top se apunta como de la compe.
function ColeccionModoCompe({ estado }) {
  const isTablet = window.blokesSiteData?.userRole === 'tablet'
  const [pickerBloque, setPickerBloque] = useState(null)
  const [celebration, setCelebration] = useState(null)
  // 30/11 (Ramiro): diálogo modal "fuera de tiempo" — { numero, resultado, nombre } | null.
  const [avisoFueraDeTiempo, setAvisoFueraDeTiempo] = useState(null)
  // 1/12 (Ramiro): sin sesión (y nunca en tablet, que siempre tiene su propia sesión), tocar un
  // bloque o sus botones ✓/★ no debe abrir nada que intente guardar — pide entrar primero.
  // string del aviso a mostrar, o null si no hay diálogo abierto.
  const [avisoEntrar, setAvisoEntrar] = useState(null)
  const sinSesion = !isTablet && !window.blokesSiteData?.isLoggedIn
  const loginUrl = window.blokesSiteData?.loginUrl || '/blokes/'
  // { bloque, identity, mostrarCategoria, resultadoElegido } — 23/11 06:51: SIEMPRE se abre
  // tras elegir identidad (antes solo si faltaba categoría; ahora también hace falta decir Top
  // o Bonus, nunca se asume). `mostrarCategoria` solo se pone a true si el backend la pide de
  // verdad (reintenta con el mismo resultadoElegido). `busy` evita doble envío.
  const [pidiendoResultado, setPidiendoResultado] = useState(null)
  const [busy, setBusy] = useState(false)
  // 30/11 (Ramiro, bug): en modo tablet, el profe no podía quitar el resultado de OTRA persona
  // — resultadoActual solo miraba misResultados, que es solo "lo mío" (nunca se pide en
  // tablet). Al elegir a alguien en el picker, se piden sus resultados de esta compe (igual que
  // Recepción en CompePage.jsx) y se guardan aquí, solo para el bloque que se está apuntando
  // ahora mismo — así ApuntarResultadoModal puede enseñar "Ya apuntado" y "Quitar" también para
  // otra persona, no solo para uno mismo.
  const [resultadoIdentidadActual, setResultadoIdentidadActual] = useState(null)
  // 29/11 19:48 (Ramiro): las tarjetas de la compe llevan los mismos botones ✓/★ que un bloke
  // normal. ✓ marcado = ya apuntado (top o bonus) — igual que CompePage.jsx, "mis resultados" de
  // esta compe (no aplica en tablet: ahí no hay "yo", cada toque pregunta quién es primero).
  // ★ valora el bloque — mismo useCompletions/rateBloke que una colección normal; la estrella ya
  // queda puesta en el bloke al pasar a la colección de verdad.
  const { myRatings, ratingCountOverrides, rateBloke } = useCompletions()
  const [misResultados, setMisResultados] = useState({})
  // 30/11 (Ramiro): en modo tablet, dar estrella es un voto del PROFE al bloque (nunca a una
  // persona, nunca "¿quién lo ha hecho?") — repetible, no un sí/no. `votosTabletPorBloque`
  // guarda el total YA CONFIRMADO por el backend tras cada voto/deshacer (nunca un delta propio,
  // para no desincronizarse); `avisoEstrella` es el aviso con "Deshacer" tras cada toque.
  const [votosTabletPorBloque, setVotosTabletPorBloque] = useState({})
  const [avisoEstrella, setAvisoEstrella] = useState(null)
  const votarEstrellaTablet = useCallback(async b => {
    try {
      const res = await fetch(`${CLUB_URL}/wp-json/progreso/v1/compe/estrella-tablet`, {
        method: 'POST', credentials: 'include',
        headers: { ...getAuthHeadersCompe(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ compBlockId: b.compBlockId }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.message || `Error ${res.status}`)
      setVotosTabletPorBloque(prev => ({ ...prev, [b.compBlockId]: json.data.total }))
      setAvisoEstrella({ voteId: json.data.voteId, compBlockId: b.compBlockId, numero: json.data.numero, total: json.data.total })
      setTimeout(() => setAvisoEstrella(cur => (cur?.voteId === json.data.voteId ? null : cur)), 6000)
    } catch (e) { console.error('Voto de estrella (tablet) fallido:', e) }
  }, [])
  const deshacerEstrellaTablet = useCallback(async () => {
    const a = avisoEstrella
    if (!a) return
    setAvisoEstrella(null)
    try {
      const res = await fetch(`${CLUB_URL}/wp-json/progreso/v1/compe/estrella-tablet/${a.voteId}`, {
        method: 'DELETE', credentials: 'include', headers: getAuthHeadersCompe(),
      })
      const json = await res.json().catch(() => null)
      if (res.ok) setVotosTabletPorBloque(prev => ({ ...prev, [a.compBlockId]: json.data.total }))
    } catch (e) { console.error('Deshacer voto de estrella fallido:', e) }
  }, [avisoEstrella])
  // 30/11 (Ramiro): cuenta atrás de la ventana de 2 h de ESTE usuario (nunca en tablet, ahí no
  // hay "yo") — se pide junto con "mis resultados" (mismo endpoint, ya la calculaba para el
  // aviso de Compe) y se vuelve a pedir al abrir la app y después de apuntar, para que el
  // contador del móvil no se desincronice del servidor.
  const [ventana, setVentana] = useState(null)
  const [ventanaPedidaEn, setVentanaPedidaEn] = useState(null)
  const cargarMisResultados = useCallback(() => {
    if (isTablet || !window.blokesSiteData?.isLoggedIn || !estado?.competitionId) return
    fetch(`${CLUB_URL}/wp-json/progreso/v1/compe/mis-resultados?competitionId=${estado.competitionId}`, {
      credentials: 'include', headers: getAuthHeadersCompe(),
    })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        setMisResultados(j?.data || {})
        setVentana(j?.ventana || null)
        setVentanaPedidaEn(Date.now())
      })
      .catch(() => {})
  }, [isTablet, estado?.competitionId])
  useEffect(() => { cargarMisResultados() }, [cargarMisResultados])

  const tocar = useCallback((e, b) => {
    e.preventDefault()
    if (isTablet) { setPickerBloque(b); return }
    // 1/12 (Ramiro, bug): sin sesión esto abría igual el diálogo Top/Bonus, como si se pudiera
    // guardar — el backend lo habría rechazado (401) pero en silencio. Ahora pide entrar primero.
    if (sinSesion) { setAvisoEntrar('Para apuntar tus tops y bonus de la compe, entra con tu cuenta.'); return }
    // 23/11 15:45 punto 3 (Ramiro): con sesión propia el enlace navegaba a /blokes/compe sin
    // preguntar nada (y con ?previewCompeId se perdía la compe de prueba al navegar de verdad) —
    // ahora abre el mismo diálogo Top/Bonus directamente para uno mismo, sin pasar por el picker
    // (ya se sabe quién es: la propia sesión).
    setPidiendoResultado({
      bloque: b,
      identity: { kind: 'self', name: window.blokesSiteData?.userName || 'ti' },
      mostrarCategoria: false, resultadoElegido: null,
    })
  }, [isTablet, sinSesion])

  const completarParaIdentidad = useCallback((identity) => {
    const bloque = pickerBloque
    setPickerBloque(null)
    if (!bloque) return
    setPidiendoResultado({ bloque, identity, mostrarCategoria: false, resultadoElegido: null })
    setResultadoIdentidadActual(null)
    // Mismo endpoint que usa Recepción (CompePage.jsx) para saber si esta persona ya tiene
    // resultado en este bloque — necesita blokes_can_supervise() en el backend, que ya tiene
    // cualquier cuenta con rol "tablet" o profe/supervisor.
    const param = identity.kind === 'rapido' ? `subjectParticipanteRapidoId=${identity.participante_rapido_id}`
      : identity.kind === 'ph' ? `subjectPlaceholderId=${identity.placeholder_id}`
      : `subjectUserId=${identity.user_id}`
    fetch(`${CLUB_URL}/wp-json/progreso/v1/compe/mis-resultados?competitionId=${estado.competitionId}&${param}`, {
      credentials: 'include', headers: getAuthHeadersCompe(),
    })
      .then(r => r.ok ? r.json() : null)
      .then(j => setResultadoIdentidadActual(j?.data?.[bloque.compBlockId] || null))
      .catch(() => {})
  }, [pickerBloque, estado.competitionId])

  const intentarGuardar = useCallback(async (resultado, categoria) => {
    const p = pidiendoResultado
    if (!p) return
    setBusy(true)
    try {
      const r = await apuntarCompeParaIdentidad(p.bloque.compBlockId, p.identity, resultado, categoria)
      // Sin tablet, tocar() siempre apunta a "uno mismo" (nunca pasa por el picker) — así que
      // esto es siempre "mi" resultado, seguro de reflejar en el botón ✓ de la tarjeta.
      if (p.identity.kind === 'self') {
        setMisResultados(prev => ({ ...prev, [p.bloque.compBlockId]: { top: resultado === 'top', zona: true } }))
        // 30/11 (Ramiro): resincroniza la cuenta atrás de la ventana con el servidor al apuntar
        // (puede ser el primer resultado, que la abre, o acercarla/cerrarla).
        cargarMisResultados()
      }
      setPidiendoResultado(null)
      setResultadoIdentidadActual(null)
      // 30/11 20:25 (Ramiro, punto 3): confirmación bien visible y con el mismo formato en los 3
      // sitios donde se puede apuntar.
      setCelebration({
        nombre: p.identity.name, numero: p.bloque.numero, puntos: r?.data?.puntos ?? 0, resultado,
      })
      // 30/11 (Ramiro, tras probarlo): el aviso de "fuera de tiempo" tiene que ser un diálogo
      // modal que solo se cierre a mano (un texto suelto en la página no se notaba) — vale igual
      // para uno mismo y para quien apunte un profe/recepción en modo tablet (ahí con el nombre
      // de la persona en el título). 20:25, punto 4: SOLO para un resultado NUEVO — corregir o
      // quitar uno que ya existía nunca enseña este aviso, aunque la ventana esté cerrada
      // (r.data.eraNuevo es del servidor, más fiable que fijarse en el estado de antes de guardar).
      if (r?.data?.fueraDeVentana && r?.data?.eraNuevo) {
        setAvisoFueraDeTiempo({
          numero: p.bloque.numero, resultado,
          nombre: p.identity.kind === 'self' ? null : p.identity.name,
        })
      }
    } catch (e) {
      if (e.code === 'falta_categoria') setPidiendoResultado({ ...p, mostrarCategoria: true, resultadoElegido: resultado })
      // 1/12 (Ramiro): por si la sesión caducó justo a media visita — nunca fallar en silencio,
      // el mismo aviso de "entra con tu cuenta" en vez del diálogo Top/Bonus a medias.
      else if (e.status === 401) { setPidiendoResultado(null); setAvisoEntrar('Para apuntar tus tops y bonus de la compe, entra con tu cuenta.') }
      else console.error('Tablet compe completion failed:', e)
    } finally {
      setBusy(false)
    }
  }, [pidiendoResultado, cargarMisResultados])

  const elegirResultado = useCallback(resultado => intentarGuardar(resultado, null), [intentarGuardar])
  const elegirCategoria = useCallback(categoria => intentarGuardar(pidiendoResultado?.resultadoElegido, categoria), [intentarGuardar, pidiendoResultado])

  const quitarResultado = useCallback(async () => {
    const p = pidiendoResultado
    if (!p) return
    setBusy(true)
    try {
      await apuntarCompeParaIdentidad(p.bloque.compBlockId, p.identity, 'ninguno')
      if (p.identity.kind === 'self') {
        setMisResultados(prev => { const next = { ...prev }; delete next[p.bloque.compBlockId]; return next })
        cargarMisResultados()
      }
    } catch (e) { console.error(e) }
    finally { setBusy(false); setPidiendoResultado(null); setResultadoIdentidadActual(null) }
  }, [pidiendoResultado, cargarMisResultados])

  // 22/11 13:50: la X pide confirmación aparte (dentro de ApuntarResultadoModal) — pulsar fuera,
  // en cambio, no hace nada (el overlay no tiene onClick), para que no se pueda saltar sin querer.
  const cerrarSinApuntar = useCallback(() => { setPidiendoResultado(null); setResultadoIdentidadActual(null) }, [])

  return (
    <main className="app-main">
      <div style={{
        background: '#111827', color: '#fff', textAlign: 'center', fontSize: '0.9rem',
        padding: '10px 12px', borderRadius: 10, marginBottom: 16,
      }}>
        🧗 <strong>Modo compe activo — {estado.nombre}</strong><br />
        Norma de honor: apunta tus tops y bonus aquí mismo o en{' '}
        <a href="/blokes/compe" style={{ color: '#fbbf24', fontWeight: 600 }}>Compe</a>, que un
        compañero o profe te haya visto hacerlos.
      </div>
      {!isTablet && window.blokesSiteData?.isLoggedIn && (
        <CompeVentanaBanner ventana={ventana} pedidaEnMs={ventanaPedidaEn} />
      )}
      {pickerBloque && (
        <IdentityPicker
          title={`¿Quién ha hecho el bloque ${pickerBloque.numero}?`}
          competitionId={estado.competitionId}
          onPick={completarParaIdentidad}
          onClose={() => setPickerBloque(null)}
        />
      )}
      {celebration && (
        <div style={{
          background: '#dcfce7', color: '#166534', textAlign: 'center', fontWeight: 700,
          padding: '10px 12px', borderRadius: 10, marginBottom: 16,
        }}>
          ✓ Apuntado: {celebration.resultado === 'top' ? 'TOP' : 'BONUS'} en el bloque {celebration.numero} para {celebration.nombre} · +{celebration.puntos} pts{' '}
          <button type="button" onClick={() => setCelebration(null)} style={{ marginLeft: 8, background: 'none', border: 'none', color: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}>Vale</button>
        </div>
      )}
      {avisoFueraDeTiempo && (
        <FueraDeTiempoModal
          numero={avisoFueraDeTiempo.numero} resultado={avisoFueraDeTiempo.resultado}
          nombre={avisoFueraDeTiempo.nombre}
          onCerrar={() => setAvisoFueraDeTiempo(null)}
        />
      )}
      {avisoEntrar && (
        <EntrarParaCompeModal texto={avisoEntrar} loginUrl={loginUrl} onCerrar={() => setAvisoEntrar(null)} />
      )}
      {avisoEstrella && (
        <div style={{
          background: '#fef9c3', color: '#854d0e', textAlign: 'center', fontWeight: 700,
          padding: '10px 12px', borderRadius: 10, marginBottom: 16,
        }}>
          ⭐ +1 al bloque {avisoEstrella.numero} (ya lleva {avisoEstrella.total}){' '}
          <button type="button" onClick={deshacerEstrellaTablet} style={{ marginLeft: 8, background: 'none', border: 'none', color: 'inherit', textDecoration: 'underline', cursor: 'pointer', fontWeight: 700 }}>Deshacer</button>
        </div>
      )}
      {pidiendoResultado && (
        <ApuntarResultadoModal
          numero={pidiendoResultado.bloque.numero}
          nombre={pidiendoResultado.identity.name}
          mostrarCategoria={pidiendoResultado.mostrarCategoria}
          resultadoActual={(() => {
            const r = pidiendoResultado.identity.kind === 'self'
              ? misResultados[pidiendoResultado.bloque.compBlockId]
              : resultadoIdentidadActual
            return r?.top ? 'top' : r?.zona ? 'bonus' : null
          })()}
          onElegirResultado={elegirResultado}
          onElegirCategoria={elegirCategoria}
          onQuitar={quitarResultado}
          onCerrar={cerrarSinApuntar}
          busy={busy}
          starActive={!isTablet && !!(pidiendoResultado.bloque.blokePostId && myRatings[String(pidiendoResultado.bloque.blokePostId)])}
          onToggleStar={!isTablet && pidiendoResultado.bloque.blokePostId ? () => rateBloke(pidiendoResultado.bloque.blokePostId, 'star_1') : undefined}
          starCount={votosTabletPorBloque[pidiendoResultado.bloque.compBlockId] ?? pidiendoResultado.bloque.starCount ?? 0}
          modoTabletEstrellas={isTablet}
          onVotoTablet={isTablet ? () => votarEstrellaTablet(pidiendoResultado.bloque) : undefined}
        />
      )}
      <div className="cards-grid compe-cards-grid">
        {(estado.bloques || []).map(b => {
          // Nunca dar por hecho que son 16 — Ramiro, 11/11 05:01: tiene que poder añadir
          // bloques (17, 18...) sin que la escala de color se quede corta.
          const color = colorPorNumeroBloque(b.numero, estado.bloques.length)
          const miResultado = misResultados[b.compBlockId]
          const topActivo = !!miResultado?.top
          const bonusActivo = !!miResultado && !miResultado.top
          const starActivo = !isTablet && !!(b.blokePostId && myRatings[String(b.blokePostId)])
          // 29/11 (Ramiro): mismo contador que un bloke normal, bajo la estrella — suma las
          // valoraciones de TODOS en este bloque (b.starCount, del backend, que ya suma votos de
          // tablet + valoraciones de cada usuario) con el ajuste al momento tras votar
          // (ratingCountOverrides en modo normal, votosTabletPorBloque en modo tablet).
          const starCount = isTablet
            ? (votosTabletPorBloque[b.compBlockId] ?? b.starCount ?? 0)
            : (ratingCountOverrides[b.blokePostId]?.star_1 ?? b.starCount ?? 0)
          return (
            <a
              key={b.compBlockId}
              href="/blokes/compe"
              onClick={e => tocar(e, b)}
              className="compe-card"
              style={{ background: color.bg, color: color.text, textDecoration: 'none' }}
            >
              <span className="compe-card__numero">{b.numero}</span>
              <span
                className="compe-card__zona"
                onClick={e => { e.stopPropagation(); e.preventDefault(); resaltarSubsala(b.subzona) }}
              >
                {b.sala ? `${b.sala} · zona ${b.subzona}` : 'Zona por confirmar'}
              </span>
              {/* 29/11 19:48 (Ramiro): mismos botones ✓/★ que una tarjeta de bloke normal, en el
                  mismo sitio y aspecto — ✓ abre el mismo diálogo que tocar la tarjeta (marcado si
                  ya hay top/bonus apuntado); ★ valora. 30/11: en tablet, ★ SUMA un voto del profe
                  al bloque cada toque (nunca un sí/no, nunca pide "¿quién lo ha hecho?" — la
                  estrella es del bloque, no de una persona). */}
              <div className="compe-card__acciones" onClick={e => e.stopPropagation()}>
                <button
                  type="button"
                  className={`event-card__rating-btn event-card__rating-btn--star${starActivo ? ' event-card__rating-btn--active' : ''}`}
                  onClick={e => {
                    e.preventDefault()
                    if (isTablet) votarEstrellaTablet(b)
                    // 1/12 (Ramiro): sin sesión, pide entrar — igual que al tocar el bloque.
                    else if (sinSesion) setAvisoEntrar('Para valorar bloques de la compe, entra con tu cuenta.')
                    else if (!starActivo && b.blokePostId) rateBloke(b.blokePostId, 'star_1', { star_1: starCount })
                  }}
                  title={isTablet ? 'Dar una estrella a este bloque' : '¡Blokazo!'}
                  aria-label={isTablet ? 'Dar una estrella a este bloque' : '¡Blokazo!'}
                >
                  <span className={`event-card__rating-emoji${!starActivo ? ' event-card__rating-emoji--inactive' : ''}`}>⭐</span>
                  {starCount > 0 && (
                    <span className="event-card__rating-count event-card__rating-count--star">
                      {starCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className={`event-card__done-btn${(topActivo || bonusActivo) ? ' event-card__done-btn--active' : ''}`}
                  onClick={e => tocar(e, b)}
                  title={topActivo ? 'Top apuntado' : bonusActivo ? 'Bonus apuntado' : 'Apunta tu Top o Bonus'}
                  aria-label={topActivo ? 'Top apuntado' : bonusActivo ? 'Bonus apuntado' : 'Apunta tu Top o Bonus'}
                >
                  ✓
                </button>
              </div>
            </a>
          )
        })}
      </div>
    </main>
  )
}

function MainPage() {
  const compeEstado = useCompeEstado()
  const { cards, loading, error } = useWordPressPosts()
  const { isLoggedIn, loginUrl, completedByMe, countOverrides, toggleCompletion, myRatings, ratingCountOverrides, rateBloke, firstAscentIds } = useCompletions()
  const [activeSala, setActiveSala] = useState('TODOS')
  const [activeColor, setActiveColor] = useState('TODOS')
  const [sortMode, setSortMode] = useState('newest')
  const [celebration, setCelebration] = useState(null)
  const [showTutorial, setShowTutorial] = useState(() => !tutorialSeen(COLECCION_TUTORIAL_KEY))
  const isTablet = window.blokesSiteData?.userRole === 'tablet'
  const [pickerCard, setPickerCard] = useState(null)

  const handleToggleDone = useCallback(async (card) => {
    // The tablet has no "me" of its own — every tap attributes the top to
    // whoever picks themselves, instead of toggling the tablet account's
    // own (meaningless) completion state.
    if (isTablet) { setPickerCard(card); return }
    const currentCount = countOverrides[card.postId] ?? card.completionCount ?? 0
    const result = await toggleCompletion(card.postId, currentCount)
    if (result?.completed) {
      setCelebration({ title: card.title, count: result.count, firstAscent: result.first_ascent === true, league: result.league || null })
    }
  }, [toggleCompletion, countOverrides, isTablet])

  const completeForIdentity = useCallback(async (identity) => {
    const card = pickerCard
    setPickerCard(null)
    if (!card) return
    try {
      const nonce = window.blokesSiteData?.nonce
      const body = identity.kind === 'ph' ? { target_placeholder_id: identity.placeholder_id } : { target_user_id: identity.user_id }
      const res = await fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/completions/${card.postId}/toggle`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (res.ok && data.completed) {
        setCelebration({ title: `${card.title} — ${identity.name}`, count: data.count, firstAscent: data.first_ascent === true, league: data.league || null })
      }
    } catch (e) {
      console.error('Tablet completion failed:', e)
    }
  }, [pickerCard])

  const newCardIds = useMemo(() => {
    const sorted = [...cards].sort(compararPorDiaYNumero)
    return new Set(sorted.slice(0, 10).map(c => c.id))
  }, [cards])

  const filteredCards = useMemo(() => {
    return cards
      .filter((card) => {
        if (activeSala !== 'TODOS' && card.sala !== activeSala) return false
        if (activeColor !== 'TODOS' && card.color !== activeColor) return false
        return true
      })
      .sort((a, b) => {
        if (sortMode === 'stars') {
          const diff = (b.totalInteractions || 0) - (a.totalInteractions || 0)
          return diff !== 0 ? diff : compararPorDiaYNumero(a, b)
        }
        if (sortMode === 'tops') {
          const diff = (b.completionCount || 0) - (a.completionCount || 0)
          return diff !== 0 ? diff : compararPorDiaYNumero(a, b)
        }
        return compararPorDiaYNumero(a, b)
      })
  }, [cards, activeSala, activeColor, sortMode])

  if (compeEstado?.activo) {
    return (
      <div className="app">
        <ColeccionModoCompe estado={compeEstado} />
      </div>
    )
  }

  return (
    <div className="app">
      {/* 22/12 (Ramiro, CLS 0,204 — PageSpeed: "se inserta después del primer pintado y empuja
          el contenido"): antes esperaba a !loading && filteredCards.length>0 (la llamada
          async a WordPress), así que aparecía tarde, en un segundo pintado. El overlay ya es
          position:fixed (no debería desplazar nada), pero que decidir si se muestra dependiera
          de esa llamada async era justo lo que pedía evitar el informe — ahora se muestra
          desde el primer render si toca (showTutorial ya se calcula de forma síncrona con
          tutorialSeen/localStorage). La primera diapositiva no apunta a ningún elemento real,
          así que no pasa nada si las tarjetas aún no han cargado debajo. */}
      {showTutorial && (
        <OnboardingTutorial
          storageKey={COLECCION_TUTORIAL_KEY}
          slides={COLECCION_SLIDES}
          onClose={() => setShowTutorial(false)}
        />
      )}
      {pickerCard && (
        <IdentityPicker
          title={`¿Quién completó "${pickerCard.title}"?`}
          onPick={completeForIdentity}
          onClose={() => setPickerCard(null)}
        />
      )}
      {celebration && (
        <CelebrationDialog
          title={celebration.title}
          count={celebration.count}
          firstAscent={celebration.firstAscent}
          league={celebration.league}
          onClose={() => setCelebration(null)}
        />
      )}
      <main className="app-main">
        {/* 22/11: de más fácil a más difícil */}
        <div className="dificultad" aria-label="Dificultad de los colores, de más fácil a más difícil">
          {/* Una sola línea: barra que pasa por los colores (verde → azul → amarillo → rojo → negro) */}
          <span className="dificultad__extremo">Fácil</span>
          <span className="dificultad__barra" title="Verde · Azul · Amarillo · Rojo · Negro">
            {['green', 'blue', 'yellow', 'red', 'black'].map(c => <span key={c} className={`dificultad__punto dificultad__punto--${c}`} />)}
          </span>
          <span className="dificultad__extremo">Difícil</span>
        </div>
        <FilterBar
          activeSala={activeSala}
          onSalaChange={setActiveSala}
          activeColor={activeColor}
          onColorChange={setActiveColor}
          sortMode={sortMode}
          onSortMode={setSortMode}
        />

        {/* 23/12 (Ramiro, CLS 0,204 persiste tras 8368e0f — PageSpeed sigue marcando <main>):
            el tutorial ya aparece desde el primer render y de forma superpuesta (position:fixed,
            sin hueco propio), así que no puede ser lo que mueve <main> — lo que de verdad lo
            hace crecer es el cambio de un spinner pequeño (unos 100px) a la cuadrícula real de
            tarjetas en cuanto llega la respuesta async (es justo lo que tarda en pasar: el
            tutorial sigue a la vista en ese instante porque dura varios segundos, de ahí que en
            la captura de PageSpeed parezca el culpable). Con un hueco reservado del tamaño
            aproximado de la cuadrícula, el cambio ya no se nota como salto. */}
        {loading && <div className="coleccion-loading"><LoadingSpinner /></div>}

        {error && (
          <div className="error-message" role="alert">
            <p>{error}</p>
          </div>
        )}

        {!loading && !error && filteredCards.length === 0 && (
          <div className="empty-state">
            <p>{cards.length === 0 ? 'No hay blokes publicados ahora mismo.' : 'No hay problemas en esta categoría todavía.'}</p>
          </div>
        )}

        {!loading && !error && filteredCards.length > 0 && (
          <div className="cards-grid">
            {filteredCards.map((card, index) => (
              <EventCard
                key={card.id}
                card={card}
                isNew={newCardIds.has(card.id)}
                isDone={completedByMe.has(card.postId)}
                isMyFirstAscent={firstAscentIds.has(card.postId)}
                completionCount={countOverrides[card.postId] ?? card.completionCount ?? 0}
                onToggleDone={() => handleToggleDone(card)}
                isLoggedIn={isLoggedIn}
                loginUrl={loginUrl}
                myRating={myRatings[String(card.postId)] || null}
                ratingCounts={ratingCountOverrides[card.postId] ?? card.interactions}
                onRate={(type) => rateBloke(card.postId, type, ratingCountOverrides[card.postId] ?? card.interactions)}
                tutorialTarget={index === 0}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

export default MainPage
