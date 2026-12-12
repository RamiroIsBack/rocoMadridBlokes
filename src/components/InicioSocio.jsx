import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import isotipo from '../assets/brand/isotipo-negro-2-tintas.png'
import logotipo from '../assets/brand/logotipo-4-tintas-iso-negro.png'
import './InicioSocio.css'

// Iconos de línea blanca, a juego con los dibujos de la marca (12/12: sin emojis)
const Linea = ({ children }) => (
  <svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const ICONOS = {
  // Cuaderno con espiral
  diario: <Linea><rect x="12" y="7" width="26" height="34" rx="3" /><path d="M18 16h14M18 23h14M18 30h9" /><path d="M8 13h6M8 21h6M8 29h6M8 37h6" /></Linea>,
  // Estrella de cuatro puntas, como las ✶ de la pestaña Cherifs
  cherifs: <Linea><path d="M24 5c1.6 9.6 4.4 12.4 14 14-9.6 1.6-12.4 4.4-14 14-1.6-9.6-4.4-12.4-14-14 9.6-1.6 12.4-4.4 14-14z" /><path d="M38 31c.6 3.6 1.6 4.6 5 5.2-3.4.6-4.4 1.6-5 5.2-.6-3.6-1.6-4.6-5-5.2 3.4-.6 4.4-1.6 5-5.2z" /></Linea>,
  // Montañas con banderín: escalar, lo de todos
  general: <Linea><path d="M4 40l13-20 7 10 6-8 14 18z" /><path d="M17 20V8l8 3-8 3" /><path d="M13 26l4 3 4-3" /></Linea>,
  // Portapapeles con tick
  gestion: <Linea><rect x="11" y="9" width="26" height="33" rx="3" /><rect x="18" y="5" width="12" height="7" rx="2" /><path d="M17 27l5 5 9-10" /></Linea>,
}

// Pantalla de inicio de los socios / Cherifs (12/12, Álvaro: «al entrar vemos muchas pestañas y
// despista»). Al abrir la app sale una portada mostaza con el logotipo negro retroiluminado como
// un neón y cuatro botones; cada uno lleva a su apartado y, desde ahí, la barra de pestañas solo
// enseña las de ese apartado (más «⌂ Inicio» para volver aquí). Solo para socios.

// Apartado de cada ruta (la primera parte de la dirección)
const SECCION_POR_RUTA = {
  diario: 'diario', calendario: 'diario',
  cherifs: 'cherifs', superadmin: 'cherifs', playground: 'cherifs',
  '': 'general', progreso: 'general', ligas: 'general', compe: 'general', 'mis-blokes': 'general', instalar: 'general',
  entrenamientos: 'gestion', tareas: 'gestion', setter: 'gestion', stats: 'gestion',
  supervision: 'gestion', eventos: 'gestion', fichaje: 'gestion', 'time-off': 'gestion',
}
export const seccionDe = pathname => SECCION_POR_RUTA[(pathname || '/').split('/')[1] || ''] || null

const BOTONES = [
  { key: 'diario',  to: '/diario',      titulo: 'Diario',   sub: 'El día a día del roco' },
  { key: 'cherifs', to: '/cherifs',     titulo: 'Cherifs',  sub: 'Dashboard, tareas, tesorería y nóminas' },
  { key: 'general', to: '/',            titulo: 'General',  sub: 'Lo que ve cualquier usuario: blokes, progreso, ligas, compe' },
  { key: 'gestion', to: '/supervision', titulo: 'Gestión',  sub: 'Lo de profes y Eva: entrenamientos, tareas y setter, supervisión, eventos' },
]

const VISTO = 'blokes_inicio_visto'
const leerVisto = () => { try { return sessionStorage.getItem(VISTO) === '1' } catch { return false } }
const marcarVisto = () => { try { sessionStorage.setItem(VISTO, '1') } catch { /* sin almacenamiento */ } }

// «Ver todas las pestañas»: hasta volver a elegir un apartado, la barra enseña todo como antes
const TODAS = 'blokes_todas_pestanas'
const leerTodas = () => { try { return sessionStorage.getItem(TODAS) === '1' } catch { return false } }
const ponerTodas = v => {
  try { v ? sessionStorage.setItem(TODAS, '1') : sessionStorage.removeItem(TODAS) } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new CustomEvent('blokes:seccion-cambiada'))
}

// Abre la portada desde cualquier sitio (el botón «⌂ Inicio» de la barra)
export const abrirInicio = () => window.dispatchEvent(new CustomEvent('blokes:abrir-inicio'))

// Apartado que filtra la barra de pestañas (null = todas): solo socios y fuera del modo «todas»
export function useSeccionNav(sd) {
  const { pathname } = useLocation()
  const [todas, setTodas] = useState(leerTodas)
  useEffect(() => {
    const f = () => setTodas(leerTodas())
    window.addEventListener('blokes:seccion-cambiada', f)
    return () => window.removeEventListener('blokes:seccion-cambiada', f)
  }, [])
  if (sd?.userRole !== 'socio' || todas) return null
  return seccionDe(pathname)
}

export default function InicioSocio({ sd, diarioAvisos = 0 }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const esSocio = sd?.userRole === 'socio'
  // Al entrar en la app por la portada de siempre (/), una vez por sesión del navegador
  const [abierta, setAbierta] = useState(() => esSocio && pathname === '/' && !leerVisto())

  useEffect(() => {
    const abrir = () => setAbierta(true)
    window.addEventListener('blokes:abrir-inicio', abrir)
    return () => window.removeEventListener('blokes:abrir-inicio', abrir)
  }, [])
  useEffect(() => {
    if (!abierta) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const esc = e => { if (e.key === 'Escape') cerrar() }
    window.addEventListener('keydown', esc)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', esc) }
  }, [abierta])

  if (!esSocio || !abierta) return null

  function cerrar() { marcarVisto(); setAbierta(false); ponerTodas(true) }
  function ir(to) { marcarVisto(); setAbierta(false); ponerTodas(false); navigate(to); window.scrollTo(0, 0) }

  const nombre = (sd.userName || '').split(' ')[0]
  return (
    <div className="inicio-socio" role="dialog" aria-modal="true" aria-label="Inicio">
      <div className="inicio-socio__neon">
        <span className="inicio-socio__halo" aria-hidden="true" />
        <img src={isotipo} alt="RocoMadrid" className="inicio-socio__logo" />
      </div>
      {/* Palabra «ROCOMADRID · Escuela de escalada» recortada del logotipo oficial (su tipografía
          no es la de la web), en negro para que se lea sobre el mostaza */}
      <div className="inicio-socio__marca" role="img" aria-label="RocoMadrid · Escuela de escalada">
        <img src={logotipo} alt="" />
      </div>
      {nombre && <p className="inicio-socio__hola">Hola, {nombre}. ¿Adónde vamos?</p>}
      <nav className="inicio-socio__botones">
        {BOTONES.map(b => (
          <button key={b.key} type="button" className={`inicio-socio__btn inicio-socio__btn--${b.key}`} onClick={() => ir(b.to)}>
            <span className="inicio-socio__icono">{ICONOS[b.key]}</span>
            <span className="inicio-socio__titulo">
              {b.titulo}
              {b.key === 'diario' && diarioAvisos > 0 && <span className="inicio-socio__burbuja">{diarioAvisos}</span>}
            </span>
            <span className="inicio-socio__sub">{b.sub}</span>
          </button>
        ))}
      </nav>
      <button type="button" className="inicio-socio__saltar" onClick={cerrar}>Ver todas las pestañas</button>
    </div>
  )
}
