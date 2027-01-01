import { useState, useEffect, useMemo, useCallback, useRef, createContext, useContext, Fragment } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import mapaEquipacion from '../assets/mapa-equipacion.jpg'
import { colorPorNumeroBloque } from '../utils/compeColorScale'
import { fetchWithNonceRetry } from '../utils/wpNonce'
import { useTabParam } from '../hooks/useTabParam'
import BlokeEditor, { EQUIPADORES as BLOKE_EQUIPADORES, COLOR_PRESAS as BLOKE_COLOR_PRESAS } from '../admin/BlokeEditor'
import './OrganizacionPage.css'

const CLUB_URL = import.meta.env.VITE_CLUB_WORDPRESS_URL || 'https://rocomadrid.com/club'
const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'
const WHOAMI_KEY = 'blokes_equip_worker_id'
// 13/12 (probado en vivo — "al añadir un bloque, los ~70 juegos de presas salen todos a la
// vista"): últimos usados por este navegador, para ponerlos primero en el buscador de "+ Añadir
// bloque" — no hay ningún dato de "última vez usado" en el servidor, así que es solo una
// comodidad local (por navegador), igual que WHOAMI_KEY/FILTRO_EQUIPADORES_KEY.
const HOLDSETS_RECIENTES_KEY = 'blokes_equip_holdsets_recientes'
function holdsetsRecientesGet() {
  try { return JSON.parse(localStorage.getItem(HOLDSETS_RECIENTES_KEY)) || [] } catch { return [] }
}
function holdsetsRecientesAnadir(ids) {
  try {
    const previos = holdsetsRecientesGet().filter(id => !ids.includes(id))
    localStorage.setItem(HOLDSETS_RECIENTES_KEY, JSON.stringify([...ids, ...previos].slice(0, 20)))
  } catch {}
}
const DAY_LABEL = { mon: 'Lun', tue: 'Mar', wed: 'Mié', thu: 'Jue', fri: 'Vie', sat: 'Sáb', sun: 'Dom' }
const DAY_OFFSET = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 }
const GRADE_COLOR = {
  INTRO: '#9ca3af', VERDE: '#22c55e', AZUL: '#3b82f6', AMARILLO: '#eab308',
  ROJO: '#ef4444', NEGRO: '#1f2937', BLANCO: '#e5e7eb',
  // 21/12 ("bloques sin especificar"): casilla gris — ni es un color real de la escala ni cuenta
  // como tal en Estado de las zonas/Por color (eso ya lo hace el backend, aquí es solo estilo).
  SIN_DEFINIR: '#6b7280',
}
// Auditoría de contraste (cowork, 11/11 10:05, causa 5): texto blanco fijo sobre AMARILLO/VERDE
// sale a 1.9-2.x. Negro en los fondos claros, blanco en los oscuros.
const GRADE_TEXTO_OSCURO = new Set(['INTRO', 'VERDE', 'AMARILLO', 'BLANCO'])
function textoSobreGrado(grado) {
  return GRADE_TEXTO_OSCURO.has(grado) ? '#1f1f1f' : '#fff'
}

// 13/12 ("bloques de equipación ↔ blokes de la app"): escala de equipación (VERDE/AZUL/...) →
// color de la app (green/blue/...) — solo tiene sentido para tipo === 'bloke' (intro/trave
// fuerzan su propio color en la app, igual que en Crear bloke).
const GRADE_TO_APP_COLOR = { VERDE: 'green', AZUL: 'blue', AMARILLO: 'yellow', ROJO: 'red', NEGRO: 'black', BLANCO: 'blanco' }
// 15/12 ("Álvaro planifica, el equipador cambia cosas al ponerlo"): inverso de arriba, para leer
// lo que de verdad se guardó en Crear bloke (color/sala/subsala/colorPresa) y compararlo con lo
// planificado en el bloque de equipación (grade/subzone/holdSetIds) — ver guardar() en
// PublicarBlokeModal, que es donde se usa.
const APP_COLOR_TO_GRADE = Object.fromEntries(Object.entries(GRADE_TO_APP_COLOR).map(([k, v]) => [v, k]))
function holdsetIdsDesdeColorPresaSlug(slug, holdsets) {
  if (!slug) return []
  return (holdsets || []).filter(h => colorPresaSlugDesdeHoldset(h.name) === slug).map(h => h.id)
}

// Mismo patrón de normalización que progreso_equip_contar_blokes_reales_semana() en el backend
// (minúsculas, sin acentos, primera palabra) — para adivinar el slug de equipador/color de
// presas de la app a partir del nombre de la persona/juego de presas de equipación.
function normalizaPrimeraPalabra(s) {
  return (s || '').toString().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim().split(/\s+/)[0] || ''
}
function equipadorSlugDesdeNombre(nombre) {
  const n = normalizaPrimeraPalabra(nombre)
  const match = BLOKE_EQUIPADORES.find(e => e.value === n)
  return match ? match.value : 'invitado'
}
function colorPresaSlugDesdeHoldset(nombre) {
  if (!nombre) return ''
  const n = normalizaPrimeraPalabra(nombre.replace(/^presas?\s+/i, ''))
  const match = BLOKE_COLOR_PRESAS.find(cp => normalizaPrimeraPalabra(cp.label.replace(/^Presas\s+/i, '')) === n)
  return match ? match.value : ''
}
function salaSubsalaDesdeSubzona(subzone) {
  if (subzone <= 2) return { sala: 'entrada', subsala: String(subzone) }
  if (subzone <= 7) return { sala: 'sala_grande', subsala: String(subzone) }
  return { sala: 'cueva', subsala: '8' }
}

const SALA_LABEL = { entrada: 'Entrada', sala_grande: 'Sala Grande', cueva: 'Cueva' }
// 17/12 ("cuadrícula de arañas por panel"): letra de columna de un panel (A, B, C… hasta Z —
// progreso_equip_create_panel() del backend ya tope a 26 columnas por lo mismo).
const letraColumna = i => String.fromCharCode(65 + i)

function getAuthHeaders() {
  const nonce = window.blokesSiteData?.clubNonce || window.blokesSiteData?.nonce || ''
  return nonce ? { 'X-WP-Nonce': nonce } : {}
}
async function api(method, path, body) {
  const res = await fetchWithNonceRetry(() => fetch(`${CLUB_URL}/wp-json/progreso/v1${path}`, {
    method, credentials: 'include',
    headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }))
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.message || `Error ${res.status}`)
  return json
}
function todayStr() {
  return new Date().toISOString().slice(0, 10)
}
// Monday of the week containing `d`
function mondayOf(d) {
  const date = new Date(d)
  const day = date.getDay() || 7
  if (day !== 1) date.setDate(date.getDate() - (day - 1))
  return date.toISOString().slice(0, 10)
}
// Aritmética de fechas en local (no UTC) para no desplazar el día por la zona horaria.
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  dt.setDate(dt.getDate() + n)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}
// 15/12 (NOTAS_PARA_CODE_tareas_movil.md, "fijar una tarea o bloque a un día"): días reales de
// la semana abierta para los días de trabajo de una persona (`effectiveDays`, códigos mon/tue/…)
// — lo que ofrece "📌 Mover a…" en el ⋯ de cada tarea/bloque (escritorio y móvil).
function diasDeLaSemana(dayCodes, weekStart) {
  return (dayCodes || [])
    .map(code => ({ code, date: addDays(weekStart, DAY_OFFSET[code]), label: DAY_LABEL[code] }))
    .sort((a, b) => (a.date || '\uffff').localeCompare(b.date || '\uffff'))
}
const DOW_LABEL = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
function dayLabel(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  return `${DOW_LABEL[new Date(y, m - 1, d).getDay()]} ${d}/${m}`
}
const DOW_LABEL_LARGO = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MES_LABEL_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
// "Semana del ISO" en humano (NOTAS_PARA_CODE_equipacion.md, 3/11 11:30: Ramiro pidió "lunes 2 de noviembre" en vez de "2026-11-02").
function weekLabel(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  return `${DOW_LABEL_LARGO[new Date(y, m - 1, d).getDay()]} ${d} de ${MES_LABEL_LARGO[m - 1]}`
}
// "2 nov" — para la tira de 4 semanas del calendario (Ramiro, 12/11 09:31), más compacto que
// weekLabel.
function fechaCorta(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number)
  return `${d} ${MES_LABEL_CORTO[m - 1]}`
}
// Una tarea suelta con texto libre (sin tipo de catálogo) se guarda como taskTypeId "custom"
// con el texto en params.texto (creador de tareas de Álvaro, Ramiro 1/11 17:20).
function taskLabel(t, taskTypeById) {
  if (t.taskTypeId === 'custom') return t.params?.texto || 'Tarea'
  return taskTypeById[t.taskTypeId]?.name || t.taskTypeId
}
// 12/12 (punto 8, ronda 2): el objetivo de "Poner bloques" puede venir como rango "1-2" (el
// valor por defecto al crear la semana) o como un número suelto (si se ha editado) — se lee el
// mayor de los dos en el rango, igual que hace el backend (progreso_equip_objetivo_bloques_numero).
function parseObjetivoBloques(raw) {
  if (raw === null || raw === undefined || raw === '') return 0
  const s = String(raw)
  const rango = s.match(/(\d+)\s*-\s*(\d+)/)
  if (rango) return Math.max(Number(rango[1]), Number(rango[2]))
  const num = s.match(/\d+/)
  return num ? Number(num[0]) : 0
}
// "Poner bloques" dura N bloques (el objetivo, o los ya creados si son más) por el tiempo por
// bloque del equipador — mismo cálculo que progreso_equip_recalcular_apilado_semana(), para que
// la tarjeta enseñe las horas reales que va a restar.
function bloquesEfectivos(t, bloquesCreados) {
  return Math.max(parseObjetivoBloques(t.params?.objetivo), bloquesCreados)
}
// 21/12 ("tarea a mano: duración y zona"): «Zona» o «Zona · P5» — t.zonaId es la zona elegida
// (o la de la semana por defecto), t.params.subzona (si la tiene) limita dentro de esa zona.
function zonaTexto(t, config) {
  const subRaw = t.params?.subzona
  if (!t.zonaId) return subRaw ? `subzona: ${subRaw}` : null
  const zona = (config?.zonasCatalog || []).find(z => z.id === t.zonaId)
  if (!zona) return null
  const sub = subRaw ? zona.subzonas.find(s => String(s.subzone) === String(subRaw)) : null
  return sub ? `${zona.nombre} · ${sub.nombre}` : zona.nombre
}
// 23/12 (Ramiro — "la tarjeta de una travesía muestra 1h en vez de 30 min"): una travesía nunca
// cuenta el tiempo por bloque del equipador, sino el de BLANCO en Normas → Escala de dificultad
// (config.grades) — el backend ya resta así las horas del día (progreso_equip_recalcular_
// apilado_semana(), $tiempo_trave), pero la tarjeta siempre mostraba worker.timePerBlockMin sin
// mirar el tipo de bloque.
function duracionBloque(block, worker, config) {
  if (block?.tipo === 'trave' || block?.isTraverse) {
    const blanco = (config?.grades || []).find(g => g.color === 'BLANCO')
    if (blanco?.duracionMin != null) return blanco.duracionMin
  }
  return worker?.timePerBlockMin
}
function taskFullLabel(t, taskTypeById, worker, bloquesCreados) {
  const base = taskLabel(t, taskTypeById)
  if (t.taskTypeId === 'poner_bloques' && worker?.timePerBlockMin) {
    const n = bloquesEfectivos(t, bloquesCreados)
    return `${base} · ${n} bloque${n === 1 ? '' : 's'} · ${formatMinutosRestantes(n * worker.timePerBlockMin)}`
  }
  return base
}
const MES_LABEL_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
// "lun 30 nov" o, con fecha de fin distinta, "lun 30 nov – vie 4 dic" — en vez de ISO
// (Ramiro, 4/11 05:48, encargo "refina compe": las fechas en 2026-11-30 no se entienden de un vistazo).
function dateRangeLabel(startStr, endStr) {
  const corta = dateStr => {
    const [y, m, d] = dateStr.split('-').map(Number)
    return `${DOW_LABEL[new Date(y, m - 1, d).getDay()].toLowerCase()} ${d} ${MES_LABEL_CORTO[m - 1]}`
  }
  if (!endStr || endStr === startStr) return corta(startStr)
  return `${corta(startStr)} – ${corta(endStr)}`
}
// Rastro pequeño en la tarjeta: «añadida por Eva · 5 nov» o, si alguien la cambió después,
// «cambiada por Ana · 6 nov» (Ramiro, 5/11 06:54: que Álvaro vea qué ha tocado otro).
function rastroTarea(t) {
  const fecha = dt => {
    const [, m, d] = dt.slice(0, 10).split('-').map(Number)
    return `${d} ${MES_LABEL_CORTO[m - 1]}`
  }
  if (t.updatedBy && t.updatedAt) return `cambiada por ${t.updatedBy} · ${fecha(t.updatedAt)}`
  if (t.createdBy && t.createdAt) return `añadida por ${t.createdBy} · ${fecha(t.createdAt)}`
  return null
}
function daysUntil(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const target = new Date(y, m - 1, d)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((target - today) / 86400000)
}

// 17/11 (NOTAS_PARA_CODE_tareas_movil.md): el tablero de columnas y el plan de la compe no se
// pueden usar en el móvil (medido a 390 px: scroll lateral de 2600/327 px, columnas de 4600 px
// de alto vacío, 60 botones en una sola pantalla...). Mismos datos y endpoints, pero dos vistas
// distintas según el ancho — no es solo CSS, la estructura cambia (lista vs tablero), así que
// hace falta saberlo en JS, no solo con una media query.
const MOBILE_BREAKPOINT = 700
function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= MOBILE_BREAKPOINT : false
  )
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`)
    const onChange = () => setIsMobile(mq.matches)
    onChange()
    mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener(onChange)
    return () => { mq.removeEventListener ? mq.removeEventListener('change', onChange) : mq.removeListener(onChange) }
  }, [])
  return isMobile
}

// 23/11 06:40 (Ramiro vía cowork): selector de equipadores compartido entre el plan de la
// compe y la semana — "Todos"/"Solo yo" + un chip por persona, guardado en ESTE dispositivo
// (localStorage, igual que WHOAMI_KEY) y aplicado igual en las dos pantallas. `null` en
// localStorage significa "Todos" (el valor por defecto, nunca se guarda una lista vacía por
// error de carga — eso ocultaría a todo el mundo sin que nadie lo pidiera).
const FILTRO_EQUIPADORES_KEY = 'blokes_equip_filtro_equipadores'
function useFiltroEquipadores(nombresDisponibles, miNombre) {
  const [seleccion, setSeleccion] = useState(() => {
    try {
      const raw = localStorage.getItem(FILTRO_EQUIPADORES_KEY)
      const arr = raw ? JSON.parse(raw) : null
      return Array.isArray(arr) ? arr : null
    } catch { return null }
  })
  useEffect(() => {
    try {
      if (seleccion === null) localStorage.removeItem(FILTRO_EQUIPADORES_KEY)
      else localStorage.setItem(FILTRO_EQUIPADORES_KEY, JSON.stringify(seleccion))
    } catch {}
  }, [seleccion])
  const estaSeleccionado = nombre => seleccion === null || seleccion.includes(nombre)
  const toggle = nombre => setSeleccion(cur => {
    const base = cur === null ? nombresDisponibles : cur
    const sinEste = base.filter(n => n !== nombre)
    // Nunca se queda sin nadie elegido (sería una pantalla vacía sin ningún aviso) — pulsar el
    // único chip que queda encendido no hace nada.
    if (sinEste.length === base.length) return [...base, nombre]
    return sinEste.length > 0 ? sinEste : base
  })
  const elegirTodos = () => setSeleccion(null)
  const elegirSoloYo = () => { if (miNombre) setSeleccion([miNombre]) }
  const esSoloYo = !!miNombre && seleccion?.length === 1 && seleccion[0] === miNombre
  const visibles = seleccion === null ? nombresDisponibles : nombresDisponibles.filter(n => seleccion.includes(n))
  return { estaSeleccionado, toggle, elegirTodos, elegirSoloYo, esTodos: seleccion === null, esSoloYo, visibles }
}

// Fila de chips "Todos · Solo yo · <persona>·<persona>..." — misma fila en el plan de la compe
// y en la semana, en escritorio y en móvil (scroll horizontal si no caben todos).
function EquipadorChips({ nombres, filtro, miNombre }) {
  return (
    <div className="org__equip-chips">
      <button
        type="button"
        className={`org__holdset-chip${filtro.esTodos ? ' org__holdset-chip--on' : ''}`}
        aria-pressed={filtro.esTodos}
        onClick={filtro.elegirTodos}
      >Todos</button>
      {miNombre && (
        <button
          type="button"
          className={`org__holdset-chip${filtro.esSoloYo ? ' org__holdset-chip--on' : ''}`}
          aria-pressed={filtro.esSoloYo}
          onClick={filtro.elegirSoloYo}
        >Solo yo</button>
      )}
      {nombres.map(n => (
        <button
          key={n} type="button"
          className={`org__holdset-chip${filtro.estaSeleccionado(n) ? ' org__holdset-chip--on' : ''}`}
          aria-pressed={filtro.estaSeleccionado(n)}
          onClick={() => filtro.toggle(n)}
        >{n}</button>
      ))}
    </div>
  )
}

// 23/11 06:40, punto 1: barra de scroll TAMBIÉN arriba del tablero, sincronizada con la de
// abajo (mover una mueve la otra) y pegada arriba (sticky) mientras se baja por un tablero de
// hasta 4000px de alto — sin esto, solo había barra abajo del todo, había que bajar al final
// para poder moverla. `scrollWidth` es el ancho real del contenido (el tablero puede cambiar de
// ancho si el filtro de equipadores oculta columnas), medido con ResizeObserver.
function TopScrollbar({ targetRef }) {
  const topRef = useRef(null)
  const [medidas, setMedidas] = useState({ scrollWidth: 0, clientWidth: 0 })
  const syncing = useRef(false)

  useEffect(() => {
    const target = targetRef.current
    if (!target) return
    const medir = () => setMedidas({ scrollWidth: target.scrollWidth, clientWidth: target.clientWidth })
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(target)
    Array.from(target.children).forEach(c => ro.observe(c))
    return () => ro.disconnect()
  }, [targetRef])

  useEffect(() => {
    const top = topRef.current, target = targetRef.current
    if (!top || !target) return
    const onTop = () => { if (syncing.current) return; syncing.current = true; target.scrollLeft = top.scrollLeft; syncing.current = false }
    const onTarget = () => { if (syncing.current) return; syncing.current = true; top.scrollLeft = target.scrollLeft; syncing.current = false }
    top.addEventListener('scroll', onTop)
    target.addEventListener('scroll', onTarget)
    return () => { top.removeEventListener('scroll', onTop); target.removeEventListener('scroll', onTarget) }
  }, [targetRef])

  // Nada que mover: el contenido ya cabe entero (p. ej. el tablero de la semana, que reparte en
  // filas con grid en vez de desbordar a los lados) — ni falta ni sobra barra.
  if (medidas.scrollWidth <= medidas.clientWidth + 1) return null
  return (
    <div className="org__top-scroll" ref={topRef}>
      <div style={{ width: medidas.scrollWidth, height: 1 }} />
    </div>
  )
}

// Aviso visible de "algo falló" (Ramiro, 4/11 05:48: casi todas las llamadas se tragaban el error
// con `.catch(() => {})` y no pasaba nada en pantalla — parecía que la acción "no estaba").
// Un contexto en vez de pasar la función por props por media docena de niveles de componentes.
const ToastCtx = createContext(() => {})
function useToast() {
  return useContext(ToastCtx)
}
function ToastProvider({ children }) {
  const [toast, setToast] = useState(null)
  const timerRef = useRef(null)
  const showToast = useCallback(msg => {
    setToast(msg)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setToast(null), 5000)
  }, [])
  return (
    <ToastCtx.Provider value={showToast}>
      {children}
      {toast && (
        <div className="org__toast" role="alert" onClick={() => setToast(null)}>
          {toast} <span className="org__toast-close">✕</span>
        </div>
      )}
    </ToastCtx.Provider>
  )
}

export default function OrganizacionPage() {
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const [config, setConfig] = useState(null)
  const [workers, setWorkers] = useState([])
  const [loading, setLoading] = useState(true)
  // Ramiro, 12/11 11:45: "quitar el HOY... dejar solo la semana para dar algo de libertad" — las
  // tareas son de la semana, no de un día concreto. "Semana" es ahora la vista por defecto.
  const [view, setView] = useState('semana') // 'semana' | 'tareas' | 'normas' | 'compe'
  useTabParam('vista', v => ['semana', 'tareas', 'normas', 'compe'].includes(v), setView)
  // 20/12 (enlace desde "Estado de las zonas" en Estadísticas): ?fecha=AAAA-MM-DD abre esa
  // semana en el tablero, una vez, igual que ?open= en Eventos.
  const [searchParams, setSearchParams] = useSearchParams()
  const fechaParam = searchParams.get('fecha')
  const limpiarFechaParam = useCallback(() => {
    setSearchParams(prev => { const p = new URLSearchParams(prev); p.delete('fecha'); return p }, { replace: true })
  }, [setSearchParams])
  const [workerId, setWorkerId] = useState(() => {
    try { return Number(localStorage.getItem(WHOAMI_KEY)) || null } catch { return null }
  })

  const reloadWorkers = useCallback(() => {
    return api('GET', '/equipacion/workers').then(r => setWorkers(r.data || [])).catch(() => {})
  }, [])
  const reloadConfig = useCallback(() => {
    return api('GET', '/equipacion/config').then(r => setConfig(r.data)).catch(() => {})
  }, [])
  // 15/12 (Ramiro — "Organización tarda 10-15s en cargar", competitions pedido dos veces):
  // CompeResumenHoy y MiParteCompesHoy pedían cada una su propia copia de /equipacion/competitions
  // — una sola vez aquí, las dos la reciben como prop (sus propias llamadas a .../plan, que sí
  // dependen de cuáles sean, se quedan igual que estaban).
  const [competitions, setCompetitions] = useState([])
  useEffect(() => { api('GET', '/equipacion/competitions').then(r => setCompetitions(r.data || [])).catch(() => {}) }, [])
  // 17/12 ("cuadrícula de arañas por panel", punto 4): resumen para Álvaro/socios — una sola
  // carga aquí arriba, igual que competitions; PanelesModal (abierta desde una tarea) trae su
  // propia copia fresca y no toca esta, así que tras revisar/poner una araña el número de aquí
  // no se actualiza solo hasta volver a entrar o cambiar de vista (igual que el resto de
  // contadores de esta página, que tampoco llevan socket).
  const [panels, setPanels] = useState([])
  useEffect(() => { api('GET', '/equipacion/panels').then(r => setPanels(r.data || [])).catch(() => {}) }, [])

  useEffect(() => {
    Promise.all([api('GET', '/equipacion/config'), api('GET', '/equipacion/workers')])
      .then(([cfgRes, workersRes]) => {
        setConfig(cfgRes.data)
        setWorkers(workersRes.data || [])
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const chooseWorker = id => {
    setWorkerId(id)
    try { localStorage.setItem(WHOAMI_KEY, String(id)) } catch {}
  }
  // 17/11 §10:50 (cowork, sustituye el punto A.1 de §09:40): "«¿Quién eres?» no se bloquea
  // nunca. Cada uno elige en el selector y ya está." — el selector solo se PRERRELLENA la
  // primera vez (si nunca se ha elegido nada, ni siquiera "No soy yo"); después siempre se
  // puede volver a cambiar directamente desde el propio selector, sin pasos intermedios.
  // chooseWorker(null) deja en localStorage el texto "null" (no borra la clave), así que se
  // distingue de "nunca se ha tocado esto" (clave ausente) — si ya elegiste "— elige —" a
  // propósito, eso se respeta y no se vuelve a autorellenar en cada carga.
  // 25/11 17:xx (cowork): en un dispositivo compartido esto se quedaba con el último elegido EN
  // ESE ORDENADOR (Sara), así que los cambios de otra persona (Álvaro) se firmaban como Sara.
  // Ahora, si la sesión real (login de WordPress) corresponde a un trabajador, se preselecciona
  // siempre al cargar la página — por delante de lo recordado en localStorage, no solo la
  // primera vez — en vez de depender de que cada uno se acuerde de cambiarlo a mano.
  useEffect(() => {
    if (!config?.miWorkerId) return
    if (workerId !== config.miWorkerId) chooseWorker(config.miWorkerId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.miWorkerId])
  // Ramiro, 12/11 11:35: "ni Ana ni Edu ni Sara" pueden crear, editar, mover ni quitar tareas —
  // solo Álvaro (el jefe de equipación) o un socio. Antes `canManage` salía del selector local
  // de "quién soy" (`currentWorker?.isLead`), que cualquiera puede cambiar sin ninguna
  // comprobación real — "no basta con ocultar los botones". Ahora viene de
  // `config.esJefeOSocio`, que el backend calcula con la sesión real
  // (progreso_equip_es_jefe_o_socio()) y que esos mismos endpoints vuelven a comprobar por su
  // cuenta devolviendo 403 si no toca — esto solo decide qué botones se pintan.
  const currentWorker = workers.find(w => w.id === workerId)
  const userRole = window.blokesSiteData?.userRole
  const canEdit = ['profesor', 'gestion', 'socio'].includes(userRole)
  const canManage = !!config?.esJefeOSocio
  // 11/12 (bloque 0, "tiempos, horas por equipador..."): tipos de tarea (tiempos, periodicidad,
  // duración) y horas/días de cada equipador pasan a ser solo de un socio — ni Álvaro ni
  // gestión, que sí entran en canManage. El backend lo vuelve a exigir por su cuenta (403 si no
  // toca) en estos mismos endpoints — esto solo decide qué botones se pintan.
  const isSocio = userRole === 'socio'

  if (loading) return <div className="org"><p className="org__hint">Cargando...</p></div>
  // 19/12 (Ramiro, bug "Cannot read properties of null (reading 'taskTypes')"): sin sesión,
  // /equipacion/config da 401 y config se queda en null — antes cada vista accedía a config.x
  // sin "?" y reventaba toda la app ("Blokes no ha podido arrancar"). Un único aviso aquí, para
  // las tres vistas a la vez, en vez de parchear cada acceso.
  if (!config) return <div className="org"><p className="org__hint">Inicia sesión para ver Organización.</p></div>

  const currentWorkerName = currentWorker?.name

  return (
    <ToastProvider>
      <div className={`org${isMobile ? ' org--con-barra' : ''}`}>
        {/* Identidad ("¿quién soy?"), antes solo dentro de la vista "Hoy" que se ha quitado —
            sigue haciendo falta para firmar lo que se añade o cambia desde cualquier vista.
            17/11 §10:50 (cowork): el selector nunca se bloquea — siempre se puede elegir o
            cambiar directamente ahí, sin un paso intermedio de "No soy yo". */}
        <div className="org__who-row">
          <span className="org__hint">¿Quién eres? (solo para firmar lo que añadas o cambies)</span>
          <select
            className="org__whoami-select" value={workerId || ''}
            onChange={e => chooseWorker(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">— elige —</option>
            {workers.map(w => <option key={w.id} value={w.id}>{w.name}{w.eventual ? ' (solo compe)' : ''}</option>)}
          </select>
          {currentWorker?.isLead && <span className="org__who-name">· responsable</span>}
        </div>

        <div className="org__switch">
          <button className={`org__switch-btn${view === 'semana' ? ' org__switch-btn--active' : ''}`} aria-pressed={view === 'semana'} onClick={() => setView('semana')}>Semana</button>
          <button className={`org__switch-btn${view === 'tareas' ? ' org__switch-btn--active' : ''}`} aria-pressed={view === 'tareas'} onClick={() => setView('tareas')}>Tareas</button>
          <button className={`org__switch-btn${view === 'normas' ? ' org__switch-btn--active' : ''}`} aria-pressed={view === 'normas'} onClick={() => setView('normas')}>Normas</button>
          <button className={`org__switch-btn${view === 'compe' ? ' org__switch-btn--active' : ''}`} aria-pressed={view === 'compe'} onClick={() => setView('compe')}>Compe</button>
        </div>

        {canManage && <PanelesResumen panels={panels} />}

        <CompeResumenHoy workerId={workerId} competitions={competitions} onGoToCompe={() => setView('compe')} />

        {/* 17/11 punto A.6: "Compe de hoy" tiene que salir ARRIBA, no al final de los 5000 px de
            Semana — antes se pintaba después de SemanaView, con ningún motivo técnico para eso. */}
        {view === 'semana' && <MiParteCompesHoy config={config} competitions={competitions} />}

        {view === 'semana' && <SemanaView config={config} workers={workers} workerId={workerId} canEdit={canEdit} canManage={canManage} isSocio={isSocio} onWorkersChanged={reloadWorkers} onConfigChanged={reloadConfig} openDate={fechaParam} onDateOpened={limpiarFechaParam} />}
        {view === 'tareas' && <TareasView config={config} workers={workers} canManage={isSocio} onConfigChanged={reloadConfig} />}
        {view === 'normas' && <NormasView config={config} canManage={isSocio} onConfigChanged={reloadConfig} />}
        {view === 'compe' && <CompeView config={config} workers={workers} canManage={canManage} workerId={workerId} />}
      </div>

      {/* 17/11 punto A.5: barra fija abajo — a diferencia de .org__switch (que sube con el
          contenido y desaparece al hacer scroll en una lista larga), esta se queda siempre
          visible. Mismos 3 destinos que .org__switch (Semana/Normas/Compe, sin "Hoy": ya no
          existe como vista propia desde el 12/11, su sitio lo ocupa Semana) + "Crear bloke", la
          única de las 4 que es otra página entera (/tareas/crear-bloke), para no tener que
          volver al menú de arriba (el que no cabe y por eso hacía falta esto). */}
      {isMobile && (
        <nav className="org__bottombar">
          <button type="button" className={`org__bottombar-btn${view === 'semana' ? ' org__bottombar-btn--active' : ''}`} onClick={() => setView('semana')}>
            <span className="org__bottombar-icon">📋</span>Semana
          </button>
          <button type="button" className={`org__bottombar-btn${view === 'tareas' ? ' org__bottombar-btn--active' : ''}`} onClick={() => setView('tareas')}>
            <span className="org__bottombar-icon">🧰</span>Tareas
          </button>
          <button type="button" className={`org__bottombar-btn${view === 'normas' ? ' org__bottombar-btn--active' : ''}`} onClick={() => setView('normas')}>
            <span className="org__bottombar-icon">📖</span>Normas
          </button>
          <button type="button" className={`org__bottombar-btn${view === 'compe' ? ' org__bottombar-btn--active' : ''}`} onClick={() => setView('compe')}>
            <span className="org__bottombar-icon">🏆</span>Compe
          </button>
          <button type="button" className="org__bottombar-btn" onClick={() => navigate('/tareas/crear-bloke')}>
            <span className="org__bottombar-icon">➕</span>Crear bloke
          </button>
        </nav>
      )}
    </ToastProvider>
  )
}

// Tarjeta-resumen arriba de Hoy cuando hay una compe en curso (dentro de sus semanas de
// antelación), para que se note que existe sin tener que ir a la pestaña Compe a buscarla
// (Ramiro, 4/11 05:48: "no pude ver la compe que creamos" — abría siempre en Hoy y ahí no se veía
// nada de ella).
function CompeResumenHoy({ workerId, competitions, onGoToCompe }) {
  // Si hay "quién soy" elegido, cuenta solo lo suyo ("tu parte"); si no (Hoy ya no obliga a
  // elegir, Ramiro 5/11), cuenta lo de todo el equipo — nunca se queda sin número.
  const [pendientes, setPendientes] = useState(null)
  // 15/12 ("competitions pedido dos veces"): la lista ya la pide OrganizacionPage una sola vez y
  // la pasa como prop — aquí solo se busca la que está en curso y se pide SU plan.
  const hoy = todayStr()
  const comp = useMemo(() => (competitions || []).find(c => hoy <= c.compEndDate) || null, [competitions, hoy])
  useEffect(() => {
    if (!comp) { setPendientes(null); return }
    api('GET', `/equipacion/competitions/${comp.id}/plan`).then(p => {
      const tareas = workerId ? (p.data?.tasks || []).filter(t => String(t.workerId) === String(workerId)) : (p.data?.tasks || [])
      setPendientes(tareas.filter(t => !t.done).length)
    }).catch(() => {})
  }, [comp, workerId])
  if (!comp) return null
  const faltan = daysUntil(comp.compDate)
  const estadoFechas = faltan > 0 ? `Faltan ${faltan} día${faltan === 1 ? '' : 's'}` : faltan === 0 ? 'Es hoy' : 'En curso'
  const etiquetaPendientes = workerId ? 'tu parte' : 'equipo'
  return (
    <button className="org__compe-resumen" onClick={onGoToCompe}>
      <span className="org__compe-resumen-nombre">🏆 {comp.name}</span>
      <span className="org__compe-resumen-datos">
        {estadoFechas}{pendientes !== null ? ` · ${etiquetaPendientes}: ${pendientes} pendiente${pendientes === 1 ? '' : 's'}` : ''}
      </span>
      <span className="org__compe-resumen-flecha">→</span>
    </button>
  )
}


// Tareas de compe de HOY, agrupadas por persona (Ramiro, 5/11: Hoy ya no filtra por "quién
// soy" — esta sección tampoco debe hacerlo, se ve el reparto de todos igual que en el tablero
// de arriba). Antes era "Mi parte" (solo de la persona elegida, sin filtrar por fecha); ahora
// muestra a todo el equipo, solo lo de hoy — el resto de días de la compe se ve en la pestaña
// Compe → Plan.
function MiParteCompesHoy({ config, competitions }) {
  const [plans, setPlans] = useState({})
  const taskTypeById = useMemo(() => Object.fromEntries((config?.taskTypesTodos || config?.taskTypes || []).map(t => [t.id, t])), [config])
  const showToast = useToast()
  const today = todayStr()

  // 15/12 ("competitions pedido dos veces"): ya no se pide aquí — viene de OrganizacionPage.
  useEffect(() => {
    competitions.forEach(c => {
      api('GET', `/equipacion/competitions/${c.id}/plan`).then(r => setPlans(p => ({ ...p, [c.id]: r.data }))).catch(() => {})
    })
  }, [competitions])

  const toggleDone = async (taskId, done, compId) => {
    const antes = plans[compId]
    setPlans(p => ({ ...p, [compId]: { ...p[compId], tasks: p[compId].tasks.map(t => t.id === taskId ? { ...t, done } : t) } }))
    try { await api('PUT', `/equipacion/tasks/${taskId}`, { done }) }
    catch { showToast('No se ha podido guardar — deshecho.'); setPlans(p => ({ ...p, [compId]: antes })) }
  }

  const sections = competitions
    .map(c => ({ comp: c, hoy: (plans[c.id]?.tasks || []).filter(t => t.date === today) }))
    .filter(s => s.hoy.length > 0)
  if (sections.length === 0) return null

  return (
    <section className="org__section">
      <h3 className="org__section-title">Compe de hoy</h3>
      {sections.map(({ comp, hoy }) => {
        const porPersona = {}
        hoy.forEach(t => { (porPersona[t.workerName] = porPersona[t.workerName] || []).push(t) })
        return (
          <div key={comp.id}>
            {sections.length > 1 && <p className="org__hint">{comp.name}</p>}
            {Object.keys(porPersona).sort().map(nombre => (
              <div key={nombre}>
                <p className="org__mi-parte-semana">{nombre}</p>
                <ul className="org__task-list">
                  {porPersona[nombre].map(t => (
                    <li key={t.id} className={`org__task${t.done ? ' org__task--done' : ''}`}>
                      <label>
                        <input type="checkbox" checked={t.done} onChange={e => toggleDone(t.id, e.target.checked, comp.id)} />
                        <span className="org__task-name">{taskTypeById[t.taskTypeId]?.name || t.taskTypeId}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )
      })}
    </section>
  )
}

// v30 ("Poner bloques", rediseño — probado en vivo): cada bloque entra en la pila como una
// tarjeta más, junto a las tareas (mismo día calculado y mismo espacio de orden) — ya no es una
// lista aparte debajo de la columna. Se reordena con flechas (moverPieza), no con arrastre de
// ratón, para no tocar el arrastre de tareas que ya está probado y en producción.
const TIPO_BLOQUE_LABEL = { bloke: 'Bloque', intro: 'Intro', trave: 'Travesía' }

function BlockPileTile({
  block, holdsets, durationMin, onChanged, onMoveUp, onMoveDown, dragging, onPointerDown, onMarcarPuesto, onPublicarEnApp,
  diasSemana, onPinDay, onUnpin, pinning, config, canManage, subzonasElegibles,
}) {
  const [busy, setBusy] = useState(false)
  // 15/12 ("fijar a un día"): mismo patrón que TaskTile — "📌" fija el bloque al día elegido (de
  // los que trabaja esta persona esta semana); "Desfijar" lo devuelve al apilado automático.
  const [moviendoDia, setMoviendoDia] = useState(false)
  // 21/12 ("bloques ya fijados tienen que poder editarse"): tipo/color/subzona/presas, también
  // de los "sin especificar" del patrón — solo socios/Álvaro (canManage), ver BlockEditForm.
  const [editando, setEditando] = useState(false)
  // 15/12 ("Álvaro planifica, el equipador cambia cosas al ponerlo", puntos 2/3): "📝 Nota" propia
  // de este bloque — cambiosSinVer (automáticos + notas libres) ya vienen del backend sin ver;
  // amarillo aquí es solo un aviso rápido al pasar la vista, el "Visto ✓" de verdad vive en la
  // revisión de la cabecera de semana (punto 4), no en la propia tarjeta.
  const [escribiendoNota, setEscribiendoNota] = useState(false)
  const [notaTexto, setNotaTexto] = useState('')
  const cambiosSinVer = block.cambiosSinVer || []
  const guardarNota = async () => {
    const texto = notaTexto.trim()
    if (!texto) { setEscribiendoNota(false); return }
    setBusy(true)
    try { await api('POST', `/equipacion/blocks/${block.id}/nota`, { texto }); setNotaTexto(''); setEscribiendoNota(false); onChanged() }
    finally { setBusy(false) }
  }
  const holdsetNames = (block.holdSetIds || []).map(id => holdsets.find(h => h.id === id)?.name || `#${id}`).join(', ')
  const toggleUploaded = async () => {
    setBusy(true)
    try { await api('PUT', `/equipacion/blocks/${block.id}`, { uploadedWebapp: !block.uploadedWebapp }); onChanged() }
    finally { setBusy(false) }
  }
  // Bloques planificados (Ramiro, 11/11 04:27): decididos de antemano (grado + presas), pero
  // sin poner todavía — se marcan "puesto" cuando de verdad se equipan.
  // 13/12 ("bloques de equipación ↔ blokes de la app", punto 4): marcar puesto abre además el
  // diálogo de Crear bloke, ya relleno — onMarcarPuesto() se lo pide al componente padre.
  const marcarPuesto = async () => {
    setBusy(true)
    try { await api('PUT', `/equipacion/blocks/${block.id}`, { done: true }); onChanged(); onMarcarPuesto?.() }
    finally { setBusy(false) }
  }
  // 23/12 (Ramiro — "desmarcar un bloque como puesto, igual que Desmarcar hecha de las tareas"):
  // si ya tiene un bloke real publicado en la app (blokePostId), antes de desmarcar hace falta
  // elegir si el bloke se queda vivo en la app o si también se manda a la papelera — nunca
  // confirm() nativo, un aviso en la propia tarjeta (mismo patrón que TaskActionsMenu).
  const [confirmandoDesmarcar, setConfirmandoDesmarcar] = useState(false)
  const desmarcarPuesto = async (removeFromApp) => {
    setConfirmandoDesmarcar(false)
    setBusy(true)
    try { await api('PUT', `/equipacion/blocks/${block.id}`, { done: false, removeFromApp: !!removeFromApp }); onChanged() }
    finally { setBusy(false) }
  }
  // 23/12 (Ramiro, punto 1 — "nada de confirm() ni prompt() del navegador"): confirmación
  // dentro de la propia tarjeta, mismo patrón que "Desmarcar puesto" de arriba.
  const [confirmandoBorrar, setConfirmandoBorrar] = useState(false)
  const remove = async () => {
    setConfirmandoBorrar(false)
    setBusy(true)
    try { await api('DELETE', `/equipacion/blocks/${block.id}`); onChanged() }
    finally { setBusy(false) }
  }
  const tipo = block.tipo || 'bloke'
  // INTRO/TRAVE ya no son colores de la escala (ver progreso_equip_grades en el backend) — usan
  // su propia etiqueta y los colores grises que ya existían en GRADE_COLOR/GRADE_TEXTO_OSCURO.
  const sinEspecificar = block.grade === 'SIN_DEFINIR'
  const badgeKey = tipo === 'intro' ? 'INTRO' : tipo === 'trave' ? 'BLANCO' : block.grade
  const badgeLabel = sinEspecificar ? 'Bloque' : (tipo === 'bloke' ? block.grade : TIPO_BLOQUE_LABEL[tipo])
  return (
    <div
      className={`org__tile org__tile--bloque${!block.done ? ' org__block-row--planificado' : ''}${dragging ? ' org__tile--dragging' : ''}${cambiosSinVer.length ? ' org__tile--aviso' : ''}`}
      onPointerDown={onPointerDown}
      data-piece-id={block.id}
      data-piece-kind="block"
    >
      {/* 13/12 (fallo probado en vivo — "textos montados unos encima de otros"): fila en vez de
          columna apretujaba demasiados textos en el ancho de la tarjeta. Todo en líneas, una
          debajo de otra: tipo+color (chip), subzona+presas, tiempo grande, y al final el estado. */}
      <div className="org__tile-body org__tile-body--bloque">
        <span className="org__tile-bloque-linea1">
          <span className="org__block-grade" style={{ background: GRADE_COLOR[badgeKey] || '#ccc', color: textoSobreGrado(badgeKey) }}>{badgeLabel}</span>
          {!block.done && <span className="org__block-planificado-tag">planificado</span>}
          {block.pinned && <span className="org__block-planificado-tag" title="Fijado a este día: el apilado automático no lo mueve">📌 fijado</span>}
        </span>
        <span className="org__tile-name">{block.subzone ? `subzona ${block.subzone}` : 'sin especificar'}{block.panelLabel ? ` · panel ${block.panelLabel}` : ''}{holdsetNames ? ` · ${holdsetNames}` : ''}</span>
        {durationMin != null && <span className="org__tile-duration">{formatMinutosRestantes(durationMin)}</span>}
        <span className="org__tile-bloque-estado" onPointerDown={e => e.stopPropagation()}>
          {block.done ? (
            confirmandoDesmarcar ? (
              <span className="org__block-desmarcar-confirma">
                El bloke sigue publicado en la app.{' '}
                <button type="button" className="org__link-btn" onClick={() => desmarcarPuesto(false)} disabled={busy}>Desmarcar solo aquí (el bloke sigue en la app)</button>{' · '}
                <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => desmarcarPuesto(true)} disabled={busy}>Desmarcar y quitarlo de la app</button>{' · '}
                <button type="button" className="org__link-btn" onClick={() => setConfirmandoDesmarcar(false)} disabled={busy}>Cancelar</button>
              </span>
            ) : block.blokePostId ? (
              <span className="org__block-publicado">
                Publicado ✓ · <a href={`${WORDPRESS_URL}/?p=${block.blokePostId}`} target="_blank" rel="noopener noreferrer">ver bloke</a>
                {' · '}<button type="button" className="org__link-btn" onClick={() => setConfirmandoDesmarcar(true)} disabled={busy}>☐ Desmarcar puesto</button>
              </span>
            ) : block.uploadedWebapp ? (
              <label className="org__block-upload">
                <input type="checkbox" checked={block.uploadedWebapp} onChange={toggleUploaded} disabled={busy} />
                subido a la webapp
                {' · '}<button type="button" className="org__link-btn" onClick={() => desmarcarPuesto(false)} disabled={busy}>☐ Desmarcar puesto</button>
              </label>
            ) : (
              <span className="org__block-pendiente-publicar">
                Puesto · pendiente de publicar{' '}
                <button type="button" className="org__link-btn" onClick={onPublicarEnApp} disabled={busy}>Publicar en la app</button>
                {' · '}<button type="button" className="org__link-btn" onClick={() => desmarcarPuesto(false)} disabled={busy}>☐ Desmarcar puesto</button>
              </span>
            )
          ) : (
            <button type="button" className="org__link-btn" onClick={marcarPuesto} disabled={busy}>✓ Marcar puesto</button>
          )}
        </span>
        {/* 15/12 (punto 3): cambios automáticos y notas libres sin ver, en amarillo — el "Visto ✓"
            de verdad está en la revisión de la cabecera de semana, no aquí. */}
        {cambiosSinVer.length > 0 && (
          <span className="org__block-aviso">
            ⚠ {cambiosSinVer[cambiosSinVer.length - 1].mensaje}
            {cambiosSinVer.length > 1 ? ` (+${cambiosSinVer.length - 1} más)` : ''}
          </span>
        )}
      </div>
      {escribiendoNota ? (
        <div className="org__block-nota-form" onPointerDown={e => e.stopPropagation()}>
          <textarea autoFocus value={notaTexto} onChange={e => setNotaTexto(e.target.value)} placeholder="Escribe una nota…" rows={2} />
          <span className="org__tile-actions">
            <button type="button" className="org__link-btn" onClick={guardarNota} disabled={busy}>Guardar nota</button>
            <button type="button" className="org__link-btn" onClick={() => { setEscribiendoNota(false); setNotaTexto('') }} disabled={busy}>Cancelar</button>
          </span>
        </div>
      ) : editando ? (
        // 23/12 (Ramiro, punto 1 — "al pulsar 📝 abre un diálogo, no la tarjeta ampliada en la
        // columna"): mismo patrón de diálogo que PublicarBlokeModal — centrado en escritorio,
        // a pantalla completa en móvil (ver .org__modal-full en el CSS), nunca confirm()/prompt().
        <div className="org__modal-overlay" onClick={() => setEditando(false)}>
          <div className="org__modal-full" onClick={e => e.stopPropagation()}>
            <BlockEditForm
              block={block} config={config} holdsets={holdsets} subzonasElegibles={subzonasElegibles || []}
              onDone={() => { setEditando(false); onChanged() }} onCancel={() => setEditando(false)}
            />
          </div>
        </div>
      ) : moviendoDia ? (
        <select
          autoFocus
          onPointerDown={e => e.stopPropagation()}
          onChange={e => { setMoviendoDia(false); if (e.target.value) onPinDay?.(e.target.value) }}
          onBlur={() => setMoviendoDia(false)}
        >
          <option value="">— mover a… —</option>
          {(diasSemana || []).map(d => <option key={d.date} value={d.date}>{d.label}</option>)}
        </select>
      ) : confirmandoBorrar ? (
        <span className="org__tile-actions org__tile-actions--confirmar" onPointerDown={e => e.stopPropagation()}>
          ¿Borrar este bloque? No se puede deshacer.
          <button type="button" className="org__link-btn org__link-btn--danger" onClick={remove} disabled={busy}>Sí, borrar</button>
          <button type="button" className="org__link-btn" onClick={() => setConfirmandoBorrar(false)} disabled={busy}>No</button>
        </span>
      ) : (
        <span className="org__tile-actions" onPointerDown={e => e.stopPropagation()}>
          <button type="button" className="org__tile-icon-btn" onClick={onMoveUp} disabled={busy} title="Subir">↑</button>
          <button type="button" className="org__tile-icon-btn" onClick={onMoveDown} disabled={busy} title="Bajar">↓</button>
          {/* 21/12: "📌" fija o CAMBIA el día (sigue fijado al nuevo) — ya no se oculta cuando
              block.pinned es true, que antes solo dejaba desfijar sin poder cambiar de día. */}
          {(diasSemana || []).length > 0 && (
            <button type="button" className="org__tile-icon-btn" onClick={() => setMoviendoDia(true)} disabled={busy || pinning} title={block.pinned ? 'Cambiar de día (sigue fijado)' : 'Fijar a un día'}>📌</button>
          )}
          {block.pinned && (
            <button type="button" className="org__tile-icon-btn org__tile-icon-btn--pinned" onClick={() => onUnpin?.()} disabled={busy || pinning} title="Desfijar (volver al apilado automático)">🔓</button>
          )}
          {canManage && (
            <button type="button" className="org__tile-icon-btn" onClick={() => setEditando(true)} disabled={busy} title="Editar tipo/color/subzona">✎</button>
          )}
          <button type="button" className="org__tile-icon-btn" onClick={() => setEscribiendoNota(true)} disabled={busy} title="Nota">📝</button>
          <button type="button" className="org__tile-icon-btn org__tile-icon-btn--danger" onClick={() => setConfirmandoBorrar(true)} disabled={busy} title="Quitar">✕</button>
        </span>
      )}
    </div>
  )
}

// 13/12 ("bloques de equipación ↔ blokes de la app", punto 4): diálogo de Crear bloke de la
// app, reutilizado tal cual (mismas validaciones, compresión de vídeo, subida de imágenes),
// ya relleno a partir del bloque de equipación — a pantalla completa en móvil (ver CSS). Siempre
// crea (postId null): mientras el bloque de equipación no tenga blokePostId no hay nada que
// editar todavía, así que reabrir nunca puede duplicar (punto 6).
function PublicarBlokeModal({ block, workerName, holdsets, onClose, onPublished }) {
  const holdsetName = holdsets.find(h => h.id === (block.holdSetIds || [])[0])?.name || ''
  // 21/12 ("bloques sin especificar"): subzone=0 no es una subzona real — sin sala/subsala de
  // partida, para no preseleccionar una #0 inexistente en Crear bloke.
  const { sala, subsala } = block.subzone ? salaSubsalaDesdeSubzona(block.subzone) : { sala: undefined, subsala: undefined }
  const tipo = block.tipo || 'bloke'
  const color = tipo === 'trave' ? 'blanco' : tipo === 'intro' ? 'green' : (GRADE_TO_APP_COLOR[block.grade] || 'green')
  const initial = {
    postId: null,
    tipo, color, sala, subsala,
    equipador: equipadorSlugDesdeNombre(workerName),
    colorPresa: colorPresaSlugDesdeHoldset(holdsetName),
    description: '',
  }
  // 15/12 (Ramiro — "Álvaro planifica, el equipador cambia cosas al ponerlo", punto 1): al
  // guardar la ficha, compara lo publicado de verdad (resultado) con lo planificado en este
  // bloque (block.subzone/tipo/grade/holdSetIds) — si algo no coincide, manda los valores reales
  // para que el backend los deje guardados como "lo que hay" y registre cada diferencia (quién y
  // cuándo los pone progreso_equip_log_block_cambio_o_nota() en el servidor).
  const guardar = async (resultado) => {
    const realSubzone = Number(resultado.subsala) || block.subzone
    const realTipo = resultado.tipo || tipo
    const realGrade = realTipo === 'bloke' ? (APP_COLOR_TO_GRADE[resultado.color] || block.grade) : (realTipo === 'trave' ? 'BLANCO' : 'VERDE')
    const realHoldSetIds = holdsetIdsDesdeColorPresaSlug(resultado.colorPresa, holdsets)
    const cambios = []
    // 21/12 ("bloques sin especificar"): nunca hubo un plan de verdad que comparar — subzona/tipo/
    // color "cambiando" de SIN_DEFINIR/0 a lo publicado es la primera vez que se especifican, no
    // un cambio sobre lo planificado.
    if (block.grade !== 'SIN_DEFINIR') {
      if (realSubzone !== block.subzone) {
        cambios.push({ campo: 'subzone', mensaje: `Cambio: subzona #${realSubzone} (planificado: #${block.subzone}).` })
      }
      if (realTipo !== tipo) {
        cambios.push({ campo: 'tipo', mensaje: `Cambio: tipo ${TIPO_BLOQUE_LABEL[realTipo] || realTipo} (planificado: ${TIPO_BLOQUE_LABEL[tipo]}).` })
      }
      if (realGrade !== block.grade) {
        cambios.push({ campo: 'grade', mensaje: `Cambio: color ${realGrade} (planificado: ${block.grade}).` })
      }
    }
    const antesIds = [...(block.holdSetIds || [])].sort((a, b) => a - b)
    const despuesIds = [...realHoldSetIds].sort((a, b) => a - b)
    if (despuesIds.length && JSON.stringify(antesIds) !== JSON.stringify(despuesIds)) {
      const nombresAntes = nombresPresasDeString(antesIds.join(','), holdsets).join(', ') || 'ninguna'
      const nombresDespues = nombresPresasDeString(despuesIds.join(','), holdsets).join(', ') || 'ninguna'
      cambios.push({ campo: 'holdSetIds', mensaje: `Cambio: presas ${nombresDespues} (planificado: ${nombresAntes}).` })
    }
    try {
      await api('PUT', `/equipacion/blocks/${block.id}`, {
        blokePostId: resultado.postId, uploadedWebapp: true,
        realSubzone, realTipo, realGrade, realHoldSetIds,
        ...(cambios.length ? { cambios } : {}),
      })
    } finally {
      onPublished()
    }
  }
  return (
    <div className="org__modal-overlay" onClick={onClose}>
      <div className="org__modal-full" onClick={e => e.stopPropagation()}>
        <button type="button" className="org__modal-close" onClick={onClose}>✕ Cerrar</button>
        <BlokeEditor initial={initial} onSaved={guardar} />
      </div>
    </div>
  )
}

// 17/12 ("cuadrícula de arañas por panel"): abierta desde la tarjeta de "Revisar las arañas
// faltantes de cada panel" (modo 'revisar') o de "Poner arañas faltantes" (modo 'poner') — mismo
// selector zona→subzona→panel y misma cuadrícula en los dos casos, solo cambia qué hace tocar una
// casilla. Autónomo (carga su propio /equipacion/panels): ni SemanaView ni MisTareasMovil tienen
// que saber nada de paneles, igual que PublicarBlokeModal con los blokes.
// 19/12 (Ramiro, sobre a8fe780): pantalla completa (igual que PublicarBlokeModal), dibujo de
// panel de madera con botones redondos en vez de tabla de casillas, y vista espejo (desde atrás)
// para "Poner arañas faltantes" — los paneles ya NO se crean aquí (se quitó "+ Nuevo panel…"; se
// gestionan desde Tareas → editar "Revisar las arañas…", ver PanelesAdmin).
function PanelesModal({ modo, onClose }) {
  const [panels, setPanels] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [subzone, setSubzone] = useState('')
  const [numeroSel, setNumeroSel] = useState('')
  const [marcadas, setMarcadas] = useState(() => new Set())
  const [guardando, setGuardando] = useState(false)
  const [guardadoOk, setGuardadoOk] = useState(false)
  // Las arañas se ponen por detrás de la pared, así que "Poner" arranca viendo el panel en
  // espejo (como lo ve quien las pone); "Revisar" se hace siempre desde delante, sin alternar.
  const [vistaAtras, setVistaAtras] = useState(modo === 'poner')

  const cargar = useCallback(() => {
    setLoading(true)
    api('GET', '/equipacion/panels')
      .then(r => setPanels(r.data || []))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const panelesDeSubzone = subzone ? panels.filter(p => p.subzone === Number(subzone)) : []
  const panel = numeroSel ? panelesDeSubzone.find(p => p.numero === Number(numeroSel)) : null

  // Al cambiar de panel, la cuadrícula de "revisar" arranca con lo que ya está abierto (rojo) —
  // nunca con lo marcado en el panel anterior.
  useEffect(() => {
    setMarcadas(new Set((panel?.faltantes || []).map(f => f.coord)))
    setGuardadoOk(false)
  }, [panel?.id])

  const toggleCoord = coord => {
    if (modo !== 'revisar') return
    setMarcadas(prev => {
      const next = new Set(prev)
      if (next.has(coord)) next.delete(coord); else next.add(coord)
      return next
    })
  }

  const guardarPanel = async () => {
    if (!panel) return
    setGuardando(true); setError(null); setGuardadoOk(false)
    try {
      await api('POST', `/equipacion/panels/${panel.id}/guardar`, { coords: [...marcadas] })
      await cargar()
      setGuardadoOk(true)
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  const ponerSpider = async spider => {
    setError(null)
    try {
      await api('POST', `/equipacion/panel-spiders/${spider.id}/puesta`)
      cargar()
    } catch (e) { setError(e.message) }
  }

  // Columnas de fábrica (izda→dcha) o en espejo (dcha→izda, "vista desde atrás") — la letra de
  // cada columna (y por tanto la coordenada C4...) no cambia, solo el orden en que se dibujan.
  const colOrder = panel ? Array.from({ length: panel.cols }, (_, c) => c) : []
  if (vistaAtras) colOrder.reverse()

  return (
    <div className="org__modal-overlay" onClick={onClose}>
      <div className="org__modal-full org__modal-full--paneles" onClick={e => e.stopPropagation()}>
        <button type="button" className="org__modal-close" onClick={onClose}>✕ Cerrar</button>
        <h3>{modo === 'revisar' ? 'Revisar arañas por panel' : 'Poner arañas faltantes'}</h3>
        {error && <p className="org__error">{error}</p>}
        {loading ? <p>Cargando…</p> : (
          <>
            <p className="org__hint">
              Los paneles se numeran de derecha a izquierda, tal como se ven en el mapa de la cabecera
              (p. ej. Entrada: el panel 1 es el más cercano a la derecha).
            </p>
            <div className="org__panel-selector">
              <select value={subzone} onChange={e => { setSubzone(e.target.value); setNumeroSel('') }}>
                <option value="">— zona / subzona —</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map(n => (
                  <option key={n} value={n}>{SALA_LABEL[salaSubsalaDesdeSubzona(n).sala]} · {n}</option>
                ))}
              </select>
              <select value={numeroSel} onChange={e => setNumeroSel(e.target.value)} disabled={!subzone}>
                <option value="">— panel —</option>
                {panelesDeSubzone.map(p => (
                  <option key={p.id} value={p.numero}>
                    panel {p.numero} ({p.faltantes.length ? `${p.faltantes.length} pendiente${p.faltantes.length === 1 ? '' : 's'}` : 'sin pendientes'})
                  </option>
                ))}
              </select>
            </div>
            {subzone && panelesDeSubzone.length === 0 && (
              <p className="org__hint">Esta subzona todavía no tiene ningún panel — un socio los crea desde Tareas → editar "Revisar las arañas…".</p>
            )}

            {panel && (
              <div className="org__panel-wood">
                <div className="org__panel-wood-title">
                  {SALA_LABEL[salaSubsalaDesdeSubzona(panel.subzone).sala]}, subzona {panel.subzone} · panel {panel.numero}
                </div>
                <p className="org__hint">
                  {panel.lastRevisadoAt ? `Último revisado: ${fmtFechaHora(panel.lastRevisadoAt)} · ${panel.lastRevisadoBy}` : 'Todavía sin revisar.'}
                </p>
                {modo === 'poner' && (
                  <button type="button" className="org__link-btn" onClick={() => setVistaAtras(v => !v)}>
                    {vistaAtras ? '🔁 Ver desde delante' : '🔁 Ver desde atrás (como se ponen)'}
                  </button>
                )}
                <div className="org__panel-grid-wrap">
                  <div className="org__panel-grid-wood" style={{ gridTemplateColumns: `22px repeat(${panel.cols}, minmax(40px, 1fr))` }}>
                    <div className="org__panel-grid-cell org__panel-grid-cell--head" />
                    {colOrder.map(c => (
                      <div key={`h${c}`} className="org__panel-grid-cell org__panel-grid-cell--head">{letraColumna(c)}</div>
                    ))}
                    {Array.from({ length: panel.rows }).map((_, r) => (
                      <Fragment key={`row${r}`}>
                        <div className="org__panel-grid-cell org__panel-grid-cell--head">{r + 1}</div>
                        {colOrder.map(c => {
                          const coord = `${letraColumna(c)}${r + 1}`
                          const spider = (panel.faltantes || []).find(f => f.coord === coord)
                          const marcada = modo === 'revisar' ? marcadas.has(coord) : !!spider
                          return (
                            <button
                              key={coord} type="button"
                              className={`org__panel-spider${marcada ? ' org__panel-spider--roja' : ''}`}
                              onClick={() => (modo === 'revisar' ? toggleCoord(coord) : (spider && ponerSpider(spider)))}
                              disabled={modo === 'poner' && !spider}
                              title={coord}
                            >{marcada ? '🕷' : ''}</button>
                          )
                        })}
                      </Fragment>
                    ))}
                  </div>
                </div>
                {modo === 'revisar' ? (
                  <div className="org__panel-acciones org__panel-acciones--fija">
                    <button type="button" className="org__btn" onClick={guardarPanel} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar panel'}</button>
                    {guardadoOk && <span className="org__hint">Guardado ✓</span>}
                  </div>
                ) : (
                  <p className="org__hint">{(panel.faltantes || []).length ? 'Toca cada araña roja al ponerla.' : 'Sin arañas pendientes en este panel.'}</p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// 17/12 ("cuadrícula de arañas por panel", punto 4): total de arañas faltantes por sala, para
// Álvaro/socios — agrupa por subzone→sala (salaSubsalaDesdeSubzona(), la misma de Crear bloke) a
// partir del mismo /equipacion/panels que trae ya embebidas las pendientes de cada panel. Oculto
// del todo si no hay ninguna pendiente, para no ocupar sitio en el caso normal.
function PanelesResumen({ panels }) {
  const porSala = {}
  for (const p of panels) {
    const n = (p.faltantes || []).length
    if (!n) continue
    const sala = salaSubsalaDesdeSubzona(p.subzone).sala
    porSala[sala] = (porSala[sala] || 0) + n
  }
  const salas = ['entrada', 'sala_grande', 'cueva'].filter(s => porSala[s])
  if (!salas.length) return null
  return (
    <div className="org__paneles-resumen">
      <span className="org__hint">🕸 Arañas faltantes:</span>
      {salas.map(s => <span key={s} className="org__paneles-resumen-item">{SALA_LABEL[s]} {porSala[s]}</span>)}
    </div>
  )
}

function AddBlockForm({ config, holdsets, defaultZonaId, assignmentId, onDone, onCreated, onCancel }) {
  // 23/12 (Ramiro — "Crear bloque: zona y subzonas"): antes esto ofrecía a.subzones, el snapshot
  // guardado en la asignación al crearla, que se queda desfasado si luego cambia la zona de la
  // semana o las subzonas de una zona en Normas (bug real: toda la semana del 21/12 con solo
  // [5,6] pudiendo ser en verdad Salón derecha = 5,6,7). Ahora sale de config.zonasCatalog (el
  // mismo catálogo en vivo que usa el selector de zona de una tarea), con zona por defecto la de
  // la semana y subzona por defecto la primera de esa zona — igual que LooseTaskForm.
  const zonas = config.zonasCatalog || []
  const [zonaId, setZonaId] = useState(() => defaultZonaId ?? (zonas[0]?.id ?? ''))
  const subzonasDeZona = zonaId !== '' ? (zonas.find(z => z.id === Number(zonaId))?.subzonas || []) : (config.subzones || []).map(s => ({ subzone: s, nombre: null }))
  const [subzone, setSubzone] = useState(() => subzonasDeZona[0]?.subzone ?? (config.subzones || [])[0])
  const elegirZona = id => {
    setZonaId(id)
    const subs = (zonas.find(z => z.id === Number(id))?.subzonas || [])
    if (subs.length && !subs.some(s => s.subzone === subzone)) setSubzone(subs[0].subzone)
  }
  const [tipo, setTipo] = useState('bloke')
  const [grade, setGrade] = useState('VERDE')
  const [holdSetIds, setHoldSetIds] = useState([])
  // 24/12 ("paneles (punto C)"): catálogo de tablones de la zona elegida (numero+letra+medida) —
  // de momento solo el Pasillo lo tiene dado de alta, así que para el resto esto llega vacío y el
  // selector de panel ni se enseña (nada cambia hasta que esa zona tenga sus medidas en Normas).
  const [panelCatalog, setPanelCatalog] = useState([])
  const [panelLabel, setPanelLabel] = useState('')
  useEffect(() => {
    setPanelLabel('')
    if (!zonaId) { setPanelCatalog([]); return }
    let vivo = true
    api('GET', `/equipacion/panel-catalog?zonaId=${zonaId}`).then(r => { if (vivo) setPanelCatalog(r.data || []) }).catch(() => { if (vivo) setPanelCatalog([]) })
    return () => { vivo = false }
  }, [zonaId])
  // Bloques planificados (Ramiro, 11/11 04:27): la tabla grado→presas que Álvaro llevaba en
  // Notion, para decidir de antemano qué va en cada subzona antes de ponerlo de verdad.
  const [planificado, setPlanificado] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  // 13/12 (probado en vivo — "los ~70 juegos de presas salen todos a la vista, el formulario
  // mide 1.259 px"): buscador + los usados más recientemente primero (por este navegador).
  const [buscarHoldset, setBuscarHoldset] = useState('')
  const [recientes] = useState(holdsetsRecientesGet)
  const holdsetsOrdenados = useMemo(() => {
    const orden = new Map(recientes.map((id, i) => [id, i]))
    return [...holdsets].sort((a, b) => (orden.get(a.id) ?? Infinity) - (orden.get(b.id) ?? Infinity))
  }, [holdsets, recientes])
  const holdsetsFiltrados = buscarHoldset.trim()
    ? holdsetsOrdenados.filter(h => h.name.toLowerCase().includes(buscarHoldset.trim().toLowerCase()))
    : holdsetsOrdenados

  const toggleHoldSet = id => {
    setHoldSetIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  }

  const submit = async () => {
    setSaving(true); setError(null)
    try {
      const res = await api('POST', '/equipacion/blocks', { assignmentId, subzone, tipo, grade, holdSetIds, done: !planificado, panelLabel })
      if (res.warning) { window.alert(`⚠ ${res.warning}`) }
      if (holdSetIds.length) holdsetsRecientesAnadir(holdSetIds)
      // 13/12 (fallo probado en vivo): guardar sin "solo planificado" deja el bloque puesto
      // directamente — debe abrir el mismo diálogo de Crear bloke que al marcarlo con ✓.
      if (!planificado) onCreated?.({ id: res.id, subzone, tipo, grade, holdSetIds, done: true, panelLabel })
      onDone()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="org__add-form">
      <div className="org__add-row">
        <label>Zona</label>
        <select value={zonaId} onChange={e => elegirZona(e.target.value)}>
          {zonas.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
        </select>
      </div>
      <div className="org__add-row">
        <label>Subzona</label>
        <select value={subzone} onChange={e => setSubzone(Number(e.target.value))}>
          {subzonasDeZona.map(s => <option key={s.subzone} value={s.subzone}>#{s.subzone}{s.nombre ? ` · ${s.nombre}` : ''}</option>)}
        </select>
      </div>
      {/* 24/12 ("paneles (punto C)"): solo sale si esta zona ya tiene catálogo (de momento, el
          Pasillo) — opcional, "— sin panel —" por defecto. */}
      {panelCatalog.length > 0 && (
        <div className="org__add-row">
          <label>Panel</label>
          <select value={panelLabel} onChange={e => setPanelLabel(e.target.value)}>
            <option value="">— sin panel —</option>
            {panelCatalog.map(p => (
              <option key={p.id} value={p.label}>{p.label} · {p.medida}</option>
            ))}
          </select>
        </div>
      )}
      <div className="org__add-row">
        <label>Tipo</label>
        <select value={tipo} onChange={e => setTipo(e.target.value)}>
          <option value="bloke">Bloque</option>
          <option value="intro">Intro</option>
          <option value="trave">Travesía</option>
        </select>
      </div>
      {tipo === 'bloke' && (
        <div className="org__add-row">
          <label>Color</label>
          <select value={grade} onChange={e => setGrade(e.target.value)}>
            {config.grades.filter(g => g.planificado).map(g => <option key={g.color} value={g.color}>{g.color} ({g.range})</option>)}
          </select>
        </div>
      )}
      <div className="org__add-row">
        <label><input type="checkbox" checked={planificado} onChange={e => setPlanificado(e.target.checked)} /> Solo planificado (lo pondré luego)</label>
      </div>
      <div className="org__add-row org__add-row--holdsets">
        <label>Juego(s) de presas</label>
        <input
          type="text" className="org__holdset-buscar" placeholder="Buscar juego de presas…"
          value={buscarHoldset} onChange={e => setBuscarHoldset(e.target.value)}
        />
        <div className="org__holdset-chips">
          {holdsetsFiltrados.map(h => (
            <button
              key={h.id} type="button"
              className={`org__holdset-chip${holdSetIds.includes(h.id) ? ' org__holdset-chip--on' : ''}`}
              onClick={() => toggleHoldSet(h.id)}
            >{h.name}</button>
          ))}
          {holdsetsFiltrados.length === 0 && <p className="org__hint">Ningún juego de presas coincide con «{buscarHoldset}».</p>}
        </div>
      </div>
      {error && <p className="org__error">{error}</p>}
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Guardando...' : planificado ? 'Planificar' : 'Guardar bloque'}</button>
      </div>
    </div>
  )
}

// 21/12 (Ramiro — "bloques ya fijados tienen que poder editarse desde la tarjeta"): tipo/color/
// subzona de un bloque YA CREADO (incluido uno "sin especificar" del patrón) — solo socios o
// Álvaro (progreso_equip_es_jefe_o_socio en el backend). No toca el día (eso lo hace "📌" en la
// propia tarjeta) ni las presas de forma obligatoria.
function BlockEditForm({ block, config, holdsets, subzonasElegibles, onDone, onCancel }) {
  const [subzone, setSubzone] = useState(block.subzone || subzonasElegibles[0])
  const [tipo, setTipo] = useState(block.tipo || 'bloke')
  const [grade, setGrade] = useState(block.grade && block.grade !== 'SIN_DEFINIR' ? block.grade : 'VERDE')
  const [holdSetIds, setHoldSetIds] = useState(block.holdSetIds || [])
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const toggleHoldSet = id => setHoldSetIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])

  // 24/12 ("paneles (punto C)"): BlockEditForm no tiene selector de Zona (solo Subzona) — la zona
  // se busca por qué zona de config.zonasCatalog incluye esta subzona, igual que hace el mapa de
  // Normas. Si se cambia de subzona a otra que cae en otra zona (p. ej. de Entrada a Sala Grande),
  // el panel elegido deja de tener sentido y se limpia.
  const zonaIdDeSubzone = sz => (config.zonasCatalog || []).find(z => (z.subzonas || []).some(s => s.subzone === sz))?.id ?? ''
  const [panelCatalog, setPanelCatalog] = useState([])
  const [panelLabel, setPanelLabel] = useState(block.panelLabel || '')
  useEffect(() => {
    const zonaId = zonaIdDeSubzone(subzone)
    if (!zonaId) { setPanelCatalog([]); return }
    let vivo = true
    api('GET', `/equipacion/panel-catalog?zonaId=${zonaId}`).then(r => { if (vivo) setPanelCatalog(r.data || []) }).catch(() => { if (vivo) setPanelCatalog([]) })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subzone])
  const subzonaAnterior = useRef(subzone)
  useEffect(() => {
    if (subzonaAnterior.current !== subzone && zonaIdDeSubzone(subzonaAnterior.current) !== zonaIdDeSubzone(subzone)) setPanelLabel('')
    subzonaAnterior.current = subzone
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subzone])

  const submit = async () => {
    setSaving(true); setError(null)
    try {
      await api('PUT', `/equipacion/blocks/${block.id}`, { tipo, grade, subzone, holdSetIds, panelLabel })
      onDone()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="org__add-form" onPointerDown={e => e.stopPropagation()}>
      <div className="org__add-row">
        <label>Subzona</label>
        <select value={subzone} onChange={e => setSubzone(Number(e.target.value))}>
          <option value={0}>sin especificar</option>
          {subzonasElegibles.map(s => <option key={s} value={s}>#{s}</option>)}
        </select>
      </div>
      {panelCatalog.length > 0 && (
        <div className="org__add-row">
          <label>Panel</label>
          <select value={panelLabel} onChange={e => setPanelLabel(e.target.value)}>
            <option value="">— sin panel —</option>
            {panelCatalog.map(p => (
              <option key={p.id} value={p.label}>{p.label} · {p.medida}</option>
            ))}
          </select>
        </div>
      )}
      <div className="org__add-row">
        <label>Tipo</label>
        <select value={tipo} onChange={e => setTipo(e.target.value)}>
          <option value="bloke">Bloque</option>
          <option value="intro">Intro</option>
          <option value="trave">Travesía</option>
        </select>
      </div>
      {tipo === 'bloke' && (
        <div className="org__add-row">
          <label>Color</label>
          <select value={grade} onChange={e => setGrade(e.target.value)}>
            {config.grades.filter(g => g.planificado).map(g => <option key={g.color} value={g.color}>{g.color} ({g.range})</option>)}
          </select>
        </div>
      )}
      <div className="org__add-row org__add-row--holdsets">
        <label>Juego(s) de presas</label>
        <div className="org__holdset-chips">
          {holdsets.map(h => (
            <button
              key={h.id} type="button"
              className={`org__holdset-chip${holdSetIds.includes(h.id) ? ' org__holdset-chip--on' : ''}`}
              onClick={() => toggleHoldSet(h.id)}
            >{h.name}</button>
          ))}
        </div>
      </div>
      {error && <p className="org__error">{error}</p>}
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Guardando...' : 'Guardar cambios'}</button>
      </div>
    </div>
  )
}

// v30 ("Poner bloques", rediseño — probado en vivo): en la cabecera de cada persona, debajo del
// contador de horas — cuántos bloques le quedan por CREAR esta semana (null = el apartado no
// sale, "esta semana no toca poner bloques"). Subir/bajar/quitar el número es solo de Álvaro o
// un socio; "+ Añadir bloque" sigue abierto a cualquiera, como ya estaba.
function PonerBloquesHeader({ a, worker, canManage, config, holdsets, addingBlockFor, setAddingBlockFor, weekZonaId, onChanged, onBlockCreated }) {
  const [busy, setBusy] = useState(false)
  const activar = async () => {
    setBusy(true)
    try { await api('PUT', `/equipacion/assignments/${a.id}`, { blocksObjetivo: 1 }); onChanged() }
    finally { setBusy(false) }
  }
  const ajustar = async delta => {
    setBusy(true)
    try { await api('PUT', `/equipacion/assignments/${a.id}`, { blocksObjetivo: Math.max(0, (a.blocksObjetivo ?? 0) + delta) }); onChanged() }
    finally { setBusy(false) }
  }
  const quitar = async () => {
    setBusy(true)
    try { await api('PUT', `/equipacion/assignments/${a.id}`, { blocksObjetivoQuitar: true }); onChanged() }
    finally { setBusy(false) }
  }
  const tiempoBloque = worker?.timePerBlockMin || null
  // 19/12 ("Subzonas más visual", punto 5): lo que no se terminó de la semana anterior, visible
  // tanto en escritorio como en el móvil (este componente es compartido) — regla interna, sin
  // ningún texto de norma, solo el aviso aquí.
  const pendienteAnterior = a.pendienteSemanaAnterior?.total > 0 && (
    <p className="org__assignment-tasks org__assignment-tasks--pendiente">
      ⏳ Pendiente de la semana anterior: {a.pendienteSemanaAnterior.total} bloque{a.pendienteSemanaAnterior.total === 1 ? '' : 's'}
    </p>
  )
  if (a.blocksObjetivo === null) {
    // Probado en vivo (12/12): el botón iba pegado al "+ Tarea" de debajo — en su propio
    // párrafo (como el resto de botones de la cabecera) queda cada uno en su línea.
    return canManage ? (
      <>
        {pendienteAnterior}
        <p className="org__bloques-objetivo">
          <button type="button" className="org__link-btn" onClick={activar} disabled={busy}>Poner bloques</button>
        </p>
      </>
    ) : (pendienteAnterior || null)
  }
  return (
    <div className="org__bloques-objetivo-bloque">
      {pendienteAnterior}
      <p className="org__bloques-objetivo">
        <span className="org__bloques-objetivo-label">
          Poner bloques: <strong>{a.blocksObjetivo}</strong>{a.blocksObjetivo === 0 ? ' ✓' : ''}
        </span>
        {canManage && (
          <span className="org__bloques-objetivo-controles">
            <button type="button" className="org__tile-icon-btn" onClick={() => ajustar(-1)} disabled={busy || a.blocksObjetivo <= 0}>−</button>
            <button type="button" className="org__tile-icon-btn" onClick={() => ajustar(1)} disabled={busy}>+</button>
            <button type="button" className="org__tile-icon-btn" onClick={quitar} disabled={busy} title="Quitar esta semana">✕</button>
          </span>
        )}
      </p>
      {/* Probado en vivo (12/12): se nota que resta tiempo al resto de tareas — se actualiza
          solo al cambiar el número (mismo a.blocksObjetivo) o al añadir bloques (onChanged). */}
      <p className="org__bloques-objetivo-tiempo">
        {tiempoBloque
          ? `${formatMinutosRestantes(tiempoBloque)} por bloque · ${formatMinutosRestantes(tiempoBloque * a.blocksObjetivo)} de su semana`
          : 'sin tiempo por bloque (lo pone un socio en "editar horas")'}
      </p>
      {addingBlockFor === a.id ? (
        <AddBlockForm
          config={config} holdsets={holdsets} defaultZonaId={weekZonaId} assignmentId={a.id}
          onDone={() => { setAddingBlockFor(null); onChanged() }}
          onCreated={block => onBlockCreated?.(block)}
          onCancel={() => setAddingBlockFor(null)}
        />
      ) : <button type="button" className="org__add-btn" onClick={() => setAddingBlockFor(a.id)}>+ Añadir bloque</button>}
    </div>
  )
}

// ─── Semana ───────────────────────────────────────────────────────────
function SemanaView({ config, workers, workerId, canEdit, canManage, isSocio, onWorkersChanged, onConfigChanged, openDate, onDateOpened }) {
  const isMobile = useIsMobile()
  const [weeks, setWeeks] = useState([])
  const [detail, setDetail] = useState(null)
  const [showCreate, setShowCreate] = useState(false)
  const [createDate, setCreateDate] = useState(null)
  const [showWorkers, setShowWorkers] = useState(false)
  const [showHistorico, setShowHistorico] = useState(false)
  // Ramiro 12/11 11:45: con la vista "Hoy" quitada, registrar bloques (fotos, grado, presas) se
  // hace desde aquí — mismo "+ Añadir bloque" que tenía Hoy, abierto a cualquier profe/gestión
  // (no restringido por canManage, es trabajo propio, no edición de tareas de otros).
  const [holdsets, setHoldsets] = useState([])
  const [addingBlockFor, setAddingBlockFor] = useState(null)
  // 13/12 ("bloques de equipación ↔ blokes de la app"): { block, workerName } del bloque que se
  // está publicando/reabriendo ahora mismo — null = diálogo cerrado.
  const [publicando, setPublicando] = useState(null)
  // 15/12 ("Álvaro planifica, el equipador cambia cosas al ponerlo", punto 4): revisión de
  // cambios/notas sin ver de toda la semana — abre/cierra la lista de la cabecera.
  const [verRevision, setVerRevision] = useState(false)
  // 21/12 ("bloques sin especificar"): `${assignmentId}|${date}` mientras se crea, para
  // desactivar el botón y no crear varios de golpe con un doble click.
  const [creandoSinEspecificar, setCreandoSinEspecificar] = useState(null)
  useEffect(() => { api('GET', '/equipacion/holdsets').then(r => setHoldsets(r.data || [])).catch(() => {}) }, [])
  // Las semanas de prueba no salen en la lista normal del equipo (cowork las necesita para
  // probar sin dejar residuos) — este botón las enseña aparte para poder gestionarlas.
  const [showTest, setShowTest] = useState(false)
  // "Dar por cerradas las arrastradas de antes de..." (cowork, 17/11 10:40, urgente).
  const [showCerrar, setShowCerrar] = useState(false)
  // 17/11 punto B.3: filtro del tablero de escritorio — "Todas / Pendientes / Retrasadas".
  const [filtroTablero, setFiltroTablero] = useState('todas')
  const showToast = useToast()

  // Calendario de semanas + rotación de zonas (Ramiro, 12/11 09:31): tira de 4 semanas —
  // anterior, la seleccionada (empieza siendo la actual), y 2 siguientes.
  const [selectedDate, setSelectedDate] = useState(() => mondayOf(todayStr()))
  const [zonas, setZonas] = useState([])
  const [showZonas, setShowZonas] = useState(false)
  const reloadZonas = useCallback(() => {
    api('GET', '/equipacion/zonas').then(r => setZonas(r.data?.zonas || [])).catch(() => {})
  }, [])
  useEffect(() => { reloadZonas() }, [reloadZonas])

  const selectWeek = date => {
    setSelectedDate(date)
    const w = weeks.find(x => x.startDate === date)
    if (w) openWeek(w.id)
    else setDetail(null)
  }
  const askCreateAt = date => {
    setSelectedDate(date)
    setCreateDate(date)
    setDetail(null)
    setShowCreate(true)
  }

  // 15/12 (Ramiro — "Organización tarda 10-15s en cargar"): el listado ya trae embebido el
  // detalle de la semana de hoy (detalleActual, ver progreso_equip_get_weeks() en el backend) —
  // se guarda aparte y solo se consume UNA vez, en el efecto de abajo, para no pisar una semana
  // distinta que ya esté abierta la próxima vez que se recargue el listado (crear semana, +
  // Persona, etc. también llaman a reloadWeeks()).
  const [detalleActualPrefetch, setDetalleActualPrefetch] = useState(null)
  const reloadWeeks = useCallback(() => {
    api('GET', `/equipacion/weeks${showTest ? '?test=1' : ''}`)
      .then(r => { setWeeks(r.data || []); setDetalleActualPrefetch(r.detalleActual || null) })
      .catch(() => showToast('No se ha podido cargar la lista de semanas.'))
  }, [showTest, showToast])
  useEffect(() => { reloadWeeks() }, [reloadWeeks])

  // Ramiro 12/11 11:45: "Semana" es ahora la vista por defecto, "abierta en la semana actual" —
  // antes había que tocar la tira a mano (cowork, 12/11 10:20: "sale «Toca una semana...»").
  useEffect(() => {
    if (detail || showCreate) return
    const w = weeks.find(x => x.startDate === selectedDate)
    if (!w) return
    // Mismos datos que pediría openWeek(w.id), ya en la respuesta del listado — se pinta sin el
    // segundo viaje de ida y vuelta. Si no coincide (semana distinta, o no vino embebida), cae al
    // camino de siempre.
    if (detalleActualPrefetch && detalleActualPrefetch.id === w.id) { setDetail(detalleActualPrefetch); return }
    openWeek(w.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weeks, selectedDate])

  // Enlace desde "Estado de las zonas" (Estadísticas, 20/12): ?fecha=AAAA-MM-DD abre esa semana
  // una vez (si ya existe) y limpia el parámetro, igual que ?open= en Eventos.
  useEffect(() => {
    if (!openDate || !weeks.length) return
    selectWeek(openDate)
    onDateOpened?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDate, weeks])

  // Si se pide abrir otra semana (o recargar la misma) antes de que responda la petición
  // anterior, esa respuesta vieja no debe pisar a la nueva al llegar tarde — guardamos solo la
  // del último `openWeek` pedido (cowork, 3/11 11:30: sospecha de que el tablero se quedaba con
  // datos de otra semana).
  const openWeekSeq = useRef(0)
  const openWeek = id => {
    const seq = ++openWeekSeq.current
    return api('GET', `/equipacion/weeks/${id}`)
      .then(r => { if (seq === openWeekSeq.current) setDetail(r.data) })
      .catch(() => showToast('No se ha podido abrir la semana.'))
  }
  const taskTypeById = useMemo(() => Object.fromEntries((config?.taskTypesTodos || config?.taskTypes || []).map(t => [t.id, t])), [config])
  const workerById = useMemo(() => Object.fromEntries(workers.map(w => [w.id, w])), [workers])
  // 23/11 06:40, punto 2/5: mismo selector de equipadores (y mismo localStorage) que el plan de
  // la compe — oculta columnas enteras del tablero, nunca tareas sueltas dentro de una visible.
  const myName = useMemo(() => workerById[workerId]?.name || null, [workerById, workerId])
  // 11/12: los chips de "Semana" solo deben salir con quien tiene columna en ESTA semana (no
  // con todos los activos del club) — si no, aparecen gente que no está en el tablero (Javi,
  // Sigurd, Álvaro V...). El plan de la compe tiene su propio cálculo aparte y no se toca.
  const nombresEquipo = useMemo(() => (detail?.assignments || []).map(a => a.workerName).sort(), [detail])
  const filtroEquip = useFiltroEquipadores(nombresEquipo, myName)
  const boardRef = useRef(null)
  // 15/12 ("Álvaro planifica, el equipador cambia cosas al ponerlo", punto 4): cambios/notas sin
  // ver de todos los bloques de la semana abierta, para el aviso "N cambios por revisar" de la
  // cabecera — ya vienen del propio detail (get_week_detail), no hace falta otra llamada.
  const cambiosPendientes = useMemo(() => (
    (detail?.assignments || []).flatMap(a => (a.blocks || []).flatMap(b => (b.cambiosSinVer || []).map(c => ({
      ...c, workerName: a.workerName, blockId: b.id, subzone: b.subzone,
    }))))
  ), [detail])
  const marcarVisto = async logId => {
    try { await api('POST', `/equipacion/block-log/${logId}/visto`) } catch { showToast('No se ha podido marcar como visto.') }
    await openWeek(detail.id)
  }
  // 23/12 (Ramiro — "las notas de un bloque solo se pueden añadir, falta editar y borrar"): solo
  // sobre notas libres (tipo==='nota'), nunca sobre un cambio automático — eso lo filtra ya el
  // propio backend (progreso_equip_update_block_nota()/progreso_equip_delete_block_nota()).
  const [editandoNotaBloque, setEditandoNotaBloque] = useState(null) // { id, texto }
  const guardarNotaBloque = async () => {
    const { id, texto } = editandoNotaBloque
    if (!texto.trim()) return
    try { await api('PUT', `/equipacion/block-log/${id}`, { texto: texto.trim() }) } catch (e) { showToast(e.message || 'No se ha podido guardar la nota.') }
    setEditandoNotaBloque(null)
    await openWeek(detail.id)
  }
  const borrarNotaBloque = async logId => {
    try { await api('DELETE', `/equipacion/block-log/${logId}`) } catch (e) { showToast(e.message || 'No se ha podido borrar la nota.') }
    await openWeek(detail.id)
  }

  // 21/12 (Ramiro, "bloques sin especificar"): solo día + persona, sin color ni subzona — un
  // "+ bloque" por click, tantas veces como bloques quiera dejar sin especificar ese día.
  const anadirBloqueSinEspecificar = async (assignmentId, date) => {
    const key = `${assignmentId}|${date}`
    setCreandoSinEspecificar(key)
    try {
      await api('POST', '/equipacion/blocks', { assignmentId, blockDate: date, sinEspecificar: true, done: false })
      await openWeek(detail.id)
    } catch (e) {
      showToast(e.message || 'No se ha podido crear el bloque.')
    } finally {
      setCreandoSinEspecificar(null)
    }
  }

  // Tarea propuesta por el sistema, pero fijada "se puede mover si se
  // quiere" — cambiar de persona o de día, siempre dentro de esta semana.
  const [moving, setMoving] = useState(false)
  const reassignTask = async (taskId, assignmentId, date) => {
    setMoving(true)
    try { await api('PUT', `/equipacion/tasks/${taskId}`, { assignmentId, date, byWorkerId: workerId }) } catch { showToast('No se ha podido mover la tarea.') }
    await openWeek(detail.id)
    setMoving(false)
  }
  // 12/12 (fase 2, bloque 6): orden de "hacerlo" dentro de la columna de una persona — soltar una
  // tarjeta encima de otra la coloca justo delante; las flechas del móvil intercambian con la
  // vecina. Mismo endpoint para las dos — persiste sort_order, nunca la fecha (eso lo recalcula
  // solo progreso_equip_get_week_detail() la próxima vez que se lea la semana).
  // v30/v31: el servidor comparte un único espacio de sort_order entre tareas y bloques (`items:
  // [{kind, id}]`) — el arrastre de ratón del escritorio (probado en vivo, "que los bloques
  // también se puedan arrastrar entre días, como las tareas") reordena cualquier pieza (tarea o
  // bloque) respecto a cualquier otra, dentro de la misma columna.
  const reorderPieceTo = async (assignmentId, kind, id, targetKind, targetId, after = false) => {
    const assignment = detail.assignments.find(a => a.id === assignmentId)
    if (!assignment) return
    const items = piezasAssignment(assignment)
      .sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0) || (x.date || '\uffff').localeCompare(y.date || '\uffff'))
      .map(p => ({ kind: p.kind, id: p.id }))
    const from = items.findIndex(p => p.kind === kind && p.id === id)
    if (from === -1) return
    items.splice(from, 1)
    let to = items.findIndex(p => p.kind === targetKind && p.id === targetId)
    if (to === -1) to = items.length
    else if (after) to += 1
    items.splice(to, 0, { kind, id })
    try { await api('POST', `/equipacion/assignments/${assignmentId}/orden`, { items }) } catch (e) { showToast(e.message); return }
    await openWeek(detail.id)
  }
  // Flechas (móvil para tareas, y también los bloques en ambas vistas — sin arrastre de ratón
  // para no tocar el sistema de drag de tareas del escritorio, ya probado en vivo).
  const moverPieza = async (assignmentId, kind, id, delta) => {
    const assignment = detail.assignments.find(a => a.id === assignmentId)
    if (!assignment) return
    const items = ordenarPiezasMovil(piezasAssignment(assignment), todayStr()).map(p => ({ kind: p.kind, id: p.id }))
    const idx = items.findIndex(p => p.kind === kind && p.id === id)
    const swapWith = idx + delta
    if (idx === -1 || swapWith < 0 || swapWith >= items.length) return
    ;[items[idx], items[swapWith]] = [items[swapWith], items[idx]]
    try { await api('POST', `/equipacion/assignments/${assignmentId}/orden`, { items }) } catch (e) { showToast(e.message); return }
    await openWeek(detail.id)
  }
  const moverTarea = (assignmentId, taskId, delta) => moverPieza(assignmentId, 'task', taskId, delta)
  // "📌 Mover a…"/"Desfijar" (NOTAS_PARA_CODE_tareas_movil.md, "fijar una tarea o bloque a un
  // día"): fijar manda la fecha elegida junto con pinned:true en la misma llamada; desfijar solo
  // quita pinned, sin tocar la fecha — progreso_equip_recalcular_apilado_semana() es quien de
  // verdad respeta la fijación (una pieza fijada nunca se mueve sola, solo resta de la
  // capacidad del día en el que está).
  const [pinningId, setPinningId] = useState(null)
  const pinTask = async (taskId, date) => {
    setPinningId(taskId)
    try { await api('PUT', `/equipacion/tasks/${taskId}`, { date, pinned: true }) } catch { showToast('No se ha podido fijar la tarea.') }
    await openWeek(detail.id)
    setPinningId(null)
  }
  const unpinTask = async taskId => {
    setPinningId(taskId)
    try { await api('PUT', `/equipacion/tasks/${taskId}`, { pinned: false }) } catch { showToast('No se ha podido desfijar la tarea.') }
    await openWeek(detail.id)
    setPinningId(null)
  }
  const pinBlock = async (blockId, date) => {
    setPinningId(blockId)
    try { await api('PUT', `/equipacion/blocks/${blockId}`, { date, pinned: true }) } catch { showToast('No se ha podido fijar el bloque.') }
    await openWeek(detail.id)
    setPinningId(null)
  }
  const unpinBlock = async blockId => {
    setPinningId(blockId)
    try { await api('PUT', `/equipacion/blocks/${blockId}`, { pinned: false }) } catch { showToast('No se ha podido desfijar el bloque.') }
    await openWeek(detail.id)
    setPinningId(null)
  }
  // 23/12 (Ramiro — "las notas de una tarea se pueden cambiar pero borrarlas no está claro"):
  // notas:'' ya borra la nota de verdad en el backend (progreso_equip_update_task() hace unset
  // del campo si llega vacío) — solo faltaba una "×" directa en la tarjeta, sin tener que abrir
  // el diálogo de editar para vaciar el campo a mano.
  const borrarNotaTarea = async taskId => {
    try { await api('PUT', `/equipacion/tasks/${taskId}`, { notas: '' }) } catch { showToast('No se ha podido borrar la nota.') }
    await openWeek(detail.id)
  }
  const toggleTaskDone = async (taskId, done) => {
    setDetail(d => ({
      ...d,
      assignments: d.assignments.map(a => ({
        ...a,
        tasks: a.tasks.map(t => t.id === taskId ? { ...t, done, doneAt: done ? new Date().toISOString() : null } : t),
      })),
    }))
    try { await api('PUT', `/equipacion/tasks/${taskId}`, { done }) } catch { showToast('No se ha podido guardar — deshecho.'); openWeek(detail.id) }
  }

  // Las tareas no se cancelan: solo se mueven a la semana siguiente, y
  // quedan marcadas "retrasada" para que no se pierda el histórico.
  const [postponing, setPostponing] = useState(null)
  const postponeTask = async taskId => {
    setPostponing(taskId)
    try { await api('POST', `/equipacion/tasks/${taskId}/postpone`) } catch { showToast('No se ha podido posponer la tarea.') }
    await openWeek(detail.id)
    setPostponing(null)
  }

  // Quitar una tarea de verdad (NOTAS_PARA_CODE_equipacion.md, 3/11 11:30) — distinto de
  // "→ Semana siguiente", que la mueve. Solo Álvaro o un socio (canManage, Ramiro 12/11 11:35).
  const [deletingTask, setDeletingTask] = useState(null)
  // Cowork, 17/11 09:40 punto 3: en el ⋯ del móvil (hoja inferior) queda mejor confirmar DENTRO
  // de la propia hoja («¿Quitar? Sí/No») que con el window.confirm() nativo — `alreadyConfirmed`
  // deja que la vista móvil se salte este confirm porque ya lo hizo ella misma; el botón del
  // tablero de escritorio sigue llamando sin el segundo argumento, así que ahí no cambia nada.
  const deleteTask = async (taskId, alreadyConfirmed = false) => {
    if (!alreadyConfirmed && !window.confirm('¿Quitar esta tarea? No se puede deshacer.')) return
    setDeletingTask(taskId)
    try { await api('DELETE', `/equipacion/tasks/${taskId}`) } catch { showToast('No se ha podido quitar la tarea.') }
    await openWeek(detail.id)
    setDeletingTask(null)
  }

  // 19/12 ("Cada día hasta terminar"): "Terminado del todo" en la tarjeta — cierra el ciclo de
  // esta tarea y borra sus futuras pendientes, mismo permiso que marcar "hecha" (cualquier
  // equipador puede cerrar su propio ciclo).
  const [cerrandoCiclo, setCerrandoCiclo] = useState(null)
  const cerrarCiclo = async taskId => {
    if (!window.confirm('¿Dar este ciclo por terminado del todo? No se puede deshacer.')) return
    setCerrandoCiclo(taskId)
    try { await api('POST', `/equipacion/tasks/${taskId}/cerrar-ciclo`) } catch (e) { showToast(e.message) }
    await openWeek(detail.id)
    await onConfigChanged?.()
    setCerrandoCiclo(null)
  }

  // "⧉ Duplicar a..." (Ramiro 12/11 11:40): copia independiente de la tarea para cada persona
  // marcada — útil para "balizar", que lo hacen varios. El backend ya evita duplicar a quien
  // tenga esa misma tarea esa semana.
  const [duplicandoTask, setDuplicandoTask] = useState(null)
  const [duplicarSeleccion, setDuplicarSeleccion] = useState([])
  const [duplicando, setDuplicando] = useState(false)
  const toggleDuplicarWorker = wid => setDuplicarSeleccion(cur => cur.includes(wid) ? cur.filter(x => x !== wid) : [...cur, wid])
  const confirmarDuplicar = async (todos = false) => {
    setDuplicando(true)
    try {
      const body = todos ? { all: true } : { workerIds: duplicarSeleccion }
      const res = await api('POST', `/equipacion/tasks/${duplicandoTask}/duplicar`, body)
      showToast(`Duplicada a ${res.creadas} persona(s)${res.omitidas ? ` (${res.omitidas} ya la tenían)` : ''}.`)
      setDuplicandoTask(null); setDuplicarSeleccion([])
      await openWeek(detail.id)
    } catch (e) { showToast(e.message) } finally { setDuplicando(false) }
  }

  const [editingDaysFor, setEditingDaysFor] = useState(null)
  const [addingTaskFor, setAddingTaskFor] = useState(null)
  // 23/12 (Ramiro — "+ tarea al lado de + bloque en cada día"): igual que addingTaskFor pero con
  // el día ya elegido (clave `${assignmentId}|${date}`) — así no hay que usar el "+ Tarea" de
  // arriba de la columna y luego mover la tarea al día que tocaba.
  const [addingTaskForDay, setAddingTaskForDay] = useState(null)
  const [editingTask, setEditingTask] = useState(null)
  // Añadir a alguien a una semana que ya existe (Álvaro/cowork, 2/11 12:55: el plan de una compe
  // la crea solo con el responsable). Solo la asignación, sin tareas de mantenimiento — sus
  // tareas de esta semana se añaden sueltas (+Tarea) o arrastrando, como siempre.
  const [addingPerson, setAddingPerson] = useState(false)
  const [addPersonBusy, setAddPersonBusy] = useState(false)
  const addPerson = async workerId => {
    setAddPersonBusy(true)
    try {
      await api('POST', `/equipacion/weeks/${detail.id}/assignments`, { workerId: Number(workerId) })
      setAddingPerson(false)
      await openWeek(detail.id)
    } catch (e) { window.alert(e.message) } finally { setAddPersonBusy(false) }
  }
  const saveAssignmentDays = async (assignmentId, days) => {
    try { await api('PUT', `/equipacion/assignments/${assignmentId}`, { workDays: days }) } catch (e) { window.alert(e.message); return }
    setEditingDaysFor(null)
    await openWeek(detail.id)
  }

  // 11/12 (bloque 3): horas de ESTA semana para una persona, aparte de las "de siempre" del
  // equipador — solo un socio (el backend lo exige igual). null = quitar el override.
  const [editingHoursFor, setEditingHoursFor] = useState(null)
  const [hoursForDraft, setHoursForDraft] = useState(null)
  const saveAssignmentHours = async (assignmentId, workHoursOverride) => {
    try { await api('PUT', `/equipacion/assignments/${assignmentId}`, { workHoursOverride: workHoursOverride || '' }) } catch (e) { window.alert(e.message); return }
    setEditingHoursFor(null); setHoursForDraft(null)
    await openWeek(detail.id)
  }
  // 12/12 (bloque 0): Álvaro puede reordenar/reasignar pero no es socio — no edita horas, propone.
  const [proponiendoHorasSemanaDe, setProponiendoHorasSemanaDe] = useState(null)

  // "Quitar de la semana" (Ramiro 11/12): no borra nada — las tareas sin hacer pasan al
  // responsable (o a quien quede, lo decide el backend), las hechas y los bloques se quedan en
  // el histórico. Si no vuelve a hacer falta, no aparece sola en las próximas semanas (antes
  // progreso_equip_autocrear_semanas() metía a todo el activo, así que volvía igual).
  const [removingAssignment, setRemovingAssignment] = useState(null)
  const removeAssignment = async a => {
    const sinHacer = a.tasks.filter(t => !t.done && t.status !== 'retrasada' && t.status !== 'descartada').length
    let msg = `¿Quitar a ${a.workerName} de esta semana?`
    if (sinHacer > 0) msg += ` Tiene ${sinHacer} tarea${sinHacer === 1 ? '' : 's'} sin hacer — el backend las pasará al responsable (o a quien quede).`
    msg += ' Lo ya hecho y sus bloques puestos se quedan en el histórico; puedes volver a añadirla luego con «+ Persona».'
    if (!window.confirm(msg)) return

    const nextMonday = date => { const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + 7); return d.toISOString().slice(0, 10) }
    const siguienteFecha = nextMonday(detail.startDate)
    const siguienteExiste = weeks.some(w => w.startDate === siguienteFecha)
    const removeFromNextWeek = siguienteExiste
      ? window.confirm(`¿Quitarla también de la semana del ${weekLabel(siguienteFecha)} (si sigue en ella)?`)
      : false

    setRemovingAssignment(a.id)
    try {
      const res = await api('POST', `/equipacion/assignments/${a.id}/quitar`, { removeFromNextWeek })
      const partes = [`Quitada de la semana${res.quitada?.reasignadoA ? ` — ${res.quitada.reasignadas} tarea(s) pasaron a ${res.quitada.reasignadoA}` : ''}.`]
      if (res.siguienteSemana) partes.push(`También de la semana siguiente${res.siguienteSemana.reasignadoA ? ` (${res.siguienteSemana.reasignadas} tarea(s) a ${res.siguienteSemana.reasignadoA})` : ''}.`)
      showToast(partes.join(' '))
      await openWeek(detail.id)
      reloadWeeks()
    } catch (e) { window.alert(e.message) } finally { setRemovingAssignment(null) }
  }

  // "Si van retrasados o adelantados": cambiar la zona de ESTA semana concreta ("esta semana
  // repetimos la #3-4", "saltamos a la Cueva") — las siguientes se recolocan solas, porque la
  // rotación siempre ancla en la semana puesta más reciente (ver progreso_equip_calcular_zona_
  // semana en el backend).
  const [cambiandoZona, setCambiandoZona] = useState(false)
  const changeWeekZone = async zonaId => {
    setCambiandoZona(false)
    try {
      await api('PUT', `/equipacion/weeks/${detail.id}`, { zonaId: Number(zonaId) })
      await openWeek(detail.id)
      reloadWeeks()
    } catch (e) { window.alert(e.message) }
  }

  const deleteWeek = async () => {
    const doneTasks = detail.assignments.reduce((n, a) => n + a.tasks.filter(t => t.done).length, 0)
    const blocksCount = detail.assignments.reduce((n, a) => n + a.blocks.length, 0)
    const retrasadaTasks = detail.assignments.reduce((n, a) => n + a.tasks.filter(t => t.status === 'retrasada').length, 0)
    const msg = (doneTasks === 0 && blocksCount === 0 && retrasadaTasks === 0)
      ? '¿Borrar esta semana? No tiene nada hecho todavía.'
      : `Tiene ${doneTasks} tarea(s) hecha(s), ${retrasadaTasks} pendiente(s) de antes y ${blocksCount} bloque(s): se archivará (no se borra el histórico), no se borrará.`
    if (!window.confirm(msg)) return
    try {
      const res = await api('DELETE', `/equipacion/weeks/${detail.id}`)
      window.alert(res.mode === 'deleted' ? 'Semana borrada.' : 'Semana archivada (queda en el histórico).')
    } catch (e) {
      window.alert(e.message)
    }
    setDetail(null)
    reloadWeeks()
  }

  // Arrastrar una tile de tarea (o de bloque, 12/12 — probado en vivo: "que los bloques también
  // se puedan arrastrar entre días, como las tareas") a la columna (y opcionalmente al día) de
  // otra persona — mismo mecanismo de pointer events que el mapa de la compe. Los bloques solo
  // se reordenan dentro de su propia columna (no hay "reasignar a otra persona" para bloques,
  // a diferencia de las tareas) — soltar un bloque en la columna de otra persona no hace nada.
  const [dragPieceId, setDragPieceId] = useState(null)
  const [dragPieceKind, setDragPieceKind] = useState(null)
  const [dragPos, setDragPos] = useState(null)
  const [overAssignmentId, setOverAssignmentId] = useState(null)
  // 12/12 (arreglo, probado en vivo — "al soltar sobre otra tarea a veces cae delante y a veces
  // detrás, sin avisar"): mitad de arriba de la tarjeta = insertar delante, mitad de abajo =
  // detrás — y se pinta una línea mientras se arrastra para que no haya que adivinarlo.
  const [dragOverPieceId, setDragOverPieceId] = useState(null)
  const [dragOverPieceKind, setDragOverPieceKind] = useState(null)
  const [dragInsertAfter, setDragInsertAfter] = useState(false)
  const dragInfoRef = useRef(null)

  const onPieceDown = (kind, id, originalDate, originalAssignmentId) => e => {
    if (moving || !canManage) return
    e.preventDefault()
    dragInfoRef.current = { kind, id, date: originalDate, assignmentId: originalAssignmentId }
    setDragPieceId(id)
    setDragPieceKind(kind)
    setDragPos({ x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onBoardMove = e => {
    if (dragInfoRef.current == null) return
    setDragPos({ x: e.clientX, y: e.clientY })
    const el = document.elementFromPoint(e.clientX, e.clientY)
    const col = el?.closest('[data-assignment-id]')
    setOverAssignmentId(col ? Number(col.dataset.assignmentId) : null)
    const targetTile = el?.closest('[data-piece-id]')
    const targetPieceId = targetTile ? Number(targetTile.dataset.pieceId) : null
    const targetPieceKind = targetTile?.dataset.pieceKind || null
    if (targetPieceId != null && !(targetPieceKind === dragInfoRef.current.kind && targetPieceId === dragInfoRef.current.id)) {
      const rect = targetTile.getBoundingClientRect()
      setDragOverPieceId(targetPieceId)
      setDragOverPieceKind(targetPieceKind)
      setDragInsertAfter(e.clientY > rect.top + rect.height / 2)
    } else {
      setDragOverPieceId(null)
      setDragOverPieceKind(null)
    }
  }
  const onBoardUp = async e => {
    const info = dragInfoRef.current
    dragInfoRef.current = null
    setDragPieceId(null)
    setDragPieceKind(null)
    setDragPos(null)
    setOverAssignmentId(null)
    setDragOverPieceId(null)
    setDragOverPieceKind(null)
    if (!info) return
    const el = document.elementFromPoint(e.clientX, e.clientY)
    const col = el?.closest('[data-assignment-id]')
    if (!col) return
    const targetAssignmentId = Number(col.dataset.assignmentId)
    if (targetAssignmentId === info.assignmentId) {
      // 15/12 ("fijar a un día"): soltar en el grupo de OTRO día de la misma persona la fija a
      // ese día (mismo resultado que "📌 Mover a…" del ⋯, solo que arrastrando) — solo pasa
      // cuando el tablero está agrupado por días (org__day-group con data-date); si no hay
      // agrupación (horas en modo "total", sin días) no hay ningún día al que fijar.
      const dayEl = el?.closest('[data-date]')
      const targetDate = dayEl?.dataset.date
      if (targetDate && targetDate !== info.date) {
        if (info.kind === 'block') await pinBlock(info.id, targetDate)
        else await pinTask(info.id, targetDate)
        return
      }
      // Mismo día (o sin agrupar por día): soltar encima de otra tarjeta reordena (bloque 6) —
      // delante o detrás según la mitad de la tarjeta donde se suelta — la fecha la decide sola
      // el apilado la próxima vez que se lea la semana, nunca se fuerza aquí.
      const targetTile = el?.closest('[data-piece-id]')
      const targetPieceId = targetTile ? Number(targetTile.dataset.pieceId) : null
      const targetPieceKind = targetTile?.dataset.pieceKind || null
      if (targetPieceId != null && !(targetPieceKind === info.kind && targetPieceId === info.id)) {
        const rect = targetTile.getBoundingClientRect()
        const after = e.clientY > rect.top + rect.height / 2
        await reorderPieceTo(info.assignmentId, info.kind, info.id, targetPieceKind, targetPieceId, after)
      }
      return
    }
    if (info.kind === 'block') { showToast('Un bloque no se puede mover a otra persona.'); return }
    const dayEl = el?.closest('[data-date]')
    const targetDate = dayEl?.dataset.date || info.date
    await reassignTask(info.id, targetAssignmentId, targetDate)
  }

  if (detail) {
    const todayS = todayStr()
    return (
      <div>
        <CalendarioSemanas
          weeks={weeks} zonas={zonas} selectedDate={selectedDate}
          onSelectDate={selectWeek} onCreateAt={askCreateAt}
          onConfigurarZonas={() => setShowZonas(true)} canManage={canManage}
        />
        {showZonas && (
          <ConfigurarZonasDialog
            zonas={zonas} config={config}
            onClose={() => setShowZonas(false)}
            onSaved={() => { setShowZonas(false); reloadZonas(); reloadWeeks() }}
          />
        )}
        <div className="org__semana-actions">
          {canManage && (addingPerson ? (
            <select
              autoFocus value="" disabled={addPersonBusy}
              onChange={e => { if (e.target.value) addPerson(e.target.value) }}
              onBlur={() => setAddingPerson(false)}
            >
              <option value="">— elige a quién añadir —</option>
              {workers.filter(w => !detail.assignments.some(a => a.workerId === w.id)).map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          ) : (
            <button className="org__link-btn" onClick={() => setAddingPerson(true)}>+ Persona</button>
          ))}
          <button className="org__link-btn" onClick={() => setShowWorkers(s => !s)}>
            {showWorkers ? 'Ocultar personas' : 'Gestionar personas'}
          </button>
        </div>
        {showWorkers && <WorkersAdmin workers={workers} canManage={canManage} isSocio={isSocio} onChanged={onWorkersChanged} />}
        <h3 className="org__section-title">Semana del {weekLabel(detail.startDate)} — subzonas {detail.subzones.map(s => `#${s}`).join(', ')}</h3>
        {/* 15/12 ("Álvaro planifica, el equipador cambia cosas al ponerlo", punto 4): solo Álvaro
            o un socio revisa — lo que está en la pared manda, no hace falta aprobar nada, solo
            verlo. */}
        {canManage && cambiosPendientes.length > 0 && (
          <div className="org__revision-aviso">
            <button type="button" className="org__link-btn org__revision-aviso-btn" onClick={() => setVerRevision(v => !v)}>
              ⚠ {cambiosPendientes.length} {cambiosPendientes.length === 1 ? 'cambio' : 'cambios'} por revisar
            </button>
            {verRevision && (
              <ul className="org__revision-lista">
                {cambiosPendientes.map(c => (
                  <li key={c.id} className="org__revision-item">
                    {editandoNotaBloque?.id === c.id ? (
                      <span className="org__revision-texto org__revision-editar">
                        <input
                          type="text" autoFocus value={editandoNotaBloque.texto}
                          onChange={e => setEditandoNotaBloque(cur => ({ ...cur, texto: e.target.value }))}
                        />
                        <button type="button" className="org__link-btn" onClick={guardarNotaBloque}>Guardar</button>
                        <button type="button" className="org__link-btn" onClick={() => setEditandoNotaBloque(null)}>Cancelar</button>
                      </span>
                    ) : (
                      <span className="org__revision-texto">
                        <strong>{c.workerName}</strong> · subzona {c.subzone}: {c.mensaje}
                        <span className="org__revision-meta"> — {c.nombre}, {fmtFechaHora(c.fecha)}</span>
                      </span>
                    )}
                    {editandoNotaBloque?.id !== c.id && (
                      <span className="org__revision-acciones">
                        <button type="button" className="org__link-btn" onClick={() => marcarVisto(c.id)}>Visto ✓</button>
                        {/* 23/12 (punto 2): editar/borrar solo sobre notas libres — un cambio
                            automático ('auto', detectado al publicar) no se puede tocar así. */}
                        {c.tipo === 'nota' && (
                          <>
                            <button type="button" className="org__link-btn" onClick={() => setEditandoNotaBloque({ id: c.id, texto: c.mensaje })}>Editar</button>
                            <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => borrarNotaBloque(c.id)}>Borrar</button>
                          </>
                        )}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {canManage && (
          <p className="org__hint">
            Zona: {cambiandoZona ? (
              <select autoFocus defaultValue={detail.zonaId ?? ''} onChange={e => changeWeekZone(e.target.value)} onBlur={() => setCambiandoZona(false)}>
                {zonas.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
              </select>
            ) : (
              <>
                <strong style={{ color: zonas.find(z => z.id === detail.zonaId)?.color }}>
                  {zonas.find(z => z.id === detail.zonaId)?.nombre || '— sin asignar —'}
                </strong>
                {' '}
                <button className="org__link-btn" onClick={() => setCambiandoZona(true)}>cambiar (si van retrasados o adelantados)</button>
              </>
            )}
          </p>
        )}
        {(() => {
          const zonaDetalle = (config.zonasCatalog || []).find(z => z.id === detail.zonaId)
          const obj = zonaDetalle
            ? { blokes: zonaDetalle.totalBloques, intro: zonaDetalle.intros, trave: zonaDetalle.travesias }
            : { blokes: config.objetivoEquipo?.blokesSemana ?? 10, intro: config.objetivoEquipo?.introSemana ?? 1, trave: config.objetivoEquipo?.traveSemana ?? 1 }
          return (
            <p className="org__hint">
              Objetivo de la semana: {obj.blokes} bloques + {obj.intro} intro{obj.intro === 1 ? '' : 's'} + {obj.trave} travesía{obj.trave === 1 ? '' : 's'}.
            </p>
          )
        })()}
        {detail.isAuto && <p className="org__hint org__hint--auto">Semana creada automáticamente: reparte las tareas arrastrándolas.</p>}
        {/* Ramiro 12/11 11:45: "las tareas son de la semana, no de un día concreto" — ya no se
            arrastra entre días, solo entre personas. */}
        {isMobile ? (
          // 17/11 (NOTAS_PARA_CODE_tareas_movil.md, puntos A.1-A.3): el tablero de columnas no
          // se puede usar en el móvil (9 columnas de 280 px con scroll lateral, 60 botones por
          // pantalla...) — misma información y endpoints, pero en una lista: "Mis tareas"
          // primero (compe → retrasadas → el resto), el equipo en un acordeón, acciones en ⋯.
          <MisTareasMovil
            assignments={detail.assignments}
            myWorkerId={workerId}
            canManage={canManage}
            taskTypeById={taskTypeById}
            todayS={todayS}
            holdsets={holdsets}
            config={config}
            addingBlockFor={addingBlockFor}
            setAddingBlockFor={setAddingBlockFor}
            addingTaskFor={addingTaskFor}
            setAddingTaskFor={setAddingTaskFor}
            addingTaskForDay={addingTaskForDay}
            setAddingTaskForDay={setAddingTaskForDay}
            onReload={() => openWeek(detail.id)}
            postponing={postponing}
            onPostpone={postponeTask}
            deletingTask={deletingTask}
            onDelete={deleteTask}
            onDeleteNota={borrarNotaTarea}
            editingTask={editingTask}
            setEditingTask={setEditingTask}
            onToggleDone={toggleTaskDone}
            duplicandoTask={duplicandoTask}
            setDuplicandoTask={setDuplicandoTask}
            duplicarSeleccion={duplicarSeleccion}
            toggleDuplicarWorker={toggleDuplicarWorker}
            confirmarDuplicar={confirmarDuplicar}
            duplicando={duplicando}
            onReassign={reassignTask}
            nombresEquipo={nombresEquipo}
            filtroEquip={filtroEquip}
            onRemoveAssignment={removeAssignment}
            removingAssignmentId={removingAssignment}
            isSocio={isSocio}
            workerById={workerById}
            editingHoursFor={editingHoursFor}
            setEditingHoursFor={setEditingHoursFor}
            hoursForDraft={hoursForDraft}
            setHoursForDraft={setHoursForDraft}
            saveAssignmentHours={saveAssignmentHours}
            moverTarea={moverTarea}
            moverPieza={moverPieza}
            proponiendoHorasSemanaDe={proponiendoHorasSemanaDe}
            setProponiendoHorasSemanaDe={setProponiendoHorasSemanaDe}
            weekStart={detail.startDate}
            weekZonaId={detail.zonaId}
            onPinTask={pinTask}
            onUnpinTask={unpinTask}
            onPinBlock={pinBlock}
            onUnpinBlock={unpinBlock}
            pinningId={pinningId}
            onCerrarCiclo={cerrarCiclo}
            cerrandoCiclo={cerrandoCiclo}
            onAnadirBloqueSinEspecificar={anadirBloqueSinEspecificar}
            creandoSinEspecificar={creandoSinEspecificar}
          />
        ) : (
        <>
        <p className="org__hint">Arrastra una tarjeta a otra persona para reasignarla, o a otro día de la misma persona para fijarla ahí (📌).</p>
        {/* 17/11 punto B.3: aviso de tareas arrastradas (postponedCount > 0 y sin hacer) + filtro
            Todas/Pendientes/Retrasadas, para encontrarlas sin tener que mirar columna a columna. */}
        {(() => {
          const arrastradas = detail.assignments.flatMap(a => a.tasks).filter(t => !t.done && t.postponedCount > 0)
          if (arrastradas.length === 0) return null
          const masAntigua = arrastradas.reduce((min, t) => (!min || (t.originalDate || t.date) < min) ? (t.originalDate || t.date) : min, null)
          return (
            <p className="org__board-aviso-arrastre">
              ⚠ {arrastradas.length} tarea{arrastradas.length === 1 ? '' : 's'} viene{arrastradas.length === 1 ? '' : 'n'} del {dayLabel(masAntigua)} → cerrar (arriba, "Cerrar tareas arrastradas...") o reasignar.
            </p>
          )
        })()}
        <div className="org__board-filtro">
          {[['todas', 'Todas'], ['pendientes', 'Pendientes'], ['retrasadas', 'Pendientes de antes']].map(([key, label]) => (
            <button
              key={key} type="button"
              className={`org__switch-btn${filtroTablero === key ? ' org__switch-btn--active' : ''}`}
              aria-pressed={filtroTablero === key}
              onClick={() => setFiltroTablero(key)}
            >{label}</button>
          ))}
        </div>
        {/* 23/11 06:40, puntos 1/2/5: mismo selector de equipadores que el plan de la compe
            (localStorage compartido) + barra de scroll también arriba, pegada mientras se
            baja por el tablero (puede llegar a 4000px de alto). */}
        <EquipadorChips nombres={nombresEquipo} filtro={filtroEquip} miNombre={myName} />
        <TopScrollbar targetRef={boardRef} />
        <div className="org__board" ref={boardRef} onPointerMove={onBoardMove} onPointerUp={onBoardUp}>
          {detail.assignments.filter(a => filtroEquip.estaSeleccionado(a.workerName)).map(a => {
            const worker = workerById[a.workerId]
            const effectiveDays = a.workDays?.length ? a.workDays : (worker?.workDays || [])
            const diasSemana = diasDeLaSemana(effectiveDays, detail.startDate)
            const tareasOrdenadas = piezasAssignment(a)
              .filter(t => filtroTablero === 'todas' ? true : filtroTablero === 'pendientes' ? !t.done : tareaEsRetrasada(t, todayS))
              .sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0) || (x.date || '\uffff').localeCompare(y.date || '\uffff'))
            const grupos = agruparPorDia(tareasOrdenadas, a.hoursSummary)
            const renderTarea = t => {
              let tile
              if (t.kind === 'block') {
                tile = (
                  <BlockPileTile
                    key={`block-${t.id}`} block={t} holdsets={holdsets}
                    durationMin={duracionBloque(t, worker, config)}
                    dragging={dragPieceKind === 'block' && dragPieceId === t.id}
                    onPointerDown={onPieceDown('block', t.id, t.date, a.id)}
                    onChanged={() => openWeek(detail.id)}
                    onMoveUp={() => moverPieza(a.id, 'block', t.id, -1)}
                    onMoveDown={() => moverPieza(a.id, 'block', t.id, 1)}
                    onMarcarPuesto={() => setPublicando({ block: t, workerName: worker?.name || a.workerName })}
                    onPublicarEnApp={() => setPublicando({ block: t, workerName: worker?.name || a.workerName })}
                    diasSemana={diasSemana}
                    onPinDay={date => pinBlock(t.id, date)}
                    onUnpin={() => unpinBlock(t.id)}
                    pinning={pinningId === t.id}
                    config={config} canManage={canManage}
                    subzonasElegibles={config.subzones}
                  />
                )
              } else {
                tile = editingTask === t.id ? (
                  <div key={t.id} className="org__modal-overlay" onClick={() => setEditingTask(null)}>
                    <div className="org__modal-full" onClick={e => e.stopPropagation()}>
                      <TaskEditForm
                        task={t} byWorkerId={workerId} config={config}
                        assignments={detail.assignments} assignmentId={a.id}
                        onDone={() => { setEditingTask(null); openWeek(detail.id) }}
                        onCancel={() => setEditingTask(null)}
                      />
                    </div>
                  </div>
                ) : (
                  <TaskTile
                    key={t.id}
                    task={t}
                    typeName={taskFullLabel(t, taskTypeById, worker, a.blocks?.length || 0)}
                    durationMin={t.durationMin ?? taskTypeById[t.taskTypeId]?.tiempoAsignacionMin}
                    zonaLabel={zonaTexto(t, config)}
                    isMissed={!t.done && t.date < todayS && t.status !== 'retrasada' && !t.postponedCount}
                    dragging={dragPieceKind === 'task' && dragPieceId === t.id}
                    postponing={postponing === t.id}
                    onPointerDown={onPieceDown('task', t.id, t.date, a.id)}
                    onToggleDone={toggleTaskDone}
                    onPostpone={postponeTask}
                    canManage={canManage}
                    diasSemana={diasSemana}
                    onPinDay={date => pinTask(t.id, date)}
                    onUnpin={() => unpinTask(t.id)}
                    pinning={pinningId === t.id}
                    onEdit={() => setEditingTask(t.id)}
                    onDelete={deleteTask}
                    onDeleteNota={borrarNotaTarea}
                    deleting={deletingTask === t.id}
                    onDuplicate={taskId => { setDuplicandoTask(taskId); setDuplicarSeleccion([]) }}
                    otherAssignments={detail.assignments.filter(other => other.id !== a.id)}
                    onReassign={reassignTask}
                    cicloProgreso={cicloProgresoTexto(t, config)}
                    onCerrarCiclo={t.cycleId ? cerrarCiclo : null}
                    cerrandoCiclo={cerrandoCiclo === t.id}
                  />
                )
              }
              if (dragPieceId == null || (dragPieceKind === t.kind && dragPieceId === t.id) || !(dragOverPieceKind === t.kind && dragOverPieceId === t.id)) return tile
              // Línea de inserción (bloque 6, arreglo): muestra delante o detrás según en qué
              // mitad de la tarjeta está el cursor mientras se arrastra.
              return (
                <div key={`drop-${t.kind}-${t.id}`} className="org__tile-drop-wrap">
                  {!dragInsertAfter && <div className="org__tile-drop-line" />}
                  {tile}
                  {dragInsertAfter && <div className="org__tile-drop-line" />}
                </div>
              )
            }
            return (
              <div
                key={a.id}
                className={`org__board-col${overAssignmentId === a.id ? ' org__board-col--over' : ''}`}
                data-assignment-id={a.id}
              >
                <p className="org__board-col-title">
                  {a.workerName}{a.isLead ? ' · responsable' : ''}
                  {canManage && (
                    <button
                      type="button" className="org__link-btn org__link-btn--danger org__board-col-quitar"
                      disabled={removingAssignment === a.id}
                      onClick={() => removeAssignment(a)}
                    >{removingAssignment === a.id ? 'Quitando…' : 'Quitar de la semana'}</button>
                  )}
                </p>
                <p className="org__board-col-meta">
                  subzonas {a.subzones.map(s => `#${s}`).join(', ')} · bloques {a.blocksMin}-{a.blocksMax}
                  {a.workDays?.length > 0 && <> · días cambiados esta semana</>}
                  {a.workHoursOverride && <> · horas cambiadas esta semana ({formatWorkHours(a.workHoursOverride)})</>}
                  {canManage && <>{' '}<button className="org__link-btn" onClick={() => setEditingDaysFor(cur => cur === a.id ? null : a.id)}>editar días</button></>}
                  {isSocio && <>{' '}<button className="org__link-btn" onClick={() => { setEditingHoursFor(cur => cur === a.id ? null : a.id); setHoursForDraft(a.workHoursOverride || workerById[a.workerId]?.workHours || { modo: 'dias', dias: {} }) }}>editar horas</button></>}
                  {!isSocio && canManage && <>{' '}<button className="org__link-btn" onClick={() => setProponiendoHorasSemanaDe(cur => cur === a.id ? null : a.id)}>Proponer cambio</button></>}
                </p>
                {proponiendoHorasSemanaDe === a.id && (
                  <ProponerCambioForm
                    kind="horas_semana" targetId={a.id} targetLabel={a.workerName}
                    onDone={() => setProponiendoHorasSemanaDe(null)} onCancel={() => setProponiendoHorasSemanaDe(null)}
                  />
                )}
                {editingDaysFor === a.id && (
                  <div className="org__holdset-chips">
                    {ALL_WEEK_DAYS.map(d => (
                      <button
                        key={d} type="button"
                        className={`org__holdset-chip${effectiveDays.includes(d) ? ' org__holdset-chip--on' : ''}`}
                        onClick={() => saveAssignmentDays(a.id, effectiveDays.includes(d) ? effectiveDays.filter(x => x !== d) : [...effectiveDays, d])}
                      >{DAY_LABEL[d]}</button>
                    ))}
                    <button className="org__link-btn" onClick={() => saveAssignmentDays(a.id, [])}>usar lo de siempre</button>
                  </div>
                )}
                {editingHoursFor === a.id && (
                  <div className="org__add-form">
                    <WorkHoursEditor value={hoursForDraft} onChange={setHoursForDraft} />
                    <div className="org__add-actions">
                      <button className="org__btn org__btn--ghost" onClick={() => { setEditingHoursFor(null); setHoursForDraft(null) }}>Cancelar</button>
                      <button className="org__link-btn" onClick={() => saveAssignmentHours(a.id, null)}>usar las de siempre</button>
                      <button className="org__btn" onClick={() => saveAssignmentHours(a.id, hoursForDraft)}>Guardar horas de esta semana</button>
                    </div>
                  </div>
                )}
                <HoursCounterGrande hoursSummary={a.hoursSummary} />
                <PonerBloquesHeader
                  a={a} worker={worker} canManage={canManage} config={config} holdsets={holdsets}
                  addingBlockFor={addingBlockFor} setAddingBlockFor={setAddingBlockFor}
                  weekZonaId={detail.zonaId}
                  onChanged={() => openWeek(detail.id)}
                  onBlockCreated={block => setPublicando({ block, workerName: worker?.name || a.workerName })}
                />
                {canManage && (
                  <button className="org__link-btn" onClick={() => setAddingTaskFor(cur => cur === a.id ? null : a.id)}>+ Tarea</button>
                )}
                {addingTaskFor === a.id && (
                  <LooseTaskForm
                    config={config} weekStart={detail.startDate} byWorkerId={workerId}
                    defaultZonaId={detail.zonaId}
                    onDone={() => { setAddingTaskFor(null); openWeek(detail.id) }}
                    onCancel={() => setAddingTaskFor(null)}
                    assignmentId={a.id}
                  />
                )}
                {grupos ? (
                  <>
                    {grupos.dias.map(dia => (
                      <div key={dia.date} className="org__day-group" data-date={dia.date}>
                        <p className={`org__day-group-title${dia.remainingMin < 0 ? ' org__day-group-title--sobrecargada' : ''}`}>
                          {DAY_LABEL[dia.code]} · {formatWorkHours({ modo: 'dias', dias: { [dia.code]: dia.capacityMin } })}
                          {/* 15/12: solo puede pasarse de horas por tareas/bloques FIJADOS (lo demás
                              se reparte solo sin superar la capacidad) — nunca se mueven, así que
                              el aviso es el día en rojo, no un reparto distinto. */}
                          {dia.remainingMin < 0 && <span className="org__day-group-exceso"> · excede en {formatMinutosRestantes(Math.abs(dia.remainingMin))}</span>}
                        </p>
                        {dia.tareas.map(renderTarea)}
                        {dia.tareas.length === 0 && <p className="org__hint org__day-group-vacio">Sin tareas este día.</p>}
                        {/* 21/12 ("bloques sin especificar"): solo socio/jefe — el resto puede seguir
                            añadiendo bloques normales (ya especificados) desde "+ Añadir bloque". */}
                        <p className="org__day-group-add-row">
                          {canManage && (
                            <button
                              type="button" className="org__link-btn org__day-group-add-bloque"
                              onClick={() => anadirBloqueSinEspecificar(a.id, dia.date)}
                              disabled={creandoSinEspecificar === `${a.id}|${dia.date}`}
                            >+ bloque</button>
                          )}
                          {canManage && (
                            <button
                              type="button" className="org__link-btn org__day-group-add-tarea"
                              onClick={() => setAddingTaskForDay(cur => cur === `${a.id}|${dia.date}` ? null : `${a.id}|${dia.date}`)}
                            >+ tarea</button>
                          )}
                        </p>
                        {addingTaskForDay === `${a.id}|${dia.date}` && (
                          <LooseTaskForm
                            config={config} weekStart={detail.startDate} byWorkerId={workerId}
                            defaultZonaId={detail.zonaId} defaultDate={dia.date}
                            onDone={() => { setAddingTaskForDay(null); openWeek(detail.id) }}
                            onCancel={() => setAddingTaskForDay(null)}
                            assignmentId={a.id}
                          />
                        )}
                      </div>
                    ))}
                    {grupos.sueltas.length > 0 && (
                      <div className="org__day-group" data-date={grupos.sueltas[0].date}>
                        <p className="org__day-group-title">Otros días</p>
                        {grupos.sueltas.map(renderTarea)}
                      </div>
                    )}
                  </>
                ) : (
                  tareasOrdenadas.map(renderTarea)
                )}
                {!grupos && tareasOrdenadas.length === 0 && (
                  <p className="org__hint">{filtroTablero === 'todas' ? 'Sin tareas (no le tocó ninguna esta semana).' : 'Ninguna con este filtro.'}</p>
                )}
                {duplicandoTask && tareasOrdenadas.some(t => t.kind === 'task' && t.id === duplicandoTask) && (
                  <div className="org__add-form">
                    <p className="org__hint">Duplicar a:</p>
                    <div className="org__holdset-chips">
                      {detail.assignments.filter(other => other.id !== a.id).map(other => (
                        <button
                          key={other.id} type="button"
                          className={`org__holdset-chip${duplicarSeleccion.includes(other.workerId) ? ' org__holdset-chip--on' : ''}`}
                          onClick={() => toggleDuplicarWorker(other.workerId)}
                        >{other.workerName}</button>
                      ))}
                    </div>
                    <div className="org__add-actions">
                      <button className="org__btn" onClick={() => confirmarDuplicar(false)} disabled={duplicando || duplicarSeleccion.length === 0}>
                        {duplicando ? 'Duplicando...' : `Duplicar a ${duplicarSeleccion.length} persona(s)`}
                      </button>
                      <button className="org__btn" onClick={() => confirmarDuplicar(true)} disabled={duplicando}>Todos los de esta semana</button>
                      <button className="org__link-btn" onClick={() => setDuplicandoTask(null)}>Cancelar</button>
                    </div>
                  </div>
                )}
                {(() => {
                  const puestosAqui = a.blocks.filter(b => b.done).length
                  const planificados = a.blocks.length - puestosAqui
                  const total = puestosAqui + (a.blokesRealesCreados || 0)
                  return (
                    <p className="org__assignment-tasks">
                      {total} bloques puestos
                      {a.blokesRealesCreados > 0 && ` (${puestosAqui} aquí + ${a.blokesRealesCreados} en Crear bloke)`}
                      {planificados > 0 && ` · ${planificados} planificado${planificados === 1 ? '' : 's'}`}
                    </p>
                  )
                })()}
              </div>
            )
          })}
        </div>
        {dragPieceId != null && dragPos && (
          <div className="org__drag-ghost" style={{ left: dragPos.x, top: dragPos.y }}>
            {(() => {
              if (dragPieceKind === 'block') {
                const b = detail.assignments.flatMap(a => a.blocks || []).find(b => b.id === dragPieceId)
                return b ? `Bloque · subzona ${b.subzone}` : ''
              }
              const t = detail.assignments.flatMap(a => a.tasks).find(t => t.id === dragPieceId)
              return t ? taskLabel(t, taskTypeById) : ''
            })()}
          </div>
        )}
        </>
        )}
        {canManage && (
          <div className="org__danger-zone">
            <button className="org__link-btn org__link-btn--danger" onClick={deleteWeek}>Borrar semana</button>
          </div>
        )}
        {publicando && (
          <PublicarBlokeModal
            block={publicando.block} workerName={publicando.workerName} holdsets={holdsets}
            onClose={() => setPublicando(null)}
            onPublished={() => { setPublicando(null); openWeek(detail.id) }}
          />
        )}
      </div>
    )
  }

  return (
    <div>
      <CalendarioSemanas
        weeks={weeks} zonas={zonas} selectedDate={selectedDate}
        onSelectDate={selectWeek} onCreateAt={askCreateAt}
        onConfigurarZonas={() => setShowZonas(true)} canManage={canManage}
      />
      {showZonas && (
        <ConfigurarZonasDialog
          zonas={zonas} config={config}
          onClose={() => setShowZonas(false)}
          onSaved={() => { setShowZonas(false); reloadZonas(); reloadWeeks() }}
        />
      )}
      <div className="org__semana-actions">
        {!showCreate && <button className="org__add-btn" onClick={() => { setCreateDate(null); setShowCreate(true) }}>+ Crear semana nueva</button>}
        <button className="org__link-btn" onClick={() => setShowWorkers(s => !s)}>
          {showWorkers ? 'Ocultar personas' : 'Gestionar personas'}
        </button>
        <button className="org__link-btn" onClick={() => setShowHistorico(s => !s)}>
          {showHistorico ? 'Ocultar histórico' : 'Ver histórico'}
        </button>
        <button className="org__link-btn" onClick={() => setShowTest(s => !s)}>
          {showTest ? 'Ver semanas normales' : 'Ver semanas de prueba'}
        </button>
        {canManage && (
          <button className="org__link-btn" onClick={() => setShowCerrar(s => !s)}>
            {showCerrar ? 'Ocultar cerrar arrastradas' : 'Cerrar tareas arrastradas...'}
          </button>
        )}
      </div>
      {showWorkers && <WorkersAdmin workers={workers} canManage={canManage} isSocio={isSocio} onChanged={onWorkersChanged} />}
      {showCerrar && (
        <CerrarArrastradasForm onDone={() => { setShowCerrar(false); reloadWeeks() }} showToast={showToast} />
      )}
      {showCreate && (
        <CreateWeekForm
          config={config} workers={workers} initialDate={createDate} weeks={weeks}
          onDone={() => { setShowCreate(false); setCreateDate(null); reloadWeeks() }}
          onCancel={() => { setShowCreate(false); setCreateDate(null) }}
        />
      )}
      {showHistorico && <HistoricoView />}
      {!showCreate && <p className="org__hint">Toca una semana de la tira de arriba para abrirla.</p>}
    </div>
  )
}

// Tira de 4 semanas — anterior, la seleccionada (en el centro, resaltada) y 2 siguientes
// (Ramiro, 12/11 09:31). Cada tarjeta enseña la zona que le toca (nombre y color), hechas/total
// y si hay festivo o compe esa semana; si la semana no existe todavía, ofrece crearla.
function CalendarioSemanas({ weeks, zonas, selectedDate, onSelectDate, onCreateAt, onConfigurarZonas, canManage }) {
  const zonaById = useMemo(() => Object.fromEntries(zonas.map(z => [z.id, z])), [zonas])
  const dates = [-7, 0, 7, 14].map(n => addDays(selectedDate, n))
  return (
    <div className="org__calendario">
      <div className="org__calendario-nav">
        <button className="org__link-btn" onClick={() => onSelectDate(addDays(selectedDate, -7))}>↑ Semana anterior</button>
        {/* Ramiro 12/11 11:35: configurar zonas y crear semanas es solo de Álvaro o un socio. */}
        {canManage && <button className="org__btn org__btn--ghost" onClick={onConfigurarZonas}>⚙️ Configurar zonas</button>}
        <button className="org__link-btn" onClick={() => onSelectDate(addDays(selectedDate, 7))}>Semana siguiente ↓</button>
      </div>
      <div className="org__calendario-tira">
        {dates.map(d => {
          const w = weeks.find(x => x.startDate === d)
          const zona = w?.zonaId != null ? zonaById[w.zonaId] : null
          const esSel = d === selectedDate
          return (
            <button
              key={d}
              type="button"
              className={`org__calendario-card${esSel ? ' org__calendario-card--sel' : ''}${!w ? ' org__calendario-card--vacia' : ''}`}
              onClick={() => w ? onSelectDate(d) : (canManage && onCreateAt(d))}
              style={zona ? { borderTopColor: zona.color } : undefined}
            >
              <span className="org__calendario-card__fecha">{fechaCorta(d)}</span>
              {zona && <span className="org__calendario-card__zona" style={{ color: zona.color }}>{zona.nombre}</span>}
              {w ? (
                <span className="org__calendario-card__tareas">{w.tasksHechas}/{w.tasksTotal} tareas</span>
              ) : (
                canManage && <span className="org__calendario-card__nueva">+ crear</span>
              )}
              {(w?.tieneFestivo || w?.tieneCompe) && (
                <span className="org__calendario-card__marcas">
                  {w.tieneFestivo && <span title="Festivo esta semana">🌴</span>}
                  {w.tieneCompe && <span title="Semana de compe">🏆</span>}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// Diálogo "⚙️ Configurar zonas" (Ramiro, 12/11 09:31/09:35/09:37): agrupar subzonas en zonas,
// ordenarlas, y elegir por cuál empieza la rotación y en qué semana. Si van retrasados o
// adelantados, se usa este mismo diálogo para cambiar el orden o la zona de una semana
// concreta — eso se hace desde la ficha de la semana (PUT .../weeks/{id} con zonaId), no aquí.
function ConfigurarZonasDialog({ zonas, config, onClose, onSaved }) {
  const [filas, setFilas] = useState(() => zonas.map(z => ({ ...z })))
  const [zonaArranqueId, setZonaArranqueId] = useState(String(zonas[0]?.id || ''))
  const [semanaArranque, setSemanaArranque] = useState(mondayOf(todayStr()))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const mover = (i, dir) => setFilas(cur => {
    const next = [...cur]
    const j = i + dir
    if (j < 0 || j >= next.length) return cur
    ;[next[i], next[j]] = [next[j], next[i]]
    return next
  })
  const actualizar = (i, campo, valor) => setFilas(cur => cur.map((f, idx) => idx === i ? { ...f, [campo]: valor } : f))
  const toggleSubzonaEnFila = (i, s) => setFilas(cur => cur.map((f, idx) => idx === i ? {
    ...f, subzonas: f.subzonas.includes(s) ? f.subzonas.filter(x => x !== s) : [...f.subzonas, s].sort((a, b) => a - b),
  } : f))
  const quitarFila = i => setFilas(cur => cur.filter((_, idx) => idx !== i))
  const añadirFila = () => setFilas(cur => [...cur, { id: 0, nombre: 'Nueva zona', color: '#888', subzonas: [], orden: cur.length, activa: true }])

  const colorDeSubzona = s => filas.find(f => f.subzonas.includes(s))?.color

  const guardar = async () => {
    setSaving(true); setError(null)
    try {
      await api('PUT', '/equipacion/zonas', { zonas: filas })
      if (zonaArranqueId && semanaArranque) {
        await api('POST', '/equipacion/zonas/arranque', { zonaId: Number(zonaArranqueId), weekStart: semanaArranque })
      }
      onSaved()
    } catch (e) { setError(e.message) } finally { setSaving(false) }
  }

  return (
    <div className="org__modal-overlay">
      <div className="org__modal org__modal--zonas">
        <div className="org__semana-actions">
          <h2 className="org__comp-block-title">⚙️ Configurar zonas</h2>
          <button className="org__link-btn" onClick={onClose}>Cerrar</button>
        </div>
        <p className="org__hint">
          Una zona por semana, para que cada bloque dure aproximadamente un mes. ↑↓ para
          ordenarlas; la entrada al Salón está marcada en el mapa para que "izquierda/derecha"
          tengan sentido.
        </p>

        <div className="org__zonas-mapa-wrap">
          <img src={mapaEquipacion} alt="Mapa del rocódromo" className="org__zonas-mapa-img" draggable={false} />
          {SUBZONA_RECTS.map(r => (
            <span
              key={r.subzona} className="org__zonas-mapa-num"
              style={{ left: `${(r.x[0] + r.x[1]) / 2}%`, top: `${(r.y[0] + r.y[1]) / 2}%`, background: colorDeSubzona(r.subzona) || '#888' }}
            >{r.subzona}</span>
          ))}
          <span className="org__zonas-mapa-entrada" style={{ left: '17%', top: '58%' }}>⬆ Entrada al Salón</span>
        </div>

        {filas.map((f, i) => (
          <div key={f.id || `nueva-${i}`} className="org__zona-fila">
            <div className="org__zona-fila__orden">
              <button type="button" className="org__link-btn" onClick={() => mover(i, -1)} disabled={i === 0}>↑</button>
              <span>{i + 1}</span>
              <button type="button" className="org__link-btn" onClick={() => mover(i, 1)} disabled={i === filas.length - 1}>↓</button>
            </div>
            <input type="color" value={f.color} onChange={e => actualizar(i, 'color', e.target.value)} className="org__zona-fila__color" />
            <input type="text" value={f.nombre} onChange={e => actualizar(i, 'nombre', e.target.value)} className="org__zona-fila__nombre" />
            <div className="org__holdset-chips">
              {config.subzones.map(s => (
                <button key={s} type="button" className={`org__holdset-chip${f.subzonas.includes(s) ? ' org__holdset-chip--on' : ''}`} onClick={() => toggleSubzonaEnFila(i, s)}>#{s}</button>
              ))}
            </div>
            <label className="org__add-row--check" style={{ display: 'inline-flex' }}>
              <input type="checkbox" checked={f.activa} onChange={e => actualizar(i, 'activa', e.target.checked)} />
              <span>Activa</span>
            </label>
            <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => quitarFila(i)}>✕ Quitar</button>
          </div>
        ))}
        <button type="button" className="org__link-btn" onClick={añadirFila}>+ Añadir zona</button>

        <div className="org__add-row">
          <label>Empezar por esta zona, en la semana del</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select value={zonaArranqueId} onChange={e => setZonaArranqueId(e.target.value)}>
              {filas.filter(f => f.activa && f.id).map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}
            </select>
            <input type="date" value={semanaArranque} onChange={e => setSemanaArranque(mondayOf(e.target.value))} />
          </div>
        </div>

        {error && <p className="org__error">{error}</p>}
        <div className="org__add-actions">
          <button className="org__btn org__btn--ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button className="org__btn" onClick={guardar} disabled={saving}>{saving ? 'Guardando...' : 'Aceptar'}</button>
        </div>
      </div>
    </div>
  )
}

// Histórico: semanas pasadas (incluidas las archivadas por "Borrar
// semana"), con cuántas tareas quedaron hechas / retrasadas / sin hacer, y
// de las retrasadas, quién se las fue dejando atrás.
function HistoricoView() {
  const [rows, setRows] = useState(null)
  useEffect(() => {
    api('GET', '/equipacion/weeks/historico').then(r => setRows(r.data || [])).catch(() => setRows([]))
  }, [])

  if (rows === null) return <p className="org__hint">Cargando histórico...</p>
  if (rows.length === 0) return <p className="org__hint">Todavía no hay semanas en el histórico.</p>

  return (
    <div className="org__historico">
      {rows.map(w => (
        <div key={w.id} className="org__historico-row">
          <p className="org__historico-title">
            Semana del {weekLabel(w.startDate)}{w.archived ? ' · archivada' : ''}
          </p>
          <p className="org__historico-meta">
            {w.hechas} hecha(s) · {w.retrasadas} pendiente(s) de antes · {w.pendientes} sin hacer todavía
            {w.descartadas > 0 ? ` · ${w.descartadas} descartada(s)` : ''}
          </p>
          {Object.keys(w.retrasosPorPersona || {}).length > 0 && (
            <p className="org__historico-meta">
              Retrasos: {Object.entries(w.retrasosPorPersona).map(([name, n]) => `${name} (${n})`).join(', ')}
            </p>
          )}
        </div>
      ))}
    </div>
  )
}

// 11/12 (bloque 3, "tiempos, horas por equipador..."): horas/días de cada equipador, solo de
// un socio. {"modo":"dias","dias":{"tue":120,...}} o {"modo":"total","minutos":240} (sin
// separadores de día, p. ej. Edu) — ver progreso_equip_sanear_work_hours() en el backend.
const ALL_DAYS_HOURS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
function formatWorkHours(wh) {
  if (!wh) return 'sin horas puestas'
  const horas = min => { const h = min / 60; return `${Number.isInteger(h) ? h : h.toFixed(1)}h`; }
  if (wh.modo === 'total') return (wh.minutos > 0) ? `${horas(wh.minutos)} sin separar por día` : 'sin horas puestas'
  const entries = Object.entries(wh.dias || {}).filter(([, min]) => min > 0)
  if (!entries.length) return 'sin horas puestas'
  return entries.map(([d, min]) => `${DAY_LABEL[d]} ${horas(min)}`).join(' / ')
}
// 12/12 (fase 2, bloque 5): "quedan Xh Ymin", o "-45 min" si ya se pasó.
function formatMinutosRestantes(min) {
  const neg = min < 0
  const abs = Math.abs(min)
  const h = Math.floor(abs / 60)
  const m = abs % 60
  const texto = h > 0 ? `${h}h${m > 0 ? ` ${m}min` : ''}` : `${m} min`
  return neg ? `-${texto}` : texto
}
// 19/12 ("Cada día hasta terminar"): "3h30 de ~10h" para la tarjeta de una tarea de un ciclo
// abierto — null si la tarea no tiene ciclo (periodicidad normal) o config.ciclos aún no ha
// llegado. durationMin del tipo es solo orientativo (progreso_equip_ciclos_catalogo() no lo
// necesita para calcular minutosTotales, que sale de días hechos × tiempoAsignacionMin).
function cicloProgresoTexto(t, config) {
  if (!t.cycleId) return null
  const tipo = config?.taskTypes?.find(x => x.id === t.taskTypeId)
  const ciclos = config?.ciclos?.[t.taskTypeId]
  if (!ciclos?.abierto) return null
  const hecho = formatMinutosRestantes(ciclos.abierto.minutosTotales)
  return tipo?.durationMin ? `${hecho} de ~${formatMinutosRestantes(tipo.durationMin)}` : hecho
}
// Bloque 4: agrupa las tareas (ya ordenadas) de una persona por el día de la pila — cada día de
// hoursSummary.days sale siempre, aunque esté vacío; lo que no caiga en ninguno (no debería
// pasar en modo "dias", pero por si acaso) se añade aparte para no perder nada de vista.
// v30 ("Poner bloques", rediseño): los bloques ya creados entran en la misma pila que las
// tareas (mismo espacio de sort_order en el servidor) — esto los junta en un único array con
// un `kind` para que agruparPorDia/renderTarea los traten como una pieza más.
function piezasAssignment(assignment) {
  return [
    ...assignment.tasks.map(t => ({ ...t, kind: 'task' })),
    ...(assignment.blocks || []).map(b => ({ ...b, kind: 'block' })),
  ]
}
function agruparPorDia(tareas, hoursSummary) {
  if (!hoursSummary?.days) return null
  const porFecha = {}
  for (const t of tareas) { (porFecha[t.date] = porFecha[t.date] || []).push(t) }
  const fechasConocidas = new Set(hoursSummary.days.map(d => d.date))
  return {
    dias: hoursSummary.days.map(d => ({ ...d, tareas: porFecha[d.date] || [] })),
    sueltas: tareas.filter(t => !fechasConocidas.has(t.date)),
  }
}
// 12/12 (arreglo, probado en vivo — "un ÚNICO contador general grande por persona, quita el
// «quedan…» de cada día"): un solo contador en la cabecera de la columna/sección, con el total
// de la semana ("quedan 3h 30min de 10h") — el número en rojo con un círculo animado alrededor
// cuando llega a 0 o negativo, en vez del punto suelto de antes.
function HoursCounterGrande({ hoursSummary }) {
  if (!hoursSummary) return null
  const negativo = hoursSummary.remainingMin <= 0
  return (
    <p className="org__hours-counter org__hours-counter--grande">
      quedan{' '}
      <span className={`org__hours-counter-num${negativo ? ' org__hours-counter-num--negativo' : ''}`}>
        {formatMinutosRestantes(hoursSummary.remainingMin)}
      </span>
      {' '}de {formatMinutosRestantes(hoursSummary.totalMin)}
    </p>
  )
}
function WorkHoursEditor({ value, onChange }) {
  const modo = value?.modo === 'total' ? 'total' : 'dias'
  const dias = value?.dias || {}
  const minutos = value?.minutos ?? 0
  return (
    <div className="org__hours-editor">
      <label><input type="radio" checked={modo === 'dias'} onChange={() => onChange({ modo: 'dias', dias })} /> Por días</label>
      {' '}
      <label><input type="radio" checked={modo === 'total'} onChange={() => onChange({ modo: 'total', minutos })} /> Un bloque sin separar por día</label>
      {modo === 'dias' ? (
        <div className="org__holdset-chips">
          {ALL_DAYS_HOURS.map(d => (
            <span key={d} className="org__hours-day">
              <span>{DAY_LABEL[d]}</span>
              <input
                type="number" min="0" step="15" value={dias[d] || 0}
                onChange={e => { const next = { ...dias }; const m = Number(e.target.value); if (m > 0) next[d] = m; else delete next[d]; onChange({ modo: 'dias', dias: next }) }}
              />
              <span>min</span>
            </span>
          ))}
        </div>
      ) : (
        <span><input type="number" min="0" step="15" value={minutos} onChange={e => onChange({ modo: 'total', minutos: Number(e.target.value) })} /> min/semana</span>
      )}
    </div>
  )
}

// 12/12 (bloque 0, "Proponer cambio"): quien no es socio no puede tocar tipos de tarea ni horas
// directamente, pero puede dejar una propuesta (qué, por qué) para que un socio la acepte o la
// rechace a mano — no aplica nada sola. kind: 'tipo_tarea_editar' | 'tipo_tarea_nuevo' |
// 'horas_equipador' | 'horas_semana'.
function ProponerCambioForm({ kind, targetId, targetLabel, onDone, onCancel }) {
  const [descripcion, setDescripcion] = useState('')
  const [motivo, setMotivo] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const submit = async () => {
    if (!descripcion.trim()) { setError('Describe qué te gustaría cambiar.'); return }
    setSaving(true); setError(null)
    try {
      await api('POST', '/equipacion/propuestas', { kind, targetId, targetLabel, descripcion: descripcion.trim(), motivo: motivo.trim() })
      onDone()
    } catch (e) { setError(e.message) } finally { setSaving(false) }
  }
  return (
    <div className="org__add-form">
      <p className="org__hint">Proponer cambio{targetLabel ? ` — ${targetLabel}` : ''}: un socio la verá aquí y la acepta o la rechaza.</p>
      <div className="org__add-row">
        <label>Qué cambiarías</label>
        <textarea value={descripcion} onChange={e => setDescripcion(e.target.value)} rows={2} />
      </div>
      <div className="org__add-row">
        <label>Por qué (opcional)</label>
        <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={2} />
      </div>
      {error && <p className="org__error">{error}</p>}
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Enviando...' : 'Enviar propuesta'}</button>
      </div>
    </div>
  )
}
const PROPUESTA_KIND_LABEL = {
  tipo_tarea_editar: 'Editar tipo de tarea', tipo_tarea_nuevo: 'Tipo de tarea nuevo',
  horas_equipador: 'Horas de un equipador', horas_semana: 'Horas de esta semana',
  tiempo_bloque: 'Tiempo por bloque de un equipador',
  patron_bloques: 'Patrón de bloques por día',
  norma_editar: 'Editar norma', norma_nueva: 'Norma nueva',
}
// 21/12 (patrón semanal de bloques, punto 1): resumen corto del patrón para la lista de
// Gestionar personas — "Lun 3 · Mié 3" o "sin patrón" si no tiene ninguno puesto.
const formatBlockPattern = pattern => {
  const dias = Object.entries(pattern || {}).filter(([, n]) => n > 0)
  if (dias.length === 0) return 'sin patrón de bloques'
  return 'Patrón: ' + dias.map(([d, n]) => `${DAY_LABEL[d]} ${n}`).join(' · ')
}
// Lista de propuestas pendientes/resueltas — un socio las acepta/rechaza aquí; el resto solo ve
// en qué quedaron las suyas (y las de los demás, para no duplicar la misma idea).
// 19/12 ("Normas editable", pestaña Tareas/Normas separadas): `kinds` filtra qué propuestas se
// ven en cada pestaña (sin esto, Tareas y Normas mostrarían las mismas propuestas de todo tipo).
function PropuestasPanel({ isSocio, kinds }) {
  const [propuestas, setPropuestas] = useState(null)
  const [resolviendo, setResolviendo] = useState(null)
  // 12/12 (aviso en Cherifs): el enlace del aviso del dashboard trae ?propuestas=1 para que el
  // panel salga ya abierto (y a la vista) en vez de tener que buscarlo y pulsarlo a mano.
  const [searchParams] = useSearchParams()
  const [abierto, setAbierto] = useState(() => searchParams.get('propuestas') === '1')
  const ref = useRef(null)
  const showToast = useToast()
  const reload = () => { api('GET', '/equipacion/propuestas').then(r => setPropuestas(r.data || [])).catch(() => {}) }
  useEffect(() => { reload() }, [])
  useEffect(() => {
    if (searchParams.get('propuestas') === '1' && propuestas) ref.current?.scrollIntoView({ block: 'center' })
  }, [searchParams, propuestas])
  const resolver = async (id, decision) => {
    setResolviendo(id)
    try { await api('POST', `/equipacion/propuestas/${id}/resolver`, { decision }); reload() }
    catch (e) { showToast(e.message) } finally { setResolviendo(null) }
  }
  const todas = kinds ? (propuestas || []).filter(p => kinds.includes(p.kind)) : propuestas
  if (!todas || todas.length === 0) return null
  const propuestasFiltradas = todas
  const pendientes = propuestasFiltradas.filter(p => p.status === 'pendiente')
  return (
    <section className="org__section" ref={ref}>
      <h3 className="org__section-title">Propuestas de cambio</h3>
      <button type="button" className="org__link-btn" onClick={() => setAbierto(a => !a)}>
        {abierto ? '▾' : '▸'} {pendientes.length} pendiente{pendientes.length === 1 ? '' : 's'} de {propuestasFiltradas.length} en total
      </button>
      {abierto && (
        <ul className="org__task-list">
          {propuestasFiltradas.map(p => (
            <li key={p.id} className="org__task">
              <span className="org__task-name">{PROPUESTA_KIND_LABEL[p.kind] || p.kind}{p.targetLabel ? ` — ${p.targetLabel}` : ''}</span>
              <span className="org__task-params">{p.descripcion}</span>
              {p.motivo && <span className="org__task-params">Por qué: {p.motivo}</span>}
              <span className="org__task-params">
                Propuesto por {p.proposedBy || '—'} · {p.status === 'pendiente' ? 'pendiente' : p.status === 'aceptada' ? `aceptada por ${p.resolvedBy || '—'}` : `rechazada por ${p.resolvedBy || '—'}`}
              </span>
              {isSocio && p.status === 'pendiente' && (
                <span className="org__periodicity-edit">
                  <button className="org__link-btn" disabled={resolviendo === p.id} onClick={() => resolver(p.id, 'aceptada')}>Aceptar</button>
                  <button className="org__link-btn org__link-btn--danger" disabled={resolviendo === p.id} onClick={() => resolver(p.id, 'rechazada')}>Rechazar</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Crear/editar/borrar personas — "a veces participa más gente en las tareas".
function WorkersAdmin({ workers, canManage, isSocio, onChanged }) {
  const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
  const showToast = useToast()
  const [showAdd, setShowAdd] = useState(false)
  const [name, setName] = useState('')
  const [days, setDays] = useState(['mon', 'tue', 'wed', 'thu', 'fri'])
  const [blocksMin, setBlocksMin] = useState(1)
  const [blocksMax, setBlocksMax] = useState(2)
  const [isLead, setIsLead] = useState(false)
  const [eventual, setEventual] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [vinculando, setVinculando] = useState(null)
  const [newWorkHours, setNewWorkHours] = useState(null)

  // 11/12 (bloque 3): editar las horas de un equipador ya existente — solo un socio.
  const [editingHours, setEditingHours] = useState(null) // workerId
  const [hoursDraft, setHoursDraft] = useState(null)
  const [savingHours, setSavingHours] = useState(false)
  // 12/12 (bloque 0): quien no es socio no puede "Editar horas" directamente — puede proponerlo.
  const [proponiendoHorasDe, setProponiendoHorasDe] = useState(null) // workerId
  const startEditHours = w => { setEditingHours(w.id); setHoursDraft(w.workHours || { modo: 'dias', dias: {} }) }
  const saveHours = async workerId => {
    setSavingHours(true)
    try {
      await api('PUT', `/equipacion/workers/${workerId}`, { workHours: hoursDraft })
      setEditingHours(null); setHoursDraft(null)
      onChanged()
    } catch (e) { showToast(e.message || 'No se han podido guardar las horas.') } finally { setSavingHours(false) }
  }

  // 12/12 (bloque 8): tiempo por bloque de cada equipador (pasos de 15 min) — solo un socio lo
  // edita; los bloques planificados de la semana restan horas antes que las tareas.
  const [editingBlockTime, setEditingBlockTime] = useState(null) // workerId
  const [blockTimeDraft, setBlockTimeDraft] = useState(60)
  const [savingBlockTime, setSavingBlockTime] = useState(false)
  const [proponiendoBloqueDe, setProponiendoBloqueDe] = useState(null) // workerId
  const startEditBlockTime = w => { setEditingBlockTime(w.id); setBlockTimeDraft(w.timePerBlockMin || 60) }
  const saveBlockTime = async workerId => {
    setSavingBlockTime(true)
    try {
      await api('PUT', `/equipacion/workers/${workerId}`, { timePerBlockMin: blockTimeDraft })
      setEditingBlockTime(null)
      onChanged()
    } catch (e) { showToast(e.message || 'No se ha podido guardar el tiempo por bloque.') } finally { setSavingBlockTime(false) }
  }

  // 21/12 (bug reportado: "guardar los días de trabajo en Gestionar personas no funciona"): no
  // existía ningún botón para editar el workDays CANÓNICO de una persona ya creada — el único
  // sitio que tocaba `days`/toggleDay era el formulario de "+ Añadir persona" (alta nueva). El
  // backend (progreso_equip_update_worker) ya aceptaba workDays sin problema.
  const [editingDays, setEditingDays] = useState(null) // workerId
  const [daysDraft, setDaysDraft] = useState([])
  const [savingDays, setSavingDays] = useState(false)
  const startEditDays = w => { setEditingDays(w.id); setDaysDraft(w.workDays || []) }
  const toggleDraftDay = d => setDaysDraft(cur => cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d])
  const saveDays = async workerId => {
    setSavingDays(true)
    try {
      await api('PUT', `/equipacion/workers/${workerId}`, { workDays: daysDraft })
      setEditingDays(null)
      onChanged()
    } catch (e) { showToast(e.message || 'No se han podido guardar los días.') } finally { setSavingDays(false) }
  }

  // 21/12 (patrón semanal de bloques, punto 1): cuántos bloques "sin especificar" se crean
  // solos cada día de la semana para esta persona — solo un socio lo edita.
  const [editingPattern, setEditingPattern] = useState(null) // workerId
  const [patternDraft, setPatternDraft] = useState({})
  const [savingPattern, setSavingPattern] = useState(false)
  const [proponiendoPatronDe, setProponiendoPatronDe] = useState(null) // workerId
  const startEditPattern = w => { setEditingPattern(w.id); setPatternDraft(w.blockPattern || {}) }
  const savePattern = async workerId => {
    setSavingPattern(true)
    try {
      await api('PUT', `/equipacion/workers/${workerId}`, { blockPattern: patternDraft })
      setEditingPattern(null)
      onChanged()
    } catch (e) { showToast(e.message || 'No se ha podido guardar el patrón de bloques.') } finally { setSavingPattern(false) }
  }

  // 23/12 (Ramiro — "el número de bloques solo se puede poner al crear el equipador"): el
  // backend ya aceptaba blocksMin/blocksMax en progreso_equip_update_worker() (solo socio, con
  // su propio 403) y ya propaga a la semana en curso y a las futuras
  // (progreso_equip_sincronizar_ficha_a_semanas()) — solo faltaba el botón en la ficha.
  const [editingBlocksMinMax, setEditingBlocksMinMax] = useState(null) // workerId
  const [blocksMinMaxDraft, setBlocksMinMaxDraft] = useState({ min: 1, max: 2 })
  const [savingBlocksMinMax, setSavingBlocksMinMax] = useState(false)
  const startEditBlocksMinMax = w => { setEditingBlocksMinMax(w.id); setBlocksMinMaxDraft({ min: w.blocksMin ?? 1, max: w.blocksMax ?? 2 }) }
  const saveBlocksMinMax = async workerId => {
    setSavingBlocksMinMax(true)
    try {
      await api('PUT', `/equipacion/workers/${workerId}`, { blocksMin: blocksMinMaxDraft.min, blocksMax: blocksMinMaxDraft.max })
      setEditingBlocksMinMax(null)
      onChanged()
    } catch (e) { showToast(e.message || 'No se han podido guardar los bloques mínimo/máximo.') } finally { setSavingBlocksMinMax(false) }
  }

  // 19/11 (Ramiro: "todos nos logueamos con nuestro email, ya sabes quién está editando") — la
  // propia persona vincula su fila de un clic, con el email de su sesión real; el servidor nunca
  // se fía de un email escrito a mano aquí. Hace falta para que "responsable" (is_lead) se
  // traduzca de verdad en permisos de jefe (progreso_equip_es_jefe_o_socio compara emails).
  const vincularMiEmail = async w => {
    setVinculando(w.id)
    try {
      const res = await api('POST', `/equipacion/workers/${w.id}/vincular-mi-email`)
      showToast(`Vinculado — esta fila ya usa tu email (${res.data.email}).`)
      onChanged()
    } catch (e) {
      showToast(e.message || 'No se ha podido vincular.')
    } finally {
      setVinculando(null)
    }
  }

  const desvincularEmail = async w => {
    if (!window.confirm(`¿Quitar el email vinculado a ${w.name}? Dejará de contar como "jefe" hasta que alguien vuelva a vincularse.`)) return
    try {
      await api('PUT', `/equipacion/workers/${w.id}`, { email: '' })
      onChanged()
    } catch (e) {
      showToast(e.message || 'No se ha podido desvincular.')
    }
  }

  const toggleDay = d => setDays(cur => cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d])

  const submit = async () => {
    if (!name.trim()) { setError('Escribe un nombre'); return }
    setSaving(true); setError(null)
    try {
      await api('POST', '/equipacion/workers', {
        name: name.trim(), workDays: days, blocksMin, blocksMax, isLead, eventual,
        ...(isSocio && newWorkHours ? { workHours: newWorkHours } : {}),
      })
      setName(''); setDays(['mon', 'tue', 'wed', 'thu', 'fri']); setBlocksMin(1); setBlocksMax(2); setIsLead(false); setEventual(false); setNewWorkHours(null)
      setShowAdd(false)
      onChanged()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async w => {
    if (!window.confirm(`¿Quitar a ${w.name} del equipo? (no borra sus semanas ya creadas)`)) return
    await api('DELETE', `/equipacion/workers/${w.id}`)
    onChanged()
  }

  // "Eventual" (cowork, 2/11 14:00): viene solo a compes puntuales (p. ej. un fin de semana) —
  // no debe entrar en el reparto normal de mantenimiento de cada semana.
  const toggleEventual = async w => {
    await api('PUT', `/equipacion/workers/${w.id}`, { eventual: !w.eventual })
    onChanged()
  }

  return (
    <div className="org__workers-admin">
      <ul className="org__worker-list">
        {workers.map(w => (
          <li key={w.id} className="org__worker-row">
            <span className="org__worker-name">{w.name}{w.isLead ? ' · responsable' : ''}{w.eventual ? ' · eventual' : ''}</span>
            <span className="org__worker-meta">{w.workDays.map(d => DAY_LABEL[d]).join('/')} · {w.blocksMin}-{w.blocksMax} bloques</span>
            {isSocio && (
              <button className="org__link-btn" onClick={() => startEditBlocksMinMax(w)}>Editar bloques</button>
            )}
            {editingBlocksMinMax === w.id && (
              <div className="org__add-form">
                <div className="org__add-row">
                  <label>Mínimo</label>
                  <input type="number" min="0" max="20" value={blocksMinMaxDraft.min} onChange={e => setBlocksMinMaxDraft(cur => ({ ...cur, min: Number(e.target.value) }))} />
                </div>
                <div className="org__add-row">
                  <label>Máximo</label>
                  <input type="number" min="0" max="20" value={blocksMinMaxDraft.max} onChange={e => setBlocksMinMaxDraft(cur => ({ ...cur, max: Number(e.target.value) }))} />
                </div>
                <p className="org__hint">Se propaga a la semana en curso y a las futuras, como ya hace el sync de la ficha.</p>
                <div className="org__add-actions">
                  <button className="org__btn org__btn--ghost" onClick={() => setEditingBlocksMinMax(null)} disabled={savingBlocksMinMax}>Cancelar</button>
                  <button className="org__btn" onClick={() => saveBlocksMinMax(w.id)} disabled={savingBlocksMinMax}>{savingBlocksMinMax ? 'Guardando...' : 'Guardar bloques'}</button>
                </div>
              </div>
            )}
            {/* 22/12 (Ramiro): workDays de una ficha ya existente es del mismo grupo que
                horas/tiempo-bloque/patrón — solo un socio (antes bastaba canManage, que incluye
                a Eva vía gestión, y el backend tampoco lo impedía). */}
            {isSocio && (
              <button className="org__link-btn" onClick={() => startEditDays(w)}>Editar días</button>
            )}
            {editingDays === w.id && (
              <div className="org__add-form">
                <div className="org__holdset-chips">
                  {ALL_DAYS.map(d => (
                    <button key={d} type="button" className={`org__holdset-chip${daysDraft.includes(d) ? ' org__holdset-chip--on' : ''}`} onClick={() => toggleDraftDay(d)}>{DAY_LABEL[d]}</button>
                  ))}
                </div>
                <div className="org__add-actions">
                  <button className="org__btn org__btn--ghost" onClick={() => setEditingDays(null)} disabled={savingDays}>Cancelar</button>
                  <button className="org__btn" onClick={() => saveDays(w.id)} disabled={savingDays}>{savingDays ? 'Guardando...' : 'Guardar días'}</button>
                </div>
              </div>
            )}
            <span className="org__worker-meta">{formatWorkHours(w.workHours)}</span>
            <span className="org__worker-meta">{w.timePerBlockMin ? `~${formatMinutosRestantes(w.timePerBlockMin)}/bloque` : 'sin tiempo/bloque'}</span>
            <span className="org__worker-meta">{formatBlockPattern(w.blockPattern)}</span>
            {isSocio && (
              <button className="org__link-btn" onClick={() => startEditHours(w)}>Editar horas</button>
            )}
            {!isSocio && (
              <button className="org__link-btn" onClick={() => setProponiendoHorasDe(cur => cur === w.id ? null : w.id)}>Proponer cambio</button>
            )}
            {isSocio && (
              <button className="org__link-btn" onClick={() => startEditBlockTime(w)}>Editar tiempo/bloque</button>
            )}
            {!isSocio && (
              <button className="org__link-btn" onClick={() => setProponiendoBloqueDe(cur => cur === w.id ? null : w.id)}>Proponer cambio (tiempo/bloque)</button>
            )}
            {editingHours === w.id && (
              <div className="org__add-form">
                <WorkHoursEditor value={hoursDraft} onChange={setHoursDraft} />
                <div className="org__add-actions">
                  <button className="org__btn org__btn--ghost" onClick={() => { setEditingHours(null); setHoursDraft(null) }} disabled={savingHours}>Cancelar</button>
                  <button className="org__btn" onClick={() => saveHours(w.id)} disabled={savingHours}>{savingHours ? 'Guardando...' : 'Guardar horas'}</button>
                </div>
              </div>
            )}
            {proponiendoHorasDe === w.id && (
              <ProponerCambioForm
                kind="horas_equipador"
                targetId={w.id}
                targetLabel={w.name}
                onDone={() => setProponiendoHorasDe(null)}
                onCancel={() => setProponiendoHorasDe(null)}
              />
            )}
            {editingBlockTime === w.id && (
              <div className="org__add-form">
                <label>
                  Minutos por bloque{' '}
                  <input
                    type="number" min="0" step="15" value={blockTimeDraft}
                    onChange={e => setBlockTimeDraft(Number(e.target.value))}
                  />
                </label>
                <div className="org__add-actions">
                  <button className="org__btn org__btn--ghost" onClick={() => setEditingBlockTime(null)} disabled={savingBlockTime}>Cancelar</button>
                  <button className="org__btn" onClick={() => saveBlockTime(w.id)} disabled={savingBlockTime}>{savingBlockTime ? 'Guardando...' : 'Guardar'}</button>
                </div>
              </div>
            )}
            {proponiendoBloqueDe === w.id && (
              <ProponerCambioForm
                kind="tiempo_bloque"
                targetId={w.id}
                targetLabel={w.name}
                onDone={() => setProponiendoBloqueDe(null)}
                onCancel={() => setProponiendoBloqueDe(null)}
              />
            )}
            {isSocio && (
              <button className="org__link-btn" onClick={() => startEditPattern(w)}>Editar patrón de bloques</button>
            )}
            {!isSocio && (
              <button className="org__link-btn" onClick={() => setProponiendoPatronDe(cur => cur === w.id ? null : w.id)}>Proponer cambio (patrón)</button>
            )}
            {editingPattern === w.id && (
              <div className="org__add-form">
                <p className="org__hint">Bloques "sin especificar" que se crean solos cada semana, por día (0-6).</p>
                <div className="org__add-row org__add-row--days">
                  {['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(d => (
                    <label key={d} className="org__pattern-day">
                      {DAY_LABEL[d]}
                      <input
                        type="number" min="0" max="6" value={patternDraft[d] || 0}
                        onChange={e => setPatternDraft(cur => ({ ...cur, [d]: Math.max(0, Math.min(6, Number(e.target.value))) }))}
                      />
                    </label>
                  ))}
                </div>
                <div className="org__add-actions">
                  <button className="org__btn org__btn--ghost" onClick={() => setEditingPattern(null)} disabled={savingPattern}>Cancelar</button>
                  <button className="org__btn" onClick={() => savePattern(w.id)} disabled={savingPattern}>{savingPattern ? 'Guardando...' : 'Guardar patrón'}</button>
                </div>
              </div>
            )}
            {proponiendoPatronDe === w.id && (
              <ProponerCambioForm
                kind="patron_bloques"
                targetId={w.id}
                targetLabel={w.name}
                onDone={() => setProponiendoPatronDe(null)}
                onCancel={() => setProponiendoPatronDe(null)}
              />
            )}
            {w.email ? (
              <>
                <span className="org__worker-meta" title={w.email}>✓ vinculado</span>
                {canManage && <button className="org__link-btn" onClick={() => desvincularEmail(w)}>Quitar vínculo</button>}
              </>
            ) : (
              <button className="org__link-btn" onClick={() => vincularMiEmail(w)} disabled={vinculando === w.id} title="Solo pulsa esto si ERES tú — vincula esta fila con el email de tu propia sesión">
                {vinculando === w.id ? 'Vinculando...' : 'Soy yo — vincular mi sesión'}
              </button>
            )}
            <button className="org__link-btn" onClick={() => toggleEventual(w)} title="Eventual: solo viene a compes puntuales, no entra en el reparto normal de mantenimiento">
              {w.eventual ? 'Quitar eventual' : 'Marcar eventual'}
            </button>
            <button className="org__remove-btn" onClick={() => remove(w)}>✕</button>
          </li>
        ))}
      </ul>
      {!showAdd && <button className="org__add-btn" onClick={() => setShowAdd(true)}>+ Añadir persona</button>}
      {showAdd && (
        <div className="org__add-form">
          <div className="org__add-row">
            <label>Nombre</label>
            <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder="Nombre" />
          </div>
          <div className="org__add-row">
            <label>Días que trabaja</label>
            <div className="org__holdset-chips">
              {ALL_DAYS.map(d => (
                <button key={d} type="button" className={`org__holdset-chip${days.includes(d) ? ' org__holdset-chip--on' : ''}`} onClick={() => toggleDay(d)}>{DAY_LABEL[d]}</button>
              ))}
            </div>
          </div>
          {isSocio && (
            <div className="org__add-row">
              <label>Horas por semana (opcional — se puede poner luego con "Editar horas")</label>
              <WorkHoursEditor value={newWorkHours || { modo: 'dias', dias: {} }} onChange={setNewWorkHours} />
            </div>
          )}
          <div className="org__add-row">
            <label>Bloques objetivo por semana (mín-máx)</label>
            <div className="org__blocks-range">
              <input type="number" min="0" max="20" value={blocksMin} onChange={e => setBlocksMin(Number(e.target.value))} />
              <span>–</span>
              <input type="number" min="0" max="20" value={blocksMax} onChange={e => setBlocksMax(Number(e.target.value))} />
            </div>
          </div>
          <div className="org__add-row">
            <label><input type="checkbox" checked={isLead} onChange={e => setIsLead(e.target.checked)} /> Es responsable (prepara las semanas)</label>
          </div>
          <div className="org__add-row">
            <label>
              <input type="checkbox" checked={eventual} onChange={e => setEventual(e.target.checked)} />
              {' '}Eventual (solo viene a compes puntuales, no entra en el reparto normal de mantenimiento)
            </label>
          </div>
          {error && <p className="org__error">{error}</p>}
          <div className="org__add-actions">
            <button className="org__btn org__btn--ghost" onClick={() => setShowAdd(false)} disabled={saving}>Cancelar</button>
            <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Guardando...' : 'Guardar persona'}</button>
          </div>
        </div>
      )}
    </div>
  )
}

// "Dar por cerradas las arrastradas de antes de..." (cowork, 17/11 10:40, urgente): para
// tareas viejas sin hacer que nadie va a ponerse a hacer ya — las marca (a ellas y a toda la
// cadena de copias que el barrido fuera arrastrando) como "descartada", sin borrar nada, para
// que dejen de recogerse semana tras semana. Jefe/socio, con una fecha de corte a propósito
// (nunca "todo lo de antes de hoy" por defecto).
function CerrarArrastradasForm({ onDone, showToast }) {
  const [antesDe, setAntesDe] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const submit = async () => {
    if (!antesDe) { setError('Elige una fecha de corte'); return }
    if (!window.confirm(`¿Dar por cerradas (sin borrar) las tareas sin hacer de antes del ${antesDe}? No se puede deshacer desde aquí.`)) return
    setSaving(true); setError(null)
    try {
      const res = await api('POST', '/equipacion/tasks/cerrar-arrastradas', { antesDe })
      showToast?.(`${res.cerradas ?? 0} tarea(s) cerradas.`)
      onDone()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="org__add-form">
      <p className="org__hint">
        Marca como "descartada" (queda en el histórico como no hecha, nunca se borra) cualquier tarea
        sin hacer con fecha anterior a la de corte, y toda su cadena de copias arrastradas. Así el
        barrido deja de volver a recogerlas.
      </p>
      <div className="org__add-row">
        <label>Cerrar las de antes de</label>
        <input type="date" value={antesDe} onChange={e => setAntesDe(e.target.value)} />
      </div>
      {error && <p className="org__error">{error}</p>}
      <div className="org__add-actions">
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Cerrando...' : 'Cerrar arrastradas'}</button>
      </div>
    </div>
  )
}

const ALL_WEEK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const ALL_WEEK_DAYS_5 = ['mon', 'tue', 'wed', 'thu', 'fri']

function CreateWeekForm({ config, workers, onDone, onCancel, initialDate, weeks }) {
  const [startDate, setStartDate] = useState(initialDate || mondayOf(todayStr()))
  const [subzones, setSubzones] = useState([])
  const [included, setIncluded] = useState({})
  const [isTest, setIsTest] = useState(false)
  // Días de trabajo de ESTA semana por persona: vacío = usar el fijo del trabajador.
  // Vacaciones o un cambio puntual se marcan aquí sin tocar su valor por defecto.
  const [workDaysOverride, setWorkDaysOverride] = useState({})
  const [editingDays, setEditingDays] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  // Calendario de semanas + rotación de zonas (Ramiro 12/11 09:31): "dentro de la semana... las
  // subzonas se rellenan solas" — se sugieren las de la zona que toca, sin obligar: en cuanto
  // se toca algo a mano, deja de rellenarlas solo al cambiar de fecha.
  const [zonaSugerida, setZonaSugerida] = useState(null)
  const subzonesManualRef = useRef(false)
  useEffect(() => {
    let activo = true
    api('GET', `/equipacion/zonas/sugerida?weekStart=${startDate}`).then(r => {
      if (!activo) return
      setZonaSugerida(r.data?.zona || null)
      if (!subzonesManualRef.current && r.data?.zona) setSubzones(r.data.zona.subzonas)
    }).catch(() => {})
    return () => { activo = false }
  }, [startDate])

  const toggleSubzone = s => {
    subzonesManualRef.current = true
    setSubzones(cur => cur.includes(s) ? cur.filter(x => x !== s) : [...cur, s])
  }

  // 11/12 (Ramiro, "quitar equipadores de una semana"): sugiere quién sigue AHORA en la semana
  // anterior (no todos los activos) — Álvaro puede seguir tocando los chips a mano, igual que
  // con las subzonas de arriba; cambiar de fecha vuelve a sugerir desde cero.
  const includedManualRef = useRef(false)
  const [equipoSugeridoDe, setEquipoSugeridoDe] = useState(null)
  useEffect(() => {
    includedManualRef.current = false
    setEquipoSugeridoDe(null)
    let activo = true
    const anterior = (weeks || [])
      .filter(w => w.startDate < startDate)
      .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''))[0]
    if (!anterior) return
    api('GET', `/equipacion/weeks/${anterior.id}`).then(r => {
      if (!activo || includedManualRef.current) return
      const ids = (r.data?.assignments || []).map(a => a.workerId)
      if (ids.length) { setIncluded(Object.fromEntries(ids.map(id => [id, true]))); setEquipoSugeridoDe(anterior.startDate) }
    }).catch(() => {})
    return () => { activo = false }
  }, [startDate, weeks])

  const toggleIncluded = workerId => {
    includedManualRef.current = true
    setIncluded(cur => ({ ...cur, [workerId]: !cur[workerId] }))
  }
  const chosenWorkers = workers.filter(w => included[w.id])
  const toggleDayOverride = (workerId, day) => setWorkDaysOverride(cur => {
    const current = cur[workerId] ?? workers.find(w => w.id === workerId)?.workDays ?? []
    const next = current.includes(day) ? current.filter(d => d !== day) : [...current, day]
    return { ...cur, [workerId]: next }
  })

  const submit = async () => {
    if (saving) return
    setSaving(true); setError(null)
    try {
      const assignments = chosenWorkers.map(w => ({
        workerId: w.id, subzones, blocksMin: w.blocksMin, blocksMax: w.blocksMax,
        ...(workDaysOverride[w.id] ? { workDays: workDaysOverride[w.id] } : {}),
      }))
      if (!assignments.length) throw new Error('Elige al menos un trabajador')
      const res = await api('POST', '/equipacion/weeks', { startDate, subzones, assignments, isTest })
      if (res.warnings?.length) window.alert(res.warnings.join('\n'))
      onDone()
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  return (
    <div className="org__add-form">
      <div className="org__add-row">
        <label>Lunes de la semana</label>
        <input type="date" value={startDate} onChange={e => { subzonesManualRef.current = false; setStartDate(mondayOf(e.target.value)) }} />
      </div>
      {zonaSugerida && (
        <p className="org__hint">
          Zona sugerida: <strong style={{ color: zonaSugerida.color }}>{zonaSugerida.nombre}</strong>
          {' '}({zonaSugerida.subzonas.map(s => `#${s}`).join(', ')}) — puedes cambiarlo si queda hueco para otras.
        </p>
      )}
      <div className="org__add-row">
        <label>Subzonas</label>
        <div className="org__holdset-chips">
          {config.subzones.map(s => (
            <button key={s} type="button" className={`org__holdset-chip${subzones.includes(s) ? ' org__holdset-chip--on' : ''}`} onClick={() => toggleSubzone(s)}>#{s}</button>
          ))}
        </div>
      </div>
      <div className="org__add-row org__add-row--holdsets">
        <label>Trabajadores</label>
        {equipoSugeridoDe && (
          <p className="org__hint">Equipo sugerido: el mismo de la semana del {weekLabel(equipoSugeridoDe)} — cámbialo si hace falta.</p>
        )}
        <div className="org__holdset-chips">
          {workers.map(w => (
            <button
              key={w.id} type="button"
              className={`org__holdset-chip${included[w.id] ? ' org__holdset-chip--on' : ''}`}
              onClick={() => toggleIncluded(w.id)}
            >{w.name} ({(workDaysOverride[w.id] || w.workDays).map(d => DAY_LABEL[d]).join('/')})</button>
          ))}
        </div>
      </div>
      {chosenWorkers.length > 0 && (
        <div className="org__add-row org__add-row--holdsets">
          <label>Días esta semana <span className="org__hint">(vacaciones o un cambio puntual, sin tocar lo de siempre)</span></label>
          <div className="org__holdset-chips">
            {chosenWorkers.map(w => (
              <button key={w.id} type="button" className="org__link-btn" onClick={() => setEditingDays(cur => cur === w.id ? null : w.id)}>
                {w.name}: editar días
              </button>
            ))}
          </div>
          {editingDays != null && (
            <div className="org__holdset-chips">
              {ALL_WEEK_DAYS.map(d => (
                <button
                  key={d} type="button"
                  className={`org__holdset-chip${(workDaysOverride[editingDays] ?? workers.find(w => w.id === editingDays)?.workDays ?? []).includes(d) ? ' org__holdset-chip--on' : ''}`}
                  onClick={() => toggleDayOverride(editingDays, d)}
                >{DAY_LABEL[d]}</button>
              ))}
            </div>
          )}
        </div>
      )}
      <label className="org__add-row org__add-row--check">
        <input type="checkbox" checked={isTest} onChange={e => setIsTest(e.target.checked)} />
        <span>Semana de prueba (no sale en la lista normal del equipo; se puede borrar del todo aunque tenga algo hecho)</span>
      </label>
      {error && <p className="org__error">{error}</p>}
      <p className="org__hint">
        {chosenWorkers.length === 0
          ? 'Elige quién trabaja esta semana.'
          : `${chosenWorkers.length} persona(s): ${chosenWorkers.map(w => w.name).join(', ')}.`}
      </p>
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Creando...' : 'Crear semana y repartir tareas'}</button>
      </div>
    </div>
  )
}

// Tarea suelta para un día concreto, del catálogo o con texto libre (creador de tareas de
// Álvaro, Ramiro 1/11 17:20) — se usa igual en el tablero de Semana y en Hoy.
// Día por defecto: hoy, salvo que hoy quede fuera de la semana que se está viendo (una semana
// futura o pasada) — ahí sí tiene más sentido el lunes de esa semana (cowork, 11/11 05:40: el
// formulario arrancaba siempre en lunes, aunque se estuviera viendo la semana actual).
function defaultTaskDate(defaultDate, weekStart) {
  if (defaultDate) return defaultDate
  if (!weekStart) return todayStr()
  const hoy = todayStr()
  return (hoy >= weekStart && hoy <= addDays(weekStart, 6)) ? hoy : weekStart
}

// 11/12 (Ramiro: "34 tipos en un <select> plano" costaba encontrar el que hacía falta) —
// buscador por nombre mientras escribes, con los ~20 tipos "Compe: ..." (id empieza por
// comp_, se usan pocas veces) agrupados bajo un desplegable plegado por defecto; el buscador
// los encuentra igual, estén plegados o no (si hay texto, se enseñan sueltos, sin el grupo).
function TaskTypePicker({ types, value, onChange, placeholder }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [compeAbierto, setCompeAbierto] = useState(false)
  const boxRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onClick = e => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open])

  // v30: "Poner bloques" ya no es una tarea de la pila — su número vive en la cabecera
  // (PonerBloquesHeader), así que no debe poder recrearse a mano desde "+ Tarea".
  const normales = (types || []).filter(t => !t.id?.startsWith('comp_') && t.id !== 'poner_bloques')
  const compe = (types || []).filter(t => t.id?.startsWith('comp_'))
  const q = query.trim().toLowerCase()
  const filtra = list => q ? list.filter(t => t.name.toLowerCase().includes(q)) : list
  const normalesFiltrados = filtra(normales)
  const compeFiltrados = filtra(compe)
  const seleccionado = (types || []).find(t => t.id === value)
  const sinResultados = normalesFiltrados.length === 0 && compeFiltrados.length === 0

  const elegir = t => { onChange(t ? t.id : ''); setQuery(''); setOpen(false) }

  return (
    <div className="org__type-picker" ref={boxRef}>
      <input
        type="text" className="org__type-picker-input"
        value={open ? query : (seleccionado?.name || '')}
        placeholder={placeholder || '— elige uno o escribe texto libre abajo —'}
        onFocus={() => { setOpen(true); setQuery('') }}
        onChange={e => { setQuery(e.target.value); setOpen(true) }}
      />
      {open && (
        <div className="org__type-picker-dropdown">
          <div className="org__type-picker-opt org__type-picker-opt--clear" onClick={() => elegir(null)}>— ninguno / texto libre —</div>
          {normalesFiltrados.map(t => (
            <div key={t.id} className="org__type-picker-opt" onClick={() => elegir(t)}>{t.name}</div>
          ))}
          {compeFiltrados.length > 0 && (q ? (
            compeFiltrados.map(t => (
              <div key={t.id} className="org__type-picker-opt" onClick={() => elegir(t)}>{t.name}</div>
            ))
          ) : (
            <>
              <div className="org__type-picker-opt org__type-picker-opt--group" onClick={() => setCompeAbierto(a => !a)}>
                {compeAbierto ? '▾' : '▸'} Compe ({compeFiltrados.length})
              </div>
              {compeAbierto && compeFiltrados.map(t => (
                <div key={t.id} className="org__type-picker-opt org__type-picker-opt--indent" onClick={() => elegir(t)}>{t.name}</div>
              ))}
            </>
          ))}
          {sinResultados && <div className="org__type-picker-opt org__type-picker-opt--empty">Nada coincide.</div>}
        </div>
      )}
    </div>
  )
}

function LooseTaskForm({ config, assignmentId, defaultDate, weekStart, defaultZonaId, byWorkerId, onDone, onCancel }) {
  const [taskTypeId, setTaskTypeId] = useState('')
  const [customText, setCustomText] = useState('')
  const [date, setDate] = useState(() => defaultTaskDate(defaultDate, weekStart))
  // 21/12 ("tarea a mano: duración y zona", punto 2): por defecto, la zona de la semana — se
  // puede elegir solo zona (subzona vacía, tarea para toda la zona) o zona + subzona, y al
  // elegir zona el selector de subzonas solo enseña las suyas (zonas viene de config.zonasCatalog,
  // cada una con sus subzonas ya resueltas — mismo dato que usa Normas → Zonas).
  const zonas = config.zonasCatalog || []
  const [zonaId, setZonaId] = useState(() => defaultZonaId ?? '')
  const subzonasDeZona = zonaId !== '' ? (zonas.find(z => z.id === Number(zonaId))?.subzonas || []) : null
  const [subzona, setSubzona] = useState('')
  const [durationMin, setDurationMin] = useState('')
  const [notas, setNotas] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  // Duración por defecto si se deja vacía (solo para el placeholder — lo decide de verdad el
  // backend igual, ver progreso_equip_duracion_tarea_tipo()): la del tipo elegido, o 30 min si
  // es texto libre.
  const duracionPorDefecto = taskTypeId ? (config.taskTypes || []).find(t => t.id === taskTypeId)?.tiempoAsignacionMin ?? 30 : 30

  const elegirZona = id => {
    setZonaId(id)
    if (id === '') return
    const subs = zonas.find(z => z.id === Number(id))?.subzonas || []
    if (subzona && !subs.some(s => String(s.subzone) === String(subzona))) setSubzona('')
  }

  const submit = async () => {
    if (!taskTypeId && !customText.trim()) { setError('Elige un tipo del catálogo o escribe un texto.'); return }
    setSaving(true); setError(null)
    try {
      await api('POST', '/equipacion/tasks', {
        assignmentId, date, taskTypeId, customText: customText.trim(), subzona: subzona || null, notas,
        zonaId: zonaId || null, durationMin: durationMin || null, byWorkerId,
      })
      onDone()
    } catch (e) { setError(e.message) } finally { setSaving(false) }
  }

  return (
    <div className="org__add-form">
      <div className="org__add-row">
        <label>Tipo (del catálogo)</label>
        <TaskTypePicker
          types={config.taskTypes || []} value={taskTypeId}
          onChange={id => { setTaskTypeId(id); if (id) setCustomText('') }}
        />
      </div>
      <div className="org__add-row">
        <label>O texto libre</label>
        <input type="text" value={customText} onChange={e => { setCustomText(e.target.value); if (e.target.value) setTaskTypeId('') }} placeholder="p. ej. arreglar una presa suelta" />
      </div>
      <div className="org__add-row"><label>Día</label><input type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
      <div className="org__add-row">
        <label>Duración (min, opcional)</label>
        <input type="number" min="5" step="5" value={durationMin} onChange={e => setDurationMin(e.target.value)} placeholder={`vacío = ${duracionPorDefecto} min`} />
      </div>
      <div className="org__add-row">
        <label>Zona</label>
        <select value={zonaId} onChange={e => elegirZona(e.target.value)}>
          <option value="">— sin especificar —</option>
          {zonas.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
        </select>
      </div>
      <div className="org__add-row">
        <label>Subzona (opcional)</label>
        <select value={subzona} onChange={e => setSubzona(e.target.value)}>
          <option value="">— sin especificar —</option>
          {(subzonasDeZona ?? [1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ subzone: n, nombre: `#${n}` }))).map(s => (
            <option key={s.subzone} value={s.subzone}>{s.nombre}</option>
          ))}
        </select>
      </div>
      <div className="org__add-row"><label>Notas (opcional)</label><input type="text" value={notas} onChange={e => setNotas(e.target.value)} /></div>
      {error && <p className="org__error">{error}</p>}
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Añadiendo...' : 'Añadir tarea'}</button>
      </div>
    </div>
  )
}

// Editar una tarea que ya existe (Ramiro, 5/11 06:54): texto (si es de texto libre), notas, día
// y, desde el tablero de Semana, persona. Solo manda lo que ha cambiado.
function TaskEditForm({ task, byWorkerId, config, assignments, assignmentId, onDone, onCancel }) {
  const esLibre = task.taskTypeId === 'custom'
  const esPonerBloques = task.taskTypeId === 'poner_bloques'
  const [texto, setTexto] = useState(task.params?.texto || '')
  const [notas, setNotas] = useState(task.params?.notas || '')
  const [subzona, setSubzona] = useState(task.params?.subzona || '')
  // 21/12 ("tarea a mano: duración y zona", punto 2): editables igual que subzona.
  const zonas = config?.zonasCatalog || []
  const [zonaId, setZonaId] = useState(task.zonaId ?? '')
  const subzonasDeZona = zonaId !== '' ? (zonas.find(z => z.id === Number(zonaId))?.subzonas || []) : null
  const [durationMin, setDurationMin] = useState(task.durationMin ?? '')
  // 12/12 (punto 8, ronda 2): el objetivo de bloques de ESTA semana, editable aquí (incluido a 0,
  // para "esta semana no toca poner bloques" sin tener que borrar la tarea).
  const [objetivo, setObjetivo] = useState(() => esPonerBloques ? String(parseObjetivoBloques(task.params?.objetivo)) : '')
  const [date, setDate] = useState(task.date)
  const [persona, setPersona] = useState(assignmentId)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const elegirZona = id => {
    setZonaId(id)
    if (id === '') return
    const subs = zonas.find(z => z.id === Number(id))?.subzonas || []
    if (subzona && !subs.some(s => String(s.subzone) === String(subzona))) setSubzona('')
  }

  const submit = async () => {
    const body = { byWorkerId }
    if (esLibre && texto.trim() !== (task.params?.texto || '')) {
      if (!texto.trim()) { setError('El texto no puede quedar vacío.'); return }
      body.customText = texto.trim()
    }
    if (notas.trim() !== (task.params?.notas || '')) body.notas = notas.trim()
    if (subzona !== (task.params?.subzona || '')) body.subzona = subzona || null
    if (String(zonaId) !== String(task.zonaId ?? '')) body.zonaId = zonaId || null
    if (String(durationMin) !== String(task.durationMin ?? '')) body.durationMin = durationMin || null
    if (esPonerBloques && Number(objetivo) !== parseObjetivoBloques(task.params?.objetivo)) body.objetivo = Number(objetivo) || 0
    if (date !== task.date) body.date = date
    if (assignments && persona !== assignmentId) body.assignmentId = persona
    if (Object.keys(body).length === 1) { onCancel(); return }
    setSaving(true); setError(null)
    try {
      await api('PUT', `/equipacion/tasks/${task.id}`, body)
      onDone()
    } catch (e) { setError(e.message); setSaving(false) }
  }

  return (
    <div className="org__add-form">
      {esLibre && <div className="org__add-row"><label>Texto</label><input type="text" value={texto} onChange={e => setTexto(e.target.value)} /></div>}
      <div className="org__add-row"><label>Notas</label><input type="text" value={notas} onChange={e => setNotas(e.target.value)} placeholder="opcional" /></div>
      <div className="org__add-row">
        <label>Duración (min, opcional)</label>
        <input type="number" min="5" step="5" value={durationMin} onChange={e => setDurationMin(e.target.value)} placeholder="vacío = la del tipo de tarea" />
      </div>
      <div className="org__add-row">
        <label>Zona</label>
        <select value={zonaId} onChange={e => elegirZona(e.target.value)}>
          <option value="">— sin especificar —</option>
          {zonas.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
        </select>
      </div>
      <div className="org__add-row">
        <label>Subzona</label>
        <select value={subzona} onChange={e => setSubzona(e.target.value)}>
          <option value="">— sin especificar —</option>
          {(subzonasDeZona ?? [1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ subzone: n, nombre: `#${n}` }))).map(s => (
            <option key={s.subzone} value={s.subzone}>{s.nombre}</option>
          ))}
        </select>
      </div>
      {esPonerBloques && (
        <div className="org__add-row">
          <label>Objetivo de bloques esta semana</label>
          <input type="number" min="0" value={objetivo} onChange={e => setObjetivo(e.target.value)} />
        </div>
      )}
      <div className="org__add-row"><label>Día</label><input type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
      {assignments && (
        <div className="org__add-row">
          <label>Persona</label>
          <select value={persona} onChange={e => setPersona(Number(e.target.value))}>
            {assignments.map(a => <option key={a.id} value={a.id}>{a.workerName}</option>)}
          </select>
        </div>
      )}
      {error && <p className="org__error">{error}</p>}
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</button>
      </div>
    </div>
  )
}

// Tile visual de una tarea: checklist incorporado (checkbox) + info de la
// tarea (subzona, objetivo...) + arrastrable a otra persona/día. Las tareas
// no se cancelan, solo se mueven a la semana siguiente ("→ Semana
// siguiente"), y quedan marcadas "retrasada" para que no se pierda el
// histórico de lo que se fue quedando atrás.
function TaskTile({
  task, typeName, durationMin, zonaLabel, isMissed, dragging, postponing, onPointerDown, onToggleDone, onPostpone, canManage, onEdit, onDelete, deleting, onDuplicate,
  otherAssignments, onReassign, diasSemana, onPinDay, onUnpin, pinning, cicloProgreso, onCerrarCiclo, cerrandoCiclo, onDeleteNota,
}) {
  // 17/11 punto B.5: "se mantiene el arrastre con ratón. Además, Reasignar a… en el ⋯, para que
  // el móvil y el ordenador hagan lo mismo" — alternativa de un clic al arrastre (que sigue
  // intacto), mismo reassignTask() de siempre.
  const [reasignando, setReasignando] = useState(false)
  // 15/12 ("fijar a un día"): "📌 Mover a…" es la alternativa a arrastrar (que de momento solo
  // mueve de persona, nunca de día dentro de la misma persona — eso queda para una ronda más,
  // tal como se dejó anotado en la nota) — fija la tarea al día elegido, de los que trabaja esta
  // persona esta semana. El apilado automático nunca mueve una tarea fijada.
  const [moviendoDia, setMoviendoDia] = useState(false)
  // 17/12 ("cuadrícula de arañas por panel"): estas dos tareas abren PanelesModal en vez de
  // hacer nada con el checkbox normal — revisar/poner son la acción principal, no un extra en el
  // ⋯. "revisar-las-aranas-faltantes-de-cada" es el id real de Normas (Ramiro, Luis ya la tiene
  // creada); "poner-aranas-faltantes" lo crea la migración v38 de progreso_equip_ensure_tables().
  const esRevisarPaneles = task.taskTypeId === 'revisar-las-aranas-faltantes-de-cada'
  const esPonerAranas = task.taskTypeId === 'poner-aranas-faltantes'
  const [paneles, setPaneles] = useState(false)
  // "objetivo" ya sale dentro de typeName (taskFullLabel, "Poner bloques · N bloques · Xh") —
  // no se repite aquí. "notas" tiene su propia línea con "×" (ver más abajo), no se repite aquí.
  const params = Object.entries(task.params || {}).filter(([k, v]) => v && k !== 'texto' && k !== 'objetivo' && k !== 'subzona' && k !== 'notas').map(([k, v]) => `${k}: ${v}`).join(' · ')
  const movedAway = task.status === 'retrasada' && task.movedToTaskId
  // Una tarea ya hecha no es "un atraso visible" — solo importa que quede constancia discreta
  // de que venía de antes (cowork, 11/11 05:40: en rojo a todo volumen parecía que Álvaro lo
  // lleva todo atrasado en la demo). El aviso llamativo solo es para lo que SIGUE sin hacer.
  const isRetrasada = task.status === 'retrasada' && !task.done
  // 11/12 (Ramiro, comprobado en vivo): arrastrada automáticamente y aún sin hacer — el badge
  // discreto "viene del..." ya avisa, pero sin ningún rastro visual aparte pasaba desapercibida.
  // Solo borde (sin fondo, sin badge nuevo); si ya es --retrasada (movedAway) o --missed, esos
  // ya tienen su propio tratamiento y esta no debe pisarlo.
  const arrastradaSinHacer = !task.done && !movedAway && task.postponedCount > 0
  // Ramiro 12/11 11:35: mover a la semana siguiente, editar o quitar es solo de Álvaro o un
  // socio — antes estos tres no comprobaban ningún permiso (canPostpone) o usaban el `canEdit`
  // amplio (profesor/gestión/socio), así que Ana/Edu/Sara también los veían.
  const canPostpone = !task.done && !movedAway && canManage
  const rastro = rastroTarea(task)

  let badge = null
  let badgeDiscreto = false
  // 17/11 10:40 (cowork): cerrada a mano (progreso_equip_cerrar_arrastradas() / Quitar en una
  // arrastrada) — "que quede en el histórico como no hecha", nunca con el aviso llamativo de
  // RETRASADA, puesto que ya no se va a recoger ni a hacer.
  if (task.status === 'descartada') {
    badge = 'cerrada (no se hizo)'
    badgeDiscreto = true
  } else if (task.done) {
    if (movedAway) badge = `viene del ${dayLabel(task.originalDate || task.date)}`
    else if (task.postponedCount > 0) badge = `viene del ${dayLabel(task.originalDate || task.date)}`
    badgeDiscreto = true
  } else {
    if (movedAway) badge = `PENDIENTE → semana del ${dayLabel(task.movedToDate)}`
    // Arrastre automático (de la semana anterior, o del barrido de "Hoy"): no es una tarea
    // retrasada A DÍA DE HOY, solo viene de antes — la misma marca discreta que ya se usa en
    // las hechas, nunca el aviso llamativo (Ramiro 12/11 10:45: "en rojo a todo volumen" daba la
    // impresión de que todo estaba atrasado). 🐞 Cowork 12/11 11:20: el texto ya cambiaba, pero
    // el badge seguía con el rojo por defecto (.org__tile-badge sin ninguna clase que lo frene)
    // — le falta esta clase --discreto para que de verdad no sea la alarma.
    else if (task.postponedCount > 0) { badge = `viene del ${dayLabel(task.originalDate || task.date)}`; badgeDiscreto = true }
    else if (isMissed) badge = 'FALTÓ'
  }

  return (
    <div
      className={`org__tile${task.done ? ' org__tile--done' : ''}${isMissed ? ' org__tile--missed' : ''}${isRetrasada ? ' org__tile--retrasada' : ''}${arrastradaSinHacer ? ' org__tile--arrastrada' : ''}${dragging ? ' org__tile--dragging' : ''}`}
      onPointerDown={onPointerDown}
      data-piece-id={task.id}
      data-piece-kind="task"
    >
      <label className="org__tile-check" onPointerDown={e => e.stopPropagation()}>
        <input type="checkbox" checked={task.done} onChange={e => onToggleDone(task.id, e.target.checked)} />
      </label>
      <div className="org__tile-body">
        <span className="org__tile-name">{typeName}</span>
        {durationMin != null && <span className="org__tile-duration">{formatMinutosRestantes(durationMin)}</span>}
        {zonaLabel && <span className="org__tile-params">{zonaLabel}</span>}
        {params && <span className="org__tile-params">{params}</span>}
        {/* 23/12 (Ramiro, punto 2): nota en su propia línea, pulsable (abre Editar) y con "×"
            directa para borrarla sin tener que abrir el diálogo y vaciar el campo a mano. */}
        {task.params?.notas && (
          <span className="org__tile-nota">
            {canManage ? (
              <>
                <button type="button" className="org__tile-nota-texto" onClick={onEdit} title="Editar nota">📝 {task.params.notas}</button>
                <button type="button" className="org__tile-nota-borrar" onClick={() => onDeleteNota?.(task.id)} title="Borrar nota">✕</button>
              </>
            ) : <span className="org__tile-nota-texto">📝 {task.params.notas}</span>}
          </span>
        )}
        {arrastradaSinHacer && <span className="org__tile-arrastre-iconos" title="Viene de antes, sin hacer"><span className="org__tile-reloj">⏳</span><span className="org__tile-exclamacion">!</span></span>}
        {badge && <span className={`org__tile-badge${badgeDiscreto ? ' org__tile-badge--discreto' : ''}`}>{badge}</span>}
        {task.pinned && <span className="org__tile-badge org__tile-badge--discreto" title="Fijada a este día: el apilado automático no la mueve">📌 fijada</span>}
        {cicloProgreso && <span className="org__tile-badge org__tile-badge--discreto">{cicloProgreso}</span>}
        {rastro && <span className="org__task-rastro">{rastro}</span>}
        {onCerrarCiclo && (
          <button
            type="button" className="org__tile-icon-btn org__tile-icon-btn--ciclo"
            onPointerDown={e => e.stopPropagation()}
            onClick={() => onCerrarCiclo(task.id)}
            disabled={cerrandoCiclo} title="Terminado del todo: cierra este ciclo"
          >{cerrandoCiclo ? '…' : '🏁 Terminado del todo'}</button>
        )}
      </div>
      {/* 17/11 punto B.2: "tarjeta de una línea... iconos pequeños que aparecen al pasar el
          ratón, quitar los 4 botones grandes" — antes cada acción era su propio botón de ancho
          completo (flex: 0 0 100%), hasta 3 filas extra por tarea. Mismos handlers de siempre,
          solo iconos sueltos escondidos con opacity hasta pasar el ratón o entrar por teclado
          (:focus-within, para no depender solo del hover). */}
      {canManage && reasignando ? (
        <select
          autoFocus
          onPointerDown={e => e.stopPropagation()}
          onChange={e => { setReasignando(false); if (e.target.value) onReassign(task.id, Number(e.target.value), task.date) }}
          onBlur={() => setReasignando(false)}
        >
          <option value="">— reasignar a… —</option>
          {(otherAssignments || []).map(o => <option key={o.id} value={o.id}>{o.workerName}</option>)}
        </select>
      ) : canManage && moviendoDia ? (
        <select
          autoFocus
          onPointerDown={e => e.stopPropagation()}
          onChange={e => { setMoviendoDia(false); if (e.target.value) onPinDay(e.target.value) }}
          onBlur={() => setMoviendoDia(false)}
        >
          <option value="">— mover a… —</option>
          {(diasSemana || []).map(d => <option key={d.date} value={d.date}>{d.label}</option>)}
        </select>
      ) : (canPostpone || (canManage && !movedAway) || (canManage && onDuplicate) || canManage || esRevisarPaneles || esPonerAranas) && (
        <span className="org__tile-actions">
          {(esRevisarPaneles || esPonerAranas) && (
            <button
              type="button" className="org__tile-icon-btn"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => setPaneles(true)}
              title={esRevisarPaneles ? 'Revisar paneles' : 'Poner arañas faltantes'}
            >🕸</button>
          )}
          {canPostpone && (
            <button
              type="button" className="org__tile-icon-btn"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => onPostpone(task.id)}
              disabled={postponing} title="Semana siguiente"
            >{postponing ? '…' : '→'}</button>
          )}
          {canManage && onReassign && (otherAssignments || []).length > 0 && (
            <button
              type="button" className="org__tile-icon-btn"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => setReasignando(true)}
              title="Reasignar a otra persona"
            >⇄</button>
          )}
          {canManage && !movedAway && (
            <button
              type="button" className="org__tile-icon-btn"
              onPointerDown={e => e.stopPropagation()}
              onClick={onEdit} title="Editar"
            >✎</button>
          )}
          {canManage && !task.pinned && (diasSemana || []).length > 0 && (
            <button
              type="button" className="org__tile-icon-btn"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => setMoviendoDia(true)}
              disabled={pinning} title="Fijar a un día"
            >📌</button>
          )}
          {canManage && task.pinned && (
            <button
              type="button" className="org__tile-icon-btn org__tile-icon-btn--pinned"
              onPointerDown={e => e.stopPropagation()}
              onClick={onUnpin}
              disabled={pinning} title="Desfijar (volver al apilado automático)"
            >📌</button>
          )}
          {canManage && onDuplicate && (
            <button
              type="button" className="org__tile-icon-btn"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => onDuplicate(task.id)}
              title="Duplicar a otras personas"
            >⧉</button>
          )}
          {canManage && (
            <button
              type="button" className="org__tile-icon-btn org__tile-icon-btn--danger"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => onDelete(task.id)}
              disabled={deleting} title="Quitar"
            >{deleting ? '…' : '✕'}</button>
          )}
        </span>
      )}
      {paneles && <PanelesModal modo={esRevisarPaneles ? 'revisar' : 'poner'} onClose={() => setPaneles(false)} />}
    </div>
  )
}

// ─── Mis tareas (móvil) ────────────────────────────────────────────────
// 17/11 (NOTAS_PARA_CODE_tareas_movil.md, puntos A.1-A.3): mismos datos y endpoints que el
// tablero de escritorio (TaskTile/reassignTask/postponeTask/deleteTask/confirmarDuplicar ya
// existían) — solo cambia cómo se ven y se tocan. "Retrasada" aquí es la misma condición que ya
// usa el badge de TaskTile (venía de antes y sigue sin hacerse), no una nueva regla de negocio.
function tareaEsRetrasada(t, todayS) {
  return !t.done && (t.status === 'retrasada' || t.postponedCount > 0 || t.date < todayS)
}
// Orden pedido: compe primero, luego pendientes de antes, luego el resto — fase 2 (bloque 6):
// ahora manda sort_order (lo que se reordena a mano con las flechas), rango()/fecha solo quedan
// como desempate para tareas viejas que todavía comparten el mismo sort_order por defecto.
function ordenarTareasMovil(tasks, todayS) {
  const rango = t => (t.competitionId ? 0 : (tareaEsRetrasada(t, todayS) ? 1 : 2))
  return [...tasks].sort((x, y) => {
    const so = (x.sortOrder ?? 0) - (y.sortOrder ?? 0)
    if (so !== 0) return so
    const rx = rango(x), ry = rango(y)
    return rx !== ry ? rx - ry : (x.date || '\uffff').localeCompare(y.date || '\uffff')
  })
}
// Igual que ordenarTareasMovil, pero sobre piezas mixtas (tareas + bloques) — un bloque no
// tiene competitionId ni status, así que cuenta como rango "normal" (2), igual que una tarea
// sin nada especial; tareaEsRetrasada() ya funciona sin tocar nada porque un bloque también
// tiene `done` y `date`.
function rangoPieza(p, todayS) {
  if (p.kind === 'block') return tareaEsRetrasada(p, todayS) ? 1 : 2
  return p.competitionId ? 0 : (tareaEsRetrasada(p, todayS) ? 1 : 2)
}
function ordenarPiezasMovil(piezas, todayS) {
  return [...piezas].sort((x, y) => {
    const so = (x.sortOrder ?? 0) - (y.sortOrder ?? 0)
    if (so !== 0) return so
    const rx = rangoPieza(x, todayS), ry = rangoPieza(y, todayS)
    return rx !== ry ? rx - ry : (x.date || '\uffff').localeCompare(y.date || '\uffff')
  })
}
function tareaMovida(t) { return t.status === 'retrasada' && !!t.movedToTaskId }

// Una línea por tarea: casilla + título + acciones en un menú ⋯ (hoja/desplegable), en vez de
// los 3-4 botones de ancho completo del tablero (punto A.2). "Reasignar a…" es la alternativa
// táctil al arrastre del escritorio — mismo reassignTask() de siempre, solo cambia cómo se elige
// a quién.
function TaskLineaMovil({
  task, typeName, durationMin, zonaLabel, isMissed, canManage, canPostpone, postponing, deleting,
  onToggleDone, onPostpone, onEdit, onDelete, onDeleteNota, onDuplicateOpen, onReassignOpen, movedAway,
  onMoveUp, onMoveDown, diasSemana, pinning, onPinDay, onUnpin, cicloProgreso, onCerrarCiclo, cerrandoCiclo,
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  // 17/12 ("cuadrícula de arañas por panel", "móvil primero, la hace Luis con el dedo"): botón
  // directo en la línea, no escondido en el ⋯ — es la acción principal de estas dos tareas.
  const esRevisarPaneles = task.taskTypeId === 'revisar-las-aranas-faltantes-de-cada'
  const esPonerAranas = task.taskTypeId === 'poner-aranas-faltantes'
  const [paneles, setPaneles] = useState(false)
  const rastro = rastroTarea(task)
  // 11/12: el borde de "retrasada" (amarillo) es solo para movedAway, igual que en el
  // tablero de escritorio — el isRetrasada que llega de tareaEsRetrasada() es más amplio
  // (incluye postponedCount y días pasados) y es para ordenar/contar, no para este borde.
  const retrasadaMovida = movedAway && !task.done
  const arrastradaSinHacer = !task.done && !movedAway && task.postponedCount > 0
  let badge = null, badgeDiscreto = false
  if (task.status === 'descartada') {
    badge = 'cerrada (no se hizo)'
    badgeDiscreto = true
  } else if (task.done) {
    if (movedAway || task.postponedCount > 0) { badge = `viene del ${dayLabel(task.originalDate || task.date)}`; badgeDiscreto = true }
  } else if (movedAway) {
    badge = `PENDIENTE → semana del ${dayLabel(task.movedToDate)}`
  } else if (task.postponedCount > 0) {
    badge = `pendiente ${task.postponedCount} sem`
  } else if (isMissed) {
    badge = 'FALTÓ'
  }
  return (
    <div className={`org__tm-linea${task.done ? ' org__tm-linea--done' : ''}${retrasadaMovida ? ' org__tm-linea--retrasada' : ''}${arrastradaSinHacer ? ' org__tm-linea--arrastrada' : ''}`}>
      <label className="org__tm-check">
        <input type="checkbox" checked={task.done} onChange={e => onToggleDone(task.id, e.target.checked)} />
      </label>
      <div className="org__tm-body" onClick={() => setMenuOpen(true)}>
        {task.competitionId && <span className="org__tm-compe-tag" title="Tarea de la compe">🏆</span>}
        <span className="org__tm-nombre">{typeName}</span>
        {durationMin != null && <span className="org__tile-duration">{formatMinutosRestantes(durationMin)}</span>}
        {zonaLabel && <span className="org__tile-params">{zonaLabel}</span>}
        {/* 23/12 (Ramiro, punto 2): antes el móvil no mostraba la nota en ningún sitio (solo el
            escritorio la metía en el texto genérico de parámetros) — ahora en su propia línea,
            con "×" directa, igual que en el tablero de escritorio. */}
        {task.params?.notas && (
          <span className="org__tile-nota" onClick={e => e.stopPropagation()}>
            {canManage ? (
              <>
                <button type="button" className="org__tile-nota-texto" onClick={onEdit} title="Editar nota">📝 {task.params.notas}</button>
                <button type="button" className="org__tile-nota-borrar" onClick={() => onDeleteNota?.(task.id)} title="Borrar nota">✕</button>
              </>
            ) : <span className="org__tile-nota-texto">📝 {task.params.notas}</span>}
          </span>
        )}
        {arrastradaSinHacer && <span className="org__tile-arrastre-iconos" title="Viene de antes, sin hacer"><span className="org__tile-reloj">⏳</span><span className="org__tile-exclamacion">!</span></span>}
        {badge && <span className={`org__tile-badge${badgeDiscreto ? ' org__tile-badge--discreto' : ''}`}>{badge}</span>}
        {task.pinned && <span className="org__tile-badge org__tile-badge--discreto" title="Fijada a este día: el apilado automático no la mueve">📌 fijada</span>}
        {cicloProgreso && <span className="org__tile-badge org__tile-badge--discreto">{cicloProgreso}</span>}
        {rastro && <span className="org__task-rastro">{rastro}</span>}
      </div>
      {/* 12/12 (fase 2, bloque 6): flechas arriba/abajo — alternativa táctil al arrastre del
          escritorio, mismo orden (sort_order) de siempre. */}
      {canManage && (onMoveUp || onMoveDown) && (
        <span className="org__tm-orden">
          <button type="button" className="org__tile-icon-btn" onClick={onMoveUp} disabled={!onMoveUp} title="Subir">▲</button>
          <button type="button" className="org__tile-icon-btn" onClick={onMoveDown} disabled={!onMoveDown} title="Bajar">▼</button>
        </span>
      )}
      {(esRevisarPaneles || esPonerAranas) && (
        <button type="button" className="org__tile-icon-btn" onClick={() => setPaneles(true)} title={esRevisarPaneles ? 'Revisar paneles' : 'Poner arañas faltantes'}>🕸</button>
      )}
      <button type="button" className="org__tm-mas" onClick={() => setMenuOpen(true)} aria-label="Acciones">⋯</button>
      {menuOpen && (
        <TaskActionsMenu
          onClose={() => setMenuOpen(false)}
          done={task.done}
          onToggleDone={() => { onToggleDone(task.id, !task.done); setMenuOpen(false) }}
          canPostpone={canPostpone} postponing={postponing}
          canManage={canManage} movedAway={movedAway} deleting={deleting}
          onPostpone={() => { onPostpone(task.id); setMenuOpen(false) }}
          onEdit={() => { onEdit(); setMenuOpen(false) }}
          onDuplicate={() => { onDuplicateOpen(); setMenuOpen(false) }}
          onReassign={() => { onReassignOpen(); setMenuOpen(false) }}
          onConfirmDelete={() => { onDelete(task.id, true); setMenuOpen(false) }}
          pinned={task.pinned} diasSemana={diasSemana} pinning={pinning}
          onPinDay={date => { onPinDay(date); setMenuOpen(false) }}
          onUnpin={() => { onUnpin(); setMenuOpen(false) }}
          onCerrarCiclo={onCerrarCiclo ? () => { onCerrarCiclo(task.id); setMenuOpen(false) } : null}
          cerrandoCiclo={cerrandoCiclo}
        />
      )}
      {paneles && <PanelesModal modo={esRevisarPaneles ? 'revisar' : 'poner'} onClose={() => setPaneles(false)} />}
    </div>
  )
}

// Menú ⋯ de una tarea (punto A.2, arreglado 17/11 09:40 puntos 2 y 3 con lo que vio Cowork
// leyendo el código): "Marcar/Desmarcar hecha" siempre está (nunca sin sesión de jefe/socio),
// para que a Ana/Edu/Sara (que solo pueden marcar hecha) nunca se les quede el ⋯ vacío con solo
// "Cancelar". "Quitar" confirma DENTRO de la propia hoja («¿Quitar? Sí/No») en vez del
// window.confirm() nativo, mejor en el móvil.
// 15/12 ("fijar a un día"): "📌 Mover a…" abre una sub-hoja con los días de la persona (mismo
// patrón que la sub-hoja de "¿Quitar?"); con la tarea ya fijada, el mismo sitio pasa a ser
// "📌 Desfijar" directo (sin sub-hoja, no hace falta elegir nada para volver al automático).
function TaskActionsMenu({
  onClose, done, onToggleDone, canPostpone, postponing, canManage, movedAway, deleting, onPostpone, onEdit, onDuplicate, onReassign, onConfirmDelete,
  pinned, diasSemana, pinning, onPinDay, onUnpin, onCerrarCiclo, cerrandoCiclo,
}) {
  const [confirmandoQuitar, setConfirmandoQuitar] = useState(false)
  const [moviendoDia, setMoviendoDia] = useState(false)
  if (confirmandoQuitar) {
    return (
      <div className="org__tm-menu-overlay" onClick={onClose}>
        <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
          <p className="org__tm-menu-pregunta">¿Quitar esta tarea? No se puede deshacer.</p>
          <button type="button" className="org__tm-menu__quitar" onClick={onConfirmDelete} disabled={deleting}>{deleting ? 'Quitando…' : 'Sí, quitar'}</button>
          <button type="button" onClick={() => setConfirmandoQuitar(false)}>No</button>
        </div>
      </div>
    )
  }
  if (moviendoDia) {
    return (
      <div className="org__tm-menu-overlay" onClick={onClose}>
        <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
          <p className="org__hint">Mover a…</p>
          {(diasSemana || []).map(d => (
            <button key={d.date} type="button" onClick={() => onPinDay(d.date)} disabled={pinning}>{d.label}</button>
          ))}
          <button type="button" className="org__tm-menu__cancelar" onClick={() => setMoviendoDia(false)}>Cancelar</button>
        </div>
      </div>
    )
  }
  return (
    <div className="org__tm-menu-overlay" onClick={onClose}>
      <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
        <button type="button" onClick={onToggleDone}>{done ? '☐ Desmarcar hecha' : '✓ Marcar hecha'}</button>
        {onCerrarCiclo && <button type="button" onClick={onCerrarCiclo} disabled={cerrandoCiclo}>🏁 {cerrandoCiclo ? 'Cerrando…' : 'Terminado del todo'}</button>}
        {canPostpone && <button type="button" onClick={onPostpone} disabled={postponing}>→ Semana siguiente</button>}
        {canManage && !movedAway && <button type="button" onClick={onEdit}>✎ Editar</button>}
        {canManage && !pinned && (diasSemana || []).length > 0 && <button type="button" onClick={() => setMoviendoDia(true)}>📌 Mover a…</button>}
        {canManage && pinned && <button type="button" onClick={onUnpin} disabled={pinning}>📌 Desfijar</button>}
        {canManage && <button type="button" onClick={onDuplicate}>⧉ Duplicar a…</button>}
        {canManage && <button type="button" onClick={onReassign}>⇄ Reasignar a…</button>}
        {canManage && <button type="button" className="org__tm-menu__quitar" onClick={() => setConfirmandoQuitar(true)}>✕ Quitar</button>}
        <button type="button" className="org__tm-menu__cancelar" onClick={onClose}>Cancelar</button>
      </div>
    </div>
  )
}

// Vista completa del móvil para una semana: "Mis tareas" (la persona conectada) arriba, el
// resto del equipo en un acordeón cerrado por defecto (punto A.3). Reutiliza EXACTAMENTE los
// mismos handlers que ya tenía el tablero de escritorio (pasados por SemanaView) — nunca
// lógica nueva de negocio, solo una disposición distinta.
function MisTareasMovil({
  assignments, myWorkerId, canManage, taskTypeById, todayS, holdsets, config,
  addingBlockFor, setAddingBlockFor, addingTaskFor, setAddingTaskFor, addingTaskForDay, setAddingTaskForDay, onReload,
  postponing, onPostpone, deletingTask, onDelete, onDeleteNota, editingTask, setEditingTask, onToggleDone,
  duplicandoTask, setDuplicandoTask, duplicarSeleccion, toggleDuplicarWorker, confirmarDuplicar, duplicando,
  onReassign, nombresEquipo, filtroEquip, onRemoveAssignment, removingAssignmentId,
  isSocio, workerById, editingHoursFor, setEditingHoursFor, hoursForDraft, setHoursForDraft, saveAssignmentHours,
  moverTarea, moverPieza, proponiendoHorasSemanaDe, setProponiendoHorasSemanaDe,
  weekStart, weekZonaId, onPinTask, onUnpinTask, onPinBlock, onUnpinBlock, pinningId,
  onCerrarCiclo, cerrandoCiclo,
  onAnadirBloqueSinEspecificar, creandoSinEspecificar,
}) {
  const [abiertos, setAbiertos] = useState(() => new Set())
  const toggleAbierto = id => setAbiertos(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const [reasignando, setReasignando] = useState(null) // { taskId, assignmentId, date }
  // 13/12 ("bloques de equipación ↔ blokes de la app"): { block, workerName } del bloque que se
  // está publicando/reabriendo ahora mismo — null = diálogo cerrado.
  const [publicando, setPublicando] = useState(null)
  // 13/12 (probado en vivo — "Quitar de la semana mejor dentro de un ⋯, para no pulsarlo sin
  // querer"): assignmentId de la persona cuyo menú está abierto, null = cerrado.
  const [menuPersonaFor, setMenuPersonaFor] = useState(null)

  const seccion = a => {
    // `tareas` (solo tareas) sigue usándose para los apartados que son solo de tareas
    // (duplicar/reasignar); `piezas` junta tareas y bloques para la pila y el agrupado por día.
    const tareas = ordenarTareasMovil(a.tasks, todayS)
    const piezas = ordenarPiezasMovil(piezasAssignment(a), todayS)
    const grupos = agruparPorDia(piezas, a.hoursSummary)
    // 15/12 ("fijar a un día"): días reales de trabajo de esta persona esta semana, para el
    // "📌 Mover a…" del ⋯ — mismo cálculo que el tablero de escritorio.
    const effectiveDays = a.workDays?.length ? a.workDays : (workerById[a.workerId]?.workDays || [])
    const diasSemana = diasDeLaSemana(effectiveDays, weekStart)
    const renderLinea = t => {
      if (t.kind === 'block') {
        return (
          <BlockPileTile
            key={`block-${t.id}`} block={t} holdsets={holdsets} onChanged={onReload}
            durationMin={duracionBloque(t, workerById[a.workerId], config)}
            onMoveUp={() => moverPieza(a.id, 'block', t.id, -1)}
            onMoveDown={() => moverPieza(a.id, 'block', t.id, 1)}
            onMarcarPuesto={() => setPublicando({ block: t, workerName: workerById[a.workerId]?.name || a.workerName })}
            onPublicarEnApp={() => setPublicando({ block: t, workerName: workerById[a.workerId]?.name || a.workerName })}
            diasSemana={diasSemana}
            onPinDay={date => onPinBlock(t.id, date)}
            onUnpin={() => onUnpinBlock(t.id)}
            pinning={pinningId === t.id}
            config={config} canManage={canManage}
            subzonasElegibles={config.subzones}
          />
        )
      }
      const idx = tareas.findIndex(x => x.id === t.id)
      return editingTask === t.id ? (
        <div key={t.id} className="org__modal-overlay" onClick={() => setEditingTask(null)}>
          <div className="org__modal-full" onClick={e => e.stopPropagation()}>
            <TaskEditForm
              task={t} byWorkerId={myWorkerId} config={config}
              assignments={assignments} assignmentId={a.id}
              onDone={() => { setEditingTask(null); onReload() }}
              onCancel={() => setEditingTask(null)}
            />
          </div>
        </div>
      ) : (
        <TaskLineaMovil
          key={t.id}
          task={t}
          typeName={taskFullLabel(t, taskTypeById, workerById[a.workerId], a.blocks?.length || 0)}
          durationMin={t.durationMin ?? taskTypeById[t.taskTypeId]?.tiempoAsignacionMin}
          zonaLabel={zonaTexto(t, config)}
          isMissed={!t.done && t.date < todayS && t.status !== 'retrasada' && !t.postponedCount}
          canManage={canManage}
          canPostpone={!t.done && !(t.status === 'retrasada' && t.movedToTaskId) && canManage}
          postponing={postponing === t.id}
          deleting={deletingTask === t.id}
          onToggleDone={onToggleDone}
          onPostpone={onPostpone}
          onEdit={() => setEditingTask(t.id)}
          onDelete={onDelete}
          onDeleteNota={onDeleteNota}
          onDuplicateOpen={() => { setDuplicandoTask(t.id) }}
          onReassignOpen={() => setReasignando({ taskId: t.id, assignmentId: a.id, date: t.date })}
          movedAway={tareaMovida(t)}
          onMoveUp={idx > 0 ? () => moverTarea(a.id, t.id, -1) : null}
          onMoveDown={idx >= 0 && idx < tareas.length - 1 ? () => moverTarea(a.id, t.id, 1) : null}
          diasSemana={diasSemana}
          pinning={pinningId === t.id}
          onPinDay={date => onPinTask(t.id, date)}
          onUnpin={() => onUnpinTask(t.id)}
          cicloProgreso={cicloProgresoTexto(t, config)}
          onCerrarCiclo={t.cycleId ? onCerrarCiclo : null}
          cerrandoCiclo={cerrandoCiclo === t.id}
        />
      )
    }
    return (
      <div className="org__tm-seccion">
        <HoursCounterGrande hoursSummary={a.hoursSummary} />
        <PonerBloquesHeader
          a={a} worker={workerById[a.workerId]} canManage={canManage} config={config} holdsets={holdsets}
          addingBlockFor={addingBlockFor} setAddingBlockFor={setAddingBlockFor}
          weekZonaId={weekZonaId}
          onChanged={onReload}
          onBlockCreated={block => setPublicando({ block, workerName: workerById[a.workerId]?.name || a.workerName })}
        />
        {/* 13/12 (probado en vivo a 412 px — "+ TareaQuitar de la semanaeditar horas" pegados):
            sin esto, 3 <button> seguidos fluyen en línea sin espacio (.org__tm-seccion no es
            flex). Agrupados con gap y wrap — cada uno con su propio espacio, aunque toquen 2
            líneas.
            13/12 (segunda ronda, probado en vivo — "siguen siendo enlaces de 19 px de alto"):
            ya no son <button className="org__link-btn"> (enlace subrayado, sin alto propio) sino
            .org__tm-accion-btn, con min-height 40px. "Quitar de la semana" se saca de aquí a un
            ⋯ propio de la persona ("mejor dentro de un ⋯, para no pulsarlo sin querer") — sigue
            llamando a la misma onRemoveAssignment(a), con sus mismos 2 window.confirm() de
            siempre (detalle de tareas sin hacer + semana siguiente), ninguna lógica nueva. */}
        <div className="org__tm-acciones-persona">
          {canManage && (
            <button type="button" className="org__tm-accion-btn" onClick={() => setAddingTaskFor(cur => cur === a.id ? null : a.id)}>+ Tarea</button>
          )}
          {isSocio && (
            <button
              type="button" className="org__tm-accion-btn"
              onClick={() => { setEditingHoursFor(cur => cur === a.id ? null : a.id); setHoursForDraft(a.workHoursOverride || workerById[a.workerId]?.workHours || { modo: 'dias', dias: {} }) }}
            >editar horas</button>
          )}
          {!isSocio && canManage && (
            <button
              type="button" className="org__tm-accion-btn"
              onClick={() => setProponiendoHorasSemanaDe(cur => cur === a.id ? null : a.id)}
            >Proponer cambio</button>
          )}
          {canManage && (
            <button type="button" className="org__tm-mas" onClick={() => setMenuPersonaFor(a.id)} title="Más acciones">⋯</button>
          )}
        </div>
        {menuPersonaFor === a.id && (
          <div className="org__tm-menu-overlay" onClick={() => setMenuPersonaFor(null)}>
            <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
              <button
                type="button" className="org__tm-menu__quitar"
                disabled={removingAssignmentId === a.id}
                onClick={() => { setMenuPersonaFor(null); onRemoveAssignment(a) }}
              >{removingAssignmentId === a.id ? 'Quitando…' : '✕ Quitar de la semana'}</button>
              <button type="button" className="org__tm-menu__cancelar" onClick={() => setMenuPersonaFor(null)}>Cancelar</button>
            </div>
          </div>
        )}
        {proponiendoHorasSemanaDe === a.id && (
          <ProponerCambioForm
            kind="horas_semana" targetId={a.id} targetLabel={a.workerName}
            onDone={() => setProponiendoHorasSemanaDe(null)} onCancel={() => setProponiendoHorasSemanaDe(null)}
          />
        )}
        {a.workHoursOverride && <p className="org__hint">horas cambiadas esta semana ({formatWorkHours(a.workHoursOverride)})</p>}
        {editingHoursFor === a.id && (
          <div className="org__add-form">
            <WorkHoursEditor value={hoursForDraft} onChange={setHoursForDraft} />
            <div className="org__add-actions">
              <button className="org__btn org__btn--ghost" onClick={() => { setEditingHoursFor(null); setHoursForDraft(null) }}>Cancelar</button>
              <button className="org__link-btn" onClick={() => saveAssignmentHours(a.id, null)}>usar las de siempre</button>
              <button className="org__btn" onClick={() => saveAssignmentHours(a.id, hoursForDraft)}>Guardar horas de esta semana</button>
            </div>
          </div>
        )}
        {addingTaskFor === a.id && (
          <LooseTaskForm
            config={config} weekStart={undefined} byWorkerId={myWorkerId}
            defaultZonaId={weekZonaId}
            onDone={() => { setAddingTaskFor(null); onReload() }}
            onCancel={() => setAddingTaskFor(null)}
            assignmentId={a.id}
          />
        )}
        {grupos ? (
          <>
            {grupos.dias.map(dia => (
              <div key={dia.date} className="org__day-group">
                <p className={`org__day-group-title${dia.remainingMin < 0 ? ' org__day-group-title--sobrecargada' : ''}`}>
                  {DAY_LABEL[dia.code]} · {formatWorkHours({ modo: 'dias', dias: { [dia.code]: dia.capacityMin } })}
                  {dia.remainingMin < 0 && <span className="org__day-group-exceso"> · excede en {formatMinutosRestantes(Math.abs(dia.remainingMin))}</span>}
                </p>
                {dia.tareas.map(renderLinea)}
                {dia.tareas.length === 0 && <p className="org__hint org__day-group-vacio">Sin tareas este día.</p>}
                {/* 21/12 ("bloques sin especificar"): solo socio/jefe, igual que en escritorio.
                    23/12: "+ tarea" al lado, con el día ya elegido (punto 5). */}
                <p className="org__day-group-add-row">
                  {canManage && (
                    <button
                      type="button" className="org__link-btn org__day-group-add-bloque"
                      onClick={() => onAnadirBloqueSinEspecificar(a.id, dia.date)}
                      disabled={creandoSinEspecificar === `${a.id}|${dia.date}`}
                    >+ bloque</button>
                  )}
                  {canManage && (
                    <button
                      type="button" className="org__link-btn org__day-group-add-tarea"
                      onClick={() => setAddingTaskForDay(cur => cur === `${a.id}|${dia.date}` ? null : `${a.id}|${dia.date}`)}
                    >+ tarea</button>
                  )}
                </p>
                {addingTaskForDay === `${a.id}|${dia.date}` && (
                  <LooseTaskForm
                    config={config} weekStart={weekStart} byWorkerId={myWorkerId}
                    defaultZonaId={weekZonaId} defaultDate={dia.date}
                    onDone={() => { setAddingTaskForDay(null); onReload() }}
                    onCancel={() => setAddingTaskForDay(null)}
                    assignmentId={a.id}
                  />
                )}
              </div>
            ))}
            {grupos.sueltas.length > 0 && (
              <div className="org__day-group">
                <p className="org__day-group-title">Otros días</p>
                {grupos.sueltas.map(renderLinea)}
              </div>
            )}
          </>
        ) : (
          piezas.map(renderLinea)
        )}
        {!grupos && piezas.length === 0 && <p className="org__hint">Sin tareas.</p>}
        {duplicandoTask && tareas.some(t => t.id === duplicandoTask) && (
          <div className="org__add-form">
            <p className="org__hint">Duplicar a:</p>
            <div className="org__holdset-chips">
              {assignments.filter(other => other.id !== a.id).map(other => (
                <button
                  key={other.id} type="button"
                  className={`org__holdset-chip${duplicarSeleccion.includes(other.workerId) ? ' org__holdset-chip--on' : ''}`}
                  onClick={() => toggleDuplicarWorker(other.workerId)}
                >{other.workerName}</button>
              ))}
            </div>
            <div className="org__add-actions">
              <button className="org__btn" onClick={() => confirmarDuplicar(false)} disabled={duplicando || duplicarSeleccion.length === 0}>
                {duplicando ? 'Duplicando...' : `Duplicar a ${duplicarSeleccion.length} persona(s)`}
              </button>
              <button className="org__btn" onClick={() => confirmarDuplicar(true)} disabled={duplicando}>Todos los de esta semana</button>
              <button className="org__link-btn" onClick={() => setDuplicandoTask(null)}>Cancelar</button>
            </div>
          </div>
        )}
        {reasignando && tareas.some(t => t.id === reasignando.taskId) && (
          <div className="org__tm-menu-overlay" onClick={() => setReasignando(null)}>
            <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
              <p className="org__hint">Reasignar a…</p>
              {assignments.filter(other => other.id !== a.id).map(other => (
                <button
                  key={other.id} type="button"
                  onClick={async () => { const info = reasignando; setReasignando(null); await onReassign(info.taskId, other.id, info.date) }}
                >{other.workerName}</button>
              ))}
              <button type="button" className="org__tm-menu__cancelar" onClick={() => setReasignando(null)}>Cancelar</button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const mia = assignments.find(a => String(a.workerId) === String(myWorkerId))
  // 23/11 06:40, punto 2/5: el selector de equipadores (compartido con el plan de la compe)
  // también filtra aquí quién sale en "Resto del equipo" — "Mis tareas" nunca se filtra, es
  // justo lo contrario de "Solo yo" ocultar el resto.
  const otras = assignments.filter(a => a !== mia && (!filtroEquip || filtroEquip.estaSeleccionado(a.workerName)))

  return (
    <div className="org__tm">
      {mia ? (
        <div className="org__tm-mia">
          <p className="org__tm-mia-titulo">Mis tareas</p>
          {seccion(mia)}
        </div>
      ) : (
        <p className="org__hint">No tienes ninguna columna esta semana — mira el resto del equipo abajo.</p>
      )}

      {nombresEquipo && filtroEquip && <EquipadorChips nombres={nombresEquipo} filtro={filtroEquip} miNombre={null} />}
      {otras.length > 0 && (
        <div className="org__tm-resto">
          <p className="org__tm-mia-titulo">Resto del equipo</p>
          {otras.map(a => {
            const nAtrasadas = a.tasks.filter(t => tareaEsRetrasada(t, todayS)).length
            const abierta = abiertos.has(a.id)
            return (
              <div key={a.id} className="org__tm-acordeon">
                <button type="button" className="org__tm-acordeon-cabecera" onClick={() => toggleAbierto(a.id)}>
                  <span>
                    {a.workerName}{a.isLead ? ' · responsable' : ''} · {a.tasks.length} tarea{a.tasks.length === 1 ? '' : 's'}
                    {nAtrasadas > 0 ? ` · ${nAtrasadas} pendiente${nAtrasadas === 1 ? '' : 's'} de antes` : ''}
                    {/* 13/12 (probado en vivo — "con el desplegable cerrado no se ven las horas"):
                        mismo "quedan ±N" de HoursCounterGrande, en rojo si va en negativo, para
                        verlo sin tener que abrir el acordeón. */}
                    {a.hoursSummary && (
                      <>
                        {' · quedan '}
                        <span className={`org__hours-counter-num${a.hoursSummary.remainingMin <= 0 ? ' org__hours-counter-num--negativo' : ''}`}>
                          {formatMinutosRestantes(a.hoursSummary.remainingMin)}
                        </span>
                      </>
                    )}
                  </span>
                  <span className="org__tm-acordeon-flecha">{abierta ? '▾' : '▸'}</span>
                </button>
                {abierta && seccion(a)}
              </div>
            )
          })}
        </div>
      )}
      {publicando && (
        <PublicarBlokeModal
          block={publicando.block} workerName={publicando.workerName} holdsets={holdsets}
          onClose={() => setPublicando(null)}
          onPublished={() => { setPublicando(null); onReload() }}
        />
      )}
    </div>
  )
}

// ─── Normas ───────────────────────────────────────────────────────────
const PROPUESTAS_KINDS_TAREAS = ['tipo_tarea_editar', 'tipo_tarea_nuevo', 'horas_equipador', 'horas_semana', 'tiempo_bloque']
const PROPUESTAS_KINDS_NORMAS = ['norma_editar', 'norma_nueva']

// 19/12 ("Normas editable"): antes "NormasView" — el catálogo de tipos de tarea pasa a su propia
// pestaña "Tareas" (?vista=tareas), separada de "Normas" (subzonas/escala/checklist/normas).
function TareasView({ config, workers, canManage, onConfigChanged }) {
  const [allTypes, setAllTypes] = useState(null) // incluye inactivas, solo si canManage
  const [editing, setEditing] = useState(null) // id del tipo que se está editando entero
  const [editForm, setEditForm] = useState(null)
  const [showCreate, setShowCreate] = useState(false)
  // 5/12 (Ramiro): atar un tipo de tarea a una zona de la rotación semanal (p. ej. "Revisar
  // arañas" solo en la semana de la Cueva) — lista propia, el resto de Normas no la necesitaba.
  const [zonas, setZonas] = useState([])
  useEffect(() => { api('GET', '/equipacion/zonas').then(r => setZonas(r.data?.zonas || [])).catch(() => {}) }, [])

  const reloadAll = useCallback(() => {
    if (!canManage) return
    api('GET', '/equipacion/task-types/all').then(r => setAllTypes(r.data || [])).catch(() => {})
  }, [canManage])
  useEffect(() => { reloadAll() }, [reloadAll])

  const types = canManage && allTypes ? allTypes : (config.taskTypes || [])

  const startEdit = t => {
    setEditing(t.id)
    setEditForm({
      name: t.name, description: t.description || '', periodicityWeeks: t.periodicityWeeks ?? 1,
      preferredDay: t.preferredDay || '', subzone: t.subzone ?? '', durationMin: t.durationMin ?? '',
      leadOnly: !!t.leadOnly, preferredWorkers: t.preferredWorkers || [], zonaId: t.zonaId ?? '',
      tiempoAsignacionMin: t.tiempoAsignacionMin ?? 30, periodicidadModo: t.periodicidadModo || 'semanas',
      cicloSemanas: t.cicloSemanas ?? 13,
    })
  }
  const save = async id => {
    try {
      await api('PUT', `/equipacion/task-types/${id}`, editForm)
    } catch (e) { window.alert(e.message) }
    setEditing(null); setEditForm(null)
    onConfigChanged(); reloadAll()
  }
  const [showInactive, setShowInactive] = useState(false)
  // 11/12 (Ramiro): los ~20 tipos "Compe: ..." (id empieza por comp_) se usan pocas veces —
  // plegados por defecto en vez de mezclados con el resto, igual que en el buscador de crear
  // tareas (TaskTypePicker).
  const [showCompe, setShowCompe] = useState(false)
  // 12/12 (bloque 0): quien no es socio no puede editar el catálogo, pero puede proponer un cambio.
  const [proponiendo, setProponiendo] = useState(null) // { kind, targetId, targetLabel }
  const renderTipo = t => (
    <li key={t.id} className="org__task">
      {editing === t.id ? (
        <TaskTypeEditForm form={editForm} setForm={setEditForm} config={config} workers={workers} zonas={zonas} taskTypeId={t.id} onSave={() => save(t.id)} onCancel={() => { setEditing(null); setEditForm(null) }} />
      ) : (
        <>
          <span className="org__task-name">{t.name}</span>
          {t.description && <span className="org__task-params">{t.description}</span>}
          <span className="org__task-params">
            {t.periodicidadModo === 'compe' ? 'semana de compe y la siguiente' : t.periodicidadModo === 'bloques' ? 'con los bloques (al equipar)' : t.periodicidadModo === 'diaria' ? 'diaria (todos los días de trabajo de la persona preferida)' : t.periodicidadModo === 'ciclo' ? `cada día hasta terminar (ciclo de ${t.cicloSemanas ?? 13} semana(s))` : `cada ${t.periodicityWeeks ?? 1} semana(s)`}
            {t.preferredDay ? ` · ${DAY_LABEL[t.preferredDay] || t.preferredDay}` : ''}{t.subzone ? ` · subzona #${t.subzone}` : ''}
            {' · '}{t.tiempoAsignacionMin ?? 30} min por asignación{t.durationMin ? ` de ${t.durationMin} min totales` : ''}
            {t.leadOnly ? ' · siempre al responsable' : ''}{t.zonaId != null ? ` · solo zona ${zonas.find(z => z.id === t.zonaId)?.nombre || `#${t.zonaId}`}` : ''}
          </span>
          {t.preferredWorkers?.length > 0 && (
            <span className="org__task-params">preferido: {t.preferredWorkers.map(id => workers.find(w => w.id === id)?.name || `#${id}`).join(', ')}</span>
          )}
          {t.periodicidadModo === 'ciclo' && (() => {
            const ciclos = config.ciclos?.[t.id]
            if (!ciclos) return null
            return (
              <span className="org__task-params org__task-ciclos">
                {ciclos.abierto
                  ? `ciclo abierto desde ${ciclos.abierto.startDate}: ${formatMinutosRestantes(ciclos.abierto.minutosTotales)}${t.durationMin ? ` de ~${formatMinutosRestantes(t.durationMin)}` : ''} (${ciclos.abierto.dias} día(s))`
                  : 'sin ningún ciclo abierto ahora mismo'}
                {ciclos.historial?.length > 0 && (
                  <> — histórico: {ciclos.historial.map(c => `${c.startDate} → ${(c.closedAt || '').slice(0, 10)} (${formatMinutosRestantes(c.minutosTotales)}, ${c.quien || 'nadie'})`).join('; ')}</>
                )}
              </span>
            )
          })()}
          {canManage && (
            <span className="org__periodicity-edit">
              <button className="org__link-btn" onClick={() => startEdit(t)}>Editar</button>
              <button className="org__link-btn" onClick={() => toggleActive(t)}>Desactivar</button>
            </span>
          )}
          {!canManage && (
            <span className="org__periodicity-edit">
              <button className="org__link-btn" onClick={() => setProponiendo(cur => cur?.targetId === t.id ? null : { kind: 'tipo_tarea_editar', targetId: t.id, targetLabel: t.name })}>Proponer cambio</button>
            </span>
          )}
          {proponiendo?.targetId === t.id && (
            <ProponerCambioForm
              kind={proponiendo.kind} targetId={proponiendo.targetId} targetLabel={proponiendo.targetLabel}
              onDone={() => setProponiendo(null)} onCancel={() => setProponiendo(null)}
            />
          )}
        </>
      )}
    </li>
  )
  const toggleActive = async t => {
    try {
      if (t.active) {
        // Si nunca se usó, el backend la borra de verdad en vez de solo desactivarla.
        await api('DELETE', `/equipacion/task-types/${t.id}`)
      } else await api('PUT', `/equipacion/task-types/${t.id}`, { active: true })
    } catch (e) { window.alert(e.message) }
    onConfigChanged(); reloadAll()
  }

  return (
    <div>
      <PropuestasPanel isSocio={canManage} kinds={PROPUESTAS_KINDS_TAREAS} />
      <section className="org__section">
        <h3 className="org__section-title">Catálogo de tareas</h3>
        <p className="org__hint">
          El sistema propone solo las tareas activas que tocan según su periodicidad. Si una tarea tiene
          "personas preferidas" puestas, se reparte entre ellas (la que menos lleve esta semana); si no,
          a quien más la haya hecho antes en esta app, o turno rotatorio sin historial.{' '}
          {canManage ? 'Puedes crear tareas nuevas, editarlas o desactivarlas (nunca se borran, para no perder el histórico).' : 'Solo un socio puede crear o editar tareas del catálogo (tiempos, periodicidad, duración).'}
          {!canManage && (
            <>{' '}<button className="org__link-btn" onClick={() => setProponiendo(cur => cur?.kind === 'tipo_tarea_nuevo' && !cur.targetId ? null : { kind: 'tipo_tarea_nuevo', targetId: null, targetLabel: 'tipo de tarea nuevo' })}>Proponer cambio</button></>
          )}
        </p>
        {proponiendo?.kind === 'tipo_tarea_nuevo' && !proponiendo.targetId && (
          <ProponerCambioForm
            kind="tipo_tarea_nuevo" targetId={null} targetLabel="tipo de tarea nuevo"
            onDone={() => setProponiendo(null)} onCancel={() => setProponiendo(null)}
          />
        )}
        <ul className="org__task-list">
          {types.filter(t => t.active !== false && !t.id?.startsWith('comp_')).map(renderTipo)}
        </ul>
        {types.some(t => t.active !== false && t.id?.startsWith('comp_')) && (
          <>
            <button className="org__link-btn" onClick={() => setShowCompe(s => !s)}>
              {showCompe ? '▾' : '▸'} Compe ({types.filter(t => t.active !== false && t.id?.startsWith('comp_')).length})
            </button>
            {showCompe && (
              <ul className="org__task-list">
                {types.filter(t => t.active !== false && t.id?.startsWith('comp_')).map(renderTipo)}
              </ul>
            )}
          </>
        )}
        {canManage && types.some(t => t.active === false) && (
          <>
            <button className="org__link-btn" onClick={() => setShowInactive(s => !s)}>
              {showInactive ? 'Ocultar desactivadas' : `Ver desactivadas (${types.filter(t => t.active === false).length})`}
            </button>
            {showInactive && (
              <ul className="org__task-list">
                {types.filter(t => t.active === false).map(t => (
                  <li key={t.id} className="org__task org__task--inactive">
                    <span className="org__task-name">{t.name} (desactivada)</span>
                    <span className="org__periodicity-edit">
                      <button className="org__link-btn" onClick={() => toggleActive(t)}>Reactivar</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {canManage && !showCreate && <button className="org__add-btn" onClick={() => setShowCreate(true)}>+ Nueva tarea</button>}
        {canManage && showCreate && (
          <CreateTaskTypeForm config={config} zonas={zonas} onDone={() => { setShowCreate(false); onConfigChanged(); reloadAll() }} onCancel={() => setShowCreate(false)} />
        )}
      </section>
    </div>
  )
}

// 19/12 ("Normas editable"): mapa + 8 subzonas de trabajo, checklist mensual/semanal, escala de
// dificultad y normas — antes fijos en código, ahora editables solo por un socio (igual que el
// catálogo de tareas en Tareas); profes/gestión ven "Proponer cambio" en cada punto.
function NormasView({ config, canManage, onConfigChanged }) {
  const [proponiendoNueva, setProponiendoNueva] = useState(false)
  return (
    <div>
      <PropuestasPanel isSocio={canManage} kinds={PROPUESTAS_KINDS_NORMAS} />
      <SubzonasSection config={config} canManage={canManage} onConfigChanged={onConfigChanged} />
      <PanelCatalogSection config={config} canManage={canManage} />
      <ObjetivoEquipoSection config={config} canManage={canManage} onConfigChanged={onConfigChanged} />
      <ChecklistSection tipo="mensual" titulo="Mensualmente" items={config.checklistMensual || []} canManage={canManage} onConfigChanged={onConfigChanged} />
      <ChecklistSection tipo="semanal" titulo="Semanalmente" items={config.checklistSemanal || []} canManage={canManage} onConfigChanged={onConfigChanged} />
      <GradesSection config={config} canManage={canManage} onConfigChanged={onConfigChanged} />
      <section className="org__section">
        <h3 className="org__section-title">Normas</h3>
        <RulesSection config={config} canManage={canManage} onConfigChanged={onConfigChanged} />
        {!canManage && (
          <>
            <button className="org__link-btn" onClick={() => setProponiendoNueva(v => !v)}>+ Proponer norma nueva</button>
            {proponiendoNueva && (
              <ProponerCambioForm
                kind="norma_nueva" targetId={null} targetLabel="norma nueva"
                onDone={() => setProponiendoNueva(false)} onCancel={() => setProponiendoNueva(false)}
              />
            )}
          </>
        )}
      </section>
    </div>
  )
}

// 19/12 ("Subzonas más visual"): mapa del rocódromo (mismo `mapaEquipacion`/`SUBZONA_RECTS` que
// "⚙️ Configurar zonas", aquí más grande) + vista de lectura por ZONA de la rotación (tarjeta por
// zona con sus subzonas como chips, intro/trave de la zona y el total) — nada de inputs en esta
// vista, solo para quien pueda gestionar hay un botón "Editar" que muestra el formulario (nombre/
// color/paneles/bloques por subzona, intros/travesías por zona; el resto de la zona — nombre,
// color, qué subzonas la forman, orden — se edita aparte en "⚙️ Configurar zonas", con permiso de
// jefe). Sin alta/baja de subzonas: las 8 filas las fija el mapa.
function SubzonasSection({ config, canManage, onConfigChanged }) {
  const zonasFormDesde = cat => (cat || []).map(z => ({ id: z.id, nombre: z.nombre, intros: z.intros, travesias: z.travesias }))
  const [filas, setFilas] = useState(() => config.subzonasCatalog || [])
  const [zonasForm, setZonasForm] = useState(() => zonasFormDesde(config.zonasCatalog))
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [editando, setEditando] = useState(false)
  const [proponiendo, setProponiendo] = useState(null) // zona id
  const showToast = useToast()
  useEffect(() => {
    setFilas(config.subzonasCatalog || [])
    setZonasForm(zonasFormDesde(config.zonasCatalog))
    setDirty(false)
  }, [config.subzonasCatalog, config.zonasCatalog])

  const actualizar = (subzone, campo, valor) => {
    setFilas(cur => cur.map(f => f.subzone === subzone ? { ...f, [campo]: valor } : f))
    setDirty(true)
  }
  const actualizarZona = (id, campo, valor) => {
    setZonasForm(cur => cur.map(z => z.id === id ? { ...z, [campo]: valor } : z))
    setDirty(true)
  }
  const cancelar = () => {
    setFilas(config.subzonasCatalog || [])
    setZonasForm(zonasFormDesde(config.zonasCatalog))
    setDirty(false); setEditando(false)
  }
  const guardar = async () => {
    setSaving(true)
    try {
      await api('PUT', '/equipacion/normas/subzonas', { subzonas: filas, zonas: zonasForm })
      onConfigChanged(); setDirty(false); setEditando(false)
    } catch (e) { showToast(e.message || 'No se han podido guardar las subzonas.') } finally { setSaving(false) }
  }

  const zonas = config.zonasCatalog || []
  const totalGeneral = zonas.reduce((acc, z) => ({
    bloques: acc.bloques + (z.totalBloques || 0), intros: acc.intros + (z.intros || 0), travesias: acc.travesias + (z.travesias || 0),
  }), { bloques: 0, intros: 0, travesias: 0 })

  return (
    <section className="org__section">
      <div className="org__section-header-row">
        <h3 className="org__section-title">Subzonas de trabajo</h3>
        {canManage && (
          <button type="button" className="org__link-btn" onClick={() => (editando ? cancelar() : setEditando(true))}>
            {editando ? 'Cancelar' : 'Editar'}
          </button>
        )}
      </div>
      <div className="org__zonas-mapa-wrap org__zonas-mapa-wrap--subzonas">
        <img src={mapaEquipacion} alt="Mapa del rocódromo" className="org__zonas-mapa-img" draggable={false} />
        {SUBZONA_RECTS.map(r => {
          const f = filas.find(x => x.subzone === r.subzona)
          return (
            <span
              key={r.subzona} className="org__zonas-mapa-num org__zonas-mapa-num--ancho"
              style={{ left: `${(r.x[0] + r.x[1]) / 2}%`, top: `${(r.y[0] + r.y[1]) / 2}%`, background: f?.color || '#888' }}
            >{f?.nombre || r.subzona}</span>
          )
        })}
      </div>

      {canManage && editando ? (
        <>
          <ul className="org__subzonas-list">
            {filas.map(f => (
              <li key={f.subzone} className="org__subzona-row">
                <input type="color" value={f.color} onChange={e => actualizar(f.subzone, 'color', e.target.value)} className="org__zona-fila__color" />
                <input type="text" value={f.nombre} onChange={e => actualizar(f.subzone, 'nombre', e.target.value)} className="org__subzona-nombre" />
                <span className="org__hint">{f.zonaNombre || '— sin zona en la rotación —'}</span>
                <label>Paneles <input type="number" min="0" max="99" value={f.paneles} onChange={e => actualizar(f.subzone, 'paneles', Number(e.target.value))} className="org__subzona-num" /></label>
                <label>Bloques <input type="number" min="0" max="99" value={f.bloquesObjetivo} onChange={e => actualizar(f.subzone, 'bloquesObjetivo', Number(e.target.value))} className="org__subzona-num" /></label>
              </li>
            ))}
          </ul>
          <h4 className="org__section-title org__section-title--sub">Intros y travesías por zona</h4>
          <p className="org__hint">Da igual en qué subzona de la zona caigan esa semana.</p>
          <ul className="org__subzonas-list">
            {zonasForm.map(z => (
              <li key={z.id} className="org__subzona-row">
                <strong>{z.nombre}</strong>
                <label>Intros/semana <input type="number" min="0" max="9" value={z.intros} onChange={e => actualizarZona(z.id, 'intros', Number(e.target.value))} className="org__subzona-num" /></label>
                <label>Travesías/semana <input type="number" min="0" max="9" value={z.travesias} onChange={e => actualizarZona(z.id, 'travesias', Number(e.target.value))} className="org__subzona-num" /></label>
              </li>
            ))}
          </ul>
          <div className="org__add-actions">
            <button className="org__btn" onClick={guardar} disabled={saving || !dirty}>{saving ? 'Guardando...' : 'Guardar subzonas'}</button>
          </div>
        </>
      ) : (
        <>
          <div className="org__zonas-cards">
            {zonas.map(z => (
              <div key={z.id} className="org__zona-card" style={{ borderLeftColor: z.color }}>
                <div className="org__zona-card-title">{z.nombre}</div>
                <div className="org__zona-card-chips">
                  {z.subzonas.map(s => (
                    <span key={s.subzone} className="org__zona-chip" style={{ background: s.color }}>P{s.subzone} · {s.bloquesObjetivo} bloques</span>
                  ))}
                </div>
                <p className="org__zona-card-extra">+ {z.intros} intro{z.intros === 1 ? '' : 's'} · + {z.travesias} travesía{z.travesias === 1 ? '' : 's'}</p>
                <p className="org__zona-card-total">{z.totalBloques} bloques + {z.intros} intro{z.intros === 1 ? '' : 's'} + {z.travesias} travesía{z.travesias === 1 ? '' : 's'}</p>
                {!canManage && (
                  <>
                    <button className="org__link-btn" onClick={() => setProponiendo(cur => cur === z.id ? null : z.id)}>Proponer cambio</button>
                    {proponiendo === z.id && (
                      <ProponerCambioForm
                        kind="norma_editar" targetId={`zona-${z.id}`} targetLabel={`Zona ${z.nombre}`}
                        onDone={() => setProponiendo(null)} onCancel={() => setProponiendo(null)}
                      />
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
          <p className="org__zonas-total-general">
            Total general: {totalGeneral.bloques} bloques + {totalGeneral.intros} intros + {totalGeneral.travesias} travesías = {totalGeneral.bloques + totalGeneral.intros + totalGeneral.travesias} al mes.
          </p>
        </>
      )}
    </section>
  )
}

// 24/12 ("paneles (punto C)"): catálogo de tablones por zona — número = columna de derecha a
// izquierda, letra = posición de abajo arriba dentro de esa columna, techo aparte (T1, T2…), con
// su medida en filas×columnas de agujeros o "pendiente" cuando no está confirmada (nunca un
// valor inventado). De momento solo el Pasillo tiene medidas (las ha pasado Luis) — Salón
// izquierda, Salón derecha y Cueva se dan de alta aquí mismo en cuanto lleguen las suyas, mismo
// modelo. Independiente del catálogo de "arañas faltantes" (PanelesAdmin, dentro de Tareas →
// "Revisar las arañas…"): esa sigue con su numeración antigua, sin tocar.
function PanelCatalogSection({ config, canManage }) {
  const zonas = config.zonasCatalog || []
  const [zonaId, setZonaId] = useState(() => zonas[0]?.id ?? '')
  const [panels, setPanels] = useState([])
  const [loading, setLoading] = useState(true)
  const [filas, setFilas] = useState([])
  const [editando, setEditando] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const showToast = useToast()

  const cargar = useCallback(() => {
    if (!zonaId) { setPanels([]); setLoading(false); return }
    setLoading(true)
    api('GET', `/equipacion/panel-catalog?zonaId=${zonaId}`).then(r => setPanels(r.data || [])).catch(() => {}).finally(() => setLoading(false))
  }, [zonaId])
  useEffect(() => { cargar() }, [cargar])
  useEffect(() => {
    setFilas(panels.map(p => ({ id: p.id, tipo: p.tipo, numero: p.numero, letra: p.letra, filas: p.filas, columnas: p.columnas, pendiente: p.pendiente, nota: p.nota || '' })))
    setDirty(false); setEditando(false)
  }, [panels])

  const actualizar = (i, campo, valor) => { setFilas(cur => cur.map((f, idx) => idx === i ? { ...f, [campo]: valor } : f)); setDirty(true) }
  const quitar = i => { setFilas(cur => cur.filter((_, idx) => idx !== i)); setDirty(true) }
  const mover = (i, dir) => {
    setFilas(cur => {
      const j = i + dir
      if (j < 0 || j >= cur.length) return cur
      const next = [...cur]; [next[i], next[j]] = [next[j], next[i]]
      return next
    })
    setDirty(true)
  }
  const añadir = tipo => { setFilas(cur => [...cur, { id: 0, tipo, numero: 1, letra: tipo === 'techo' ? '' : 'a', filas: 6, columnas: 6, pendiente: false, nota: '' }]); setDirty(true) }
  const guardar = async () => {
    setSaving(true)
    try {
      const r = await api('PUT', `/equipacion/panel-catalog/zona/${zonaId}`, { paneles: filas })
      setPanels(r.data || [])
      setDirty(false); setEditando(false)
    } catch (e) { showToast(e.message || 'No se han podido guardar los paneles.') } finally { setSaving(false) }
  }
  const cancelar = () => {
    setFilas(panels.map(p => ({ id: p.id, tipo: p.tipo, numero: p.numero, letra: p.letra, filas: p.filas, columnas: p.columnas, pendiente: p.pendiente, nota: p.nota || '' })))
    setDirty(false); setEditando(false)
  }

  return (
    <section className="org__section">
      <div className="org__section-header-row">
        <h3 className="org__section-title">Paneles por zona (medidas)</h3>
        {canManage && !loading && (
          <button type="button" className="org__link-btn" onClick={() => (editando ? cancelar() : setEditando(true))}>
            {editando ? 'Cancelar' : 'Editar'}
          </button>
        )}
      </div>
      <p className="org__hint">
        Número = columna de tablones contando de derecha a izquierda; letra = posición de abajo arriba
        dentro de esa columna. Techo aparte (T1, T2…). «Por confirmar» = medida todavía sin pasar a limpio.
      </p>
      <select value={zonaId} onChange={e => setZonaId(Number(e.target.value))}>
        {zonas.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
      </select>
      {loading ? <p className="org__hint">Cargando…</p> : canManage && editando ? (
        <>
          <ul className="org__subzonas-list">
            {filas.map((f, i) => (
              <li key={f.id || `nuevo-${i}`} className="org__panel-crear">
                <button type="button" className="org__link-btn" onClick={() => mover(i, -1)} disabled={i === 0}>↑</button>
                <button type="button" className="org__link-btn" onClick={() => mover(i, 1)} disabled={i === filas.length - 1}>↓</button>
                <select value={f.tipo} onChange={e => actualizar(i, 'tipo', e.target.value)}>
                  <option value="pared">Pared</option>
                  <option value="techo">Techo</option>
                </select>
                <label>Número <input type="number" min="1" max="30" value={f.numero} onChange={e => actualizar(i, 'numero', Number(e.target.value))} className="org__subzona-num" /></label>
                {f.tipo !== 'techo' && (
                  <label>Letra <input type="text" maxLength={2} value={f.letra} onChange={e => actualizar(i, 'letra', e.target.value.toLowerCase())} className="org__subzona-num" /></label>
                )}
                <label><input type="checkbox" checked={!!f.pendiente} onChange={e => actualizar(i, 'pendiente', e.target.checked)} /> Por confirmar</label>
                {!f.pendiente && (
                  <>
                    <label>Filas <input type="number" min="1" max="60" value={f.filas || ''} onChange={e => actualizar(i, 'filas', Number(e.target.value))} className="org__subzona-num" /></label>
                    <label>Columnas <input type="number" min="1" max="26" value={f.columnas || ''} onChange={e => actualizar(i, 'columnas', Number(e.target.value))} className="org__subzona-num" /></label>
                  </>
                )}
                <input type="text" placeholder="Nota (p. ej. depende del lado)" value={f.nota} onChange={e => actualizar(i, 'nota', e.target.value)} className="org__subzona-nombre" />
                <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => quitar(i)}>✕ Quitar</button>
              </li>
            ))}
          </ul>
          <div className="org__add-actions">
            <button type="button" className="org__link-btn" onClick={() => añadir('pared')}>+ Añadir panel de pared</button>
            <button type="button" className="org__link-btn" onClick={() => añadir('techo')}>+ Añadir panel de techo</button>
            <button className="org__btn" onClick={guardar} disabled={saving || !dirty}>{saving ? 'Guardando…' : 'Guardar paneles'}</button>
          </div>
        </>
      ) : panels.length === 0 ? (
        <p className="org__hint">Esta zona todavía no tiene ningún panel dado de alta.</p>
      ) : (
        <ul className="org__subzonas-list">
          {panels.map(p => (
            <li key={p.id} className="org__subzona-row">
              <strong>{p.label}</strong>
              <span>{p.medida}</span>
              {p.nota && <span className="org__hint">{p.nota}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Objetivo semanal por defecto (19/12, Ramiro — punto 4 de "Subzonas más visual"): desde que el
// objetivo real de cada semana es el de su zona de la rotación (bloques de sus subzonas + sus
// intros/travesías, ver SubzonasSection y la cabecera de la semana), este valor fijo solo se usa
// como respaldo para semanas sin zona asignada (p. ej. de prueba).
function ObjetivoEquipoSection({ config, canManage, onConfigChanged }) {
  const inicial = config.objetivoEquipo || { blokesSemana: 10, traveSemana: 1, introSemana: 1 }
  const [valores, setValores] = useState(inicial)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const showToast = useToast()
  useEffect(() => { setValores(config.objetivoEquipo || { blokesSemana: 10, traveSemana: 1, introSemana: 1 }); setDirty(false) }, [config.objetivoEquipo])

  const actualizar = (campo, valor) => { setValores(cur => ({ ...cur, [campo]: valor })); setDirty(true) }
  const guardar = async () => {
    setSaving(true)
    try {
      await api('PUT', '/equipacion/normas/objetivo', valores)
      onConfigChanged(); setDirty(false)
    } catch (e) { showToast(e.message || 'No se ha podido guardar el objetivo.') } finally { setSaving(false) }
  }

  return (
    <section className="org__section">
      <h3 className="org__section-title">Objetivo semanal por defecto</h3>
      <p className="org__hint">Solo se usa en semanas sin zona asignada — las demás semanas usan el objetivo de su propia zona (ver "Subzonas de trabajo").</p>
      {canManage ? (
        <>
          <div className="org__objetivo-equipo-row">
            <label>Blokes/semana <input type="number" min="0" max="99" value={valores.blokesSemana} onChange={e => actualizar('blokesSemana', Number(e.target.value))} className="org__subzona-num" /></label>
            <label>Travesías/semana <input type="number" min="0" max="99" value={valores.traveSemana} onChange={e => actualizar('traveSemana', Number(e.target.value))} className="org__subzona-num" /></label>
            <label>Intros/semana <input type="number" min="0" max="99" value={valores.introSemana} onChange={e => actualizar('introSemana', Number(e.target.value))} className="org__subzona-num" /></label>
          </div>
          <div className="org__add-actions">
            <button className="org__btn" onClick={guardar} disabled={saving || !dirty}>{saving ? 'Guardando...' : 'Guardar objetivo'}</button>
          </div>
        </>
      ) : (
        <p className="org__task-params">{valores.blokesSemana} blokes + {valores.traveSemana} travesía{valores.traveSemana === 1 ? '' : 's'} + {valores.introSemana} intro{valores.introSemana === 1 ? '' : 's'} a la semana.</p>
      )}
    </section>
  )
}

// Lista de "Mensualmente"/"Semanalmente" — lectura limpia por defecto; un socio tiene "Editar"
// para añadir/editar/borrar/reordenar, el resto tiene "Proponer cambio" por punto (mismo patrón
// que RulesSection, sin `kind`). 19/12 (punto 6 de "Subzonas más visual"): mismo patrón de
// lectura/edición que el resto de secciones de Normas.
function ChecklistSection({ tipo, titulo, items, canManage, onConfigChanged }) {
  const [filas, setFilas] = useState(() => items.map(it => ({ ...it })))
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [editando, setEditando] = useState(false)
  const [proponiendo, setProponiendo] = useState(null)
  const showToast = useToast()
  useEffect(() => { setFilas(items.map(it => ({ ...it }))); setDirty(false) }, [items])

  const actualizar = (i, texto) => { setFilas(cur => cur.map((f, idx) => idx === i ? { ...f, text: texto } : f)); setDirty(true) }
  const quitar = i => { setFilas(cur => cur.filter((_, idx) => idx !== i)); setDirty(true) }
  const mover = (i, dir) => {
    setFilas(cur => {
      const j = i + dir
      if (j < 0 || j >= cur.length) return cur
      const next = [...cur]; [next[i], next[j]] = [next[j], next[i]]
      return next
    })
    setDirty(true)
  }
  const añadir = () => { setFilas(cur => [...cur, { id: 0, text: '' }]); setDirty(true) }
  const cancelar = () => { setFilas(items.map(it => ({ ...it }))); setDirty(false); setEditando(false) }
  const guardar = async () => {
    setSaving(true)
    try {
      await api('PUT', '/equipacion/normas/checklist', { tipo, items: filas.filter(f => f.text.trim() !== '') })
      onConfigChanged(); setDirty(false); setEditando(false)
    } catch (e) { showToast(e.message || 'No se ha podido guardar.') } finally { setSaving(false) }
  }

  return (
    <section className="org__section">
      <div className="org__section-header-row">
        <h3 className="org__section-title">{titulo}</h3>
        {canManage && (
          <button type="button" className="org__link-btn" onClick={() => (editando ? cancelar() : setEditando(true))}>
            {editando ? 'Cancelar' : 'Editar'}
          </button>
        )}
      </div>
      {canManage && editando ? (
        <>
          <ul className="org__rules-list">
            {filas.map((f, i) => (
              <li key={f.id || `nueva-${i}`} className="org__rule-edit-row">
                <button type="button" className="org__link-btn" onClick={() => mover(i, -1)} disabled={i === 0}>↑</button>
                <button type="button" className="org__link-btn" onClick={() => mover(i, 1)} disabled={i === filas.length - 1}>↓</button>
                <input type="text" value={f.text} onChange={e => actualizar(i, e.target.value)} className="org__rule-edit-input" />
                <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => quitar(i)}>✕</button>
              </li>
            ))}
          </ul>
          <div className="org__add-actions">
            <button type="button" className="org__link-btn" onClick={añadir}>+ Añadir punto</button>
            <button className="org__btn" onClick={guardar} disabled={saving || !dirty}>{saving ? 'Guardando...' : 'Guardar'}</button>
          </div>
        </>
      ) : (
        <ul className="org__rules-list">
          {filas.map(f => (
            <li key={f.id} className="org__rule-read-row">
              <span>{f.text}</span>
              {!canManage && (
                <button className="org__link-btn" onClick={() => setProponiendo(cur => cur === f.id ? null : f.id)}>Proponer cambio</button>
              )}
              {proponiendo === f.id && (
                <ProponerCambioForm
                  kind="norma_editar" targetId={`checklist-${tipo}-${f.id}`} targetLabel={`${titulo}: ${f.text}`}
                  onDone={() => setProponiendo(null)} onCancel={() => setProponiendo(null)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Escala de dificultad — color/orden fijos (los usa también Compe y la validación de bloques);
// solo rango/aviso/nota/"se planifica" son editables por un socio, con "Editar" (punto 6 de
// "Subzonas más visual" — mismo patrón de lectura/edición que el resto de Normas).
function GradesSection({ config, canManage, onConfigChanged }) {
  const [filas, setFilas] = useState(() => (config.grades || []).map(g => ({ ...g })))
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [editando, setEditando] = useState(false)
  const [proponiendo, setProponiendo] = useState(null)
  const showToast = useToast()
  useEffect(() => { setFilas((config.grades || []).map(g => ({ ...g }))); setDirty(false) }, [config.grades])

  const actualizar = (color, campo, valor) => { setFilas(cur => cur.map(g => g.color === color ? { ...g, [campo]: valor } : g)); setDirty(true) }
  const cancelar = () => { setFilas((config.grades || []).map(g => ({ ...g }))); setDirty(false); setEditando(false) }
  const guardar = async () => {
    setSaving(true)
    try {
      await api('PUT', '/equipacion/normas/grades', { grades: filas.map(g => ({ colorKey: g.color, rango: g.range, aviso: g.aviso || '', nota: g.nota || '', planificado: !!g.planificado, objetivoMes: g.objetivoMes === null || g.objetivoMes === undefined || g.objetivoMes === '' ? null : Number(g.objetivoMes), duracionMin: g.duracionMin === null || g.duracionMin === undefined || g.duracionMin === '' ? null : Number(g.duracionMin) })) })
      onConfigChanged(); setDirty(false); setEditando(false)
    } catch (e) { showToast(e.message || 'No se ha podido guardar.') } finally { setSaving(false) }
  }
  const editar = canManage && editando

  return (
    <section className="org__section">
      <div className="org__section-header-row">
        <h3 className="org__section-title">Escala de dificultad</h3>
        {canManage && (
          <button type="button" className="org__link-btn" onClick={() => (editando ? cancelar() : setEditando(true))}>
            {editando ? 'Cancelar' : 'Editar'}
          </button>
        )}
      </div>
      <div className="org__cp-tabla-wrap">
      <table className="org__grade-table">
        <thead><tr><th>Color</th><th>Grado</th><th>Nota</th><th>¿Se planifica?</th><th>Aviso</th><th>Objetivo/mes</th><th>Duración (min)</th>{!editar && <th />}</tr></thead>
        <tbody>
          {filas.map(g => (
            <tr key={g.color}>
              <td><span className="org__block-grade" style={{ background: GRADE_COLOR[g.color], color: textoSobreGrado(g.color) }}>{g.color}</span></td>
              {editar ? (
                <>
                  <td><input type="text" value={g.range} onChange={e => actualizar(g.color, 'range', e.target.value)} className="org__subzona-num" style={{ width: 80 }} /></td>
                  <td><input type="text" value={g.nota || ''} onChange={e => actualizar(g.color, 'nota', e.target.value)} className="org__subzona-num" style={{ width: 80 }} /></td>
                  <td><input type="checkbox" checked={!!g.planificado} onChange={e => actualizar(g.color, 'planificado', e.target.checked)} /></td>
                  <td><input type="text" value={g.aviso || ''} onChange={e => actualizar(g.color, 'aviso', e.target.value)} className="org__subzona-num" style={{ width: 160 }} /></td>
                  <td>
                    {g.objetivoMes === null || g.objetivoMes === undefined ? '—' : (
                      <input type="number" min="0" value={g.objetivoMes} onChange={e => actualizar(g.color, 'objetivoMes', e.target.value)} className="org__subzona-num" style={{ width: 60 }} />
                    )}
                  </td>
                  <td>
                    {g.color === 'BLANCO' ? (
                      <input type="number" min="0" value={g.duracionMin ?? ''} onChange={e => actualizar(g.color, 'duracionMin', e.target.value)} className="org__subzona-num" style={{ width: 60 }} />
                    ) : '—'}
                  </td>
                </>
              ) : (
                <>
                  <td>{g.range}</td>
                  <td>{g.nota || ''}</td>
                  <td>{g.planificado ? 'Sí' : 'No'}</td>
                  <td>{g.aviso ? `⚠ ${g.aviso}` : ''}</td>
                  <td>{g.objetivoMes ?? '—'}</td>
                  <td>{g.color === 'BLANCO' ? (g.duracionMin ?? '—') : '—'}</td>
                  <td>
                    {!canManage && (
                      <button className="org__link-btn" onClick={() => setProponiendo(cur => cur === g.color ? null : g.color)}>Proponer cambio</button>
                    )}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {editar && (
        <div className="org__add-actions">
          <button className="org__btn" onClick={guardar} disabled={saving || !dirty}>{saving ? 'Guardando...' : 'Guardar escala'}</button>
        </div>
      )}
      {!canManage && proponiendo && (
        <ProponerCambioForm
          kind="norma_editar" targetId={`grade-${proponiendo}`} targetLabel={`Escala ${proponiendo}`}
          onDone={() => setProponiendo(null)} onCancel={() => setProponiendo(null)}
        />
      )}
    </section>
  )
}

// Lista de normas — lectura limpia por defecto; un socio tiene "Editar" para añadir/editar/
// borrar/reordenar (con `kind` info/warning/validation), el resto tiene "Proponer cambio" por
// norma (el botón "+ Proponer norma nueva" vive en NormasView, no aquí, porque no se refiere a
// una norma concreta ya existente). 19/12 (punto 6 de "Subzonas más visual"): mismo patrón de
// lectura/edición que el resto de Normas — el título "Normas" vive en NormasView, así que el
// botón Editar/Cancelar de aquí se pinta sobre la propia lista, no sobre un h3 propio.
function RulesSection({ config, canManage, onConfigChanged }) {
  const [filas, setFilas] = useState(() => (config.rules || []).map(r => ({ ...r })))
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [editando, setEditando] = useState(false)
  const [proponiendo, setProponiendo] = useState(null)
  const showToast = useToast()
  useEffect(() => { setFilas((config.rules || []).map(r => ({ ...r }))); setDirty(false) }, [config.rules])

  const actualizar = (i, campo, valor) => { setFilas(cur => cur.map((f, idx) => idx === i ? { ...f, [campo]: valor } : f)); setDirty(true) }
  const quitar = i => { setFilas(cur => cur.filter((_, idx) => idx !== i)); setDirty(true) }
  const mover = (i, dir) => {
    setFilas(cur => {
      const j = i + dir
      if (j < 0 || j >= cur.length) return cur
      const next = [...cur]; [next[i], next[j]] = [next[j], next[i]]
      return next
    })
    setDirty(true)
  }
  const añadir = () => { setFilas(cur => [...cur, { id: 0, kind: 'info', text: '' }]); setDirty(true) }
  const cancelar = () => { setFilas((config.rules || []).map(r => ({ ...r }))); setDirty(false); setEditando(false) }
  const guardar = async () => {
    setSaving(true)
    try {
      await api('PUT', '/equipacion/normas/rules', { rules: filas.filter(f => f.text.trim() !== '') })
      onConfigChanged(); setDirty(false); setEditando(false)
    } catch (e) { showToast(e.message || 'No se ha podido guardar.') } finally { setSaving(false) }
  }

  if (!canManage || !editando) {
    return (
      <>
        {canManage && (
          <div className="org__section-header-row org__section-header-row--end">
            <button type="button" className="org__link-btn" onClick={() => setEditando(true)}>Editar</button>
          </div>
        )}
        <ul className="org__rules-list">
          {filas.map((r, i) => (
            <li key={i} className={`org__rule org__rule--${r.kind}`}>
              {r.text}{' '}
              {!canManage && (
                <button className="org__link-btn" onClick={() => setProponiendo(cur => cur === r.id ? null : r.id)}>Proponer cambio</button>
              )}
              {proponiendo === r.id && (
                <ProponerCambioForm
                  kind="norma_editar" targetId={`rule-${r.id}`} targetLabel={r.text}
                  onDone={() => setProponiendo(null)} onCancel={() => setProponiendo(null)}
                />
              )}
            </li>
          ))}
        </ul>
      </>
    )
  }
  return (
    <>
      <div className="org__section-header-row org__section-header-row--end">
        <button type="button" className="org__link-btn" onClick={cancelar}>Cancelar</button>
      </div>
      <ul className="org__rules-list">
        {filas.map((f, i) => (
          <li key={f.id || `nueva-${i}`} className="org__rule-edit-row">
            <button type="button" className="org__link-btn" onClick={() => mover(i, -1)} disabled={i === 0}>↑</button>
            <button type="button" className="org__link-btn" onClick={() => mover(i, 1)} disabled={i === filas.length - 1}>↓</button>
            <select value={f.kind} onChange={e => actualizar(i, 'kind', e.target.value)}>
              <option value="info">Info</option>
              <option value="warning">Aviso</option>
              <option value="validation">Validación</option>
            </select>
            <input type="text" value={f.text} onChange={e => actualizar(i, 'text', e.target.value)} className="org__rule-edit-input" />
            <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => quitar(i)}>✕</button>
          </li>
        ))}
      </ul>
      <div className="org__add-actions">
        <button type="button" className="org__link-btn" onClick={añadir}>+ Añadir norma</button>
        <button className="org__btn" onClick={guardar} disabled={saving || !dirty}>{saving ? 'Guardando...' : 'Guardar normas'}</button>
      </div>
    </>
  )
}

// 19/12 (Ramiro, sobre a8fe780, punto 5): gestión de paneles de arañas SOLO dentro de la edición
// del tipo de tarea "revisar-las-aranas-faltantes-de-cada" — alta/baja/reorden pasa a ser cosa de
// un socio aquí, no desde "+ Nuevo panel…" del modal de la tarea (quitado de PanelesModal).
function PanelesAdmin() {
  const [panels, setPanels] = useState([])
  const [loading, setLoading] = useState(true)
  const [subzone, setSubzone] = useState('1')
  const [filas, setFilas] = useState([])
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const showToast = useToast()

  const cargar = useCallback(() => {
    setLoading(true)
    api('GET', '/equipacion/panels').then(r => setPanels(r.data || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])
  useEffect(() => { cargar() }, [cargar])

  useEffect(() => {
    setFilas(panels.filter(p => p.subzone === Number(subzone)).sort((a, b) => a.numero - b.numero).map(p => ({ id: p.id, cols: p.cols, rows: p.rows })))
    setDirty(false)
  }, [subzone, panels])

  const actualizar = (i, campo, valor) => { setFilas(cur => cur.map((f, idx) => idx === i ? { ...f, [campo]: valor } : f)); setDirty(true) }
  const quitar = i => { setFilas(cur => cur.filter((_, idx) => idx !== i)); setDirty(true) }
  const mover = (i, dir) => {
    setFilas(cur => {
      const j = i + dir
      if (j < 0 || j >= cur.length) return cur
      const next = [...cur]; [next[i], next[j]] = [next[j], next[i]]
      return next
    })
    setDirty(true)
  }
  const añadir = () => { setFilas(cur => [...cur, { id: 0, cols: 6, rows: 6 }]); setDirty(true) }
  const guardar = async () => {
    setSaving(true)
    try {
      await api('PUT', `/equipacion/panels/subzona/${subzone}`, { paneles: filas })
      await cargar()
      setDirty(false)
    } catch (e) { showToast(e.message || 'No se han podido guardar los paneles.') } finally { setSaving(false) }
  }

  return (
    <div className="org__add-row">
      <label>Paneles de arañas por subzona</label>
      <p className="org__hint">
        Dentro de cada subzona, los paneles se numeran de derecha a izquierda tal como se ven en el
        mapa de la cabecera — el orden de esta lista (arriba = panel 1) es ese mismo orden.
      </p>
      <select value={subzone} onChange={e => setSubzone(e.target.value)}>
        {[1, 2, 3, 4, 5, 6, 7, 8].map(n => (
          <option key={n} value={n}>{SALA_LABEL[salaSubsalaDesdeSubzona(n).sala]} · {n}</option>
        ))}
      </select>
      {loading ? <p className="org__hint">Cargando…</p> : (
        <>
          <ul className="org__subzonas-list">
            {filas.map((f, i) => (
              <li key={f.id || `nuevo-${i}`} className="org__panel-crear">
                <span>panel {i + 1}</span>
                <button type="button" className="org__link-btn" onClick={() => mover(i, -1)} disabled={i === 0}>↑</button>
                <button type="button" className="org__link-btn" onClick={() => mover(i, 1)} disabled={i === filas.length - 1}>↓</button>
                <label>Columnas <input type="number" min="1" max="26" value={f.cols} onChange={e => actualizar(i, 'cols', Number(e.target.value))} /></label>
                <label>Filas <input type="number" min="1" max="60" value={f.rows} onChange={e => actualizar(i, 'rows', Number(e.target.value))} /></label>
                <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => quitar(i)}>✕ Quitar</button>
              </li>
            ))}
          </ul>
          <div className="org__add-actions">
            <button type="button" className="org__link-btn" onClick={añadir}>+ Añadir panel</button>
            <button className="org__btn" onClick={guardar} disabled={saving || !dirty}>{saving ? 'Guardando…' : 'Guardar paneles'}</button>
          </div>
        </>
      )}
    </div>
  )
}

function TaskTypeEditForm({ form, setForm, config, workers, zonas, taskTypeId, onSave, onCancel }) {
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const toggleWorker = id => set('preferredWorkers', (form.preferredWorkers || []).includes(id)
    ? form.preferredWorkers.filter(x => x !== id) : [...(form.preferredWorkers || []), id])
  return (
    <div className="org__add-form">
      <div className="org__add-row"><label>Nombre</label><input type="text" value={form.name} onChange={e => set('name', e.target.value)} /></div>
      <div className="org__add-row"><label>Descripción / instrucciones</label><textarea value={form.description} onChange={e => set('description', e.target.value)} /></div>
      <div className="org__add-row"><label>Periodicidad</label>
        <select value={form.periodicidadModo || 'semanas'} onChange={e => set('periodicidadModo', e.target.value)}>
          <option value="semanas">Cada N semanas</option>
          <option value="compe">Semana de compe y la siguiente</option>
          <option value="bloques">Con los bloques (al equipar)</option>
          <option value="diaria">Diaria (todos los días de la persona preferida)</option>
          <option value="ciclo">Cada día hasta terminar (ciclo)</option>
        </select>
      </div>
      {(form.periodicidadModo || 'semanas') === 'semanas' && (
        <div className="org__add-row"><label>Cada cuántas semanas</label>
          <span>cada <input type="number" min="1" max="12" value={form.periodicityWeeks} onChange={e => set('periodicityWeeks', Number(e.target.value))} /> semana(s)</span>
        </div>
      )}
      {form.periodicidadModo === 'bloques' && (
        <p className="org__hint">Solo se propone, una vez por semana, a quien tenga «Poner bloques» activado esa semana — el reparto normal nunca se la asigna a nadie más.</p>
      )}
      {form.periodicidadModo === 'diaria' && (
        <p className="org__hint">Al crear cada semana, se crea una tarea por cada día que trabaje la persona preferida (más abajo) — ya fijada a ese día (📌). Hace falta al menos una persona preferida.</p>
      )}
      {form.periodicidadModo === 'ciclo' && (
        <>
          <div className="org__add-row"><label>Reinicia el ciclo cada</label>
            <span>cada <input type="number" min="1" max="52" value={form.cicloSemanas ?? 13} onChange={e => set('cicloSemanas', Number(e.target.value))} /> semana(s), contando desde que empezó el ciclo anterior</span>
          </div>
          <p className="org__hint">Como «Diaria», pero el ciclo sigue abierto varias semanas: mientras esté abierto, se sigue creando una tarea cada día que trabaje la persona preferida (fijada a ese día, 📌). No se abre uno nuevo hasta que toque Y el anterior ya se haya cerrado a mano con «Terminado del todo» en la tarjeta. «Tiempo por asignación» es el rato que se dedica cada día; «Duración total para completarla» es solo orientativa, para ver el progreso — no cierra el ciclo por sí sola. Hace falta al menos una persona preferida.</p>
        </>
      )}
      <div className="org__add-row"><label>Día preferido</label>
        <select value={form.preferredDay} onChange={e => set('preferredDay', e.target.value)}>
          <option value="">Cualquiera</option>
          {ALL_WEEK_DAYS_5.map(d => <option key={d} value={d}>{DAY_LABEL[d]}</option>)}
        </select>
      </div>
      <div className="org__add-row"><label>Subzona (opcional)</label>
        <select value={form.subzone} onChange={e => set('subzone', e.target.value)}>
          <option value="">Sin asignar</option>
          {config.subzones.map(s => <option key={s} value={s}>#{s}</option>)}
        </select>
      </div>
      {/* 5/12 (Ramiro): zona de la ROTACIÓN semanal (Pasillo/Salón izq./Salón der./Cueva) —
          distinta de la subzona de arriba. Con esto puesto, la tarea solo se propone sola en la
          semana cuya zona coincida; "Cualquiera" = como hasta ahora. */}
      <div className="org__add-row"><label>Solo en la semana de esta zona (opcional)</label>
        <select value={form.zonaId} onChange={e => set('zonaId', e.target.value)}>
          <option value="">Cualquiera</option>
          {zonas.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
        </select>
      </div>
      {/* 11/12 (bloque 1, "tiempos, horas por equipador..."): tiempo por asignación y duración
          total para completarla (vacío = cabe en una sola asignación). 21/12 (bug reportado —
          "Subir blokes a la app" a 5 min contaba 15): pasos de 5, no 15. */}
      <div className="org__add-row"><label>Tiempo por asignación (min)</label>
        <input type="number" min="5" step="5" value={form.tiempoAsignacionMin ?? 30} onChange={e => set('tiempoAsignacionMin', Number(e.target.value))} />
      </div>
      <div className="org__add-row"><label>Duración total para completarla (min, opcional)</label>
        <input type="number" min="0" step="5" value={form.durationMin} onChange={e => set('durationMin', e.target.value)} placeholder="vacío = cabe en una asignación" />
      </div>
      {workers?.length > 0 && (
        <div className="org__add-row org__add-row--holdsets">
          <label>Personas preferidas (vacío = reparto automático de siempre)</label>
          <div className="org__holdset-chips">
            {workers.filter(w => !w.eventual).map(w => (
              <button
                key={w.id} type="button"
                className={`org__holdset-chip${(form.preferredWorkers || []).includes(w.id) ? ' org__holdset-chip--on' : ''}`}
                onClick={() => toggleWorker(w.id)}
              >{w.name}</button>
            ))}
          </div>
        </div>
      )}
      <label className="org__add-row org__add-row--check">
        <input type="checkbox" checked={form.leadOnly} onChange={e => set('leadOnly', e.target.checked)} />
        <span>Siempre al responsable (él la reparte)</span>
      </label>
      {taskTypeId === 'revisar-las-aranas-faltantes-de-cada' && <PanelesAdmin />}
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel}>Cancelar</button>
        <button className="org__btn" onClick={onSave}>Guardar</button>
      </div>
    </div>
  )
}

function CreateTaskTypeForm({ config, zonas, onDone, onCancel }) {
  const [form, setForm] = useState({
    name: '', description: '', periodicityWeeks: 1, periodicidadModo: 'semanas', preferredDay: '', subzone: '',
    durationMin: '', tiempoAsignacionMin: 30, leadOnly: false, zonaId: '', cicloSemanas: 13,
  })
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const submit = async () => {
    if (!form.name.trim()) { setError('Falta el nombre.'); return }
    setSaving(true); setError(null)
    try { await api('POST', '/equipacion/task-types', form); onDone() }
    catch (e) { setError(e.message) } finally { setSaving(false) }
  }

  return (
    <div className="org__add-form">
      <div className="org__add-row"><label>Nombre</label><input type="text" value={form.name} onChange={e => set('name', e.target.value)} /></div>
      <div className="org__add-row"><label>Descripción / instrucciones</label><textarea value={form.description} onChange={e => set('description', e.target.value)} /></div>
      <div className="org__add-row"><label>Periodicidad</label>
        <select value={form.periodicidadModo || 'semanas'} onChange={e => set('periodicidadModo', e.target.value)}>
          <option value="semanas">Cada N semanas</option>
          <option value="compe">Semana de compe y la siguiente</option>
          <option value="bloques">Con los bloques (al equipar)</option>
          <option value="diaria">Diaria (todos los días de la persona preferida)</option>
          <option value="ciclo">Cada día hasta terminar (ciclo)</option>
        </select>
      </div>
      {(form.periodicidadModo || 'semanas') === 'semanas' && (
        <div className="org__add-row"><label>Cada cuántas semanas</label>
          <span>cada <input type="number" min="1" max="12" value={form.periodicityWeeks} onChange={e => set('periodicityWeeks', Number(e.target.value))} /> semana(s) (o deja «sola una vez» marcando la tarea a mano, sin pedirla aquí)</span>
        </div>
      )}
      {form.periodicidadModo === 'bloques' && (
        <p className="org__hint">Solo se propone, una vez por semana, a quien tenga «Poner bloques» activado esa semana — el reparto normal nunca se la asigna a nadie más.</p>
      )}
      {form.periodicidadModo === 'diaria' && (
        <p className="org__hint">Al crear cada semana, se crea una tarea por cada día que trabaje la persona preferida (más abajo) — ya fijada a ese día (📌). Hace falta al menos una persona preferida.</p>
      )}
      {form.periodicidadModo === 'ciclo' && (
        <>
          <div className="org__add-row"><label>Reinicia el ciclo cada</label>
            <span>cada <input type="number" min="1" max="52" value={form.cicloSemanas ?? 13} onChange={e => set('cicloSemanas', Number(e.target.value))} /> semana(s), contando desde que empezó el ciclo anterior</span>
          </div>
          <p className="org__hint">Como «Diaria», pero el ciclo sigue abierto varias semanas: mientras esté abierto, se sigue creando una tarea cada día que trabaje la persona preferida (fijada a ese día, 📌). No se abre uno nuevo hasta que toque Y el anterior ya se haya cerrado a mano con «Terminado del todo» en la tarjeta. Hace falta al menos una persona preferida.</p>
        </>
      )}
      <div className="org__add-row"><label>Día preferido</label>
        <select value={form.preferredDay} onChange={e => set('preferredDay', e.target.value)}>
          <option value="">Cualquiera</option>
          {ALL_WEEK_DAYS_5.map(d => <option key={d} value={d}>{DAY_LABEL[d]}</option>)}
        </select>
      </div>
      <div className="org__add-row"><label>Subzona (opcional)</label>
        <select value={form.subzone} onChange={e => set('subzone', e.target.value)}>
          <option value="">Sin asignar</option>
          {config.subzones.map(s => <option key={s} value={s}>#{s}</option>)}
        </select>
      </div>
      <div className="org__add-row"><label>Solo en la semana de esta zona (opcional)</label>
        <select value={form.zonaId} onChange={e => set('zonaId', e.target.value)}>
          <option value="">Cualquiera</option>
          {(zonas || []).map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
        </select>
      </div>
      <div className="org__add-row"><label>Tiempo por asignación (min)</label>
        <input type="number" min="5" step="5" value={form.tiempoAsignacionMin} onChange={e => set('tiempoAsignacionMin', Number(e.target.value))} />
      </div>
      <div className="org__add-row"><label>Duración total para completarla (min, opcional)</label>
        <input type="number" min="0" step="5" value={form.durationMin} onChange={e => set('durationMin', e.target.value)} placeholder="vacío = cabe en una asignación" />
      </div>
      <label className="org__add-row org__add-row--check">
        <input type="checkbox" checked={form.leadOnly} onChange={e => set('leadOnly', e.target.checked)} />
        <span>Siempre al responsable (él la reparte)</span>
      </label>
      {error && <p className="org__error">{error}</p>}
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Creando...' : 'Crear tarea'}</button>
      </div>
    </div>
  )
}

// ─── Compe ────────────────────────────────────────────────────────────
// Organización de una competición: fecha, semanas de antelación para las
// tareas de equipación, y dónde va cada uno de los 16 bloques en el mapa.
// Más reglas (categorías, puntuación...) se añaden sobre la marcha.
function CompeView({ config, workers, canManage, workerId }) {
  const [competitions, setCompetitions] = useState([])
  const [current, setCurrent] = useState(null)
  const [showCreate, setShowCreate] = useState(false)
  const [loading, setLoading] = useState(true)
  const showToast = useToast()

  const reload = useCallback(() => {
    return api('GET', '/equipacion/competitions').then(r => setCompetitions(r.data || [])).catch(() => showToast('No se ha podido cargar la lista de competiciones.'))
  }, [showToast])
  useEffect(() => { reload().finally(() => setLoading(false)) }, [reload])

  const openComp = id => api('GET', `/equipacion/competitions/${id}`).then(r => setCurrent(r.data)).catch(() => showToast('No se ha podido abrir la competición.'))

  if (current) {
    return (
      <CompeMapEditor
        comp={current} config={config} workers={workers} canManage={canManage} workerId={workerId}
        onBack={() => { setCurrent(null); reload() }}
        onRefresh={() => openComp(current.id)}
      />
    )
  }

  if (loading) return <p className="org__hint">Cargando...</p>

  return (
    <div>
      {!showCreate && <button className="org__add-btn" onClick={() => setShowCreate(true)}>+ Nueva competición</button>}
      {showCreate && (
        <CreateCompForm
          onDone={id => { setShowCreate(false); reload(); openComp(id) }}
          onCancel={() => setShowCreate(false)}
        />
      )}
      <ul className="org__compe-list">
        {competitions.map(c => {
          const faltan = daysUntil(c.compDate)
          const faltanTxt = faltan > 0 ? `Faltan ${faltan} día${faltan === 1 ? '' : 's'}` : faltan === 0 ? 'Es hoy' : (daysUntil(c.compEndDate) >= 0 ? 'En curso' : 'Terminada')
          return (
            <li key={c.id} className="org__compe-card" onClick={() => openComp(c.id)}>
              <div className="org__compe-card-main">
                <span className="org__compe-card-nombre">{c.name}{c.isTest ? ' (prueba)' : ''}</span>
                <span className="org__compe-card-fechas">{dateRangeLabel(c.compDate, c.compEndDate)}</span>
                <span className="org__compe-card-estado">
                  {faltanTxt} · {c.tasksHechas}/{c.tasksTotal} tareas · {c.blocksColocados}/{c.blocksTotal} bloques colocados
                </span>
              </div>
              <span className="org__compe-card-flecha">Abrir →</span>
            </li>
          )
        })}
        {competitions.length === 0 && <p className="org__hint">Sin competiciones todavía.</p>}
      </ul>
    </div>
  )
}

function CreateCompForm({ onDone, onCancel }) {
  const [name, setName] = useState('Competición')
  const [compDate, setCompDate] = useState('2026-11-30')
  const [compEndDate, setCompEndDate] = useState('2026-12-04')
  const [leadWeeks, setLeadWeeks] = useState(3)
  const [isTest, setIsTest] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    setSaving(true); setError(null)
    try {
      const res = await api('POST', '/equipacion/competitions', { name, compDate, compEndDate, leadWeeks, isTest })
      onDone(res.id)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="org__add-form">
      <div className="org__add-row"><label>Nombre</label><input type="text" value={name} onChange={e => setName(e.target.value)} /></div>
      <div className="org__add-row"><label>Empieza</label><input type="date" value={compDate} onChange={e => setCompDate(e.target.value)} /></div>
      <div className="org__add-row"><label>Termina</label><input type="date" value={compEndDate} min={compDate} onChange={e => setCompEndDate(e.target.value)} /></div>
      <div className="org__add-row">
        <label>Semanas de antelación para las tareas</label>
        <input type="number" min="3" max="12" value={leadWeeks} onChange={e => setLeadWeeks(Math.max(3, Number(e.target.value)))} />
        <span className="org__hint">Mínimo 3 — por debajo no queda sitio para la semana de diseño antes de la de limpieza/equipar.</span>
      </div>
      <label className="org__add-row org__add-row--check">
        <input type="checkbox" checked={isTest} onChange={e => setIsTest(e.target.checked)} />
        <span>Competición de prueba (no sale en la lista normal; se puede borrar del todo)</span>
      </label>
      {error && <p className="org__error">{error}</p>}
      <div className="org__add-actions">
        <button className="org__btn org__btn--ghost" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button className="org__btn" onClick={submit} disabled={saving}>{saving ? 'Creando...' : 'Crear (16 bloques)'}</button>
      </div>
    </div>
  )
}

// Vista "Mi parte"/tablero del plan generado de una compe: % hecho, lo retrasado en rojo, y un
// filtro por persona para que cada uno vea solo lo suyo (encargo "Preparador de compes", 1/11).
const COMP_TAREA_VACIA = { taskTypeId: '', customText: '', date: '', notas: '' }

function CompePlanView({ compId, taskTypeById, workers, canManage, workerId }) {
  const isMobile = useIsMobile()
  const myName = useMemo(() => (workers || []).find(w => w.id === workerId)?.name || null, [workers, workerId])
  const [plan, setPlan] = useState(null)
  const [generating, setGenerating] = useState(false)
  const [columnaExpandida, setColumnaExpandida] = useState(null)
  const [reasignando, setReasignando] = useState(null)
  const [reasignandoTarea, setReasignandoTarea] = useState(null)
  const [confirmandoQuitar, setConfirmandoQuitar] = useState(null)
  const [quitandoTarea, setQuitandoTarea] = useState(null)
  const [addingTareaFor, setAddingTareaFor] = useState(null)
  const [nuevaTarea, setNuevaTarea] = useState(COMP_TAREA_VACIA)
  const [savingTarea, setSavingTarea] = useState(false)
  const [dragTareaId, setDragTareaId] = useState(null)
  // 17/11 11:25 (cowork): el ⋯ del móvil (igual que en Semana) en vez de los botones ⇄/⧉/✕ en
  // línea, que se salían de ancho (scrollWidth 496 en 375).
  const [menuTareaAbierto, setMenuTareaAbierto] = useState(null)
  // 17/11 punto B.4: vista tabla del plan de la compe (personas en filas × días en columnas),
  // alternativa a las columnas por persona — el mismo generate-plan/tasks/blocks de siempre,
  // solo otra forma de verlos.
  const [vistaCompe, setVistaCompe] = useState('columnas')
  const showToast = useToast()
  // 23/11 17:15, punto 3: qué presas lleva cada bloque, visible en el chip del plan sin tener
  // que abrir la ficha — mismo fetch independiente que ya hacen SemanaView/CompeMapEditor.
  const [holdsets, setHoldsets] = useState([])
  useEffect(() => { api('GET', '/equipacion/holdsets').then(r => setHoldsets(r.data || [])).catch(() => {}) }, [])
  const nombresPresas = ids => (ids || []).map(id => holdsets.find(h => h.id === id)?.name).filter(Boolean)

  const compTaskTypes = useMemo(
    () => Object.values(taskTypeById || {}).filter(t => t.id?.startsWith('comp_')).sort((a, b) => a.name.localeCompare(b.name)),
    [taskTypeById]
  )
  const tareaLabel = t => t.taskTypeId === 'custom' ? (t.params?.texto || '(sin texto)') : (taskTypeById[t.taskTypeId]?.name || t.taskTypeId)

  const reload = useCallback(() => {
    api('GET', `/equipacion/competitions/${compId}/plan`).then(r => setPlan(r.data)).catch(() => setPlan(null))
  }, [compId])
  useEffect(() => { reload() }, [reload])

  const generate = async () => {
    if (!window.confirm('¿Generar (o regenerar) el plan de tareas de esta compe? Las tareas puestas a mano no se tocan.')) return
    setGenerating(true)
    try {
      const res = await api('POST', `/equipacion/competitions/${compId}/generate-plan`)
      if (res.warnings?.length) window.alert(res.warnings.join('\n'))
      await reload()
    } catch (e) { window.alert(e.message) } finally { setGenerating(false) }
  }

  const toggleDone = async (taskId, done) => {
    setPlan(p => ({ ...p, tasks: p.tasks.map(t => t.id === taskId ? { ...t, done } : t) }))
    try { await api('PUT', `/equipacion/tasks/${taskId}`, { done }) }
    catch { showToast('No se ha podido guardar — deshecho.') }
    finally { reload() }
  }

  const abrirNuevaTarea = nombre => {
    setAddingTareaFor(nombre)
    setNuevaTarea({ ...COMP_TAREA_VACIA, date: today })
  }

  const guardarNuevaTarea = async () => {
    if (!nuevaTarea.date || (!nuevaTarea.taskTypeId && !nuevaTarea.customText.trim())) {
      showToast('Falta el día, y el tipo o el texto.')
      return
    }
    setSavingTarea(true)
    try {
      await api('POST', `/equipacion/competitions/${compId}/tasks`, {
        workerName: addingTareaFor, date: nuevaTarea.date,
        taskTypeId: nuevaTarea.taskTypeId || undefined,
        customText: nuevaTarea.customText.trim() || undefined,
        notas: nuevaTarea.notas.trim() || undefined,
      })
      setAddingTareaFor(null)
      setNuevaTarea(COMP_TAREA_VACIA)
      await reload()
    } catch (e) { showToast(e.message) } finally { setSavingTarea(false) }
  }

  // "sin window.confirm()" (Ramiro 12/11 10:44), pero SÍ con confirmación dentro de la página
  // (punto 4) — cowork, 12/11 11:20: un clic sin querer borraba sin avisar. Mismo patrón de
  // "¿Seguro? Sí/Cancelar" ya usado en la ficha de bloque.
  const quitarTarea = async taskId => {
    setConfirmandoQuitar(null)
    setMenuTareaAbierto(null)
    setQuitandoTarea(taskId)
    setPlan(p => ({ ...p, tasks: p.tasks.filter(t => t.id !== taskId) }))
    try { await api('DELETE', `/equipacion/tasks/${taskId}`) }
    catch (e) { showToast('No se ha podido quitar — deshecho.'); await reload() }
    finally { setQuitandoTarea(null) }
  }

  // Arrastrar (ratón) o "⇄ Mover a..." (móvil/tablet) — punto 5, mismo patrón ya aceptado para
  // los bloques más abajo (chipReasignable).
  const moverTarea = async (taskId, nuevoNombre) => {
    setReasignandoTarea(null)
    setMenuTareaAbierto(null)
    if (!nuevoNombre) return
    setPlan(p => ({ ...p, tasks: p.tasks.map(t => t.id === taskId ? { ...t, workerName: nuevoNombre } : t) }))
    try { await api('PUT', `/equipacion/tasks/${taskId}`, { workerName: nuevoNombre }) }
    catch { showToast('No se ha podido mover la tarea — deshecho.'); reload() }
  }

  // "⧉ Duplicar a..." (Ramiro 12/11 11:40) — igual que en la semana normal.
  const [duplicandoTarea, setDuplicandoTarea] = useState(null)
  const [duplicarSeleccionCompe, setDuplicarSeleccionCompe] = useState([])
  const [duplicandoCompe, setDuplicandoCompe] = useState(false)
  const confirmarDuplicarCompe = async todos => {
    setDuplicandoCompe(true)
    try {
      const body = todos ? { all: true } : { workerIds: duplicarSeleccionCompe }
      const res = await api('POST', `/equipacion/tasks/${duplicandoTarea}/duplicar`, body)
      showToast(`Duplicada a ${res.creadas} persona(s)${res.omitidas ? ` (${res.omitidas} ya la tenían)` : ''}.`)
      setDuplicandoTarea(null); setDuplicarSeleccionCompe([]); setMenuTareaAbierto(null)
      await reload()
    } catch (e) { showToast(e.message) } finally { setDuplicandoCompe(false) }
  }

  // Punto 7 (Ramiro, 11/11 05:01): "se mueven arrastrando, igual que las tareas" — en vez de
  // montar drag&drop (bastante más esfuerzo/riesgo para lo que aporta aquí), se mueve tocando el
  // bloque y eligiendo el nuevo equipador en un desplegable — mismo resultado, menos piezas.
  const reasignarBloque = async (blockId, nuevoEquipador) => {
    setReasignando(null)
    setPlan(p => ({ ...p, blocks: p.blocks.map(b => b.id === blockId ? { ...b, equipador: nuevoEquipador } : b) }))
    try { await api('PUT', `/equipacion/comp-blocks/${blockId}`, { equipador: nuevoEquipador }) }
    catch { showToast('No se ha podido mover el bloque — deshecho.'); reload() }
  }

  const today = todayStr()
  const tasks = plan?.tasks || []
  const blocks = plan?.blocks || []
  const totalBloques = blocks.length || 16

  // Columnas por equipador: el nombre es la clave que une tareas (workerName) y bloques
  // (equipador, un texto libre elegido en la ficha de la misma lista de personas — ver
  // CompBlockFicha) — cuando coinciden, caen en la misma columna. "La lista de abajo... se
  // quita: se ve muy feo y mal" (Ramiro) — sustituida por este tablero.
  const nombres = new Set([...(workers || []).filter(w => w.active).map(w => w.name)])
  tasks.forEach(t => nombres.add(t.workerName))
  blocks.forEach(b => { if (b.equipador) nombres.add(b.equipador) })
  const columnas = Array.from(nombres).sort().map(nombre => ({
    nombre,
    tareas: tasks.filter(t => t.workerName === nombre).sort((a, b) => (a.date || '\uffff').localeCompare(b.date || '\uffff')),
    bloques: blocks.filter(b => b.equipador === nombre).sort((a, b) => a.number - b.number),
  })).filter(c => c.tareas.length > 0 || c.bloques.length > 0 || (workers || []).some(w => w.name === c.nombre && w.active))
  const bloquesSinAsignar = blocks.filter(b => !b.equipador).sort((a, b) => a.number - b.number)
  // 23/11 06:40, punto 2: selector de equipadores compartido con la semana (mismo localStorage)
  // — oculta columnas/filas enteras, nunca tareas sueltas dentro de una columna visible.
  const nombresOrdenados = useMemo(() => Array.from(nombres).sort(), [plan, workers]) // eslint-disable-line react-hooks/exhaustive-deps
  const filtroEquip = useFiltroEquipadores(nombresOrdenados, myName)
  const columnasFiltradas = columnas.filter(c => filtroEquip.estaSeleccionado(c.nombre))
  const columnasAMostrar = columnaExpandida ? columnasFiltradas.filter(c => c.nombre === columnaExpandida) : columnasFiltradas
  // 17/11 punto B.4: fechas únicas de las tareas del plan, para las columnas de la vista tabla.
  const diasCompeTabla = useMemo(() => Array.from(new Set(tasks.map(t => t.date))).sort(), [tasks])
  const planBoardRef = useRef(null)
  const tablaBoardRef = useRef(null)

  // 24/11: aviso de numeración de bloques antes de la compe (pendiente de la nota 23/11 06:50) —
  // duplicados, huecos o bloques sin número rompen la puntuación, que busca cada bloque por su
  // `number` en la tabla de puntos (blokes_compe_puntos_para_bloque).
  const avisoNumeracion = useMemo(() => {
    if (!blocks.length) return null
    const sinNumero = blocks.filter(b => b.number == null || !Number.isInteger(b.number)).length
    const vistos = new Map()
    blocks.forEach(b => { if (Number.isInteger(b.number)) vistos.set(b.number, (vistos.get(b.number) || 0) + 1) })
    const duplicados = Array.from(vistos.entries()).filter(([, c]) => c > 1).map(([n]) => n).sort((a, b) => a - b)
    const numerosValidos = Array.from(vistos.keys())
    const max = numerosValidos.length ? Math.max(...numerosValidos) : 0
    const huecos = []
    for (let i = 1; i <= max; i++) { if (!vistos.has(i)) huecos.push(i) }
    if (!sinNumero && !duplicados.length && !huecos.length) return null
    const partes = []
    if (sinNumero) partes.push(`${sinNumero} bloque(s) sin número`)
    if (duplicados.length) partes.push(`número repetido: ${duplicados.join(', ')}`)
    if (huecos.length) partes.push(`falta el número ${huecos.join(', ')}`)
    return partes.join(' · ')
  }, [blocks])

  const chipReasignable = (b, nombreActual) => {
    const presas = nombresPresas(b.holdSetIds)
    return (
    <span
      key={b.id}
      className={`org__comp-plan-bloque-chip${b.tested ? ' org__comp-plan-bloque-chip--probado' : ''}`}
      title={presas.length ? `Presas: ${presas.join(', ')}` : 'Sin presas asignadas'}
    >
      <span className="org__comp-plan-bloque-color" style={{ background: colorPorNumeroBloque(b.number, totalBloques).bg }} />
      #{b.number}
      {presas.length > 0 && <span className="org__comp-plan-bloque-presas">{presas.join(', ')}</span>}
      {canManage && (reasignando === b.id ? (
        <select autoFocus value={nombreActual} onChange={e => reasignarBloque(b.id, e.target.value)} onBlur={() => setReasignando(null)}>
          <option value="">Sin asignar</option>
          {Array.from(nombres).sort().map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      ) : (
        <button type="button" className="org__comp-plan-bloque-mover" onClick={() => setReasignando(b.id)} title="Mover a otro equipador">⇄</button>
      ))}
    </span>
    )
  }

  // 17/11 09:40 (A4): sacado del bucle de columnas del tablero para reutilizarlo igual en la
  // lista vertical del móvil (NOTAS_PARA_CODE_tareas_movil.md) — ninguna lógica nueva, los
  // mismos handlers de siempre (toggleDone/moverTarea/quitarTarea/confirmarDuplicarCompe).
  // `mostrarPersona` añade el nombre delante del título, para cuando la tarea no está ya
  // agrupada en la columna de su persona (el modo "Todos por día" del móvil).
  const renderTareaLi = (t, mostrarPersona = false) => (
    <li
      key={t.id}
      draggable={canManage && !mostrarPersona}
      onDragStart={() => canManage && !mostrarPersona && setDragTareaId(t.id)}
      onDragEnd={() => setDragTareaId(null)}
      className={`org__task${!t.done && t.date < today ? ' org__tile--missed' : ''}${t.manual ? ' org__task--manual' : ''}${dragTareaId === t.id ? ' org__task--dragging' : ''}`}
    >
      <label className="org__task-check" onPointerDown={e => e.stopPropagation()}>
        <input type="checkbox" checked={t.done} onChange={e => toggleDone(t.id, e.target.checked)} />
      </label>
      <div className="org__task-body">
        <span className="org__task-title">
          {mostrarPersona && <strong>{t.workerName} · </strong>}
          {tareaLabel(t)} ({dayLabel(t.date)})
          {t.manual && <span className="org__task-manual-badge" title="Puesta a mano">a mano</span>}
        </span>
        {t.params?.notas && <span className="org__task-notas">{t.params.notas}</span>}
      </div>
      {canManage && (
        <span className="org__task-actions">
          {confirmandoQuitar === t.id ? (
            <>
              <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => quitarTarea(t.id)} disabled={quitandoTarea === t.id}>
                {quitandoTarea === t.id ? '...' : 'Sí, quitar'}
              </button>
              <button type="button" className="org__link-btn" onClick={() => setConfirmandoQuitar(null)}>Cancelar</button>
            </>
          ) : reasignandoTarea === t.id ? (
            <select autoFocus value={t.workerName} onChange={e => moverTarea(t.id, e.target.value)} onBlur={() => setReasignandoTarea(null)}>
              {Array.from(nombres).sort().map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          ) : (
            <>
              <button type="button" className="org__comp-plan-bloque-mover" onClick={() => setReasignandoTarea(t.id)} title="Mover a otra persona">⇄</button>
              <button type="button" className="org__tile-edit" onClick={() => { setDuplicandoTarea(t.id); setDuplicarSeleccionCompe([]) }} title="Duplicar esta tarea para otras personas">⧉ Duplicar a…</button>
              <button type="button" className="org__tile-delete" onClick={() => setConfirmandoQuitar(t.id)} title="Quitar esta tarea">✕</button>
            </>
          )}
        </span>
      )}
      {duplicandoTarea === t.id && (
        <div className="org__add-form org__add-form--compe-tarea">
          <p className="org__hint">Duplicar a:</p>
          <div className="org__holdset-chips">
            {(workers || []).filter(w => w.active && w.name !== t.workerName).map(w => (
              <button
                key={w.id} type="button"
                className={`org__holdset-chip${duplicarSeleccionCompe.includes(w.id) ? ' org__holdset-chip--on' : ''}`}
                onClick={() => setDuplicarSeleccionCompe(cur => cur.includes(w.id) ? cur.filter(x => x !== w.id) : [...cur, w.id])}
              >{w.name}</button>
            ))}
          </div>
          <div className="org__add-actions">
            <button className="org__btn" onClick={() => confirmarDuplicarCompe(false)} disabled={duplicandoCompe || duplicarSeleccionCompe.length === 0}>
              {duplicandoCompe ? 'Duplicando...' : `Duplicar a ${duplicarSeleccionCompe.length} persona(s)`}
            </button>
            <button className="org__link-btn" onClick={() => setDuplicandoTarea(null)}>Cancelar</button>
          </div>
        </div>
      )}
    </li>
  )

  // 17/11 11:25 (cowork): versión móvil de la misma tarjeta — una sola línea (checkbox +
  // título) con las acciones en un ⋯ (igual que TaskActionsMenu en Semana), en vez de los
  // botones ⇄/⧉ Duplicar a…/✕ en línea de renderTareaLi, que en 375 px sacaban la fila fuera
  // de ancho (scrollWidth 496). Mismos handlers de siempre, ninguna lógica nueva.
  const renderTareaLiMovil = (t, mostrarPersona = false) => {
    const faltó = !t.done && t.date < today
    const cerrarTodo = () => { setMenuTareaAbierto(null); setConfirmandoQuitar(null); setReasignandoTarea(null); setDuplicandoTarea(null) }
    let overlay = null
    if (confirmandoQuitar === t.id) {
      overlay = (
        <div className="org__tm-menu-overlay" onClick={cerrarTodo}>
          <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
            <p className="org__tm-menu-pregunta">¿Quitar esta tarea? No se puede deshacer.</p>
            <button type="button" className="org__tm-menu__quitar" onClick={() => quitarTarea(t.id)} disabled={quitandoTarea === t.id}>
              {quitandoTarea === t.id ? 'Quitando…' : 'Sí, quitar'}
            </button>
            <button type="button" onClick={() => setConfirmandoQuitar(null)}>No</button>
          </div>
        </div>
      )
    } else if (reasignandoTarea === t.id) {
      overlay = (
        <div className="org__tm-menu-overlay" onClick={cerrarTodo}>
          <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
            <p className="org__hint">Reasignar a…</p>
            {Array.from(nombres).sort().filter(n => n !== t.workerName).map(n => (
              <button key={n} type="button" onClick={() => moverTarea(t.id, n)}>{n}</button>
            ))}
            <button type="button" className="org__tm-menu__cancelar" onClick={() => setReasignandoTarea(null)}>Cancelar</button>
          </div>
        </div>
      )
    } else if (duplicandoTarea === t.id) {
      overlay = (
        <div className="org__tm-menu-overlay" onClick={cerrarTodo}>
          <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
            <p className="org__hint">Duplicar a:</p>
            <div className="org__holdset-chips">
              {(workers || []).filter(w => w.active && w.name !== t.workerName).map(w => (
                <button
                  key={w.id} type="button"
                  className={`org__holdset-chip${duplicarSeleccionCompe.includes(w.id) ? ' org__holdset-chip--on' : ''}`}
                  onClick={() => setDuplicarSeleccionCompe(cur => cur.includes(w.id) ? cur.filter(x => x !== w.id) : [...cur, w.id])}
                >{w.name}</button>
              ))}
            </div>
            <button type="button" className="org__btn" onClick={() => confirmarDuplicarCompe(false)} disabled={duplicandoCompe || duplicarSeleccionCompe.length === 0}>
              {duplicandoCompe ? 'Duplicando...' : `Duplicar a ${duplicarSeleccionCompe.length} persona(s)`}
            </button>
            <button type="button" className="org__tm-menu__cancelar" onClick={() => setDuplicandoTarea(null)}>Cancelar</button>
          </div>
        </div>
      )
    } else if (menuTareaAbierto === t.id) {
      overlay = (
        <div className="org__tm-menu-overlay" onClick={cerrarTodo}>
          <div className="org__tm-menu" onClick={e => e.stopPropagation()}>
            <button type="button" onClick={() => { toggleDone(t.id, !t.done); cerrarTodo() }}>{t.done ? '☐ Desmarcar hecha' : '✓ Marcar hecha'}</button>
            {canManage && <button type="button" onClick={() => setReasignandoTarea(t.id)}>⇄ Reasignar a…</button>}
            {canManage && <button type="button" onClick={() => { setDuplicandoTarea(t.id); setDuplicarSeleccionCompe([]) }}>⧉ Duplicar a…</button>}
            {canManage && <button type="button" className="org__tm-menu__quitar" onClick={() => setConfirmandoQuitar(t.id)}>✕ Quitar</button>}
            <button type="button" className="org__tm-menu__cancelar" onClick={cerrarTodo}>Cancelar</button>
          </div>
        </div>
      )
    }
    return (
      <li key={t.id} className={`org__tm-linea${t.done ? ' org__tm-linea--done' : ''}`}>
        <label className="org__tm-check" onClick={e => e.stopPropagation()}>
          <input type="checkbox" checked={t.done} onChange={e => toggleDone(t.id, e.target.checked)} />
        </label>
        <div className="org__tm-body" onClick={() => setMenuTareaAbierto(t.id)}>
          <span className="org__tm-nombre">
            {mostrarPersona && <strong>{t.workerName} · </strong>}
            {tareaLabel(t)} ({dayLabel(t.date)})
            {t.manual && <span className="org__task-manual-badge" title="Puesta a mano">a mano</span>}
          </span>
          {faltó && <span className="org__tile-badge">FALTÓ</span>}
          {t.params?.notas && <span className="org__task-notas">{t.params.notas}</span>}
        </div>
        <button type="button" className="org__tm-mas" onClick={() => setMenuTareaAbierto(t.id)} aria-label="Acciones">⋯</button>
        {overlay}
      </li>
    )
  }

  if (isMobile) {
    // 23/11 06:40, punto 4: móvil con el mismo selector de "Columnas/Tabla" que escritorio (y
    // el mismo filtro de equipadores) — antes el móvil ignoraba vistaCompe y siempre enseñaba
    // la lista por persona, nunca una tabla.
    return (
      <div className="org__section">
        <h4 className="org__section-title">Plan de la compe</h4>
        {(!plan || plan.total === 0) ? (
          <p className="org__hint">Todavía no hay un plan generado.</p>
        ) : (
          <p className="org__hint">{plan.pctHecho}% hecho ({plan.hechas}/{plan.total}) · {plan.retrasadas} retrasada(s)</p>
        )}
        {canManage && (
          <div className="org__add-actions">
            <button className="org__btn" onClick={generate} disabled={generating}>{generating ? 'Generando...' : (plan?.total ? 'Regenerar plan' : 'Generar plan')}</button>
          </div>
        )}
        <div className="org__board-filtro">
          <button type="button" className={`org__switch-btn${vistaCompe === 'columnas' ? ' org__switch-btn--active' : ''}`} aria-pressed={vistaCompe === 'columnas'} onClick={() => setVistaCompe('columnas')}>Columnas</button>
          <button type="button" className={`org__switch-btn${vistaCompe === 'tabla' ? ' org__switch-btn--active' : ''}`} aria-pressed={vistaCompe === 'tabla'} onClick={() => setVistaCompe('tabla')}>Tabla</button>
        </div>
        <EquipadorChips nombres={nombresOrdenados} filtro={filtroEquip} miNombre={myName} />
        {vistaCompe === 'tabla' ? (
          <div className="org__cp-tabla-wrap">
            <table className="org__cp-tabla org__cp-tabla--movil">
              <thead>
                <tr>
                  <th>Persona</th>
                  {diasCompeTabla.map(d => <th key={d}>{dayLabel(d)}</th>)}
                </tr>
              </thead>
              <tbody>
                {columnasFiltradas.map(col => (
                  <tr key={col.nombre}>
                    <td className="org__cp-tabla-persona">
                      {col.nombre}
                      {col.bloques.length > 0 && <div className="org__comp-plan-bloques">{col.bloques.map(b => chipReasignable(b, col.nombre))}</div>}
                    </td>
                    {diasCompeTabla.map(d => (
                      <td key={d}>
                        <ul className="org__task-list">{col.tareas.filter(t => t.date === d).map(t => renderTareaLiMovil(t))}</ul>
                      </td>
                    ))}
                  </tr>
                ))}
                {/* 23/11 (Álvaro, bug real): "Sin asignar" NUNCA se filtra por equipador — no
                    es la columna de ninguna persona, es justo lo que falta por asignar. Si se
                    escondía al elegir "Solo yo" o un chip, no había ninguna forma de ver (ni
                    asignar) los bloques todavía sin equipador. */}
                {bloquesSinAsignar.length > 0 && (
                  <tr>
                    <td className="org__cp-tabla-persona">Sin asignar</td>
                    <td colSpan={diasCompeTabla.length}>
                      <div className="org__comp-plan-bloques">{bloquesSinAsignar.map(b => chipReasignable(b, ''))}</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {diasCompeTabla.length === 0 && <p className="org__hint">Todavía no hay tareas con fecha en el plan.</p>}
          </div>
        ) : (
          <CompePlanMovil
            columnas={columnasFiltradas}
            bloquesSinAsignar={bloquesSinAsignar}
            chipReasignable={chipReasignable}
            renderTareaLi={renderTareaLiMovil}
            canManage={canManage}
            addingTareaFor={addingTareaFor}
            nuevaTarea={nuevaTarea}
            setNuevaTarea={setNuevaTarea}
            compTaskTypes={compTaskTypes}
            abrirNuevaTarea={abrirNuevaTarea}
            guardarNuevaTarea={guardarNuevaTarea}
            savingTarea={savingTarea}
            onCancelNuevaTarea={() => setAddingTareaFor(null)}
          />
        )}
      </div>
    )
  }

  return (
    <div className="org__section">
      <h4 className="org__section-title">Plan de la compe</h4>
      {(!plan || plan.total === 0) ? (
        <p className="org__hint">Todavía no hay un plan generado.</p>
      ) : (
        <p className="org__hint">{plan.pctHecho}% hecho ({plan.hechas}/{plan.total}) · {plan.retrasadas} retrasada(s)</p>
      )}
      {avisoNumeracion && (
        <p className="org__warning">⚠️ Numeración de bloques: {avisoNumeracion}. Corrígelo antes de la compe — la puntuación busca cada bloque por su número.</p>
      )}
      <div className="org__add-actions">
        {/* Ramiro 12/11 11:35: generar/regenerar el plan es solo de Álvaro o un socio. */}
        {canManage && (
          <button className="org__btn" onClick={generate} disabled={generating}>{generating ? 'Generando...' : (plan?.total ? 'Regenerar plan' : 'Generar plan')}</button>
        )}
        {columnaExpandida && (
          <button className="org__link-btn" onClick={() => setColumnaExpandida(null)}>← Ver todas las columnas</button>
        )}
        {/* 17/11 punto B.4: columnas por persona (de siempre, con arrastre) o tabla personas ×
            días — la misma lista de tareas/bloques, solo otra forma de verlos. */}
        <div className="org__board-filtro">
          <button type="button" className={`org__switch-btn${vistaCompe === 'columnas' ? ' org__switch-btn--active' : ''}`} aria-pressed={vistaCompe === 'columnas'} onClick={() => setVistaCompe('columnas')}>Columnas</button>
          <button type="button" className={`org__switch-btn${vistaCompe === 'tabla' ? ' org__switch-btn--active' : ''}`} aria-pressed={vistaCompe === 'tabla'} onClick={() => setVistaCompe('tabla')}>Tabla</button>
        </div>
      </div>
      {/* 23/11 06:40, punto 2: mismo selector de equipadores que la semana (localStorage
          compartido) — oculta columnas/filas enteras en las dos vistas. */}
      <EquipadorChips nombres={nombresOrdenados} filtro={filtroEquip} miNombre={myName} />

      {vistaCompe === 'tabla' ? (
        <>
        <TopScrollbar targetRef={tablaBoardRef} />
        <div className="org__cp-tabla-wrap" ref={tablaBoardRef}>
          <table className="org__cp-tabla">
            <thead>
              <tr>
                <th>Persona</th>
                {diasCompeTabla.map(d => <th key={d}>{dayLabel(d)}</th>)}
              </tr>
            </thead>
            <tbody>
              {columnasFiltradas.map(col => (
                <tr key={col.nombre}>
                  <td className="org__cp-tabla-persona">
                    {col.nombre}
                    {col.bloques.length > 0 && <div className="org__comp-plan-bloques">{col.bloques.map(b => chipReasignable(b, col.nombre))}</div>}
                  </td>
                  {diasCompeTabla.map(d => (
                    <td key={d}>
                      <ul className="org__task-list">{col.tareas.filter(t => t.date === d).map(t => renderTareaLi(t))}</ul>
                    </td>
                  ))}
                </tr>
              ))}
              {/* 23/11 (Álvaro, bug real): "Sin asignar" nunca se filtra — ver la nota igual
                  en la vista Tabla de arriba. */}
              {bloquesSinAsignar.length > 0 && (
                <tr>
                  <td className="org__cp-tabla-persona">Sin asignar</td>
                  <td colSpan={diasCompeTabla.length}>
                    <div className="org__comp-plan-bloques">{bloquesSinAsignar.map(b => chipReasignable(b, ''))}</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {diasCompeTabla.length === 0 && <p className="org__hint">Todavía no hay tareas con fecha en el plan.</p>}
        </div>
        </>
      ) : (
      <>
      <TopScrollbar targetRef={planBoardRef} />
      <div className="org__board org__board--compe-plan" ref={planBoardRef}>
        {columnasAMostrar.map(col => (
          <div key={col.nombre} className={`org__board-col${columnaExpandida ? ' org__board-col--expandida' : ''}`}>
            <button
              type="button"
              className="org__board-col-title org__board-col-title--btn"
              onClick={() => setColumnaExpandida(columnaExpandida === col.nombre ? null : col.nombre)}
              title="Ver esta columna en grande"
            >
              {col.nombre}
            </button>
            {col.bloques.length > 0 && (
              <div className="org__comp-plan-bloques">{col.bloques.map(b => chipReasignable(b, col.nombre))}</div>
            )}
            <ul
              className="org__task-list"
              onDragOver={e => { if (canManage) e.preventDefault() }}
              onDrop={e => { if (!canManage) return; e.preventDefault(); if (dragTareaId) moverTarea(dragTareaId, col.nombre); setDragTareaId(null) }}
            >
              {col.tareas.map(t => renderTareaLi(t))}
            </ul>
            {canManage && (addingTareaFor === col.nombre ? (
              <div className="org__add-form org__add-form--compe-tarea">
                <select value={nuevaTarea.taskTypeId} onChange={e => setNuevaTarea(n => ({ ...n, taskTypeId: e.target.value, customText: '' }))}>
                  <option value="">— Texto libre —</option>
                  {compTaskTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                {!nuevaTarea.taskTypeId && (
                  <input type="text" placeholder="Texto de la tarea" value={nuevaTarea.customText} onChange={e => setNuevaTarea(n => ({ ...n, customText: e.target.value }))} />
                )}
                <input type="date" value={nuevaTarea.date} onChange={e => setNuevaTarea(n => ({ ...n, date: e.target.value }))} />
                <input type="text" placeholder="Notas (opcional)" value={nuevaTarea.notas} onChange={e => setNuevaTarea(n => ({ ...n, notas: e.target.value }))} />
                <div className="org__add-actions">
                  <button type="button" className="org__btn" onClick={guardarNuevaTarea} disabled={savingTarea}>{savingTarea ? 'Guardando...' : 'Añadir'}</button>
                  <button type="button" className="org__link-btn" onClick={() => setAddingTareaFor(null)}>Cancelar</button>
                </div>
              </div>
            ) : (
              <button type="button" className="org__link-btn" onClick={() => abrirNuevaTarea(col.nombre)}>+ Tarea</button>
            ))}
            {col.tareas.length === 0 && col.bloques.length === 0 && <p className="org__hint">Sin tareas ni bloques.</p>}
          </div>
        ))}
        {/* 23/11 (Álvaro, bug real): "Sin asignar" nunca se filtra — igual en las otras vistas. */}
        {!columnaExpandida && bloquesSinAsignar.length > 0 && (
          <div className="org__board-col org__board-col--sin-asignar">
            <p className="org__board-col-title">Sin asignar</p>
            <div className="org__comp-plan-bloques">{bloquesSinAsignar.map(b => chipReasignable(b, ''))}</div>
          </div>
        )}
      </div>
      </>
      )}
    </div>
  )
}

// 23/11 06:40, punto 4 (Ramiro vía cowork): "una columna por pantalla, que se pase deslizando
// (scroll-snap), con el nombre fijo arriba" — sustituye al selector desplegable "Persona: [yo
// ▾] / Todos por día" del 17/11 (A4): ahora quién se ve ya lo decide el mismo selector de
// chips de arriba (compartido con la semana), así que aquí solo hace falta pintar, en un
// carrusel, una tarjeta por persona VISIBLE — deslizar de una a otra es "cambiar de persona".
// Mismos renderTareaLi()/chipReasignable() de siempre, ninguna lógica nueva de negocio.
function CompePlanMovil({
  columnas, bloquesSinAsignar, chipReasignable, renderTareaLi, canManage,
  addingTareaFor, nuevaTarea, setNuevaTarea, compTaskTypes, abrirNuevaTarea, guardarNuevaTarea, savingTarea, onCancelNuevaTarea,
}) {
  if (columnas.length === 0 && bloquesSinAsignar.length === 0) {
    return <p className="org__hint">Nadie seleccionado arriba, o sin tareas ni bloques todavía.</p>
  }
  return (
    <div className="org__cp-movil-carrusel">
      {columnas.map(col => (
        <div key={col.nombre} className="org__cp-movil-tarjeta">
          <p className="org__cp-movil-tarjeta-nombre">{col.nombre}</p>
          <div className="org__cp-movil-tarjeta-cuerpo">
            {col.bloques.length > 0 && (
              <div className="org__comp-plan-bloques">{col.bloques.map(b => chipReasignable(b, col.nombre))}</div>
            )}
            <ul className="org__task-list">{col.tareas.map(t => renderTareaLi(t))}</ul>
            {col.tareas.length === 0 && col.bloques.length === 0 && <p className="org__hint">Sin tareas ni bloques.</p>}
            {canManage && (addingTareaFor === col.nombre ? (
              <div className="org__add-form org__add-form--compe-tarea">
                <select value={nuevaTarea.taskTypeId} onChange={e => setNuevaTarea(n => ({ ...n, taskTypeId: e.target.value, customText: '' }))}>
                  <option value="">— Texto libre —</option>
                  {compTaskTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                {!nuevaTarea.taskTypeId && (
                  <input type="text" placeholder="Texto de la tarea" value={nuevaTarea.customText} onChange={e => setNuevaTarea(n => ({ ...n, customText: e.target.value }))} />
                )}
                <input type="date" value={nuevaTarea.date} onChange={e => setNuevaTarea(n => ({ ...n, date: e.target.value }))} />
                <input type="text" placeholder="Notas (opcional)" value={nuevaTarea.notas} onChange={e => setNuevaTarea(n => ({ ...n, notas: e.target.value }))} />
                <div className="org__add-actions">
                  <button type="button" className="org__btn" onClick={guardarNuevaTarea} disabled={savingTarea}>{savingTarea ? 'Guardando...' : 'Añadir'}</button>
                  <button type="button" className="org__link-btn" onClick={onCancelNuevaTarea}>Cancelar</button>
                </div>
              </div>
            ) : (
              <button type="button" className="org__link-btn" onClick={() => abrirNuevaTarea(col.nombre)}>+ Tarea</button>
            ))}
          </div>
        </div>
      ))}
      {bloquesSinAsignar.length > 0 && (
        <div className="org__cp-movil-tarjeta">
          <p className="org__cp-movil-tarjeta-nombre">Sin asignar</p>
          <div className="org__cp-movil-tarjeta-cuerpo">
            <div className="org__comp-plan-bloques">{bloquesSinAsignar.map(b => chipReasignable(b, ''))}</div>
          </div>
        </div>
      )}
    </div>
  )
}

// Rectángulos aproximados (en % del mapa `mapa-equipacion.jpg`, 1600×570 px) de cada subzona
// dibujada en el plano, para deducir la subzona sola al colocar/mover una burbuja (Ramiro,
// 11/11 05:01). Sacados a ojo del propio dibujo (los rótulos "SUBZONA #n" ya están en la
// imagen) — no son exactos pixel a pixel, por eso la ficha deja corregirla a mano si hace
// falta. Se comprueban en este orden; la primera que encaja gana.
const SUBZONA_RECTS = [
  { subzona: 1, x: [34.5, 66],   y: [4,  30] },
  { subzona: 2, x: [0,   35],    y: [4,  41] },
  { subzona: 4, x: [35,  65],    y: [43, 57] },
  { subzona: 3, x: [8,   34],    y: [43, 62] },
  { subzona: 5, x: [53,  66],    y: [56, 96] },
  { subzona: 6, x: [28,  53],    y: [77, 96] },
  { subzona: 7, x: [0,   28],    y: [60, 96] },
  { subzona: 8, x: [78,  100],   y: [24, 68] },
]
function subzonaDesdePosicion(xPct, yPct) {
  const r = SUBZONA_RECTS.find(z => xPct >= z.x[0] && xPct <= z.x[1] && yPct >= z.y[0] && yPct <= z.y[1])
  return r ? r.subzona : null
}

const CATEGORIA_LABEL = { masculina: 'Masculina', femenina: 'Femenina', infantil: 'Infantil' }
const ERROR_LABEL = {
  sin_categoria: 'Sin categoría',
  adulto_en_infantil: 'Adulto en Infantil',
  menor_fuera_de_infantil: 'Menor fuera de Infantil',
}

// Organización → Compe → Participantes (nota 23/11 06:57): único sitio donde se corrige la
// categoría de alguien después de elegida — en ningún otro sitio (ni Recepción, ni la
// clasificación, ni el propio usuario) se puede cambiar una vez puesta; lo hace cumplir
// progreso_compe_puede_corregir_categoria() en el backend, esto es solo la pantalla.
function CompeParticipantesView({ compId, blocks, nombre, terminada }) {
  const numeroDeBloque = compBlockId => (blocks || []).find(b => b.id === compBlockId)?.number ?? compBlockId
  const gradoDeBloque = compBlockId => (blocks || []).find(b => b.id === compBlockId)?.grade
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [buscar, setBuscar] = useState('')
  const [soloErrores, setSoloErrores] = useState(false)
  const [guardandoClave, setGuardandoClave] = useState(null)
  const showToast = useToast()
  // 5/12 (Ramiro, compe 7 ya apagada): quitar un resultado de una compe cerrada y corregir el
  // nombre de un participante rápido — solo socio, desde aquí.
  const esSocio = window.blokesSiteData?.userRole === 'socio'

  const reload = useCallback(() => {
    setLoading(true)
    return api('GET', `/compe/participantes?competitionId=${compId}`)
      .then(r => { setData(r.data); setError(null) })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [compId])
  useEffect(() => { reload() }, [reload])

  const cambiarCategoria = async (p, categoria) => {
    setGuardandoClave(p.clave)
    try {
      await api('POST', '/compe/categoria', { competitionId: compId, participanteTipo: p.tipo, participanteId: p.id, categoria })
      await reload()
    } catch (e) { showToast(e.message || 'No se ha podido cambiar la categoría.') } finally { setGuardandoClave(null) }
  }

  // 30/11 20:25 (URGENTE, bug del bloque 17 Bonus→Top): historial de cada resultado — quién,
  // cuándo, de qué a qué y desde dónde, al abrir a alguien. Se pide bajo demanda (nunca de
  // golpe para todos) y se guarda en caché por clave, para no volver a pedirlo si se cierra y
  // se vuelve a abrir la misma persona.
  const [historialAbierto, setHistorialAbierto] = useState(null)
  const [historialPorClave, setHistorialPorClave] = useState({})
  const [historialCargando, setHistorialCargando] = useState(null)
  // 5/12: resultados ACTUALES (no el historial de cambios) de la persona abierta — mismo
  // endpoint que ya usa Recepción (/compe/mis-resultados), profes/gestión/socio cumplen
  // blokes_can_supervise(). 9/12 (Ana, profe): visible para los tres roles ("Ver bloques"); solo
  // "Quitar" sigue reservado a un socio.
  const [resultadosPorClave, setResultadosPorClave] = useState({})
  const [quitandoBloque, setQuitandoBloque] = useState(null)
  const paramSujeto = p => p.tipo === 'rapido' ? `subjectParticipanteRapidoId=${p.id}` : p.tipo === 'placeholder' ? `subjectPlaceholderId=${p.id}` : `subjectUserId=${p.id}`
  const cargarResultadosDe = async p => {
    try {
      const r = await api('GET', `/compe/mis-resultados?competitionId=${compId}&${paramSujeto(p)}`)
      setResultadosPorClave(prev => ({ ...prev, [p.clave]: r.data || {} }))
    } catch (e) { showToast(e.message || 'No se han podido cargar sus resultados.') }
  }
  const toggleHistorial = async p => {
    if (historialAbierto === p.clave) { setHistorialAbierto(null); return }
    setHistorialAbierto(p.clave)
    cargarResultadosDe(p)
    if (historialPorClave[p.clave]) return
    setHistorialCargando(p.clave)
    try {
      const r = await api('GET', `/compe/participante-historial?competitionId=${compId}&participanteTipo=${p.tipo}&participanteId=${p.id}`)
      setHistorialPorClave(prev => ({ ...prev, [p.clave]: r.data || [] }))
    } catch (e) { showToast(e.message || 'No se ha podido cargar el historial.') } finally { setHistorialCargando(null) }
  }
  const ORIGEN_LABEL = { movil: 'móvil', tablet: 'tablet', recepcion: 'recepción', desconocido: '—' }
  const resultadoHistTexto = (v, esNuevo) => v === 'top' ? 'Top' : v === 'bonus' ? 'Bonus' : (esNuevo ? 'nada (quitado)' : 'nada')

  // 5/12 (Ramiro, URGENTE, compe 7 ya apagada): quitar el resultado de un bloque de esta persona
  // — /compe/resultado exige la compe activa, este camino es solo para Organización (socio) y
  // funciona esté la compe activa o no. Si el apagado ya le pasó ese top a ligas/zona personal
  // (solo pasa con cuentas 'user'), el backend lo deshace también, pero solo para esta persona.
  const quitarResultado = async (p, compBlockId) => {
    if (!window.confirm('¿Quitar este resultado? No se puede deshacer desde aquí (habría que volver a apuntarlo a mano).')) return
    setQuitandoBloque(`${p.clave}:${compBlockId}`)
    try {
      const r = await api('POST', '/compe/organizacion/quitar-resultado', {
        competitionId: compId, compBlockId, participanteTipo: p.tipo, participanteId: p.id,
      })
      const liga = r.data?.liga
      if (liga?.quitadoDeLigas) showToast('Quitado — también se ha quitado de ligas/zona personal (no le quedaba ningún otro bloke).')
      else if (liga?.tocoLigas && liga?.quedanOtrosCompletados > 0) showToast('Quitado de la compe. Ojo: le quedan otros blokes completados — su fila de ligas no se ha tocado, revísalo a mano si hace falta.')
      else showToast('Resultado quitado.')
      await Promise.all([reload(), cargarResultadosDe(p)])
    } catch (e) { showToast(e.message || 'No se ha podido quitar el resultado.') } finally { setQuitandoBloque(null) }
  }

  // 5/12 (Ramiro): corregir el nombre de un participante rápido ("hugo horn" → "Hugo Horn").
  const renombrarRapido = async p => {
    const actual = p.nombre
    const nuevo = window.prompt('Nuevo nombre para este participante sin cuenta:', actual)
    if (nuevo === null) return
    const limpio = nuevo.trim()
    if (!limpio || limpio === actual) return
    try {
      await api('POST', '/compe/participante-rapido/renombrar', { id: p.id, nombre: limpio })
      await reload()
    } catch (e) { showToast(e.message || 'No se ha podido corregir el nombre.') }
  }

  // 10/12 (Ramiro, compe 7 ya cerrada, caso Andrés Chazarra): apuntar un resultado de alguien que
  // no pudo venir, sin encender el modo compe para todos — solo socio. Busca persona (misma
  // búsqueda que Recepción), marca varios bloques a la vez con el mismo top/bonus (p. ej. "top en
  // 1,2,3,4,5,6,7,10") y envía uno a uno — más simple y más fácil de leer el resultado de cada
  // bloque que un único POST con una lista.
  const [apAbierto, setApAbierto] = useState(false)
  const [apQuery, setApQuery] = useState('')
  const [apBuscando, setApBuscando] = useState(false)
  const [apResultadosBusqueda, setApResultadosBusqueda] = useState(null)
  const [apPersona, setApPersona] = useState(null) // { tipo, id, nombre }
  const [apBloques, setApBloques] = useState(new Set())
  const [apResultado, setApResultado] = useState('top')
  const [apCategoria, setApCategoria] = useState('')
  const [apEnviando, setApEnviando] = useState(false)
  const [apResumen, setApResumen] = useState(null) // [{numero, ok, mensaje}]
  // 10/12 (Ramiro, caso Andrés García Seijas: completó bloques en su Colección normal, pero no
  // contó para la compe) — al elegir la persona, si tiene cuenta, se mira qué bloques de esta
  // compe completó y todavía no tiene apuntados, para no tener que adivinarlos a mano. Selector
  // "hoy / cualquier día" (Ramiro: "puede que completara los bloques otro día, no ayer") para
  // cubrir también el caso de hace más tiempo.
  const [apSugeridosHoy, setApSugeridosHoy] = useState(null)
  const [apRangoSugeridos, setApRangoSugeridos] = useState('hoy')

  useEffect(() => {
    if (!apPersona || apPersona.tipo !== 'user') { setApSugeridosHoy(null); return }
    let cancelado = false
    api('GET', `/compe/organizacion/completados-hoy-no-compe?competitionId=${compId}&participanteId=${apPersona.id}&rango=${apRangoSugeridos}`)
      .then(r => { if (!cancelado) setApSugeridosHoy(r.data || []) })
      .catch(() => { if (!cancelado) setApSugeridosHoy([]) })
    return () => { cancelado = true }
  }, [apPersona, compId, apRangoSugeridos]) // eslint-disable-line react-hooks/exhaustive-deps

  const apMarcarSugeridos = () => {
    if (!apSugeridosHoy || apSugeridosHoy.length === 0) return
    setApBloques(new Set(apSugeridosHoy.map(s => s.compBlockId)))
    setApResultado('top')
  }

  useEffect(() => {
    if (!apAbierto || apQuery.trim().length < 2) { setApResultadosBusqueda(null); return }
    const id = setTimeout(async () => {
      setApBuscando(true)
      try {
        const r = await api('GET', `/compe/buscar-participante?q=${encodeURIComponent(apQuery.trim())}&competitionId=${compId}`)
        setApResultadosBusqueda(r.data || [])
      } catch (e) { showToast(e.message || 'No se ha podido buscar.') } finally { setApBuscando(false) }
    }, 350)
    return () => clearTimeout(id)
  }, [apQuery, apAbierto, compId]) // eslint-disable-line react-hooks/exhaustive-deps

  const apToggleBloque = compBlockId => {
    setApBloques(prev => {
      const next = new Set(prev)
      if (next.has(compBlockId)) next.delete(compBlockId); else next.add(compBlockId)
      return next
    })
  }
  const apReset = () => {
    setApPersona(null); setApQuery(''); setApResultadosBusqueda(null); setApBloques(new Set())
    setApResultado('top'); setApCategoria(''); setApResumen(null); setApSugeridosHoy(null); setApRangoSugeridos('hoy')
  }
  const apEnviar = async () => {
    if (!apPersona || apBloques.size === 0) return
    setApEnviando(true); setApResumen(null)
    const bloquesOrdenados = [...apBloques].sort((a, b) => numeroDeBloque(a) - numeroDeBloque(b))
    const resumen = []
    for (const compBlockId of bloquesOrdenados) {
      try {
        const r = await api('POST', '/compe/organizacion/apuntar-resultado', {
          competitionId: compId, compBlockId, participanteTipo: apPersona.tipo, participanteId: apPersona.id,
          resultado: apResultado, ...(apCategoria ? { categoria: apCategoria } : {}),
        })
        resumen.push({ numero: numeroDeBloque(compBlockId), ok: true, mensaje: `${r.data.resultado === 'top' ? 'Top' : 'Bonus'} (${r.data.puntos} pts)` })
      } catch (e) {
        resumen.push({ numero: numeroDeBloque(compBlockId), ok: false, mensaje: e.message || 'Error' })
      }
    }
    setApResumen(resumen)
    setApEnviando(false)
    await reload()
  }

  // 30/11 (Ramiro: "borramos todos los participantes actuales, que eran de prueba") — vacía de
  // un tirón resultados/categorías/rápidos de ESTA compe. No toca el mapa/bloques/fotos. No se
  // puede deshacer — doble confirmación con el nº real de participantes antes de mandarlo.
  const [vaciando, setVaciando] = useState(false)
  // 9/12 (Ramiro): confirmación escribiendo el nombre de la compe en vez de un simple Sí/No — no
  // se puede deshacer. Si ya pasó a ligas, el backend lo rechaza (409): vaciar de golpe dejaría
  // huérfano lo que ya cuenta en Colección/ligas; para corregir a alguien en concreto está
  // "Quitar" en su fila (sí deshace ligas, persona a persona).
  const vaciarParticipantes = async () => {
    const n = data?.participantes?.length || 0
    const escrito = window.prompt(`Para borrar los ${n} participantes de "${nombre}" (resultados, categorías y pases rápidos; no se puede deshacer), escribe el nombre exacto de la compe:`)
    if (escrito === null) return
    if (escrito.trim() !== nombre) { showToast('El nombre no coincide — no se ha borrado nada.'); return }
    setVaciando(true)
    try {
      const r = await api('DELETE', `/equipacion/competitions/${compId}/participantes`)
      showToast(`Borrados: ${r.data.resultadosBorrados} resultados, ${r.data.categoriasBorradas} categorías, ${r.data.rapidosBorrados} pases rápidos.`)
      await reload()
    } catch (e) { showToast(e.message || 'No se han podido borrar los participantes.') } finally { setVaciando(false) }
  }

  if (loading && !data) return <p className="org__hint">Cargando participantes...</p>
  if (error && !data) return <p className="org__error">{error}</p>
  if (!data) return null

  const q = buscar.trim().toLowerCase()
  const filtrados = data.participantes.filter(p => {
    if (soloErrores && p.errores.length === 0) return false
    if (!q) return true
    return p.nombre.toLowerCase().includes(q) || (p.alias || '').toLowerCase().includes(q) || (p.telefono || '').includes(q)
  })
  const nombrePorClave = clave => data.participantes.find(p => p.clave === clave)?.nombre || clave

  return (
    <div className="org__section">
      <h4 className="org__section-title">Participantes</h4>
      <p className="org__hint">
        Buscador, filtro de posibles errores y corrección de categoría — una vez elegida, solo se
        corrige aquí (profes, gestión o un socio). Queda registrado quién la cambió y cuándo.
      </p>
      {/* 10/12 (Ramiro, compe 7 ya cerrada): apuntar el resultado de alguien que no pudo venir,
          sin encender el modo compe para todos — solo socio, funciona esté la compe activa o
          no (a diferencia de Apuntar normal, que exige el modo compe encendido). */}
      {esSocio && (
        <button
          type="button" className="org__btn" disabled={apEnviando}
          onClick={() => { if (apAbierto) apReset(); setApAbierto(v => !v) }} style={{ marginBottom: 10, marginRight: 8 }}
        >
          {apAbierto ? 'Cerrar «Apuntar resultado»' : '📝 Apuntar resultado (socio)'}
        </button>
      )}
      {apAbierto && (
        <div className="org__section" style={{ background: 'rgba(0,0,0,0.03)', padding: 12, borderRadius: 8, marginBottom: 10 }}>
          <p className="org__hint">
            Para alguien que no pudo venir — no hace falta encender el modo compe. Busca la
            persona, elige los bloques y si es top o bonus, y envía; cada bloque se apunta por
            separado (para poder repetir con otro top/bonus en otros bloques).
          </p>
          {!apPersona ? (
            <>
              <input
                type="text" className="org__part-buscador" placeholder="Buscar por nombre, alias o teléfono..."
                value={apQuery} onChange={e => setApQuery(e.target.value)} autoFocus
              />
              {apBuscando && <p className="org__hint">Buscando…</p>}
              {apResultadosBusqueda && apResultadosBusqueda.length === 0 && <p className="org__hint">Nadie coincide.</p>}
              {apResultadosBusqueda && apResultadosBusqueda.length > 0 && (
                <ul className="org__hint" style={{ margin: '6px 0 0', listStyle: 'none', padding: 0 }}>
                  {apResultadosBusqueda.map(r => (
                    <li key={`${r.tipo}:${r.id}`}>
                      <button type="button" className="org__btn org__btn--ghost" style={{ margin: '2px 0' }} onClick={() => setApPersona(r)}>
                        {r.nombre}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <p><strong>{apPersona.nombre}</strong> <button type="button" className="org__btn org__btn--ghost" style={{ padding: '2px 8px', fontSize: '0.75rem' }} onClick={apReset}>Cambiar</button></p>
              <p className="org__hint" style={{ margin: '4px 0' }}>
                Completados en:{' '}
                <label style={{ marginRight: 10 }}>
                  <input type="radio" name="apRangoSugeridos" checked={apRangoSugeridos === 'hoy'} onChange={() => setApRangoSugeridos('hoy')} /> Hoy
                </label>
                <label>
                  <input type="radio" name="apRangoSugeridos" checked={apRangoSugeridos === 'cualquier_dia'} onChange={() => setApRangoSugeridos('cualquier_dia')} /> Cualquier día
                </label>
              </p>
              {apSugeridosHoy === null && <p className="org__hint">Mirando qué completó en su Colección…</p>}
              {apSugeridosHoy && apSugeridosHoy.length > 0 && (
                <p className="org__hint" style={{ background: 'rgba(255,200,0,0.15)', padding: '6px 10px', borderRadius: 6 }}>
                  Completó en su Colección y todavía no cuenta para esta compe: bloque{apSugeridosHoy.length > 1 ? 's' : ''}{' '}
                  {apSugeridosHoy.map(s => `#${s.number}${apRangoSugeridos === 'cualquier_dia' ? ` (${s.fecha})` : ''}`).join(', ')}.{' '}
                  <button type="button" className="org__btn org__btn--ghost" style={{ padding: '2px 8px', fontSize: '0.75rem' }} onClick={apMarcarSugeridos}>
                    Marcar como Top
                  </button>
                </p>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
                {[...(blocks || [])].sort((a, b) => a.number - b.number).map(b => (
                  <label key={b.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid #ccc', borderRadius: 6, padding: '2px 8px' }}>
                    <input type="checkbox" checked={apBloques.has(b.id)} onChange={() => apToggleBloque(b.id)} />
                    #{b.number}
                  </label>
                ))}
              </div>
              <label className="org__add-row--check" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginRight: 16 }}>
                <input type="radio" name="apResultado" checked={apResultado === 'top'} onChange={() => setApResultado('top')} /> Top
              </label>
              <label className="org__add-row--check" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input type="radio" name="apResultado" checked={apResultado === 'bonus'} onChange={() => setApResultado('bonus')} /> Bonus
              </label>
              <div style={{ margin: '8px 0' }}>
                <label>
                  Categoría (solo si no es participante todavía — si ya tiene, se ignora):{' '}
                  <select value={apCategoria} onChange={e => setApCategoria(e.target.value)}>
                    <option value="">Automática si aplica (infantil por sub de Menores)</option>
                    <option value="masculina">Masculina</option>
                    <option value="femenina">Femenina</option>
                    <option value="infantil">Infantil</option>
                  </select>
                </label>
              </div>
              <button
                type="button" className="org__btn" disabled={apEnviando || apBloques.size === 0}
                onClick={apEnviar}
              >
                {apEnviando ? 'Enviando…' : `Apuntar ${apResultado === 'top' ? 'Top' : 'Bonus'} en ${apBloques.size} bloque(s)`}
              </button>
              {apResumen && (
                <ul className="org__hint" style={{ margin: '8px 0 0' }}>
                  {apResumen.map((r, i) => (
                    <li key={i} style={{ color: r.ok ? undefined : '#b00' }}>
                      Bloque {r.numero}: {r.ok ? `✓ ${r.mensaje}` : `✗ ${r.mensaje}`}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {data.participantes.length > 0 && !terminada && (
        <button
          type="button" className="org__btn org__btn--danger" disabled={vaciando}
          onClick={vaciarParticipantes} style={{ marginBottom: 10 }}
        >
          {vaciando ? 'Borrando…' : `🗑 Borrar los ${data.participantes.length} participantes (empezar de cero)`}
        </button>
      )}
      {/* 9/12 (Ramiro): con la compe terminada ya no es "borramos los de prueba antes de
          empezar" — se pliega y se reserva a un socio. */}
      {data.participantes.length > 0 && terminada && esSocio && (
        <details className="org__opciones-avanzadas" style={{ marginBottom: 10 }}>
          <summary>Opciones avanzadas (socio)</summary>
          <button
            type="button" className="org__btn org__btn--danger" disabled={vaciando}
            onClick={vaciarParticipantes} style={{ marginTop: 8 }}
          >
            {vaciando ? 'Borrando…' : `🗑 Borrar los ${data.participantes.length} participantes (empezar de cero)`}
          </button>
        </details>
      )}
      <div className="org__add-actions">
        <input
          type="text" className="org__part-buscador" placeholder="Buscar por nombre, alias o teléfono..."
          value={buscar} onChange={e => setBuscar(e.target.value)}
        />
        <label className="org__add-row--check" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={soloErrores} onChange={e => setSoloErrores(e.target.checked)} />
          <span>Solo posibles errores</span>
        </label>
      </div>
      <div className="org__cp-tabla-wrap">
        <table className="org__cp-tabla org__part-tabla">
          <thead>
            <tr>
              <th>Nombre</th><th>Teléfono</th><th>Categoría</th><th>Puntos</th><th>Bloques</th><th>Posible error</th><th>Detalle</th>
            </tr>
          </thead>
          <tbody>
            {filtrados.map(p => (
              <Fragment key={p.clave}>
                <tr>
                  <td className="org__cp-tabla-persona">
                    {p.nombre}{p.alias ? ` (${p.alias})` : ''}
                    {p.tipo === 'rapido' && esSocio && (
                      <button type="button" className="org__btn org__btn--ghost" style={{ marginLeft: 6, padding: '2px 8px', fontSize: '0.75rem' }} onClick={() => renombrarRapido(p)} title="Corregir nombre (sin cuenta)">✎</button>
                    )}
                  </td>
                  <td>{p.telefono || '—'}</td>
                  <td>
                    <select
                      value={p.categoria} disabled={guardandoClave === p.clave}
                      onChange={e => cambiarCategoria(p, e.target.value)}
                    >
                      <option value="">Sin categoría</option>
                      <option value="masculina">Masculina</option>
                      <option value="femenina">Femenina</option>
                      <option value="infantil">Infantil</option>
                    </select>
                  </td>
                  <td>{p.puntos}</td>
                  <td>{p.nBloques}</td>
                  <td>
                    {p.errores.map(e => <span key={e} className="org__part-error-badge">{ERROR_LABEL[e] || e}</span>)}
                  </td>
                  <td>
                    <button type="button" className="org__btn org__btn--ghost" onClick={() => toggleHistorial(p)}>
                      {historialAbierto === p.clave ? 'Ocultar' : 'Ver bloques'}
                    </button>
                  </td>
                </tr>
                {historialAbierto === p.clave && (
                  <tr>
                    <td colSpan={7}>
                      {/* 9/12 (Ana, profe): bloques apuntados, visible para profes/gestión/socio
                          — número y color, top/bonus, puntos, fuera de tiempo/forzado, quién lo
                          apuntó y cuándo (del historial de cambios, última fila de ese bloque).
                          "Quitar" (5/12, Ramiro) sigue solo para un socio: funcione la compe
                          activa o no, progreso_compe_organizacion_quitar_resultado no lo exige. */}
                      {resultadosPorClave[p.clave] && Object.keys(resultadosPorClave[p.clave]).length > 0 && (
                        <div style={{ marginBottom: 10 }}>
                          <p className="org__hint" style={{ margin: '0 0 4px' }}>Bloques apuntados:</p>
                          <ul className="org__hint" style={{ margin: 0 }}>
                            {Object.entries(resultadosPorClave[p.clave]).map(([compBlockId, r]) => {
                              const numero = numeroDeBloque(Number(compBlockId))
                              const grado = gradoDeBloque(Number(compBlockId))
                              const ultimoCambio = (historialPorClave[p.clave] || []).find(h => h.numero === numero)
                              return (
                                <li key={compBlockId}>
                                  {grado && (
                                    <span className="org__block-grade" style={{ background: GRADE_COLOR[grado] || '#ccc', color: textoSobreGrado(grado), marginRight: 4 }}>{grado}</span>
                                  )}
                                  Bloque {numero}: {r.top ? 'Top' : r.zona ? 'Bonus' : '—'} ({r.puntos} pts)
                                  {r.fueraDeVentana ? ' · fuera de tiempo' : ''}
                                  {r.forzado ? ' · forzado dentro de tiempo' : ''}
                                  {ultimoCambio && <> — {ultimoCambio.actorNombre || '—'}, desde {ORIGEN_LABEL[ultimoCambio.origen] || ultimoCambio.origen}, {ultimoCambio.cuando}</>}
                                  {esSocio && (
                                    <>
                                      {' '}
                                      <button
                                        type="button" className="org__btn org__btn--danger"
                                        style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                                        disabled={quitandoBloque === `${p.clave}:${compBlockId}`}
                                        onClick={() => quitarResultado(p, Number(compBlockId))}
                                      >
                                        {quitandoBloque === `${p.clave}:${compBlockId}` ? 'Quitando…' : 'Quitar'}
                                      </button>
                                    </>
                                  )}
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                      )}
                      {historialCargando === p.clave ? (
                        <p className="org__hint">Cargando historial...</p>
                      ) : (historialPorClave[p.clave] || []).length === 0 ? (
                        <p className="org__hint">Sin cambios registrados todavía (solo quedan los de desde que se añadió el historial, 30/11).</p>
                      ) : (
                        <ul className="org__hint" style={{ margin: 0 }}>
                          {historialPorClave[p.clave].map((h, i) => (
                            <li key={i}>
                              Bloque {h.numero}: {resultadoHistTexto(h.valorAnterior, false)} → <strong>{resultadoHistTexto(h.valorNuevo, true)}</strong>
                              {' '}— {h.actorNombre || '—'}, desde {ORIGEN_LABEL[h.origen] || h.origen}, {h.cuando}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {filtrados.length === 0 && (
              <tr><td colSpan={7}><p className="org__hint">Nadie coincide con el filtro.</p></td></tr>
            )}
          </tbody>
        </table>
      </div>
      {data.historialCambios.length > 0 && (
        <details className="org__part-historial">
          <summary>Últimas correcciones de categoría ({data.historialCambios.length})</summary>
          <ul className="org__hint">
            {data.historialCambios.map((h, i) => (
              <li key={i}>
                {nombrePorClave(`${h.participante_tipo}:${h.participante_id}`)}: {CATEGORIA_LABEL[h.categoria_anterior] || h.categoria_anterior || 'sin categoría'} → {CATEGORIA_LABEL[h.categoria_nueva] || h.categoria_nueva} — {h.changed_by_nombre || '—'}, {h.changed_at}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

// Arrastra una burbuja ya colocada para moverla, o toca un número sin
// colocar y luego el sitio del mapa — pensado para funcionar igual con
// ratón que con el dedo en la tablet.
function CompeMapEditor({ comp, config, workers, canManage, workerId, onBack }) {
  const wrapRef = useRef(null)
  const taskTypeById = useMemo(() => Object.fromEntries((config?.taskTypesTodos || config?.taskTypes || []).map(t => [t.id, t])), [config])
  const [blocks, setBlocks] = useState(comp.blocks)
  const showToast = useToast()
  const [selectedToPlace, setSelectedToPlace] = useState(null)
  const [editingBlockId, setEditingBlockId] = useState(null)
  const [holdsets, setHoldsets] = useState([])
  const [holdsetsError, setHoldsetsError] = useState(false)
  const dragIdRef = useRef(null)
  const dragStartRef = useRef(null)
  const [trayDrag, setTrayDrag] = useState(null)
  const trayPointerRef = useRef(null)
  const [modoActivo, setModoActivo] = useState(!!comp.modoActivo)
  const [cambiandoModo, setCambiandoModo] = useState(false)
  // 28/11 (Ramiro): filtro "qué presas uso, a qué zona van y con qué número" — útil para
  // encontrar rápido dónde está cada juego de presas sin recorrer el mapa bloque a bloque.
  const [filtroPresaId, setFiltroPresaId] = useState('')
  // 9/12 (Ramiro, botones peligrosos con la compe ya terminada): "terminada" = ya pasó
  // resultados a ligas (yaPasoALigas, back) o su fecha de fin ya quedó atrás — cualquiera de
  // las dos. Mientras no esté terminada, estos botones se quedan exactamente como estaban
  // (se usan a diario mientras se prepara/corre la compe).
  const esSocio = window.blokesSiteData?.userRole === 'socio'
  const terminada = !!comp.yaPasoALigas || (comp.compEndDate && comp.compEndDate < todayStr())

  useEffect(() => { setBlocks(comp.blocks) }, [comp])
  useEffect(() => { setModoActivo(!!comp.modoActivo) }, [comp.modoActivo])
  // Cowork 19/11: esto fallaba en silencio (catch vacío) y se quedaba sin presas que elegir, sin
  // ningún aviso — se veía igual que "no puedo seleccionar". Ahora avisa si falla.
  useEffect(() => {
    api('GET', '/equipacion/holdsets').then(r => setHoldsets(r.data || []))
      .catch(e => { setHoldsetsError(true); showToast(e.message || 'No se han podido cargar los juegos de presas.') })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Botón "+ nuevo juego de presas…" en la ficha del bloque — Ramiro 19/11: Álvaro necesita
  // poder dar de alta un color/forma de presa que todavía no esté en la lista, sin tener que
  // pedírselo a nadie. Reutiliza el POST /equipacion/holdsets que ya existía (antes sin UI).
  const crearHoldset = async nombre => {
    const res = await api('POST', '/equipacion/holdsets', { name: nombre })
    const nuevo = { id: res.id, name: nombre }
    setHoldsets(cur => [...cur, nuevo].sort((a, b) => a.name.localeCompare(b.name)))
    return nuevo.id
  }

  // Botón bien visible para encender/apagar el modo compe (Ramiro, 11/11 05:01: "tiene que
  // quedar claro para el socio") — antes había que llamar a la API a mano.
  const toggleModoCompe = async () => {
    const encender = !modoActivo
    // 9/12 (Ramiro): reabrir una compe que ya se cerró (pasó a ligas) es un caso distinto de
    // encenderla por primera vez — no se crea nada nuevo, se reabre la que ya corrió, y vuelve a
    // aceptar resultados como si no se hubiera cerrado.
    const confirmacion = encender && terminada
      ? `¿Volver a abrir "${comp.name}"? Ya estaba cerrada (sus resultados pasaron a ligas/colección).\n\nVolverá a abrir la compe y a aceptar resultados nuevos.`
      : encender
      ? `¿Encender el modo compe de "${comp.name}"?\n\nSe crea un bloke real (oculto) por cada uno de los ${blocks.length} bloques. A partir de ahí, lo que se apunte en /compe cuenta como resultado de la compe.`
      : `¿Apagar el modo compe de "${comp.name}"?\n\nLos bloques pasan a publicados de verdad en la Colección (con su foto, si la tenían) y todo lo apuntado durante la compe cuenta ya para la zona personal y las ligas de cada uno.`
    if (!window.confirm(confirmacion)) return
    setCambiandoModo(true)
    try {
      await api('POST', `/equipacion/competitions/${comp.id}/modo-compe`, { activo: encender })
      setModoActivo(encender)
      showToast(encender ? 'Modo compe encendido.' : 'Modo compe apagado — bloques publicados.')
    } catch (e) {
      showToast(e.message || 'No se ha podido cambiar el modo compe.')
    } finally {
      setCambiandoModo(false)
    }
  }

  // "Simulador" (20/11 06:30, punto 3) — solo socio, solo en una compe de prueba: apunta tops
  // falsos (el backend crea participantes de prueba la primera vez si hacen falta) para ver la
  // animación de la tele en /blokes/compe/directo?previewCompeId=X sin ir apuntando a mano.
  const [simulando, setSimulando] = useState(false)
  const simularTop = async () => {
    setSimulando(true)
    try {
      const res = await api('POST', '/compe/simular-top', { competitionId: comp.id })
      showToast(`Top simulado: participante de prueba, bloque ${res.data.bloque}.`)
    } catch (e) {
      showToast(e.message || 'No se ha podido simular.')
    } finally {
      setSimulando(false)
    }
  }
  const simularRafaga = async () => {
    setSimulando(true)
    try {
      for (let i = 0; i < 3; i++) await api('POST', '/compe/simular-top', { competitionId: comp.id })
      showToast('Ráfaga simulada: 3 tops.')
    } catch (e) {
      showToast(e.message || 'No se ha podido simular.')
    } finally {
      setSimulando(false)
    }
  }

  // Relleno de una vez: bloques ya colocados en el mapa de antes de este cambio, que se
  // quedaron sin subzona (Ramiro, 11/11 05:01: "los 6 bloques ya colocados sin subzona se
  // rellenan con esa misma lógica"). Solo toca los que de verdad están vacíos, nunca
  // sobreescribe una subzona ya puesta a mano.
  useEffect(() => {
    const sinSubzona = comp.blocks.filter(b => b.xPct != null && b.subzone == null)
    if (!sinSubzona.length) return
    sinSubzona.forEach(b => {
      const subzona = subzonaDesdePosicion(b.xPct, b.yPct)
      if (subzona == null) return
      setBlocks(cur => cur.map(x => x.id === b.id ? { ...x, subzone: subzona } : x))
      api('PUT', `/equipacion/comp-blocks/${b.id}`, { subzone: subzona }).catch(() => {})
    })
  }, [comp.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const clampPct = v => Math.max(2, Math.min(98, v))
  const posFromClient = (clientX, clientY) => {
    const rect = wrapRef.current.getBoundingClientRect()
    return {
      x: clampPct(((clientX - rect.left) / rect.width) * 100),
      y: clampPct(((clientY - rect.top) / rect.height) * 100),
    }
  }

  const startDrag = id => e => {
    e.preventDefault()
    dragIdRef.current = id
    dragStartRef.current = { x: e.clientX, y: e.clientY, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onWrapMove = e => {
    if (dragIdRef.current == null) return
    const st = dragStartRef.current
    if (st && !st.moved && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 6) st.moved = true
    const { x, y } = posFromClient(e.clientX, e.clientY)
    setBlocks(cur => cur.map(b => b.id === dragIdRef.current ? { ...b, xPct: x, yPct: y } : b))
  }
  // Un toque sin apenas movimiento (umbral de 6px, igual que la bandeja) abre la ficha del
  // bloque en vez de "guardar posición" — así un simple toque no hace falta distinguirlo de
  // un arrastre con un botón aparte (Ramiro, 1/11 17:20: "Álvaro no va a usar la API").
  const onWrapUp = async () => {
    const id = dragIdRef.current
    const moved = dragStartRef.current?.moved
    dragIdRef.current = null
    dragStartRef.current = null
    if (id == null) return
    if (!moved) { setEditingBlockId(id); return }
    const b = blocks.find(x => x.id === id)
    if (b) {
      // La subzona se recalcula sola al mover la burbuja — se puede corregir a mano después
      // en la ficha (Ramiro, 11/11 05:01).
      const subzona = subzonaDesdePosicion(b.xPct, b.yPct)
      setBlocks(cur => cur.map(x => x.id === id ? { ...x, subzone: subzona } : x))
      try { await api('PUT', `/equipacion/comp-blocks/${id}`, { xPct: b.xPct, yPct: b.yPct, subzone: subzona }) } catch { showToast('No se ha podido guardar la posición.') }
    }
  }
  const onWrapClick = async e => {
    if (dragIdRef.current != null || !selectedToPlace) return
    const { x, y } = posFromClient(e.clientX, e.clientY)
    const id = selectedToPlace
    const subzona = subzonaDesdePosicion(x, y)
    setBlocks(cur => cur.map(b => b.id === id ? { ...b, xPct: x, yPct: y, subzone: subzona } : b))
    setSelectedToPlace(null)
    try { await api('PUT', `/equipacion/comp-blocks/${id}`, { xPct: x, yPct: y, subzone: subzona }) }
    catch { showToast('No se ha podido colocar el bloque.'); setBlocks(cur => cur.map(b => b.id === id ? { ...b, xPct: null, yPct: null } : b)) }
  }
  // Arrastrar un número de la bandeja hasta el mapa (además de tocar y
  // tocar): mismo mecanismo de pointer que las burbujas ya colocadas, con un
  // umbral de movimiento para no romper el "toca y toca" con un simple tap.
  const onTrayPointerDown = id => e => {
    trayPointerRef.current = { id, startX: e.clientX, startY: e.clientY, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onTrayPointerMove = e => {
    const st = trayPointerRef.current
    if (!st) return
    if (!st.moved && Math.hypot(e.clientX - st.startX, e.clientY - st.startY) > 6) st.moved = true
    if (st.moved) setTrayDrag({ id: st.id, ...posFromClient(e.clientX, e.clientY) })
  }
  const onTrayPointerUp = async e => {
    const st = trayPointerRef.current
    trayPointerRef.current = null
    if (!st) return
    if (!st.moved) {
      setSelectedToPlace(cur => cur === st.id ? null : st.id)
      return
    }
    setTrayDrag(null)
    const rect = wrapRef.current.getBoundingClientRect()
    const within = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom
    if (!within) return
    const { x, y } = posFromClient(e.clientX, e.clientY)
    const subzona = subzonaDesdePosicion(x, y)
    setSelectedToPlace(null)
    setBlocks(cur => cur.map(b => b.id === st.id ? { ...b, xPct: x, yPct: y, subzone: subzona } : b))
    try { await api('PUT', `/equipacion/comp-blocks/${st.id}`, { xPct: x, yPct: y, subzone: subzona }) }
    catch { showToast('No se ha podido colocar el bloque.'); setBlocks(cur => cur.map(b => b.id === st.id ? { ...b, xPct: null, yPct: null } : b)) }
  }

  const unplace = async id => {
    const antes = blocks.find(b => b.id === id)
    setBlocks(cur => cur.map(b => b.id === id ? { ...b, xPct: null, yPct: null } : b))
    try { await api('PUT', `/equipacion/comp-blocks/${id}`, { unplace: true }) }
    catch { showToast('No se ha podido quitar el bloque.'); if (antes) setBlocks(cur => cur.map(b => b.id === id ? antes : b)) }
  }

  const unplaced = blocks.filter(b => b.xPct == null)
  const placed = blocks.filter(b => b.xPct != null)

  const holdsetsOrdenados = useMemo(
    () => [...holdsets].sort((a, b) => a.name.localeCompare(b.name)),
    [holdsets]
  )
  const filtroPresaIdNum = filtroPresaId === '' ? null : Number(filtroPresaId)
  const bloquesFiltrados = filtroPresaIdNum == null
    ? []
    : blocks
        .filter(b => (b.holdSetIds || []).includes(filtroPresaIdNum))
        .sort((a, b) => (a.subzone ?? 99) - (b.subzone ?? 99) || a.number - b.number)

  // 9/12 (Ramiro): confirmación escribiendo el nombre (no un simple Sí/No, para algo que no se
  // puede deshacer) y, si la compe ya pasó a ligas, aviso de qué se pierde (no lo bloquea del
  // todo: a veces hace falta limpiar una compe vieja a propósito). Lo que ya está en
  // Colección/ligas/zona personal de cada uno NO se deshace solo por borrar esto.
  const removeComp = async () => {
    const aviso = terminada
      ? `Esta compe ya pasó resultados a ligas/colección: al borrarla se pierde su clasificación final guardada y el slide de la tele. Lo que ya está en Colección/ligas/zona personal de cada uno NO se deshace.\n\n`
      : ''
    const escrito = window.prompt(`${aviso}Para borrar la competición "${comp.name}" (no se puede deshacer), escribe su nombre exacto:`)
    if (escrito === null) return
    if (escrito.trim() !== comp.name) { showToast('El nombre no coincide — no se ha borrado nada.'); return }
    try { await api('DELETE', `/equipacion/competitions/${comp.id}`); onBack() }
    catch { showToast('No se ha podido borrar la competición.') }
  }

  // "Vamos bien de tiempo, añadir el 17 y 18" (Ramiro, 11/11 05:01) — un bloque más cada vez
  // que se pulsa, nunca da por hecho que son 16. Se puede deshacer mientras el añadido todavía
  // no se haya colocado en el mapa.
  const [addingBlock, setAddingBlock] = useState(false)
  // Qué bloques se han añadido EN ESTA SESIÓN con "+ Añadir bloque" (cowork, 11/11 07:05: antes
  // "Deshacer" ofrecía quitar cualquier bloque sin colocar, incluido uno de los 16 originales,
  // en vez de solo el recién añadido). Solo estos se pueden deshacer, y solo mientras sigan sin
  // colocar.
  const [recienAnadidos, setRecienAnadidos] = useState([])
  const addBlock = async () => {
    setAddingBlock(true)
    try {
      const res = await api('POST', `/equipacion/competitions/${comp.id}/comp-blocks`, {})
      setBlocks(cur => [...cur, { id: res.id, number: res.number, xPct: null, yPct: null, subzone: null, grade: '', holdSetIds: [], volumes: '', equipador: '', tested: false, photoUrl: '', photoRutaUrl: '', videoUrl: '' }])
      setRecienAnadidos(cur => [...cur, res.id])
    } catch (e) {
      showToast(e.message || 'No se ha podido añadir el bloque.')
    } finally {
      setAddingBlock(false)
    }
  }
  const ultimoSinColocar = unplaced.find(b => recienAnadidos.includes(b.id)) || null
  const undoAddBlock = async () => {
    if (!ultimoSinColocar) return
    try {
      await api('DELETE', `/equipacion/comp-blocks/${ultimoSinColocar.id}`)
      setBlocks(cur => cur.filter(b => b.id !== ultimoSinColocar.id))
      setRecienAnadidos(cur => cur.filter(id => id !== ultimoSinColocar.id))
    } catch (e) {
      showToast(e.message || 'No se ha podido deshacer.')
    }
  }

  return (
    <div>
      <div className="org__semana-actions">
        <button className="org__link-btn" onClick={onBack}>← Volver a competiciones</button>
        {canManage && !terminada && <button className="org__link-btn" onClick={removeComp}>Borrar competición</button>}
      </div>
      <h3 className="org__section-title">{comp.name} — {comp.compDate}{comp.compEndDate && comp.compEndDate !== comp.compDate ? ` al ${comp.compEndDate}` : ''}</h3>
      <p className="org__hint">Las tareas de equipación para esta compe empiezan el {comp.tasksStartDate}.</p>

      {canManage && !terminada && (
        <div className={`org__modo-compe${modoActivo ? ' org__modo-compe--activo' : ''}`}>
          <div>
            <p className="org__modo-compe__estado">{modoActivo ? '🟢 Modo compe ENCENDIDO' : '⚪ Modo compe apagado'}</p>
            <p className="org__hint" style={{ margin: 0 }}>
              {modoActivo
                ? 'Los bloques están ocultos en la Colección, apuntando como compe. Al apagarlo se publican de verdad y lo apuntado cuenta para zona personal y ligas.'
                : `Al encenderlo se crea un bloke real (oculto) por cada uno de los ${blocks.length} bloques, y lo que se apunte en /compe cuenta como resultado de esta compe.`}
            </p>
          </div>
          {!comp.isTest && (
            <button className="org__btn" onClick={toggleModoCompe} disabled={cambiandoModo}>
              {cambiandoModo ? 'Cambiando...' : modoActivo ? 'Apagar modo compe' : 'Encender modo compe'}
            </button>
          )}
        </div>
      )}
      {/* 9/12 (Ramiro): con la compe terminada, estos botones ya no hacen falta a diario — se
          pliegan y se reservan a un socio, para que no se queden ahí tentando un clic de más
          (borrar competición, reabrir modo compe) en una compe que ya cerró. */}
      {terminada && esSocio && (
        <details className="org__opciones-avanzadas">
          <summary>Opciones avanzadas (socio)</summary>
          {!comp.isTest && (
            <div className={`org__modo-compe${modoActivo ? ' org__modo-compe--activo' : ''}`}>
              <div>
                <p className="org__modo-compe__estado">{modoActivo ? '🟢 Modo compe ENCENDIDO' : '⚪ Modo compe apagado (cerrada)'}</p>
                <p className="org__hint" style={{ margin: 0 }}>
                  {modoActivo
                    ? 'Los bloques están ocultos en la Colección, apuntando como compe. Al apagarlo se publican de verdad y lo apuntado cuenta para zona personal y ligas.'
                    : 'Ya cerró y sus resultados pasaron a ligas/colección. Volver a encenderla la reabre y vuelve a aceptar resultados.'}
                </p>
              </div>
              <button className="org__btn" onClick={toggleModoCompe} disabled={cambiandoModo}>
                {cambiandoModo ? 'Cambiando...' : modoActivo ? 'Apagar modo compe' : 'Encender modo compe'}
              </button>
            </div>
          )}
          <button className="org__link-btn org__link-btn--danger" onClick={removeComp} style={{ marginTop: 8 }}>Borrar competición</button>
        </details>
      )}
      {/* 20/11 06:30 (punto 3): una compe de prueba nunca se "enciende" de verdad (la verían
          los usuarios reales) — se ve siempre con ?previewCompeId=, y aquí tiene además el
          simulador para no tener que apuntar tops a mano uno a uno. Solo socio, nunca gestión
          ni profesor — a diferencia del resto de esta pantalla (canManage, jefe o socio). */}
      {comp.isTest && window.blokesSiteData?.userRole === 'socio' && (
        <div className="org__modo-compe">
          <div>
            <p className="org__modo-compe__estado">🧪 Compe de prueba</p>
            <p className="org__hint" style={{ margin: 0 }}>
              Nunca se activa por la vía normal — pruébala en la tele con el enlace de abajo. El simulador apunta
              tops falsos (crea participantes de prueba en las 3 categorías la primera vez, si hacen falta).
            </p>
          </div>
          <button className="org__btn" onClick={simularTop} disabled={simulando}>{simulando ? '…' : 'Simular top'}</button>
          <button className="org__btn org__btn--ghost" onClick={simularRafaga} disabled={simulando}>{simulando ? '…' : 'Ráfaga (3 tops)'}</button>
        </div>
      )}
      <a
        className="org__link-btn"
        href={comp.isTest ? `/blokes/compe/directo?previewCompeId=${comp.id}` : '/blokes/compe/directo'}
        target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginBottom: 16 }}
      >
        📺 Abrir en la tele{comp.isTest ? ' (vista previa de prueba)' : ''}
      </a>

      {unplaced.length > 0 && (
        <div className="org__comp-tray">
          <p className="org__hint">Arrastra un número al mapa, o toca el número y luego el sitio del mapa:</p>
          <div className="org__comp-tray-chips">
            {unplaced.map(b => (
              <button
                key={b.id}
                className={`org__comp-chip${selectedToPlace === b.id ? ' org__comp-chip--selected' : ''}`}
                onPointerDown={onTrayPointerDown(b.id)}
                onPointerMove={onTrayPointerMove}
                onPointerUp={onTrayPointerUp}
              >{b.number}</button>
            ))}
          </div>
        </div>
      )}

      {/* 28/11 (Ramiro): elige un tipo de presas y dice a qué zona (subzona) y con qué número
          va cada bloque que las lleva — resalta también las burbujas correspondientes en el
          mapa, y atenúa el resto para que se vean a simple vista. */}
      <div className="org__add-row org__comp-filtro-presas">
        <label>Filtrar por tipo de presas</label>
        <select value={filtroPresaId} onChange={e => setFiltroPresaId(e.target.value)}>
          <option value="">Todas</option>
          {holdsetsOrdenados.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
      </div>
      {filtroPresaIdNum != null && (
        <div className="org__comp-filtro-resultado">
          {bloquesFiltrados.length === 0 ? (
            <p className="org__hint">Ningún bloque lleva estas presas todavía.</p>
          ) : (
            <>
              <p className="org__hint">
                {bloquesFiltrados.length} bloque{bloquesFiltrados.length === 1 ? '' : 's'} con estas presas:
              </p>
              <div className="org__comp-tray-chips">
                {bloquesFiltrados.map(b => (
                  <span key={b.id} className="org__comp-filtro-chip">
                    {b.subzone != null ? `Zona #${b.subzone}` : 'sin colocar'} · bloque #{b.number}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <div
        className="org__comp-map-wrap"
        ref={wrapRef}
        onPointerMove={onWrapMove}
        onPointerUp={onWrapUp}
        onClick={onWrapClick}
      >
        <img src={mapaEquipacion} alt="Mapa del rocódromo" className="org__comp-map-img" draggable={false} />
        {placed.map(b => {
          // 23/11 17:15, punto 3: la burbuja es de 34px, no cabe texto — las presas que lleva
          // van en el tooltip (hover/toque largo), junto con las instrucciones de siempre.
          const presasBurbuja = (b.holdSetIds || []).map(id => holdsets.find(h => h.id === id)?.name).filter(Boolean)
          const tituloBase = b.tested ? 'Forerun hecho — toca para ver la ficha, arrastra para mover, doble clic para quitar del mapa' : 'Toca para ver la ficha, arrastra para mover, doble clic para quitar del mapa'
          const coincideFiltro = filtroPresaIdNum != null && (b.holdSetIds || []).includes(filtroPresaIdNum)
          const atenuadaPorFiltro = filtroPresaIdNum != null && !coincideFiltro
          return (
          <div
            key={b.id}
            className={`org__comp-bubble${b.tested ? ' org__comp-bubble--tested' : ''}${coincideFiltro ? ' org__comp-bubble--resaltada' : ''}${atenuadaPorFiltro ? ' org__comp-bubble--atenuada' : ''}`}
            style={{ left: `${b.xPct}%`, top: `${b.yPct}%`, borderColor: b.grade ? (GRADE_COLOR[b.grade] || '#fff') : undefined }}
            onPointerDown={startDrag(b.id)}
            onDoubleClick={() => unplace(b.id)}
            title={presasBurbuja.length ? `Presas: ${presasBurbuja.join(', ')} — ${tituloBase}` : tituloBase}
          >
            {b.number}
            {b.tested && <span className="org__comp-bubble__tested-mark" aria-hidden="true">✓</span>}
          </div>
          )
        })}
        {trayDrag && (
          <div className="org__comp-bubble org__comp-bubble--ghost" style={{ left: `${trayDrag.x}%`, top: `${trayDrag.y}%` }}>
            {blocks.find(b => b.id === trayDrag.id)?.number}
          </div>
        )}
      </div>
      <p className="org__hint">{placed.length} de {blocks.length} bloques colocados. Toca una burbuja para su ficha, doble clic para quitarla del mapa.</p>

      {canManage && (
        <div className="org__semana-actions" style={{ marginBottom: 20 }}>
          <button className="org__link-btn" onClick={addBlock} disabled={addingBlock}>
            {addingBlock ? 'Añadiendo...' : `Vamos bien de tiempo, añadir el ${blocks.length + 1}`}
          </button>
          {ultimoSinColocar && (
            <button className="org__link-btn" onClick={undoAddBlock}>Deshacer el bloque #{ultimoSinColocar.number}</button>
          )}
        </div>
      )}

      {editingBlockId != null && (
        <CompBlockFicha
          key={editingBlockId}
          block={blocks.find(b => b.id === editingBlockId)}
          config={config} holdsets={holdsets} holdsetsError={holdsetsError} workers={workers || []} blocks={blocks}
          workerId={workerId}
          maxUploadMb={comp.maxUploadMb}
          onCreateHoldset={crearHoldset}
          onClose={() => setEditingBlockId(null)}
          onSaved={patch => { setBlocks(cur => cur.map(b => b.id === editingBlockId ? { ...b, ...patch } : b)) }}
          onSwapped={(id1, numero1, id2, numero2) => {
            setBlocks(cur => cur.map(b => b.id === id1 ? { ...b, number: numero1 } : b.id === id2 ? { ...b, number: numero2 } : b))
          }}
        />
      )}

      <CompePlanView compId={comp.id} taskTypeById={taskTypeById} workers={workers || []} canManage={canManage} workerId={workerId} />
      <CompeParticipantesView compId={comp.id} blocks={comp.blocks} nombre={comp.name} terminada={terminada} />
    </div>
  )
}

// 23/11 17:45 (cowork: "el asistente solo propone en 7 de los 18 bloques, busca el nombre
// exacto"): normaliza un trozo de texto de presas para comparar sin tildes, mayúsculas,
// paréntesis ni plurales simples — "Azules BS (asas)" y "Azules BS" deben dar lo mismo que
// "Turquesa" y "Turquesas".
function singularizarPalabra(p) {
  if (p.length > 4 && /[^aeiou]es$/.test(p)) return p.slice(0, -2) // azules -> azul
  if (p.length > 3 && /[aeiou]s$/.test(p)) return p.slice(0, -1) // turquesas -> turquesa, rosas -> rosa
  return p
}
function normalizarPresa(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(singularizarPalabra)
    .join(' ')
}
// Compara por conjunto de palabras en vez de texto exacto, para que "Chorreras BS" encuentre
// "Chorreras azules BS" (subconjunto de palabras en cualquiera de los dos sentidos) — se marca
// como "¿es esta?" porque no es una coincidencia exacta.
function presaCoincideAproximada(segNorm, nombreNorm) {
  const segWords = segNorm.split(' ').filter(Boolean)
  const nombreWords = nombreNorm.split(' ').filter(Boolean)
  if (!segWords.length || !nombreWords.length) return false
  const nombreSet = new Set(nombreWords)
  const segSet = new Set(segWords)
  return segWords.every(w => nombreSet.has(w)) || nombreWords.every(w => segSet.has(w))
}

// 24/11 17:10, punto 3: historial de la ficha de un bloque — "DD/MM HH:MM" en local (el dato que
// manda el backend ya es la hora del sitio, nunca se reinterpreta como UTC con `new Date(...)`).
function fmtFechaHora(mysqlDatetime) {
  if (!mysqlDatetime) return ''
  const [datePart, timePart] = mysqlDatetime.split(' ')
  const [y, m, d] = (datePart || '').split('-')
  return `${d}/${m} ${(timePart || '').slice(0, 5)}`
}
// 25/11 (cowork: "los cambios de Álvaro salen como Sara"): `nombre` es quién estaba elegido en
// el selector "¿quién eres?" de ESE dispositivo, no necesariamente quien hizo el cambio de
// verdad — `usuarioSesion` (sesión real de WordPress) sí lo es. Se muestran los dos cuando no
// coinciden, para poder ver el caso de un selector mal puesto.
function etiquetaActor(h) {
  const nombre = h.nombre || 'alguien'
  return (h.usuarioSesion && h.usuarioSesion !== h.nombre) ? `${nombre} (sesión: ${h.usuarioSesion})` : nombre
}
function nombresPresasDeString(str, holdsets) {
  return (str ?? '').toString().split(',').map(s => s.trim()).filter(Boolean)
    .map(id => holdsets.find(h => h.id === Number(id))?.name || `#${id}`)
}
const CAMPO_LOG_LABEL = { subzone: 'Subzona', grade_color: 'Color', hold_set_ids: 'Presas', volumes: 'Volúmenes', equipador: 'Equipador', tested: 'Probado' }
function describeCambioFicha(campo, antes, despues, holdsets) {
  const fmt = v => {
    if (campo === 'hold_set_ids') { const n = nombresPresasDeString(v, holdsets); return n.length ? n.join(', ') : 'ninguna' }
    if (campo === 'subzone') return (v === null || v === '') ? 'sin asignar' : `#${v}`
    if (campo === 'tested') return (v === 1 || v === '1' || v === true) ? 'sí' : 'no'
    if (campo === 'volumes') return v ? `"${v}"` : '(vacío)'
    return (v === null || v === '') ? '(vacío)' : String(v)
  }
  return `${CAMPO_LOG_LABEL[campo] || campo}: ${fmt(antes)} → ${fmt(despues)}. `
}

// Ficha de un bloque de compe: subzona, color, presas, volúmenes, equipador, foto (subida
// desde el móvil) y probado sí/no — Álvaro la rellena tocando una burbuja del mapa (Ramiro,
// 1/11 17:20).
function CompBlockFicha({ block, config, holdsets, holdsetsError, workers, blocks, workerId, onCreateHoldset, onClose, onSaved, onSwapped, maxUploadMb }) {
  const showToast = useToast()
  const [fijado, setFijado] = useState(false)
  const [swapping, setSwapping] = useState(false)
  const [subzone, setSubzone] = useState(block.subzone ?? '')
  const [grade, setGrade] = useState(block.grade || '')
  const [holdSetIds, setHoldSetIds] = useState(block.holdSetIds || [])
  const [volumes, setVolumes] = useState(block.volumes || '')
  const [tested, setTested] = useState(!!block.tested)
  const [photoUrl, setPhotoUrl] = useState(block.photoUrl || '')
  // 29/11, punto 3: foto con la ruta marcada y vídeo del bloque — igual que photoUrl de arriba
  // (foto inicial/destacada), pero cada una con su propio estado de subida.
  const [photoRutaUrl, setPhotoRutaUrl] = useState(block.photoRutaUrl || '')
  const [videoUrl, setVideoUrl] = useState(block.videoUrl || '')
  const [uploadingRuta, setUploadingRuta] = useState(false)
  const [uploadingVideo, setUploadingVideo] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  // 24/11 17:10 (Álvaro perdió las presas que asignó el 23/11: "Cerrar" las tiraba sin avisar):
  // punto 1, cada chip de presas guarda al momento (solo holdSetIds), con su propio estado.
  const [presasEstado, setPresasEstado] = useState('idle') // idle | saving | saved | error
  const [presasErrorMsg, setPresasErrorMsg] = useState(null)
  const guardarPresasRef = useRef(0)
  // Punto 3: historial de cambios de este bloque (quién, cuándo, antes→después) y "Último
  // cambio" en la cabecera — así la próxima vez sí se puede ver y recuperar.
  const [historial, setHistorial] = useState([])
  const [verHistorial, setVerHistorial] = useState(false)
  useEffect(() => {
    api('GET', `/equipacion/comp-blocks/${block.id}/historial`)
      .then(res => setHistorial(res.data || []))
      .catch(() => {})
  }, [block.id])
  // Punto 2: si queda algún cambio de subzona/color/volúmenes/equipador/probado sin guardar al
  // cerrar, diálogo propio «Guardar / Descartar» — presas y foto ya se guardan solas, esos dos
  // nunca cuentan aquí como "sin guardar".
  const [confirmandoCierre, setConfirmandoCierre] = useState(false)
  const haySinGuardar = () =>
    (subzone === '' ? null : Number(subzone)) !== (block.subzone ?? null)
    || grade !== (block.grade || '')
    || volumes !== (block.volumes || '')
    || tested !== !!block.tested
    || equipador !== (block.equipador || '')
  const intentarCerrar = () => { haySinGuardar() ? setConfirmandoCierre(true) : onClose() }
  // Punto 4: si el guardado falla, mensaje dentro de la ficha (nunca window.alert) — y la ficha
  // no se cierra, para que no se vuelva a perder nada.
  const [saveError, setSaveError] = useState(null)
  // 23/11 17:15, punto 2: lista de presas en orden alfabético con buscador, en vez de los 58
  // chips siempre en el mismo orden sin forma de filtrar.
  const [buscarHoldset, setBuscarHoldset] = useState('')
  const holdsetsOrdenados = useMemo(
    () => [...holdsets].sort((a, b) => a.name.localeCompare(b.name)),
    [holdsets]
  )
  const holdsetsFiltrados = useMemo(() => {
    const q = buscarHoldset.trim().toLowerCase()
    return q ? holdsetsOrdenados.filter(h => h.name.toLowerCase().includes(q)) : holdsetsOrdenados
  }, [holdsetsOrdenados, buscarHoldset])
  // Punto 4: propuesta de presas sacada de "PRESAS: …" en Volúmenes (dato escrito a mano por
  // Álvaro antes de que existiera el selector), para corregir los bloques con presas mal
  // apuntadas sin tocar ni borrar ese texto — Álvaro confirma bloque a bloque, nunca se aplica
  // sola (solo rellena la selección sin guardar).
  // 23/11 17:45: solo encontraba 7 de 18 bloques porque comparaba el texto exacto. Ahora separa
  // también por «+»/«/», compara sin tildes/mayúsculas/plurales/paréntesis (coincidencia exacta
  // normalizada → se propone directo) y, si no hay exacta, por subconjunto de palabras
  // («Chorreras BS» ⊆ «Chorreras azules BS») → se marca como «¿es esta?», nunca se aplica sola.
  const presasSugeridas = useMemo(() => {
    const m = /PRESAS:\s*([^\n]+)/i.exec(block.volumes || '')
    if (!m) return null
    const segmentos = m[1].split(/[,+/]/).map(s => s.trim()).filter(Boolean)
    if (!segmentos.length) return null
    const confirmados = []
    const dudosos = []
    const sinMatch = []
    segmentos.forEach(seg => {
      const segNorm = normalizarPresa(seg)
      if (!segNorm) return
      const exacto = holdsets.find(h => normalizarPresa(h.name) === segNorm)
      if (exacto) { confirmados.push({ original: seg, id: exacto.id, nombre: exacto.name }); return }
      const aproximado = holdsets.find(h => presaCoincideAproximada(segNorm, normalizarPresa(h.name)))
      if (aproximado) { dudosos.push({ original: seg, id: aproximado.id, nombre: aproximado.name }); return }
      sinMatch.push(seg)
    })
    if (!confirmados.length && !dudosos.length && !sinMatch.length) return null
    return { confirmados, dudosos, sinMatch }
  }, [block.volumes, holdsets])
  const [dudososDescartados, setDudososDescartados] = useState(() => new Set())
  const confirmadosPendientes = (presasSugeridas?.confirmados || []).filter(c => !holdSetIds.includes(c.id))
  const dudososPendientes = (presasSugeridas?.dudosos || []).filter(d => !holdSetIds.includes(d.id) && !dudososDescartados.has(d.original))
  const [creandoDesdeSugerencia, setCreandoDesdeSugerencia] = useState(null)
  const crearYSeleccionarNombrado = async nombre => {
    setCreandoDesdeSugerencia(nombre)
    try {
      const id = await onCreateHoldset(nombre)
      if (!holdSetIds.includes(id)) await guardarPresas([...holdSetIds, id])
    } catch (e) {
      showToast(e.message || 'No se ha podido crear el juego de presas.')
    } finally {
      setCreandoDesdeSugerencia(null)
    }
  }
  // Ramiro 19/11: "añadir un botón para meter un color y forma de presa mediante descripción
  // que no esté aún añadida" — Álvaro da de alta el juego de presas nuevo sin pedírselo a nadie.
  const [nuevoHoldset, setNuevoHoldset] = useState(false)
  const [nombreHoldset, setNombreHoldset] = useState('')
  const [creandoHoldset, setCreandoHoldset] = useState(false)

  // Equipador: desplegable de personas de equipación (activas, fijas y eventuales), más
  // cualquier nombre "Otro…" que ya se haya usado en OTRO bloque de ESTA MISMA compe (vale
  // solo mientras algún bloque lo siga usando — no crea una persona de equipación de verdad),
  // y al final "Otro…" para escribir uno nuevo (Ramiro, 11/11 05:01).
  const nombresWorkers = (workers || []).filter(w => w.active).map(w => w.name)
  const nombresOtros = Array.from(new Set(
    (blocks || []).map(b => b.equipador).filter(n => n && n.trim() && !nombresWorkers.includes(n))
  ))
  const equipadorOpciones = [...nombresWorkers, ...nombresOtros]
  const [modoOtro, setModoOtro] = useState(!!block.equipador && !equipadorOpciones.includes(block.equipador))
  const [equipador, setEquipador] = useState(block.equipador || '')

  // Punto 1: cada chip guarda solo, en el momento — nunca espera al botón "Guardar" de abajo.
  const guardarPresas = async (newIds) => {
    setHoldSetIds(newIds)
    setPresasEstado('saving')
    setPresasErrorMsg(null)
    const token = ++guardarPresasRef.current
    try {
      const res = await api('PUT', `/equipacion/comp-blocks/${block.id}`, { holdSetIds: newIds, byWorkerId: workerId })
      if (token !== guardarPresasRef.current) return
      setPresasEstado('saved')
      onSaved({ holdSetIds: newIds })
      if (res?.lastChange) setHistorial(h => [res.lastChange, ...h].slice(0, 20))
    } catch (e) {
      if (token !== guardarPresasRef.current) return
      setPresasEstado('error')
      setPresasErrorMsg(e.message || 'No se ha podido guardar.')
    }
  }
  const toggleHoldSet = id => guardarPresas(holdSetIds.includes(id) ? holdSetIds.filter(x => x !== id) : [...holdSetIds, id])

  const crearYSeleccionarHoldset = async () => {
    const nombre = nombreHoldset.trim()
    if (!nombre) return
    setCreandoHoldset(true)
    try {
      const id = await onCreateHoldset(nombre)
      if (!holdSetIds.includes(id)) await guardarPresas([...holdSetIds, id])
      setNombreHoldset('')
      setNuevoHoldset(false)
    } catch (e) {
      showToast(e.message || 'No se ha podido crear el juego de presas.')
    } finally {
      setCreandoHoldset(false)
    }
  }

  // Punto 8 (Ramiro, 11/11 05:01): "Fijar bloque" — con la palanca activada el número se puede
  // clicar para intercambiarlo con otro bloque ya puesto (p. ej. resultó demasiado difícil para
  // su número). Solo cambia el número; burbuja, ficha y resultados ya apuntados siguen con el
  // bloque físico (su id), no con el número.
  // Cowork 12/11 10:20: el confirm() nativo bloquea el navegador — mismo arreglo que "Quitar
  // foto", un input en la propia ficha en vez de un prompt() del sistema.
  const [cambiandoNumero, setCambiandoNumero] = useState(false)
  const [numeroDestino, setNumeroDestino] = useState('')
  const intercambiarNumero = async () => {
    const n = Number(numeroDestino)
    if (!Number.isInteger(n) || n === block.number) { window.alert('Número no válido.'); return }
    setSwapping(true)
    try {
      const res = await api('POST', `/equipacion/comp-blocks/${block.id}/intercambiar-numero`, { otroNumero: n })
      onSwapped(res.data.bloqueId, res.data.nuevoNumero, res.data.otroBloqueId, res.data.otroNuevoNumero)
      onClose()
    } catch (e) { window.alert(e.message) } finally { setSwapping(false); setCambiandoNumero(false) }
  }

  // 29/11 (urgente, Ramiro): avisar ANTES de subir (sobre todo para el vídeo, que puede pesar
  // bastante más que una foto) en vez de esperar a que el servidor lo rechace — maxUploadMb
  // viene de verdad del servidor (wp_max_upload_size), no es un número inventado.
  const demasiadoGrande = file => {
    if (!maxUploadMb || !file) return false
    const fileMb = file.size / 1048576
    if (fileMb <= maxUploadMb) return false
    window.alert(`El fichero pesa ${fileMb.toFixed(1)} MB y el límite de este servidor es ${maxUploadMb} MB — comprímelo (sobre todo si es vídeo) o pide a cowork que suba el límite del servidor.`)
    return true
  }

  const uploadPhoto = async e => {
    const file = e.target.files?.[0]
    if (!file) return
    if (demasiadoGrande(file)) { e.target.value = ''; return }
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch(`${CLUB_URL}/wp-json/progreso/v1/equipacion/comp-blocks/${block.id}/photo`, {
        method: 'POST', credentials: 'include', headers: getAuthHeaders(), body: formData,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.message || `Error ${res.status}`)
      setPhotoUrl(json.photoUrl)
    } catch (err) {
      window.alert(err.message)
    } finally {
      setUploading(false)
    }
  }

  // Cowork 12/11 09:30: no había forma de quitar una foto desde la pantalla (solo con la API a
  // mano). Igual que subir, es inmediato — no espera al botón "Guardar" de abajo.
  // Cowork 12/11 10:20: el confirm() nativo bloquea el navegador — confirmación en la propia
  // pantalla en vez de un cuadro de diálogo del sistema.
  const [confirmandoQuitarFoto, setConfirmandoQuitarFoto] = useState(false)
  const removePhoto = async () => {
    setConfirmandoQuitarFoto(false)
    setUploading(true)
    try {
      await api('PUT', `/equipacion/comp-blocks/${block.id}`, { photoUrl: '' })
      setPhotoUrl('')
    } catch (e) { window.alert(e.message) } finally { setUploading(false) }
  }

  // 29/11, punto 3: foto con la ruta marcada y vídeo — misma mecánica que la foto inicial de
  // arriba (subir de inmediato, quitar de inmediato), parametrizada en vez de duplicarla dos
  // veces más.
  const [confirmandoQuitarRuta, setConfirmandoQuitarRuta] = useState(false)
  const [confirmandoQuitarVideo, setConfirmandoQuitarVideo] = useState(false)
  const uploadMedia = (ruta, setUrl, setSubiendo) => async e => {
    const file = e.target.files?.[0]
    if (!file) return
    if (demasiadoGrande(file)) { e.target.value = ''; return }
    setSubiendo(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch(`${CLUB_URL}/wp-json/progreso/v1/equipacion/comp-blocks/${block.id}/${ruta}`, {
        method: 'POST', credentials: 'include', headers: getAuthHeaders(), body: formData,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.message || `Error ${res.status}`)
      setUrl(json.photoRutaUrl ?? json.videoUrl ?? '')
    } catch (err) {
      window.alert(err.message)
    } finally {
      setSubiendo(false)
    }
  }
  const removeMedia = (campo, setUrl, setSubiendo, setConfirmando) => async () => {
    setConfirmando(false)
    setSubiendo(true)
    try {
      await api('PUT', `/equipacion/comp-blocks/${block.id}`, { [campo]: '' })
      setUrl('')
    } catch (e) { window.alert(e.message) } finally { setSubiendo(false) }
  }
  const uploadPhotoRuta = uploadMedia('photo-ruta', setPhotoRutaUrl, setUploadingRuta)
  const removePhotoRuta = removeMedia('photoRutaUrl', setPhotoRutaUrl, setUploadingRuta, setConfirmandoQuitarRuta)
  const uploadVideo = uploadMedia('video', setVideoUrl, setUploadingVideo)
  const removeVideo = removeMedia('videoUrl', setVideoUrl, setUploadingVideo, setConfirmandoQuitarVideo)

  const save = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      // 23/11 16:00 (bug real de Álvaro): mandar siempre `equipador` tumbaba el guardado
      // entero (presas incluidas) para cualquiera sin permiso de jefe/socio/gestión, aunque
      // no lo hubiera tocado — ahora solo se manda si de verdad ha cambiado.
      const payload = { subzone: subzone === '' ? null : Number(subzone), grade, holdSetIds, volumes, tested, byWorkerId: workerId }
      if (equipador !== (block.equipador || '')) payload.equipador = equipador
      const res = await api('PUT', `/equipacion/comp-blocks/${block.id}`, payload)
      onSaved({ subzone: subzone === '' ? null : Number(subzone), grade, holdSetIds, volumes, equipador, tested, photoUrl, photoRutaUrl, videoUrl })
      if (res?.lastChange) setHistorial(h => [res.lastChange, ...h].slice(0, 20))
      setConfirmandoCierre(false)
      onClose()
    } catch (e) {
      setSaveError(e.message || 'No se ha podido guardar.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="org__add-form">
      <div className="org__semana-actions">
        <p className="org__comp-block-title">
          Bloque{' '}
          {fijado ? (
            cambiandoNumero ? (
              <span className="org__comp-block-numero--cambiando">
                #{block.number} →{' '}
                <input
                  type="number" value={numeroDestino} autoFocus
                  onChange={e => setNumeroDestino(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') intercambiarNumero() }}
                />
                <button type="button" className="org__link-btn" onClick={intercambiarNumero} disabled={swapping}>Intercambiar</button>
                <button type="button" className="org__link-btn" onClick={() => setCambiandoNumero(false)} disabled={swapping}>Cancelar</button>
              </span>
            ) : (
              <button type="button" className="org__comp-block-numero--fijado" onClick={() => { setNumeroDestino(''); setCambiandoNumero(true) }} disabled={swapping}>
                #{block.number}
              </button>
            )
          ) : (
            <strong>#{block.number}</strong>
          )}
        </p>
        <button className="org__link-btn" onClick={intentarCerrar}>Cerrar</button>
      </div>
      {historial.length > 0 && (
        <p className="org__hint org__comp-block-ultimo-cambio">
          Último cambio: {etiquetaActor(historial[0])}, {fmtFechaHora(historial[0].fecha)}
          {' · '}
          <button type="button" className="org__link-btn" onClick={() => setVerHistorial(v => !v)}>
            {verHistorial ? 'ocultar historial' : 'ver historial'}
          </button>
        </p>
      )}
      {verHistorial && (
        <ul className="org__comp-block-historial">
          {historial.map((h, i) => (
            <li key={i}>
              <strong>{etiquetaActor(h)}</strong>, {fmtFechaHora(h.fecha)}:{' '}
              {Object.entries(h.cambios || {}).map(([campo, { antes, despues }]) => (
                <span key={campo} className="org__comp-block-historial-cambio">
                  {describeCambioFicha(campo, antes, despues, holdsets)}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
      {confirmandoCierre && (
        <div className="org__comp-block-sin-guardar">
          <p>Tienes cambios sin guardar (subzona, color, volúmenes, equipador o probado).</p>
          <button type="button" className="org__btn" onClick={save} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</button>
          <button type="button" className="org__btn org__btn--ghost" onClick={onClose}>Descartar</button>
          <button type="button" className="org__link-btn" onClick={() => setConfirmandoCierre(false)}>Seguir editando</button>
        </div>
      )}
      <label className="org__add-row org__add-row--check org__comp-block-fijar">
        <input type="checkbox" checked={fijado} onChange={e => setFijado(e.target.checked)} />
        <span>Fijar bloque — este bloque ya está empezado, puedes cambiar la dificultad (número) para intercambiarla con otro bloque</span>
      </label>
      <div className="org__add-row">
        <label>Subzona</label>
        <select value={subzone} onChange={e => setSubzone(e.target.value)}>
          <option value="">Sin asignar</option>
          {config.subzones.map(s => <option key={s} value={s}>#{s}</option>)}
        </select>
      </div>
      <div className="org__add-row">
        <label>Color</label>
        <select value={grade} onChange={e => setGrade(e.target.value)}>
          <option value="">Sin asignar</option>
          {config.grades.map(g => <option key={g.color} value={g.color}>{g.color} ({g.range})</option>)}
        </select>
      </div>
      <div className="org__add-row org__add-row--holdsets">
        <label>
          Juego(s) de presas{' '}
          {presasEstado === 'saving' && <span className="org__hint">Guardando…</span>}
          {presasEstado === 'saved' && <span className="org__holdset-guardado">✓ Guardado</span>}
          {presasEstado === 'error' && <span className="org__error">⚠ {presasErrorMsg}</span>}
        </label>
        {presasSugeridas && (confirmadosPendientes.length > 0 || dudososPendientes.length > 0 || presasSugeridas.sinMatch.length > 0) && (
          <div className="org__holdset-sugerencia">
            <p style={{ margin: '0 0 4px' }}>Según «Volúmenes» («PRESAS: …»):</p>
            {confirmadosPendientes.length > 0 && (
              <p style={{ margin: '0 0 4px' }}>
                Debería llevar <strong>{confirmadosPendientes.map(c => c.nombre).join(', ')}</strong>.{' '}
                <button type="button" className="org__link-btn" onClick={() => guardarPresas([...new Set([...holdSetIds, ...confirmadosPendientes.map(c => c.id)])])}>Usar esta selección</button>
              </p>
            )}
            {dudososPendientes.map(d => (
              <p key={d.original} style={{ margin: '0 0 4px' }}>
                «{d.original}» → ¿es esta? <strong>{d.nombre}</strong>{' '}
                <button type="button" className="org__link-btn" onClick={() => guardarPresas(holdSetIds.includes(d.id) ? holdSetIds : [...holdSetIds, d.id])}>Sí, usar</button>{' '}
                <button type="button" className="org__link-btn" onClick={() => setDudososDescartados(s => new Set([...s, d.original]))}>No</button>
              </p>
            ))}
            {presasSugeridas.sinMatch.map(nombre => (
              <p key={nombre} style={{ margin: '0 0 4px' }}>
                No encontrado en la lista: «{nombre}».{' '}
                <button type="button" className="org__link-btn" onClick={() => crearYSeleccionarNombrado(nombre)} disabled={creandoDesdeSugerencia === nombre}>
                  {creandoDesdeSugerencia === nombre ? 'Creando…' : `Crear "${nombre}" y seleccionarlo`}
                </button>
              </p>
            ))}
          </div>
        )}
        {holdSetIds.length > 0 && (
          <p className="org__holdset-lleva">
            Lleva:{' '}
            {holdSetIds.map(id => {
              const nombre = holdsets.find(h => h.id === id)?.name || `#${id}`
              return (
                <span key={id} className="org__holdset-lleva-item">
                  {nombre}
                  <button type="button" onClick={() => toggleHoldSet(id)} aria-label={`Quitar ${nombre}`}>✕</button>
                </span>
              )
            })}
          </p>
        )}
        <input
          type="text" className="org__holdset-buscador" value={buscarHoldset}
          onChange={e => setBuscarHoldset(e.target.value)}
          placeholder="Buscar juego de presas…"
        />
        <div className="org__holdset-chips org__ficha-holdsets">
          {holdsetsFiltrados.map(h => (
            <button
              key={h.id} type="button"
              className={`org__holdset-chip${holdSetIds.includes(h.id) ? ' org__holdset-chip--on' : ''}`}
              aria-pressed={holdSetIds.includes(h.id)}
              onClick={() => toggleHoldSet(h.id)}
            >{h.name}</button>
          ))}
          {holdsetsFiltrados.length === 0 && <span className="org__hint">Ningún juego de presas coincide con «{buscarHoldset}».</span>}
          {holdsetsError && <span className="org__hint">No se ha podido cargar ningún juego de presas — recarga la página.</span>}
        </div>
        {nuevoHoldset ? (
          <div className="org__add-row--holdsets">
            <input
              type="text" value={nombreHoldset} autoFocus
              onChange={e => setNombreHoldset(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') crearYSeleccionarHoldset() }}
              placeholder="Color y forma, p. ej. «Moradas BS» o «Volúmenes turquesa/negro»"
            />
            <button type="button" className="org__link-btn" onClick={crearYSeleccionarHoldset} disabled={creandoHoldset || !nombreHoldset.trim()}>
              {creandoHoldset ? 'Añadiendo...' : 'Añadir y seleccionar'}
            </button>
            <button type="button" className="org__link-btn" onClick={() => { setNuevoHoldset(false); setNombreHoldset('') }} disabled={creandoHoldset}>Cancelar</button>
          </div>
        ) : (
          <button type="button" className="org__link-btn" onClick={() => setNuevoHoldset(true)}>+ Nuevo color/forma de presa…</button>
        )}
      </div>
      <div className="org__add-row">
        <label>Volúmenes</label>
        <textarea value={volumes} onChange={e => setVolumes(e.target.value)} placeholder="Tipo, tamaño o nombre de los volúmenes de este bloque" />
      </div>
      <div className="org__add-row">
        <label>Equipador</label>
        {modoOtro ? (
          <div className="org__add-row--holdsets">
            <input type="text" value={equipador} onChange={e => setEquipador(e.target.value)} placeholder="Nombre" autoFocus />
            {equipadorOpciones.length > 0 && (
              <button type="button" className="org__link-btn" onClick={() => { setModoOtro(false); setEquipador(equipadorOpciones[0] || '') }}>← elegir de la lista</button>
            )}
          </div>
        ) : (
          <select
            value={equipador}
            onChange={e => { if (e.target.value === '__otro__') { setModoOtro(true); setEquipador('') } else setEquipador(e.target.value) }}
          >
            <option value="">Sin asignar</option>
            {equipadorOpciones.map(n => <option key={n} value={n}>{n}</option>)}
            <option value="__otro__">Otro…</option>
          </select>
        )}
      </div>
      <div className="org__add-row">
        <label>Foto inicial</label>
        <span className="org__hint">Esta es la que se verá primero cuando el bloke se publique, al apagar la compe.</span>
        {photoUrl && (
          <>
            <img src={photoUrl} alt={`Bloque #${block.number}`} className="org__comp-block-photo" />
            {confirmandoQuitarFoto ? (
              <span className="org__hint">
                ¿Seguro? Se borra también de Medios.{' '}
                <button type="button" className="org__link-btn org__link-btn--danger" onClick={removePhoto} disabled={uploading || saving}>Sí, quitar</button>
                {' '}
                <button type="button" className="org__link-btn" onClick={() => setConfirmandoQuitarFoto(false)} disabled={uploading || saving}>Cancelar</button>
              </span>
            ) : (
              <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => setConfirmandoQuitarFoto(true)} disabled={uploading || saving}>✕ Quitar foto</button>
            )}
          </>
        )}
        <input type="file" accept="image/*" onChange={uploadPhoto} disabled={uploading || saving} />
        {uploading && <span className="org__hint">Subiendo...</span>}
      </div>
      {/* 29/11, punto 3: foto con la ruta marcada y vídeo — el público solo ve el número
          mientras dura la compe; al apagarla, las dos se añaden a la galería del bloke (la
          inicial de arriba sigue siendo la foto principal). */}
      <div className="org__add-row">
        <label>Foto con la ruta marcada</label>
        {photoRutaUrl && (
          <>
            <img src={photoRutaUrl} alt={`Bloque #${block.number} — ruta`} className="org__comp-block-photo" />
            {confirmandoQuitarRuta ? (
              <span className="org__hint">
                ¿Seguro? Se borra también de Medios.{' '}
                <button type="button" className="org__link-btn org__link-btn--danger" onClick={removePhotoRuta} disabled={uploadingRuta || saving}>Sí, quitar</button>
                {' '}
                <button type="button" className="org__link-btn" onClick={() => setConfirmandoQuitarRuta(false)} disabled={uploadingRuta || saving}>Cancelar</button>
              </span>
            ) : (
              <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => setConfirmandoQuitarRuta(true)} disabled={uploadingRuta || saving}>✕ Quitar foto</button>
            )}
          </>
        )}
        <input type="file" accept="image/*" onChange={uploadPhotoRuta} disabled={uploadingRuta || saving} />
        {uploadingRuta && <span className="org__hint">Subiendo...</span>}
      </div>
      <div className="org__add-row">
        <label>Vídeo</label>
        {maxUploadMb && <span className="org__hint">Máx. {maxUploadMb} MB (límite de este servidor)</span>}
        {videoUrl && (
          <>
            <video src={videoUrl} controls className="org__comp-block-photo" />
            {confirmandoQuitarVideo ? (
              <span className="org__hint">
                ¿Seguro? Se borra también de Medios.{' '}
                <button type="button" className="org__link-btn org__link-btn--danger" onClick={removeVideo} disabled={uploadingVideo || saving}>Sí, quitar</button>
                {' '}
                <button type="button" className="org__link-btn" onClick={() => setConfirmandoQuitarVideo(false)} disabled={uploadingVideo || saving}>Cancelar</button>
              </span>
            ) : (
              <button type="button" className="org__link-btn org__link-btn--danger" onClick={() => setConfirmandoQuitarVideo(true)} disabled={uploadingVideo || saving}>✕ Quitar vídeo</button>
            )}
          </>
        )}
        <input type="file" accept="video/*" onChange={uploadVideo} disabled={uploadingVideo || saving} />
        {uploadingVideo && <span className="org__hint">Subiendo...</span>}
      </div>
      <label className="org__add-row org__add-row--check">
        <input type="checkbox" checked={tested} onChange={e => setTested(e.target.checked)} />
        <span>Probado (forerunning)</span>
      </label>
      {saveError && <p className="org__error">⚠ {saveError}</p>}
      <div className="org__add-actions">
        {/* 🐞 Cowork 12/11 09:40: subir una foto y pulsar "Guardar" antes de que terminase la
            subida dejaba el bloque sin foto y un adjunto huérfano. "Guardar" nunca manda
            photoUrl (solo "Quitar foto" lo hace), pero sin esto el usuario podía cerrar la
            ficha a medio subir — ahora no se puede pulsar ninguno de los dos mientras el otro
            está en marcha. */}
        <button className="org__btn org__btn--ghost" onClick={intentarCerrar} disabled={saving || uploading}>Cancelar</button>
        <button className="org__btn" onClick={save} disabled={saving || uploading}>{saving ? 'Guardando...' : (uploading ? 'Subiendo foto...' : 'Guardar')}</button>
      </div>
    </div>
  )
}
