import { useState, useMemo, useEffect, useRef, useCallback, Suspense, lazy } from 'react'
import { BrowserRouter, Routes, Route, Link, NavLink, Navigate, useLocation } from 'react-router-dom'
import MainPage from './pages/MainPage'
// 22/12 (Ramiro, velocidad — PageSpeed móvil /blokes/ 61, "~835 KB de JS sin usar"): un
// escalador que solo mira la lista/mapa no necesita descargar Tareas/setter, Supervisión,
// Compe, Superadmin, etc. Solo MainPage ("/") se carga por adelantado; el resto se parte en
// su propio trozo de JS y se descarga la primera vez que se visita esa ruta.
const BlokeManagerPage = lazy(() => import('./admin/BlokeManagerPage'))
const StatsPage = lazy(() => import('./pages/StatsPage'))
const TareasIndexPage = lazy(() => import('./pages/TareasIndexPage'))
const OrganizacionPage = lazy(() => import('./pages/OrganizacionPage'))
const UserStatsPage = lazy(() => import('./pages/UserStatsPage'))
const ProgresoPage = lazy(() => import('./pages/ProgresoPage'))
const ProgresoIndexPage = lazy(() => import('./pages/ProgresoIndexPage'))
const MiClaseTab = lazy(() => import('./pages/MiClaseTab'))
const EntrenamientosPage = lazy(() => import('./pages/EntrenamientosPage'))
const SuperAdminPage = lazy(() => import('./pages/SuperAdminPage'))
const SupervisionPage = lazy(() => import('./pages/SupervisionPage'))
const FichajePage = lazy(() => import('./pages/FichajePage'))
const TimeOffPage = lazy(() => import('./pages/TimeOffPage'))
const LeaguesPage = lazy(() => import('./pages/LeaguesPage'))
const EventosPage = lazy(() => import('./pages/EventosPage'))
const CompePage = lazy(() => import('./pages/CompePage'))
const CompeDirectoPage = lazy(() => import('./pages/CompeDirectoPage'))
const InstalarPage = lazy(() => import('./pages/InstalarPage'))
const DiarioPage = lazy(() => import('./pages/DiarioPage'))
import { setVerComo, clearVerComo } from './utils/verComo'
import { useCompletions } from './hooks/useCompletions'
import { getTema, setTema } from './utils/theme'
import ProfileSetupModal from './components/ProfileSetupModal'
import UserAvatar from './components/UserAvatar'
import { useProfile } from './hooks/useProfile'
import { useWordPressPosts } from './hooks/useWordPressPosts'
import { useEventsAccess } from './hooks/useEvents'
import { useDiarioAccess, useDiarioItems, diarioPendientes } from './hooks/useDiario'
import logotipo from './assets/brand/logotipo-4-tintas-iso-negro.png'
import logotipoOscuro from './assets/brand/logotipo-4-tintas-iso-negro-oscuro.png'
import isotipo from './assets/brand/isotipo-negro-2-tintas.png'
import InicioSocio, { useSeccionNav, abrirInicio } from './components/InicioSocio'
import mapaEquipacion from './assets/mapa-equipacion.jpg'
import './App.css'

// Imagen corporativa: enlaces de la cabecera
const CLASES_URL = 'https://rocomadrid.com/club/actividades-para-socios/'
const TECNIFICACION_URL = 'https://rocomadrid.com/club/tecnificacion/'
const CLUB_URL = import.meta.env.VITE_CLUB_WORDPRESS_URL || 'https://rocomadrid.com/club'

const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'

const PRODUCT_NAMES = { 'Classes': 'Clases', 'Single Days': 'Días sueltos' }

// 21/12 (Ramiro): % calculados sobre el dibujo real (1704×608 — salas-rocomadrid-estilo-retro.png),
// no a ojo. Con .app-header__salas-plano (App.css) ya arreglado para que su caja tenga siempre
// esta misma proporción, estos % quedan siempre sobre el plano de verdad, da igual el ancho.
const SUBSALA_POSITIONS = {
  '1': { top: '5%',   left: '50%',  transform: 'translateX(-50%)' },
  '2': { top: '5%',   left: '18%',  transform: 'translateX(-50%)' },
  '3': { top: '49%',  left: '21.5%', transform: 'translateX(-50%)' },
  '4': { top: '49%',  left: '50.5%',  transform: 'translateX(-50%)' },
  // P5 (21/12, 3er ajuste — medido en píxeles de verdad sobre el PNG, no a ojo: el "mástil"
  // azul de la L va de 63% a 66,4% de ancho y de 59,3% a ~90% de alto; el "pie" ancho llega
  // hasta 54,7%. La barra de puntos que separa de la Cueva está en 67,8%, bastante más a la
  // derecha de lo que se pensaba (no pegada al panel). Centrado en el mástil (64,5%) y bajado
  // a 64% de alto: así queda clara la separación de P4 (que termina en 51%) y no hace falta
  // "pegarse" a ninguna barra que en realidad no está ahí al lado.
  '5': { top: '64%', left: '64.5%', transform: 'translateX(-50%)' },
  // P6: antes "bottom: 5%" la dejaba pisando el panel (que ya ocupa hasta el 97% de alto) —
  // ahora sube justo encima de su borde superior (81%).
  '6': { top: '74%',  left: '40.6%', transform: 'translateX(-50%)' },
  '7': { bottom: '5%', left: '18%', transform: 'translateX(-50%)' },
  // P8 (21/12, 3er ajuste — la "i" seguía cayendo en la costura): el panel de arriba de la
  // Cueva mide solo 27,1%-48,5% de alto (21 puntos), y una burbuja de 20px ya son 8-10% de
  // ese alto en la caja real (200-240px) — la fila con más de 3 colores además envuelve a una
  // 2ª línea (.map-bubble-group tiene max-width: 78px) y esa 2ª línea sí caía en la costura.
  // Arreglo real: más ancho para el grupo de la Cueva (el panel es ancho de sobra, 78,6%-99,9%)
  // para que quepan en una sola fila — ver .map-bubble-group--8 en App.css — y centrado más
  // arriba (32% de alto, 89% de ancho) para dejar margen hacia abajo antes de la costura.
  '8': { top: '32%', left: '89%', transform: 'translateX(-50%)' },
}

const KNOWN_ROUTES = ['/progreso', '/tareas', '/setter', '/stats', '/entrenamientos', '/fichaje', '/time-off', '/superadmin', '/supervision', '/mis-blokes', '/ligas', '/playground', '/eventos', '/calendario', '/compe', '/instalar', '/cherifs', '/diario']

function detectBasename() {
  const injected = window.blokesSiteData?.appBasename
  const path = window.location.pathname
  // Use injected value only if it's an exact prefix (avoid /blokes matching /blokes-dev)
  if (injected && (path === injected || path.startsWith(injected + '/'))) return injected
  // Auto-detect from known sub-routes
  for (const route of KNOWN_ROUTES) {
    const idx = path.indexOf(route)
    if (idx > 0) return path.slice(0, idx)
  }
  // Fallback: first path segment or env variable
  const m = path.match(/^(\/[^/]+)/)
  return m ? m[1] : (import.meta.env.VITE_ROUTER_BASENAME || '/blokes')
}

// Verde/azul/rojo oscurecidos para que el número en blanco tenga contraste real (antes
// #22c55e/#3b82f6/#ef4444 daban 2,28/3,68/3,76:1 — NOTAS_PARA_CODE_contraste.md).
const COLOR_BUBBLE = {
  green:  { bg: '#15803d', text: '#fff' },
  blue:   { bg: '#2563eb', text: '#fff' },
  yellow: { bg: '#eab308', text: '#1a1a1a' },
  red:    { bg: '#dc2626', text: '#fff' },
  black:  { bg: '#1f2937', text: '#fff' },
  blanco: { bg: '#e5e7eb', text: '#1f2937' },
  // 21/12 (Ramiro, "las intros salen como un verde más"): misma familia de color que un verde
  // normal (intro siempre es grado fácil), pero con su propia clave para poder distinguirla con
  // un borde en el mapa de la cabecera — ver .map-bubble--intro en App.css.
  intro:  { bg: '#15803d', text: '#fff' },
}

function buildLoginUrl(sd) {
  if (sd.loginUrl) return sd.loginUrl
  const base = window.location.origin + detectBasename()
  return window.location.origin + '/wp-login.php?redirect_to=' + encodeURIComponent(base + '/')
}

export default function App() {
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [navFloating, setNavFloating] = useState(false)
  const [navVisible, setNavVisible] = useState(false)
  const lastScrollY = useRef(0)
  const sd = window.blokesSiteData || {}
  const canEvents = useEventsAccess()
  const canDiario   = useDiarioAccess()
  // Avisos del Diario (numerito en el menú): recordatorios de hoy y, a socio/gestión, lo nuevo por revisar
  const diarioData  = useDiarioItems(canDiario).data
  const diarioAvisos = diarioPendientes(diarioData, new Date().toLocaleDateString('sv-SE'))

  // Profile modal state
  const { profileComplete, verified, fetching: profileFetching, nickname, avatarType, avatarData, saveProfile, checkNickname, uploadPhoto, optinWhatsapp, saveOptinWhatsapp } = useProfile()
  const [profileModalOpen,    setProfileModalOpen]    = useState(false)
  const [profileModalBlock,   setProfileModalBlock]   = useState(false)
  const [profileModalMsg,     setProfileModalMsg]     = useState('')
  const [profileModalOnSaved, setProfileModalOnSaved] = useState(null)

  // Open dismissible modal once the API verification resolves as incomplete.
  // `verified` flips to true only after /profile/me responds, so we never
  // flash the modal for users who already have a profile but had stale state.
  useEffect(() => {
    if (verified && sd.isLoggedIn && !profileComplete) {
      setProfileModalOpen(true)
      setProfileModalBlock(false)
      setProfileModalMsg('')
    }
  }, [verified]) // eslint-disable-line react-hooks/exhaustive-deps

  // Expose globally so useCompletions / any component can trigger it
  const openProfileModal = useCallback(({ blocking = false, message = '', onSaved = null } = {}) => {
    setProfileModalBlock(blocking)
    setProfileModalMsg(message || '')
    setProfileModalOnSaved(() => onSaved)
    setProfileModalOpen(true)
  }, [])

  useEffect(() => {
    window.blokesOpenProfileModal = openProfileModal
    return () => { window.blokesOpenProfileModal = null }
  }, [openProfileModal])

  const handleProfileSaved = useCallback(() => {
    setProfileModalOpen(false)
    profileModalOnSaved?.()
    setProfileModalOnSaved(null)
  }, [profileModalOnSaved])

  useEffect(() => {
    const THRESHOLD = 180
    const MIN_DELTA = 10 // ignore mobile overscroll/rubber-band jitter
    const onScroll = () => {
      const y = Math.max(0, window.scrollY) // iOS reports negative y during bounce
      const delta = y - lastScrollY.current
      const atBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 2
      if (y > THRESHOLD) {
        setNavFloating(true)
        if (atBottom) {
          // Bouncing at the very bottom can report a tiny upward delta;
          // showing the fixed nav here is what causes the scroll position
          // to visibly jump back up, so never trigger it from this edge.
        } else if (delta <= -MIN_DELTA) {
          setNavVisible(true)
        } else if (delta >= MIN_DELTA) {
          setNavVisible(false)
        }
      } else {
        setNavFloating(false)
        setNavVisible(false)
      }
      lastScrollY.current = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  const { cards } = useWordPressPosts()

  const subsalaStats = useMemo(() => {
    const acc = {}
    cards.forEach(card => {
      const sub = String(card.subsala || '').trim()
      if (!sub) return
      if (!acc[sub]) acc[sub] = {}
      // 21/12: una intro cuenta aparte de un verde normal (misma familia de color, ver
      // COLOR_BUBBLE.intro), para que su burbuja en el mapa lleve el borde distinto.
      const color = card.tipo === 'intro' ? 'intro' : (card.color || 'green')
      acc[sub][color] = (acc[sub][color] || 0) + 1
    })
    return acc
  }, [cards])

  // Pegatinas en el plano (22/11): los bloques que he completado, con su color, en su subzona
  const { completedByMe } = useCompletions()
  const hechosPorSubsala = useMemo(() => {
    const acc = {}
    if (!sd.isLoggedIn) return acc
    cards.forEach(card => {
      if (!completedByMe.has(Number(card.postId))) return
      const sub = String(card.subsala || '').trim()
      if (!sub) return
      ;(acc[sub] = acc[sub] || []).push(card.color || 'green')
    })
    return acc
  }, [cards, completedByMe, sd.isLoggedIn])

  // "Dónde está cada bloque" en Colección modo compe (Ramiro, 09/11 05:45, punto opcional):
  // al tocar la zona de una tarjeta, resalta esa subzona aquí en el mapa de la cabecera — un
  // evento suelto porque MainPage.jsx (quien lo dispara) y este mapa viven en componentes
  // distintos.
  const [subsalaResaltada, setSubsalaResaltada] = useState(null)
  useEffect(() => {
    const onResaltar = e => {
      setSubsalaResaltada(String(e.detail))
      setTimeout(() => setSubsalaResaltada(null), 3000)
    }
    window.addEventListener('blokes:resaltar-subsala', onResaltar)
    return () => window.removeEventListener('blokes:resaltar-subsala', onResaltar)
  }, [])

  // Mapa de la pared durante la compe activa (Ramiro, 29/11, punto 6): con modo compe los
  // bloques son borrador y no cuentan en el mapa de salas de siempre (sale vacío) — mientras
  // hay compe, el mapa de la cabecera pasa a la pared con los bloques reales. Público (sin
  // login), mismo endpoint que /compe y la tele.
  // 30/11 (Ramiro: "al marcar un bloque como hecho no refresca el mapa de arriba, tengo que dar
  // F5") — antes solo se pedía una vez al cargar la página, así que los tops/bonus del mapa se
  // quedaban desactualizados en cuanto alguien apuntaba un resultado sin recargar. Ahora también
  // se vuelve a pedir cuando MainPage/CompePage avisan con el evento "blokes:compe-resultado-
  // cambiado" (apuntar o quitar un top/bonus, desde Colección o desde /compe).
  const [compeEstado, setCompeEstado] = useState(null)
  useEffect(() => {
    const cargarCompeEstado = () => {
      fetch(`${CLUB_URL}/wp-json/progreso/v1/compe/estado`)
        .then(r => r.json())
        .then(j => setCompeEstado(j?.data?.activo ? j.data : null))
        .catch(() => {})
    }
    cargarCompeEstado()
    window.addEventListener('blokes:compe-resultado-cambiado', cargarCompeEstado)
    return () => window.removeEventListener('blokes:compe-resultado-cambiado', cargarCompeEstado)
  }, [])

  // El mapa de salas se pliega por defecto en móvil/tablet (Ramiro, 09/11 06:26: "la cabecera
  // ocupa toda la primera pantalla" — el mapa era buena parte de eso, y además los círculos se
  // salían del dibujo en pantallas estrechas). En ordenador sigue siempre abierto.
  // 22/11 (Álvaro): con sesión iniciada el mapa sale siempre abierto (también en el móvil)
  const [mapaAbierto, setMapaAbierto] = useState(() => !!window.blokesSiteData?.isLoggedIn || (typeof window !== 'undefined' && window.innerWidth >= 1000))

  // Cabecera de una sola fila en móvil/tablet (Ramiro, 09/11 07:05): apodo, Log out, Ver como,
  // suscripción y el logo de "ver mapa" ya no se quedan siempre desplegados ahí — se pliegan en
  // este menú, que se abre al tocar "⋯" junto al avatar. En ordenador se ignora (CSS: siempre
  // abierto), así no hace falta duplicar nada por pantalla.
  const [menuMovilAbierto, setMenuMovilAbierto] = useState(false)

  // Para ver en Supervisión si el gancho de "Instala Blokes" funciona — una vez por sesión,
  // no en cada navegación dentro de la app.
  useEffect(() => {
    const esStandalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
    if (!esStandalone || sessionStorage.getItem('_blokes_standalone_ping')) return
    sessionStorage.setItem('_blokes_standalone_ping', '1')
    fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/install-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'standalone_open' }),
    }).catch(() => {})
  }, [])

  // Contenido del mapa de la cabecera. Todo lo que usa (mapaAbierto, compeEstado, subsalaStats,
  // subsalaResaltada, hechosPorSubsala) ya está declarado más arriba en este punto.
  const mapaContenido = (
    <>
      {/* 23/11: con el mapa oculto, en su sitio queda el isotipo (solo en ordenador) */}
      {!mapaAbierto && <img src={isotipo} alt="" aria-hidden="true" className="app-header__salas-iso" />}
      {/* 29/11, punto 6: con compe activa, el mapa de salas de siempre sale vacío (los
          bloques de la compe son borrador, no cuentan ahí) — se enseña en su lugar el
          mapa de la pared con los bloques reales. Al apagar la compe, vuelve solo
          (compeEstado deja de llegar activo y este bloque deja de pintarse). */}
      {mapaAbierto && compeEstado && <MapaCompeHeader bloques={compeEstado.bloques} />}
      {/* 21/12 (Ramiro, "las burbujas de la subzona 5 salen fuera de su sitio"): antes el <img>
          tenía width:100% + height fija, así que object-fit:contain dejaba franjas vacías
          (letterbox) a los lados o arriba/abajo — las burbujas, posicionadas en % de esa caja
          entera (no del dibujo real), se desplazaban tanto más cuanto mayor era esa franja.
          Mismo arreglo que ya usa .map-compe-frame (modo compe) para mapa-equipacion.jpg: un
          marco con la proporción real de la imagen (1704×608) — así su caja SIEMPRE coincide
          con el dibujo, sin huecos, y las burbujas (ahora dentro de este mismo marco) caen justo
          donde tocan sin importar el ancho de pantalla. */}
      {mapaAbierto && !compeEstado && (
        <div className="app-header__salas-plano">
          <img
            src="https://rocomadrid.com/wp-content/uploads/2026/03/salas-rocomadrid-estilo-retro.png"
            alt="Salas Rocoteca Madrid"
            className="app-header__salas"
          />
          {Object.entries(SUBSALA_POSITIONS).map(([subsala, pos]) => {
            const colorCounts = subsalaStats[subsala]
            const resaltada = subsalaResaltada === subsala
            // Durante la compe los 16 bloques son borrador (sin contar en el mapa normal) —
            // si no hay burbujas de siempre pero esta subzona SÍ se está resaltando, igual se
            // enseña un marcador, para que resaltar no se quede sin efecto visible.
            if (!colorCounts && !resaltada) return null
            // 23/12 (Ramiro, "las burbujas de la subzona 5 se salen por debajo del mapa"): con
            // muchos colores a la vez, burbujas más pequeñas para que sigan cabiendo sin invadir
            // las subzonas vecinas — ver .map-bubble-group--compact en App.css.
            const compacta = colorCounts && Object.keys(colorCounts).length > 4
            return (
              <div
                key={subsala}
                className={`map-bubble-group${subsala === '5' ? ' map-bubble-group--5' : ''}${subsala === '8' ? ' map-bubble-group--8' : ''}${resaltada ? ' map-bubble-group--resaltada' : ''}${compacta ? ' map-bubble-group--compact' : ''}`}
                style={{ position: 'absolute', ...pos }}
              >
                {colorCounts ? Object.entries(colorCounts).map(([color, count]) => (
                  <div
                    key={color}
                    className={`map-bubble${color === 'intro' ? ' map-bubble--intro' : ''}`}
                    style={{ background: COLOR_BUBBLE[color]?.bg, color: COLOR_BUBBLE[color]?.text }}
                  >
                    {count}
                  </div>
                )) : (
                  <div className="map-bubble map-bubble--marcador" />
                )}
                {(hechosPorSubsala[subsala] || []).slice(0, 6).map((color, i) => (
                  <span key={'hecho-' + i} className="map-sticker" title="Lo has completado"
                    style={{ background: COLOR_BUBBLE[color]?.bg, color: COLOR_BUBBLE[color]?.text, '--giro': ((i % 3) - 1) * 9 + 'deg' }}>✓</span>
                ))}
                {(hechosPorSubsala[subsala] || []).length > 6 && (
                  <span className="map-sticker map-sticker--mas">+{hechosPorSubsala[subsala].length - 6}</span>
                )}
              </div>
            )
          })}
        </div>
      )}
    </>
  )

  return (
    <BrowserRouter basename={detectBasename()}>
      <div className="app">
        {/* 12/12 (Álvaro): portada de inicio para socios con los cuatro apartados */}
        <InicioSocio sd={sd} diarioAvisos={diarioAvisos} />
        <VerComoBanner sd={sd} />
        <header className="app-header">
          <div className="app-header__logo-section">
            {/* Logotipo del manual: completo en ordenador (versión clara u oscura según el
                modo) y solo el isotipo redondo en móvil, donde la cabecera va en una fila. */}
            <a href="https://rocomadrid.com" className="app-header__logo-link">
              <img src={logotipo} alt="RocoMadrid · Escuela de escalada" width="1200" height="675" className="app-header__logo app-header__logo--claro" />
              <img src={logotipoOscuro} alt="RocoMadrid · Escuela de escalada" width="1200" height="675" className="app-header__logo app-header__logo--oscuro" />
              <img src={isotipo} alt="RocoMadrid" width="512" height="512" className="app-header__logo app-header__logo--iso" />
            </a>
            <p className="app-header__subtitle">¿Hay blokes que se te resisten?</p>

            {sd.isLoggedIn ? (
              <>
                <div className="app-header__user">
                  {profileFetching ? (
                    <div className="app-header__avatar-placeholder" />
                  ) : (
                    <button
                      className="app-header__avatar-btn"
                      onClick={() => openProfileModal()}
                      title="Editar perfil"
                    >
                      <UserAvatar
                        size="sm"
                        avatarType={avatarType}
                        avatarData={avatarData}
                        nickname={nickname}
                        name={sd.userName}
                        isMe
                      />
                    </button>
                  )}
                  <div className="app-header__user-info">
                    <span className="app-header__user-name">{sd.userName || 'Tú'}</span>
                  </div>
                  {/* Móvil/tablet (Ramiro, 09/11 07:05): todo lo demás (apodo, Log out, Ver
                      como, suscripción, los 2 CTA) estaba siempre desplegado y por sí solo era
                      buena parte de por qué el contenido empezaba a media pantalla. En
                      ordenador sigue siempre abierto (ver CSS); este botón solo se ve en
                      móvil/tablet. */}
                  <button
                    type="button" className="app-header__menu-toggle"
                    onClick={() => setMenuMovilAbierto(v => !v)}
                    aria-label="Más opciones"
                  >⋯</button>
                </div>
                <div className={`app-header__extra${menuMovilAbierto ? ' app-header__extra--abierto' : ''}`}>
                  {/* Cowork, 09/11 09:05 (confirmado): en "Ver como: Tablet" se esconde — cerrar
                      sesión ahí echaría la sesión REAL de quien lo simula (socio/profe/Eva), no
                      una sesión de prueba. En la cuenta tablet real (sin simular nada) se deja
                      como siempre. */}
                  {/* 22/11 (Álvaro): sin apodo ni «Log out» aquí */}
                  {sd.subscription && (
                    <div className="app-header__sub">
                      <span className={`app-header__sub-dot app-header__sub-dot--${sd.subscription.status === 'active' ? 'active' : 'inactive'}`} />
                      <span className="app-header__sub-name">
                        {PRODUCT_NAMES[sd.subscription.name] || sd.subscription.name || 'Suscripción'}
                        {(sd.subscription.dia || sd.subscription.horario) && (
                          <span className="app-header__sub-class">
                            {[sd.subscription.dia, sd.subscription.horario].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </span>
                      {sd.subscription.status !== 'active' && (
                        <a href={sd.subscription.renewUrl} className="app-header__renew-btn">
                          {[0,1,2,3].map(i => (
                            <span key={i} className="app-header__renew-star" style={{'--i': i}} aria-hidden="true">✦</span>
                          ))}
                          Renovar
                        </a>
                      )}
                    </div>
                  )}
                  {/* 22/11 (Álvaro): con sesión no salen «Apúntate…» ni «Instalar la app» */}
                  {/* 28/11: Ver como / Modo tablet / Salir / Mapa / tema, todos en la misma fila
                      que Mapa, pegados a la derecha, mismo estilo de botón — antes salían
                      sueltos y Salir se veía como un enlace pequeño (Ramiro, captura móvil). */}
                  <div className="app-header__acciones">
                    {sd.userRoleReal === 'socio' && <VerComoSelector sd={sd} />}
                    {/* Profe/Eva (de verdad, o un socio viendo como Profe/Eva — se mira el rol
                        EFECTIVO para que vean exactamente el mismo botón): su único "ver como"
                        es pasar a la cuenta tablet y volver (Ramiro, 08/11 21:19).
                        🐞 Ramiro 12/11 16:30: una vez YA en modo tablet, el rol efectivo pasa a
                        ser "tablet" (no "profesor"/"gestion"), así que esta condición escondía el
                        botón entero — con él se iba también el "mantén pulsado para salir" de
                        dentro, y un profe se quedaba sin ninguna salida (a diferencia de un
                        socio, que siempre tiene el banner "Viendo como..." aparte). Se añade el
                        caso "ya estoy en tablet, entré como profe/gestión real" para que el botón
                        (ahora en su versión "salir") siga ahí. */}
                    {(['profesor', 'gestion'].includes(sd.userRole)
                      || (sd.userRole === 'tablet' && ['profesor', 'gestion'].includes(sd.userRoleReal))
                    ) && <ModoTabletToggleSimple sd={sd} />}
                    {/* Salir. En «Ver como: Tablet» no sale: cerraría la sesión REAL de quien lo
                        simula (cowork, 09/11 09:05). */}
                    {!(sd.userRole === 'tablet' && sd.userRoleReal !== 'tablet') && (
                      <button type="button" className="app-header__salir" onClick={() => setLogoutOpen(true)}>Salir</button>
                    )}
                    {/* 22/11: botón corto «Mapa» (marcado cuando está a la vista); 23/11: ☀️/🌙 a su derecha */}
                    <span className="app-header__mapa-tema">
                      <button
                        type="button" className={`app-header__mapa-toggle${mapaAbierto ? ' app-header__mapa-toggle--on' : ''}`}
                        onClick={() => setMapaAbierto(v => !v)}
                        title={mapaAbierto ? 'Ocultar el mapa de salas' : 'Ver el mapa de salas'}
                      >
                        Mapa
                      </button>
                      <TemaToggle />
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* Sin usuario (22/11): todo a la izquierda, con el botón Mapa y sin «Instalar la app» */}
                <div className="app-header__guest">
                  <div className="app-header__guest-row">
                    <a href={buildLoginUrl(sd)} className="app-header__login-btn">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M10 17l5-5-5-5v3H3v4h7v3z"/>
                        <path d="M19 3H5c-1.1 0-2 .9-2 2v4h2V5h14v14H5v-4H3v4c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z"/>
                      </svg>
                      Acceder
                    </a>
                    <button type="button" className={`app-header__mapa-toggle${mapaAbierto ? ' app-header__mapa-toggle--on' : ''}`}
                      onClick={() => setMapaAbierto(v => !v)} title={mapaAbierto ? 'Ocultar el mapa de salas' : 'Ver el mapa de salas'}>
                      Mapa
                    </button>
                    <TemaToggle />
                  </div>
                  <div className="app-header__links">
                    <div className="app-header__link-wrap">
                      <a href={CLASES_URL} className="app-header__link app-header__link--cta">Apúntate a nuestras clases</a>
                      <a href={TECNIFICACION_URL} className="app-header__link">Apúntate a tecnificación</a>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* 30/11 (Ramiro): quitado el botón ⛶ de pantalla completa — sobraba y descolocaba la
              cabecera (quedaba flotando en el hueco vacío a la derecha del mapa, en escritorio
              y en móvil). El mapa grande ahora es SOLO al girar el móvil a horizontal, puro CSS
              (@media orientation:landscape en App.css), sin diálogo ni botón de por medio. */}
          <div className="app-header__salas-wrap">
            {mapaContenido}
          </div>

          <SaludoSeccion sd={sd} />

          <NavSeccion sd={sd} className={`app-nav${navFloating ? ' app-nav--floating' : ''}${navFloating && navVisible ? ' app-nav--visible' : ''}`}>
            <ul className="app-nav__list">
              {/* 12/12: socios — la barra enseña solo las pestañas del apartado elegido en la portada */}
              {sd.userRole === 'socio' && (
                <li className="app-nav__item app-nav__item--inicio">
                  <button type="button" className="app-nav__link app-nav__link--inicio" onClick={abrirInicio} title="Volver a la pantalla de inicio">⌂ Inicio</button>
                </li>
              )}
              {canDiario && (
                <li className="app-nav__item" data-seccion="diario">
                  <NavLink to="/diario" className="app-nav__link app-nav__link--diario">
                    Diario
                    {diarioAvisos > 0 && <span className="app-nav__bubble" title="Cosas pendientes en el Diario">{diarioAvisos}</span>}
                  </NavLink>
                </li>
              )}
              {/* 23/11 (Álvaro): Cherifs justo a la derecha de Diario */}
              {sd.userRole === 'socio' && (
                <li className="app-nav__item" data-seccion="cherifs">
                  <NavLink to="/cherifs" className="app-nav__link app-nav__link--cherifs">
                    <span className="app-nav__estrella" aria-hidden="true">✶</span>Cherifs<span className="app-nav__estrella" aria-hidden="true">✶</span>
                  </NavLink>
                </li>
              )}
              {/* 21/12 (Ramiro): Tareas y setter entre Cherifs y Los blokes */}
              {['profesor', 'gestion', 'socio'].includes(sd.userRole) && (
                <li className="app-nav__item" data-seccion="gestion">
                  <NavLink to="/tareas" className="app-nav__link">Tareas y setter</NavLink>
                </li>
              )}
              <li className="app-nav__item" data-seccion="general">
                <NavLink to="/" className="app-nav__link" end>Los blokes</NavLink>
              </li>
              <li className="app-nav__item" data-seccion="general">
                <NavLink to="/progreso" className="app-nav__link">Progreso</NavLink>
              </li>
              <li className="app-nav__item" data-seccion="general">
                <NavLink to="/ligas" className="app-nav__link">Ligas</NavLink>
              </li>
              <li className="app-nav__item" data-seccion="general">
                <NavLink to="/compe" className="app-nav__link">Compe</NavLink>
              </li>
              {['profesor', 'gestion', 'socio'].includes(sd.userRole) && (
                <li className="app-nav__item" data-seccion="gestion">
                  <NavLink to="/entrenamientos" className="app-nav__link">Entrenamientos</NavLink>
                </li>
              )}
              {canEvents && (
                <li className="app-nav__item" data-seccion="gestion">
                  <NavLink to="/eventos" className="app-nav__link">Eventos</NavLink>
                </li>
              )}
              {/* Gestión: Supervisión (Cherifs va junto a Diario). Superadmin y Horarios Profes
                  son ahora pestañas de Cherifs. */}
              {['gestion', 'socio'].includes(sd.userRole) && (
                <li className="app-nav__item" data-seccion="gestion">
                  <NavLink to="/supervision" className="app-nav__link app-nav__link--super">Supervisión</NavLink>
                </li>
              )}
              {/* 20/11 12:10 (Isa): el profesor entra en la misma ruta, pero SupervisionPage le
                  enseña solo Niños/Vincular actividad (ProfesorGruposView), nunca el resto. */}
              {sd.userRole === 'profesor' && (
                <li className="app-nav__item">
                  <NavLink to="/supervision" className="app-nav__link app-nav__link--super">Grupos</NavLink>
                </li>
              )}
            </ul>
          </NavSeccion>
        </header>

        <main className="app-main">
          <Suspense fallback={
            <div className="spinner-container" role="status" aria-label="Cargando">
              <div className="spinner" />
            </div>
          }>
          <Routes>
            <Route path="/" element={<MainPage />} />
            <Route path="/progreso" element={<ProgresoIndexPage />}>
              <Route path="comunidad" element={<ProgresoPage />} />
              <Route path="clase" element={<MiClaseTab />} />
              <Route path="yo" element={<UserStatsPage />} />
            </Route>
            <Route path="/mis-blokes" element={<Navigate to="/progreso/yo" replace />} />
            <Route path="/tareas" element={<TareasIndexPage />}>
              <Route path="crear-bloke" element={<BlokeManagerPage />} />
              <Route path="organizacion" element={<OrganizacionPage />} />
              <Route path="estadisticas" element={<StatsPage />} />
            </Route>
            <Route path="/setter" element={<Navigate to="/tareas/crear-bloke" replace />} />
            <Route path="/stats" element={<Navigate to="/tareas/estadisticas" replace />} />
            <Route path="/entrenamientos" element={<EntrenamientosPage />} />
            <Route path="/fichaje" element={<FichajePage />} />
            <Route path="/time-off" element={<TimeOffPage />} />
            {/* 23/11: Superadmin y Horarios Profes viven dentro de Cherifs; las direcciones antiguas llevan allí */}
            <Route path="/superadmin" element={<RedirigeACherifs />} />
            <Route path="/supervision" element={<SupervisionPage />} />
            <Route path="/playground" element={<Navigate to="/cherifs?tab=horarios" replace />} />
            <Route path="/ligas" element={<LeaguesPage />} />
            <Route path="/compe" element={<CompePage />} />
            <Route path="/compe/directo" element={<CompeDirectoPage />} />
            <Route path="/instalar" element={<InstalarPage />} />
            <Route path="/eventos" element={<EventosPage />} />
            {/* 22/11: el Calendario está dentro del Diario; la dirección antigua lleva allí */}
            <Route path="/calendario" element={<Navigate to="/diario" replace />} />
            <Route path="/diario" element={<DiarioPage />} />
            <Route path="/cherifs" element={<SuperAdminPage />} />
            {/* Cowork, 09/11 07:45: una ruta inexistente (p. ej. /blokes/coleccion) dejaba el
                contenido en blanco — sin catch-all, react-router no renderiza nada. */}
            <Route path="*" element={<PaginaNoExiste />} />
          </Routes>
          </Suspense>
        </main>

        {logoutOpen && (
          <div className="logout-overlay" onClick={() => setLogoutOpen(false)}>
            <div className="logout-dialog" onClick={e => e.stopPropagation()}>
              <p className="logout-dialog__title">¿Cerrar sesión?</p>
              <div className="logout-dialog__actions">
                <button className="logout-dialog__cancel" onClick={() => setLogoutOpen(false)}>Cancelar</button>
                <a href={sd.logoutUrl} className="logout-dialog__confirm">Salir</a>
              </div>
            </div>
          </div>
        )}

        {sd.isLoggedIn && (
          <ProfileSetupModal
            isOpen={profileModalOpen}
            isDismissible={!profileModalBlock}
            blockingMessage={profileModalMsg}
            currentNickname={nickname}
            currentAvatarType={avatarType}
            currentAvatarData={avatarData}
            onClose={() => setProfileModalOpen(false)}
            onSaved={handleProfileSaved}
            saveProfile={saveProfile}
            checkNickname={checkNickname}
            uploadPhoto={uploadPhoto}
            optinWhatsapp={optinWhatsapp}
            saveOptinWhatsapp={saveOptinWhatsapp}
          />
        )}
      </div>
    </BrowserRouter>
  )
}

const VER_COMO_LABEL = { gestion: 'Eva (gestión)', profesor: 'Profe', tablet: 'Tablet' }

// Selector "Ver como" (Ramiro, 1/11 18:30), solo para socio — al lado de Log out. Cambiar de
// rol recarga la página: es la forma más simple de que TODA la app (decenas de sitios que leen
// `window.blokesSiteData.userRole` directamente) refleje el rol simulado sin tener que convertir
// cada uno de ellos a un estado de React.
function VerComoSelector({ sd }) {
  const actual = sd.userRole !== sd.userRoleReal ? sd.userRole : ''
  const cambiar = e => {
    const valor = e.target.value
    if (valor) setVerComo(valor); else clearVerComo()
    window.location.reload()
  }
  return (
    <select className="app-header__ver-como" value={actual} onChange={cambiar} title="Ver como">
      <option value="">Ver como: Socio</option>
      <option value="member">Ver como: Usuario</option>
      <option value="gestion">Ver como: Eva (gestión)</option>
      <option value="profesor">Ver como: Profe</option>
      <option value="tablet">Ver como: Tablet</option>
    </select>
  )
}

// Selector de tema — Ramiro, 13/11: 2 modos (claro/oscuro), sin el tercero "automático" que
// sobraba. Un solo botón que cambia de uno al otro, con el icono y el `title` del modo actual
// (cowork, 11/11 09:40: "mejor un solo botón que cambie de modo, con un title que diga el modo
// actual" — pedido cuando aún eran 3 modos, pero sigue aplicando con 2).
// Saludo justo encima del menú (22/11): «Hola, X» si hay sesión y una frase manuscrita
// según la sección en la que estás.
const FRASES = [
  ['/progreso/yo', 'Todo lo que ya has encadenado'],
  ['/progreso',    'Cada top cuenta: mira cuánto has subido'],
  ['/ligas',       'Suma tops, sube de liga y mídete con los de tu nivel'],
  ['/compe',       'Cada trimestre, una compe. ¿Te atreves con el resto del Roco?'],
  ['/',            '¿Qué bloke te llevas hoy?'],
]
function SaludoSeccion({ sd }) {
  const { pathname } = useLocation()
  const exacta = pathname === '/' || pathname === ''
  const frase  = exacta ? FRASES[FRASES.length - 1][1] : (FRASES.find(([p]) => p !== '/' && pathname.startsWith(p)) || [])[1]
  const nombre = sd.isLoggedIn ? (sd.userName || '').split(' ')[0] : ''
  if (!frase && !nombre) return null
  return (
    <div className="app-header__saludo">
      {nombre && <strong className="app-header__hola">Hola, {nombre}</strong>}
      {frase && <span className="app-header__frase">{frase}</span>}
    </div>
  )
}

// Organización/CompBlockFicha guarda el color en español y en mayúsculas (grade_color: VERDE,
// AZUL...), no las claves de COLOR_BUBBLE de aquí (verde, azul en minúscula e inglés en
// algunos casos) — sin esta traducción, COLOR_BUBBLE[b.color] siempre da undefined y el
// fallback pintaba TODOS los bloques en verde, pareciendo un único color (cowork, 29/11 19:06).
const GRADO_COMPE_A_COLOR_BUBBLE = {
  INTRO: 'green', VERDE: 'green', AZUL: 'blue', AMARILLO: 'yellow',
  ROJO: 'red', NEGRO: 'black', BLANCO: 'blanco',
}

// Mapa de la pared en la cabecera mientras hay compe activa (Ramiro, 29/11, punto 6) — mismos
// bloques, xPct/yPct y color de dificultad que el mapa de Organización y la tele.
function MapaCompeHeader({ bloques }) {
  // 29/11 19:48 (Ramiro, anula lo de navegar a /compe): tocar un número NO lleva a ningún
  // sitio — enseña un aviso pequeño junto al número con los totales de ese bloque (de toda la
  // compe), que se cierra solo a los 3,5 s o al tocar fuera.
  const [abierto, setAbierto] = useState(null)
  useEffect(() => {
    if (abierto == null) return
    const timer = setTimeout(() => setAbierto(null), 3500)
    const fuera = () => setAbierto(null)
    document.addEventListener('pointerdown', fuera)
    return () => { clearTimeout(timer); document.removeEventListener('pointerdown', fuera) }
  }, [abierto])
  const colocados = bloques.filter(b => b.xPct != null && b.yPct != null)
  const bloqueAbierto = colocados.find(b => b.compBlockId === abierto) || null
  // 01/12 (Álvaro): solo en modo compe, a la izquierda del mapa (en el móvil, debajo) los tops y
  // bonus de cada bloque a la vista, sin tener que tocar cada número. Mismos datos que el aviso.
  const ordenados = [...bloques].sort((a, b) => (+a.numero || 0) - (+b.numero || 0))
  const burbuja = b => {
    const info = COLOR_BUBBLE[GRADO_COMPE_A_COLOR_BUBBLE[b.color]] || null
    return { background: info?.bg || '#fbbf24', color: info?.text || '#1a1400' }
  }
  // Ordenador: 2 columnas a la izquierda del mapa. Móvil: 3 columnas debajo (cabe en 390 px).
  const enColumnas = n => {
    const porCol = Math.ceil(ordenados.length / n)
    return Array.from({ length: n }, (_, i) => ordenados.slice(i * porCol, (i + 1) * porCol)).filter(c => c.length)
  }
  const tabla = (n, extra) => (
    <div className={`map-compe-tabla ${extra}`} aria-label="Tops y bonus por bloque">
      {enColumnas(n).map((col, i) => (
        <table key={i}>
          <thead><tr><th>Nº</th><th>Tops</th><th>Bonus</th></tr></thead>
          <tbody>
            {col.map(b => (
              <tr key={b.compBlockId}>
                <td><span className="map-compe-tabla__num" style={burbuja(b)}>{b.numero}</span></td>
                <td>{b.tops || 0}</td>
                <td>{b.bonus || 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  )
  return (
    <div className="map-compe-con-tabla">
      {tabla(ordenados.length > 10 ? 2 : 1, 'map-compe-tabla--lado')}
      {/* 29/11 19:06 (cowork): los números salían fuera de la imagen — con object-fit:contain en
          un contenedor más ancho que la foto (1600×570), la imagen queda centrada con huecos a
          los lados y un % de la IMAGEN ya no coincide con el mismo % del CONTENEDOR. Este marco
          fuerza la misma proporción que la foto (sin huecos), así las burbujas se colocan
          relativas a la imagen de verdad. */}
    <div className="map-compe-frame">
      <img
        src={mapaEquipacion}
        alt="Mapa de la pared — compe en marcha"
        className="app-header__salas app-header__salas--compe"
      />
      {colocados.map(b => {
        const colorKey = GRADO_COMPE_A_COLOR_BUBBLE[b.color] || null
        const colorInfo = colorKey ? COLOR_BUBBLE[colorKey] : null
        return (
          <button
            key={b.compBlockId}
            type="button"
            className="map-compe-bloque"
            style={{
              left: `${b.xPct}%`, top: `${b.yPct}%`,
              background: colorInfo?.bg || '#fbbf24',
              color: colorInfo?.text || '#1a1400',
            }}
            onClick={e => { e.stopPropagation(); setAbierto(v => v === b.compBlockId ? null : b.compBlockId) }}
            title={`Bloque ${b.numero}`}
          >
            {b.numero}
          </button>
        )
      })}
      {bloqueAbierto && (
        <div
          className="map-compe-aviso"
          style={{ left: `${bloqueAbierto.xPct}%`, top: `${bloqueAbierto.yPct}%` }}
          onPointerDown={e => e.stopPropagation()}
        >
          {(bloqueAbierto.tops || bloqueAbierto.bonus) ? (
            <>Bloque {bloqueAbierto.numero} · {(bloqueAbierto.color || '').toLowerCase()} — {bloqueAbierto.tops || 0} tops · {bloqueAbierto.bonus || 0} bonus</>
          ) : (
            <>Bloque {bloqueAbierto.numero} · todavía sin tops</>
          )}
        </div>
      )}
    </div>
      {/* En el móvil y tablet: la misma tabla, debajo del mapa */}
      {tabla(3, 'map-compe-tabla--debajo')}
    </div>
  )
}

// La barra de pestañas: con un socio, data-seccion dice qué apartado enseñar (CSS en InicioSocio.css)
function NavSeccion({ sd, className, children }) {
  const seccion = useSeccionNav(sd)
  return (
    <nav className={className} data-seccion={seccion || undefined} data-socio={sd.userRole === 'socio' ? '' : undefined}>
      {children}
    </nav>
  )
}

function TemaToggle() {
  const [tema, setTemaState] = useState(getTema)
  const cambiar = () => {
    const siguiente = tema === 'dark' ? 'light' : 'dark'
    setTema(siguiente)
    setTemaState(siguiente)
  }
  return (
    <button
      type="button" className="app-header__tema-btn"
      onClick={cambiar}
      title={tema === 'dark' ? 'Modo oscuro — toca para claro' : 'Modo claro — toca para oscuro'}
    >
      {tema === 'dark' ? '🌙' : '☀️'}
    </button>
  )
}

// Profe/Eva (Ramiro, 08/11 21:19: "el modo tablet es para que los profes puedan loguear los
// tops de los usuarios, simplemente tiene que simular como si fueses el usuario tablet") — su
// único "ver como" es pasar a la cuenta tablet (toda la app se ve como la ve ella: Colección
// con el picker "¿quién eres?", Progreso, Ligas, Compe/Recepción — nada especial, solo el rol
// efectivo cambia) y volver. Entrar es un toque; salir exige mantener pulsado 2 s, para que un
// toque suelto en el dispositivo no saque a nadie de "modo tablet" sin querer.
function ModoTabletToggleSimple({ sd }) {
  const activo = sd.userRole === 'tablet'
  const [pulsando, setPulsando] = useState(false)
  const timerRef = useRef(null)

  if (!activo) {
    return (
      <button type="button" className="app-header__ver-como" onClick={() => { setVerComo('tablet'); window.location.reload() }}>
        Modo tablet
      </button>
    )
  }

  const empezar = () => {
    setPulsando(true)
    timerRef.current = setTimeout(() => { clearVerComo(); window.location.reload() }, 2000)
  }
  const soltar = () => {
    setPulsando(false)
    clearTimeout(timerRef.current)
  }
  return (
    <button
      type="button" className="app-header__ver-como"
      onPointerDown={empezar} onPointerUp={soltar} onPointerLeave={soltar}
      style={pulsando ? { background: '#4b5563', color: '#fff' } : undefined}
    >
      {pulsando ? 'Manteniendo…' : '🔒 Modo tablet — mantén pulsado para salir'}
    </button>
  )
}

// /superadmin?tab=… → /cherifs?tab=… (conserva la pestaña de los enlaces y marcadores antiguos)
function RedirigeACherifs() {
  const { search } = useLocation()
  return <Navigate to={`/cherifs${search}`} replace />
}

function PaginaNoExiste() {
  return (
    <div style={{ textAlign: 'center', padding: '60px 16px' }}>
      <p style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: 12 }}>Esta página no existe.</p>
      <Link to="/" style={{ color: 'var(--color-accent)', fontWeight: 600 }}>Volver a Los blokes</Link>
    </div>
  )
}

function VerComoBanner({ sd }) {
  if (sd.userRoleReal !== 'socio' || sd.userRole === sd.userRoleReal) return null
  const volver = () => { clearVerComo(); window.location.reload() }
  return (
    <div className="app-ver-como-banner">
      👁 Viendo como {VER_COMO_LABEL[sd.userRole] || sd.userRole} — <button onClick={volver}>Volver a Socio</button>
    </div>
  )
}
