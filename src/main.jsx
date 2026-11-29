import { StrictMode, Component } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { applyVerComo, installVerComoFetch } from './utils/verComo'
import { installVisibilityRefresh } from './utils/visibilityRefresh'
import { instalarTema } from './utils/theme'

// eslint-disable-next-line no-undef
console.log('Blokes build', __BUILD_TIME__)

// Ramiro, 13/11: 2 modos (claro/oscuro, sin automático). El <head> (index.html / plantilla
// PHP) ya pone el `data-theme` correcto en el primer pintado para que no haya parpadeo; esto
// solo asegura el meta theme-color y deja listo el evento de cambio para useTemaOscuro().
instalarTema()

if (window.blokesSiteData) {
  const r = window.blokesSiteData.userRole
  if (r === 'superadmin') window.blokesSiteData.userRole = 'socio'
  else if (r === 'admin')  window.blokesSiteData.userRole = 'gestion'
}

// "Ver como" (Ramiro, 1/11 18:30): si queda activo de una carga anterior (sessionStorage),
// se vuelve a aplicar antes de que nada compruebe `blokesSiteData.userRole`.
installVerComoFetch()
applyVerComo()
installVisibilityRefresh()

// App instalable: el service worker vive en la raíz de /blokes/ (o /blokes-dev/)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {})
  })
}

// "Instala Blokes" (Ramiro, 09/11 11:53): beforeinstallprompt NO se captura aquí a nivel
// global para toda la app — hacerlo con preventDefault() en todas partes tapaba también el
// aviso automático de Chrome ("Añadir Blokes a la pantalla de inicio") en el resto de
// páginas. Pero SOLO en /instalar sí hace falta capturarlo lo antes posible — más pronto que
// el useEffect de InstalarPage.jsx, que monta después del primer render de React (cowork,
// 09/11 12:25: con el service worker ya instalado, Chrome a veces dispara el evento antes de
// que eso llegue a montar, y se pierde). InstalarPage lee `window.blokesInstallEvent`.
if (/\/instalar\/?$/.test(window.location.pathname)) {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    window.blokesInstallEvent = e
  })
}

// appinstalled no necesita gesto y puede dispararse desde cualquier página si la
// instalación la hizo el aviso nativo de Chrome en vez del botón de /instalar.
window.addEventListener('appinstalled', () => {
  const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'
  fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/install-event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tipo: 'appinstalled' }),
  }).catch(() => {})
})

// Rescate (30/11): si la app falla al pintarse, React la desmonta y se queda en blanco. En vez de
// eso se enseña la pantalla de rescate de server-index.php (error + «Borrar datos y volver a cargar»).
class Rescate extends Component {
  constructor(props) { super(props); this.state = { roto: false } }
  static getDerivedStateFromError() { return { roto: true } }
  componentDidCatch(error) {
    if (typeof window.blokesRescate === 'function') window.blokesRescate(`App: ${error?.message || error}`)
  }
  render() {
    if (!this.state.roto) return this.props.children
    // Respaldo si no existe la pantalla de rescate (p. ej. en desarrollo con index.html)
    return typeof window.blokesRescate === 'function' ? null : (
      <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <p>Blokes no ha podido arrancar. Prueba a recargar la página.</p>
        <button onClick={() => location.reload()}>Recargar</button>
      </div>
    )
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Rescate>
      <App />
    </Rescate>
  </StrictMode>
)
