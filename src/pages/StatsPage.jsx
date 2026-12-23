import { useState, useMemo, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import { useWordPressPosts, getAdminHeaders } from '../hooks/useWordPressPosts'
import { fetchWithNonceRetry } from '../utils/wpNonce'
import AdminLogin from '../admin/AdminLogin'
import EventCard from '../components/EventCard'
import './StatsPage.css'

// Session storage key for simple password auth
const SESSION_KEY = 'blokes_auth'
const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'
const CLUB_URL = import.meta.env.VITE_CLUB_WORDPRESS_URL || 'https://rocomadrid.com/club'

// 19/12 ("Equipación por semanas"): las 7 claves de progreso_equip_grades()/blocks.grade_color —
// INTRO y BLANCO(trave) dependen solo del tipo, el resto es un bloke normal (ver
// progreso_equip_color_key_desde_bloke() en el backend, misma correspondencia aquí).
const EQS_COLOR_KEYS = ['INTRO', 'VERDE', 'AZUL', 'AMARILLO', 'ROJO', 'NEGRO', 'BLANCO']
const EQS_COLOR_LABEL = { INTRO: 'Intro', VERDE: 'Verde', AZUL: 'Azul', AMARILLO: 'Amarillo', ROJO: 'Rojo', NEGRO: 'Negro', BLANCO: 'Blanco' }
const EQS_COLOR_HEX = { INTRO: '#8b5cf6', VERDE: '#10b981', AZUL: '#3b82f6', AMARILLO: '#eab308', ROJO: '#ef4444', NEGRO: '#6b7280', BLANCO: '#e5e7eb' }
const EQS_COLOR_TIPO = { INTRO: 'intro', BLANCO: 'trave', VERDE: 'bloke', AZUL: 'bloke', AMARILLO: 'bloke', ROJO: 'bloke', NEGRO: 'bloke' }
const EQS_TIPOS = ['bloke', 'intro', 'trave']
const EQS_TIPO_LABEL = { bloke: 'Bloke', intro: 'Intro', trave: 'Trave' }
// 20/12 (Ramiro, rango de "Equipación por semanas"): 4 opciones con nombre en vez de un número de
// semanas suelto; "Semana en curso" (por defecto) son 2 columnas, la actual y la anterior.
const EQS_RANGO_OPCIONES = [
  { key: 'semana', label: 'Semana en curso', semanas: 2 },
  { key: 'mes', label: '1 mes', semanas: 4 },
  { key: 'trimestre', label: '3 meses', semanas: 13 },
  { key: 'anio', label: '1 año', semanas: 52 },
]
// Los 5 colores de bloke normal con objetivo mensual (Normas → Escala de dificultad); INTRO y
// BLANCO no entran (BLANCO es solo de compes) — ver progreso_equip_objetivo_mes_colores().
const EQS_COLORES_OBJETIVO = ['AZUL', 'AMARILLO', 'VERDE', 'ROJO', 'NEGRO']
// Orden de filas pedido para "Objetivos cumplidos": estas 4 primero (en este orden), luego el
// resto alfabético.
const EQS_ORDEN_PRIORITARIO = ['alvaro', 'ana', 'sara', 'edu']
const eqsClaveNombre = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
function eqsOrdenPersonas(a, b) {
  const ia = EQS_ORDEN_PRIORITARIO.indexOf(eqsClaveNombre(a.nombre))
  const ib = EQS_ORDEN_PRIORITARIO.indexOf(eqsClaveNombre(b.nombre))
  if (ia !== -1 || ib !== -1) {
    if (ia === -1) return 1
    if (ib === -1) return -1
    return ia - ib
  }
  return a.nombre.localeCompare(b.nombre, 'es')
}

function eqsAuthHeaders() {
  const nonce = window.blokesSiteData?.clubNonce || window.blokesSiteData?.nonce || ''
  return nonce ? { 'X-WP-Nonce': nonce } : {}
}
async function eqsApi(path) {
  const res = await fetchWithNonceRetry(() => fetch(`${CLUB_URL}/wp-json/progreso/v1${path}`, {
    credentials: 'include', headers: eqsAuthHeaders(),
  }))
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.message || `Error ${res.status}`)
  return json
}
// 20/12 (bug reportado: "Semana en curso" salía con 3 columnas en vez de 2): formatea en fecha
// LOCAL (no toISOString, que pasa a UTC y en Madrid en invierno/verano adelanta o atrasa el
// día si la hora local está cerca de la medianoche — con `desde` siempre a las 00:00 locales
// pasaba siempre, empujando `desde` un día hacia atrás y, al caer en domingo, el "lunes de esa
// semana" del backend lo movía una semana entera más atrás).
function eqsFechaLocal(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
// Lunes (ISO) de la semana que contiene `d`.
function eqsLunesDe(d) {
  const date = new Date(d)
  const dow = date.getDay() || 7 // 1=lunes..7=domingo
  if (dow > 1) date.setDate(date.getDate() - (dow - 1))
  return eqsFechaLocal(date)
}
function eqsSumarDias(fecha, dias) {
  const d = new Date(fecha + 'T00:00:00')
  d.setDate(d.getDate() + dias)
  return eqsFechaLocal(d)
}
function eqsEtiquetaSemana(weekStart) {
  const d = new Date(weekStart + 'T00:00:00')
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' })
}

const EQZ_COLOR_ORDEN = ['VERDE', 'AZUL', 'AMARILLO', 'ROJO', 'NEGRO', 'BLANCO']
const eqzFecha = iso => iso ? iso.split('-').reverse().join('/') : null
// 20/12 (bug reportado "Última vez: nunca"): de dónde sale la fecha cuando la semana real no
// tiene zona_id guardado — ver progreso_equip_ultima_vez_zona() en el backend.
const EQZ_FUENTE_LABEL = { rotacion: '(estimado por rotación)', bloke: '(estimado por el último bloke)' }

// "Estado de las zonas" (Estadísticas, 20/12): cómo está cada zona de la rotación AHORA MISMO en
// la pared frente al objetivo de Normas, y quién tiene que poner qué esta semana — ver el
// encargo completo de Ramiro del 20/12. Autocontenida como EquipacionPorSemanasSection, pero
// abierta por defecto (es lo primero que se quiere ver al entrar) y sin filtros: pide sus datos
// ya resueltos a GET /equipacion/stats/zonas.
function ZonaCard({ zona, semanaActual, onAbrir }) {
  const subzonasConFalta = zona.subzonas.filter(s => s.puestos < s.bloquesObjetivo)
  return (
    <div className="eqz-card" style={{ '--eqz-color': zona.color || '#999' }}>
      <button type="button" className="eqz-card__head" onClick={onAbrir}>
        <span className="eqz-card__swatch" />
        <h3 className="eqz-card__nombre">{zona.nombre}</h3>
        {zona.esZonaActual && <span className="eqz-card__ahora">Esta semana</span>}
      </button>

      <div className="eqz-card__total">
        <span className={zona.totalPuestos < zona.totalObjetivo ? 'eqz-warn' : ''}>
          {zona.totalPuestos}/{zona.totalObjetivo} blokes
        </span>
        <span className="eqz-card__subzonas">
          {zona.subzonas.map(s => (
            <span key={s.subzone} className={s.puestos < s.bloquesObjetivo ? 'eqz-chip eqz-chip--falta' : 'eqz-chip'}>
              {s.nombre} · {s.puestos}/{s.bloquesObjetivo}
            </span>
          ))}
        </span>
      </div>

      <div className="eqz-card__colores">
        {EQZ_COLOR_ORDEN.filter(ck => zona.porColor[ck] || zona.objetivoColorZona?.[ck]).map(ck => {
          const objetivo = zona.objetivoColorZona?.[ck]
          const falta = zona.coloresFaltan?.includes(ck)
          return (
            <span key={ck} className={falta ? 'eqz-chip-color eqz-chip-color--falta' : 'eqz-chip-color'} style={{ '--chip-color': EQS_COLOR_HEX[ck] }}>
              {EQS_COLOR_LABEL[ck]} {zona.porColor[ck] || 0}{objetivo ? `/${objetivo}` : ''}
            </span>
          )
        })}
        {!Object.keys(zona.porColor).length && !zona.coloresFaltan?.length && <span className="eqz-card__sincolor">Sin blokes puestos todavía</span>}
      </div>

      <div className="eqz-card__it">
        <span className={zona.introObjetivo > 0 && !zona.introPuesta ? 'eqz-warn' : ''}>
          {zona.introObjetivo > 0 ? (zona.introPuesta ? 'Intro ✓' : 'Falta intro') : 'Sin intro'}
        </span>
        <span className={zona.travesiaObjetivo > 0 && !zona.travesiaPuesta ? 'eqz-warn' : ''}>
          {zona.travesiaObjetivo > 0 ? (zona.travesiaPuesta ? 'Trave ✓' : 'Falta trave') : 'Sin trave'}
        </span>
      </div>

      {subzonasConFalta.length > 0 && (
        <p className="eqz-warn eqz-card__falta">
          Faltan {subzonasConFalta.reduce((n, s) => n + (s.bloquesObjetivo - s.puestos), 0)} blokes
          ({subzonasConFalta.map(s => `${s.nombre} ${s.bloquesObjetivo - s.puestos}`).join(', ')})
        </p>
      )}

      {semanaActual ? (
        <div className="eqz-card__semana">
          {semanaActual.asignaciones.length === 0 && <p className="eqz-card__sincolor">Nadie tiene que poner bloques esta semana.</p>}
          {semanaActual.asignaciones.map(a => {
            const publicados = a.planificados.filter(p => p.estado === 'publicado').length
            const puestos    = a.planificados.filter(p => p.estado === 'puesto').length
            const pendientes = a.planificados.filter(p => p.estado === 'pendiente').length
            const total  = a.planificados.length
            const faltan = Math.max(0, a.blocksObjetivo - total)
            const partes = []
            if (publicados > 0) partes.push(`${publicados} publicado${publicados === 1 ? '' : 's'}`)
            if (puestos > 0) partes.push(`${puestos} puesto${puestos === 1 ? '' : 's'}`)
            if (pendientes > 0) partes.push(`${pendientes} pendiente${pendientes === 1 ? '' : 's'}`)
            if (faltan === 0 && total > 0) partes.push('✓')
            return (
              <div key={a.workerId} className="eqz-persona">
                <strong>{a.workerName}</strong> — objetivo {a.blocksObjetivo}: {partes.join(' · ')}
                {faltan > 0 && (
                  <span className="eqz-warn">
                    {partes.length > 0 ? ' · ' : ' '}Faltan {faltan}{total === 0 ? ' (sin planificar)' : ''}
                  </span>
                )}
                {a.pendienteSemanaAnterior && (
                  <span className="eqz-warn eqz-persona__arrastre">
                    {' '}· Falta de la semana anterior: {a.pendienteSemanaAnterior.total}
                  </span>
                )}
              </div>
            )
          })}
          {(semanaActual.sinPlanificar.blokes > 0 || semanaActual.sinPlanificar.intro || semanaActual.sinPlanificar.trave) && (
            <p className="eqz-warn eqz-card__falta">
              Sin planificar: {[
                semanaActual.sinPlanificar.blokes > 0 ? `${semanaActual.sinPlanificar.blokes} blokes` : null,
                semanaActual.sinPlanificar.intro ? '1 intro' : null,
                semanaActual.sinPlanificar.trave ? '1 trave' : null,
              ].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      ) : (
        <p className="eqz-card__rotacion">
          Última vez: {eqzFecha(zona.ultimaVez) || 'nunca'}{zona.ultimaVez && EQZ_FUENTE_LABEL[zona.ultimaVezFuente] && ` ${EQZ_FUENTE_LABEL[zona.ultimaVezFuente]}`}
          {' '}· Próxima vez: {eqzFecha(zona.proximaVez) || 'sin calcular'}
        </p>
      )}
    </div>
  )
}

function EstadoZonasSection() {
  const [abierto, setAbierto] = useState(false)
  const [data, setData] = useState(null)
  const [cargando, setCargando] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    if (!abierto || data || cargando) return
    setCargando(true); setErrorMsg('')
    eqsApi('/equipacion/stats/zonas')
      .then(json => setData(json))
      .catch(e => setErrorMsg(e.message || 'No se han podido cargar las zonas.'))
      .finally(() => setCargando(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto])

  const zonas = data?.zonas || []
  const semanaActual = data?.semanaActual || null
  const abrir = fecha => { window.location.href = `/tareas/organizacion?vista=semana${fecha ? `&fecha=${fecha}` : ''}` }

  return (
    <div className="stats-monthly eqz-section">
      <div className="stats-monthly__header">
        <h2>Estado de las zonas</h2>
        <button className="stats-filters__toggle" onClick={() => setAbierto(v => !v)}>
          {abierto ? 'Cerrar ▲' : 'Ver estado de las zonas ▼'}
        </button>
      </div>
      {abierto && (
        <>
          {cargando && !data && <p className="stats-page__subtitle">Cargando…</p>}
          {errorMsg && <p className="stats-page__error">{errorMsg}</p>}
          {data && (
            <div className="eqz-grid">
              {zonas.map(z => (
                <ZonaCard key={z.id} zona={z} semanaActual={z.esZonaActual ? semanaActual : null}
                  onAbrir={() => abrir(z.esZonaActual ? null : (z.proximaVez || z.ultimaVez))} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// "Equipación por semanas" (Tareas y setter → Estadísticas, 19/12): blokes publicados (hecho) vs
// planificado, por semana/persona/color, con filtros de tipo/equipador/color — ver el encargo
// completo de Ramiro del 19/12. Autocontenido: pide sus propios datos a
// GET /equipacion/stats/semanas, no depende de `cards` (que son solo blog 1 vía REST pública).
function EquipacionPorSemanasSection() {
  const [abierto, setAbierto] = useState(false)
  const [rango, setRango] = useState('semana')
  const rangoSemanas = EQS_RANGO_OPCIONES.find(o => o.key === rango)?.semanas ?? 2
  const [data, setData] = useState(null)
  const [cargando, setCargando] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [tiposSel, setTiposSel] = useState([])
  const [equipadoresSel, setEquipadoresSel] = useState([])
  const [coloresSel, setColoresSel] = useState([])
  const [desglose, setDesglose] = useState(null) // `${weekStart}|${workerKey}` o null

  useEffect(() => {
    if (!abierto) return
    let cancelado = false
    setCargando(true); setErrorMsg('')
    const hasta = eqsLunesDe(new Date())
    const desde = eqsSumarDias(hasta, -(rangoSemanas - 1) * 7)
    eqsApi(`/equipacion/stats/semanas?desde=${desde}&hasta=${hasta}`)
      .then(json => { if (!cancelado) setData(json.data || json) })
      .catch(e => { if (!cancelado) setErrorMsg(e.message || 'No se han podido cargar los datos.') })
      .finally(() => { if (!cancelado) setCargando(false) })
    return () => { cancelado = true }
  }, [abierto, rangoSemanas])

  const toggleEn = (setFn, valor) => setFn(cur => cur.includes(valor) ? cur.filter(v => v !== valor) : [...cur, valor])

  const semanas = data?.weeks || []
  // 20/12: las tablas muestran la semana más reciente a la izquierda (`semanas` llega del backend
  // ordenada de más antigua a más reciente).
  const semanasOrdenadas = useMemo(() => [...semanas].reverse(), [semanas])
  const objetivoEquipo = data?.objetivoEquipo || { blokesSemana: 10, traveSemana: 1, introSemana: 1 }
  const objetivoMesColores = data?.objetivoMesColores || {}
  const paredAhoraPorColor = data?.paredAhoraPorColor || {}
  const objetivoIntroTrave = data?.objetivoIntroTrave || { intro: 0, trave: 0 }

  const todosEquipadores = useMemo(() => {
    const vistos = new Map()
    semanas.forEach(w => w.porPersona.forEach(p => {
      const key = String(p.workerId ?? p.workerName)
      if (!vistos.has(key)) vistos.set(key, p.workerName)
    }))
    return Array.from(vistos.entries()).map(([key, nombre]) => ({ key, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre))
  }, [semanas])

  const coloresPermitidos = useMemo(() => EQS_COLOR_KEYS.filter(ck =>
    (tiposSel.length === 0 || tiposSel.includes(EQS_COLOR_TIPO[ck])) &&
    (coloresSel.length === 0 || coloresSel.includes(ck))
  ), [tiposSel, coloresSel])

  const personaIncluida = (p) => equipadoresSel.length === 0 || equipadoresSel.includes(String(p.workerId ?? p.workerName))
  const sumaCampo = (obj, campo) => coloresPermitidos.reduce((acc, ck) => acc + (obj[campo]?.[ck] || 0), 0)

  // Punto 1: gráfico semanal apilado de blokes publicados por tipo.
  const chartData = useMemo(() => semanas.map(w => {
    const personas = w.porPersona.filter(personaIncluida)
    const porTipo = { bloke: 0, intro: 0, trave: 0 }
    personas.forEach(p => coloresPermitidos.forEach(ck => { porTipo[EQS_COLOR_TIPO[ck]] += p.hecho?.[ck] || 0 }))
    return { weekStart: w.weekStart, semana: eqsEtiquetaSemana(w.weekStart), ...porTipo }
  }), [semanas, coloresPermitidos, equipadoresSel])

  // Punto 3: objetivos cumplidos por persona y semana.
  const filasPersonas = useMemo(() => {
    const porPersona = new Map() // key -> { nombre, porSemana: {weekStart: {hecho, objetivo, hechoPorColor, planificadoPorColor}} }
    semanas.forEach(w => w.porPersona.filter(personaIncluida).forEach(p => {
      const key = String(p.workerId ?? p.workerName)
      if (!porPersona.has(key)) porPersona.set(key, { key, nombre: p.workerName, porSemana: {} })
      porPersona.get(key).porSemana[w.weekStart] = {
        hecho: sumaCampo(p, 'hecho'), objetivo: p.objetivo,
        hechoPorColor: p.hecho, planificadoPorColor: p.planificado,
        // 23/12 (Ramiro, punto 2): puestos de verdad (done=1) aún no publicados en la app —
        // "hecho" de arriba solo cuenta lo ya publicado, a propósito.
        hechoSinPublicar: p.hechoSinPublicar || 0,
      }
    }))
    return Array.from(porPersona.values()).sort(eqsOrdenPersonas)
  }, [semanas, coloresPermitidos, equipadoresSel])

  // 19/12 ("Subzonas más visual", punto 4): el objetivo de cada semana es el de su propia zona
  // de la rotación (lo manda ya calculado el backend, `w.objetivoSemana`) — `objetivoEquipo` solo
  // es el valor por defecto de Normas para semanas sin zona, ya no uno fijo para todas.
  const totalEquipoPorSemanaMap = useMemo(() => {
    const m = new Map()
    semanas.forEach(w => {
      const personas = w.porPersona.filter(personaIncluida)
      const hecho = { bloke: 0, intro: 0, trave: 0 }
      personas.forEach(p => coloresPermitidos.forEach(ck => { hecho[EQS_COLOR_TIPO[ck]] += p.hecho?.[ck] || 0 }))
      m.set(w.weekStart, { hecho, objetivoSemana: w.objetivoSemana || objetivoEquipo })
    })
    return m
  }, [semanas, coloresPermitidos, equipadoresSel])

  // 20/12 (punto 4, "Equipación por semanas"): ya no es hecho vs planificado — es el objetivo
  // mensual fijo (Normas → Escala de dificultad) frente a lo que hay en la pared AHORA (los dos
  // ya vienen calculados del backend, sin fecha — independientes del rango elegido).
  // 21/12 ("Balance por color"): las intros no cuentan en la fila Verde (progreso_equip_pared_
  // por_subzona las lleva aparte, bajo su propia clave INTRO) — aquí van en su propia fila al
  // final, igual que Trave, con objetivo = una por zona (suma de objetivoIntroTrave, no fijo).
  const filasPorColor = useMemo(() => {
    const filas = EQS_COLORES_OBJETIVO.map(ck => {
      const objetivo = objetivoMesColores[ck] ?? 0
      const ahora = paredAhoraPorColor[ck] ?? 0
      const label = ck === 'VERDE' ? 'Verde (sin intros)' : EQS_COLOR_LABEL[ck]
      return { color: ck, label, ahora, objetivo, diferencia: ahora - objetivo }
    })
    filas.push({ color: 'INTRO', label: 'Intro', ahora: paredAhoraPorColor.INTRO ?? 0, objetivo: objetivoIntroTrave.intro, diferencia: (paredAhoraPorColor.INTRO ?? 0) - objetivoIntroTrave.intro })
    filas.push({ color: 'BLANCO', label: 'Trave', ahora: paredAhoraPorColor.BLANCO ?? 0, objetivo: objetivoIntroTrave.trave, diferencia: (paredAhoraPorColor.BLANCO ?? 0) - objetivoIntroTrave.trave })
    return filas
  }, [objetivoMesColores, paredAhoraPorColor, objetivoIntroTrave])

  const colorCelda = (hecho, objetivo) => {
    if (objetivo === null || objetivo === undefined) return 'eqs__celda--sin-objetivo'
    if (objetivo === 0) return hecho > 0 ? 'eqs__celda--ok' : 'eqs__celda--sin-objetivo'
    const ratio = hecho / objetivo
    if (ratio >= 1) return 'eqs__celda--ok'
    if (ratio >= 0.5) return 'eqs__celda--medio'
    return 'eqs__celda--bajo'
  }

  return (
    <div className="stats-monthly stats-semanas">
      <div className="stats-monthly__header">
        <h2>Equipación por semanas</h2>
        <button className="stats-filters__toggle" onClick={() => setAbierto(v => !v)}>
          {abierto ? 'Cerrar ▲' : 'Ver equipación por semanas ▼'}
        </button>
      </div>
      {abierto && (
        <>
          <div className="eqs__filtros">
            <label className="eqs__rango">
              Rango
              <select value={rango} onChange={e => setRango(e.target.value)}>
                {EQS_RANGO_OPCIONES.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
            </label>
            <div className="eqs__chips">
              <span className="eqs__chips-label">Tipo:</span>
              {EQS_TIPOS.map(t => (
                <button key={t} type="button" className={`eqs__chip ${tiposSel.includes(t) ? 'eqs__chip--on' : ''}`} onClick={() => toggleEn(setTiposSel, t)}>{EQS_TIPO_LABEL[t]}</button>
              ))}
            </div>
            <div className="eqs__chips">
              <span className="eqs__chips-label">Color:</span>
              {EQS_COLOR_KEYS.map(ck => (
                <button key={ck} type="button" className={`eqs__chip ${coloresSel.includes(ck) ? 'eqs__chip--on' : ''}`} onClick={() => toggleEn(setColoresSel, ck)} style={coloresSel.includes(ck) ? { background: EQS_COLOR_HEX[ck], color: '#111', borderColor: EQS_COLOR_HEX[ck] } : {}}>{EQS_COLOR_LABEL[ck]}</button>
              ))}
            </div>
            {todosEquipadores.length > 0 && (
              <div className="eqs__chips">
                <span className="eqs__chips-label">Equipador:</span>
                {todosEquipadores.map(e => (
                  <button key={e.key} type="button" className={`eqs__chip ${equipadoresSel.includes(e.key) ? 'eqs__chip--on' : ''}`} onClick={() => toggleEn(setEquipadoresSel, e.key)}>{e.nombre}</button>
                ))}
              </div>
            )}
          </div>

          {cargando && <p className="stats-page__subtitle">Cargando...</p>}
          {errorMsg && <p className="stats-page__error">{errorMsg}</p>}

          {!cargando && !errorMsg && (
            <>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis dataKey="semana" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={32} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="bloke" name="Bloke" stackId="a" fill={EQS_COLOR_HEX.VERDE} />
                  <Bar dataKey="intro" name="Intro" stackId="a" fill={EQS_COLOR_HEX.INTRO} />
                  <Bar dataKey="trave" name="Trave" stackId="a" fill="#94a3b8" />
                </BarChart>
              </ResponsiveContainer>

              <h3 className="eqs__subtitulo">Objetivos cumplidos por persona y semana</h3>
              <div className="stats-monthly__scroll">
                <table className="stats-monthly__table eqs__tabla-personas">
                  <thead>
                    <tr>
                      <th>Persona</th>
                      {semanasOrdenadas.map(w => <th key={w.weekStart}>{eqsEtiquetaSemana(w.weekStart)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {filasPersonas.map(fp => (
                      <tr key={fp.key}>
                        <td>{fp.nombre}</td>
                        {semanasOrdenadas.map(w => {
                          const c = fp.porSemana[w.weekStart]
                          const dKey = `${w.weekStart}|${fp.key}`
                          if (!c) return <td key={w.weekStart}>—</td>
                          return (
                            <td key={w.weekStart} className={colorCelda(c.hecho, c.objetivo)}>
                              {/* 23/12 (Ramiro — "Luis ya no pone bloques, que no salga como 0/–"): con
                                  objetivo 0 y nada hecho no hay nada que mostrar como fracción —
                                  "no pone bloques" en vez de "0/0" (o "0/–" si objetivo viniera nulo). */}
                              <button type="button" className="eqs__celda-btn" onClick={() => setDesglose(cur => cur === dKey ? null : dKey)}>
                                {c.objetivo === 0 && c.hecho === 0 && !c.hechoSinPublicar
                                  ? 'no pone bloques'
                                  : `${c.hecho}/${c.objetivo ?? '–'}${c.hechoSinPublicar > 0 ? ` (+${c.hechoSinPublicar} sin publicar)` : ''}`}
                              </button>
                              {desglose === dKey && (
                                <div className="eqs__desglose">
                                  {EQS_COLOR_KEYS.filter(ck => coloresPermitidos.includes(ck)).map(ck => (
                                    <div key={ck} className="eqs__desglose-fila">
                                      <span style={{ color: EQS_COLOR_HEX[ck] }}>●</span> {EQS_COLOR_LABEL[ck]}: {c.hechoPorColor?.[ck] || 0} hecho / {c.planificadoPorColor?.[ck] || 0} planificado
                                    </div>
                                  ))}
                                  {c.hechoSinPublicar > 0 && (
                                    <div className="eqs__desglose-fila">{c.hechoSinPublicar} puesto(s) sin publicar todavía en la app</div>
                                  )}
                                </div>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                    <tr className="eqs__fila-equipo">
                      <td>Equipo (vs objetivo de la zona de esa semana)</td>
                      {semanasOrdenadas.map(w => {
                        const t = totalEquipoPorSemanaMap.get(w.weekStart)
                        if (!t) return <td key={w.weekStart}>—</td>
                        return (
                          <td key={w.weekStart} title={`Objetivo: ${t.objetivoSemana.blokesSemana} bloke + ${t.objetivoSemana.traveSemana} trave + ${t.objetivoSemana.introSemana} intro`}>
                            {t.hecho.bloke}/{t.objetivoSemana.blokesSemana}b · {t.hecho.trave}/{t.objetivoSemana.traveSemana}t · {t.hecho.intro}/{t.objetivoSemana.introSemana}i
                          </td>
                        )
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>

              <h3 className="eqs__subtitulo">Balance por color: lo que hay en la pared y lo que falta</h3>
              <div className="stats-monthly__scroll">
                <table className="stats-monthly__table">
                  <thead>
                    <tr><th>Color</th><th>En la pared ahora</th><th>Objetivo</th><th>Diferencia</th></tr>
                  </thead>
                  <tbody>
                    {filasPorColor.map(f => (
                      <tr key={f.color}>
                        <td><span style={{ color: EQS_COLOR_HEX[f.color] }}>●</span> {f.label}</td>
                        <td>{f.ahora}</td>
                        <td>{f.objetivo}</td>
                        <td className={f.diferencia < 0 ? 'eqs__dif--falta' : f.diferencia > 0 ? 'eqs__dif--sobra' : ''}>
                          {f.diferencia > 0 ? `+${f.diferencia}` : f.diferencia}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="eqs__nota-intros">Las intros cuentan como verde en Distribución por color, pero aquí van en su propia fila.</p>
            </>
          )}
        </>
      )}
    </div>
  )
}

// 6/12 (Ramiro): editar/retirar/la lista de blokes entera se movieron a Crear/Editar Bloke —
// esta página vuelve a ser SOLO estadísticas (Hall of Fame, gráficos, rankings). `cards` sigue
// haciendo falta para calcular los agregados de abajo (stats/monthlyStats/colorRating/HoF).
export default function StatsPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    const role = window.blokesSiteData?.userRole
    return ['profesor', 'gestion', 'socio'].includes(role) || !!localStorage.getItem(SESSION_KEY)
  })
  const { cards, loading, error } = useWordPressPosts()
  const [previewBloke, setPreviewBloke] = useState(null)
  const [hallOfFame, setHallOfFame] = useState([])
  const [showHallOfFame, setShowHallOfFame] = useState(false)
  const [showMonthly, setShowMonthly] = useState(false)
  const [showColorRating, setShowColorRating] = useState(false)

  // Fetch stored HoF on load
  useEffect(() => {
    fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/hall-of-fame`)
      .then(r => r.json())
      .then(data => { if (Array.isArray(data)) setHallOfFame(data) })
      .catch(() => {})
  }, [])

  // Auto-update HoF when cards change.
  // Rules:
  //   - HoF members NEVER leave because they were deleted — only if a new bloke beats them.
  //   - Update interaction counts for members that still exist.
  //   - A new bloke enters only if HoF has < 10 slots OR it outscores the current lowest.
  const hofScore = (b) => (b.totalInteractions || 0) + (b.completionCount || 0)

  useEffect(() => {
    if (!cards.length) return
    setHallOfFame(prev => {
      // 1. Update scores for existing HoF members that are still active
      let updated = prev.map(hofBloke => {
        const live = cards.find(c => c.postId === hofBloke.postId)
        if (live && hofScore(live) > hofScore(hofBloke)) {
          return { ...hofBloke, totalInteractions: live.totalInteractions, completionCount: live.completionCount }
        }
        return hofBloke
      })

      // 2. Try to add active blokes not yet in HoF
      const hofIds = new Set(updated.map(b => b.postId))
      const candidates = [...cards]
        .filter(c => !hofIds.has(c.postId))
        .sort((a, b) => hofScore(b) - hofScore(a))

      for (const bloke of candidates) {
        updated.sort((a, b) => hofScore(b) - hofScore(a))
        if (updated.length < 10) {
          updated.push({ ...bloke })
          hofIds.add(bloke.postId)
        } else {
          const lowest = updated[updated.length - 1]
          if (hofScore(bloke) > hofScore(lowest)) {
            updated[updated.length - 1] = { ...bloke }
            hofIds.add(bloke.postId)
          }
        }
      }

      updated.sort((a, b) => hofScore(b) - hofScore(a))

      // 3. Save to WP only if something changed
      const prevStr = prev.map(b => b.postId + ':' + (b.totalInteractions || 0)).join(',')
      const newStr  = updated.map(b => b.postId + ':' + (b.totalInteractions || 0)).join(',')
      if (prevStr !== newStr) {
        fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/hall-of-fame`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAdminHeaders() },
          body: JSON.stringify({ blokes: updated })
        }).catch(() => {})
      }
      return updated
    })
  }, [cards])

  // Calculate stats from cards data - must be called unconditionally
  const stats = useMemo(() => {
    const colorDistribution = { green: 0, blue: 0, yellow: 0, red: 0, black: 0, blanco: 0 }
    const categoryDistribution = { FUERZA: 0, TECNICA: 0, DINAMICO: 0 }
    const interactions = { star_1: 0, star_2: 0, star_3: 0, skull: 0 }
    const equipadorDistribution = {}
    let totalIntro = 0
    let totalTrave = 0
    
    let totalCompletions = 0
    cards.forEach(card => {
      // Color distribution
      if (colorDistribution[card.color] !== undefined) {
        colorDistribution[card.color]++
      }

      // Category distribution
      if (categoryDistribution[card.category] !== undefined) {
        categoryDistribution[card.category]++
      }

      // Tipo distribution (INTRO and TRAVE)
      const tipo = card.tipo || 'bloke'
      const color = card.color || 'green'
      if (tipo === 'intro') {
        totalIntro++
      } else if (tipo === 'trave' || color === 'blanco') {
        totalTrave++
      }

      // Equipador distribution
      const equipador = card.equipador || 'alvaro'
      equipadorDistribution[equipador] = (equipadorDistribution[equipador] || 0) + 1

      // Interactions - convert to numbers to avoid string concatenation
      if (card.interactions) {
        interactions.star_1 += Number(card.interactions.star_1) || 0
        interactions.star_2 += Number(card.interactions.star_2) || 0
        interactions.star_3 += Number(card.interactions.star_3) || 0
        interactions.skull += Number(card.interactions.skull) || 0
      }

      totalCompletions += card.completionCount || 0
    })

    return {
      totalBlokes: cards.length,
      totalIntro,
      totalTrave,
      colorDistribution,
      categoryDistribution,
      interactions,
      equipadorDistribution,
      totalCompletions,
      blokes: cards
    }
  }, [cards])
  
  // IDs de blokes activos que están en el HoF
  const hofPostIds = useMemo(() => new Set(hallOfFame.map(b => b.postId)), [hallOfFame])

  // Stats mensuales: blokes por mes y color
  const monthlyStats = useMemo(() => {
    const map = {}
    cards.forEach(card => {
      if (!card.timestamp) return
      const d = new Date(card.timestamp)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      if (!map[key]) map[key] = { total: 0, green: 0, blue: 0, yellow: 0, red: 0, black: 0, blanco: 0 }
      map[key].total++
      if (map[key][card.color] !== undefined) map[key][card.color]++
    })
    const months = Object.keys(map).sort()
    const avg = months.length ? (cards.length / months.length).toFixed(1) : 0
    return { months, map, avg }
  }, [cards])

  // Colores más valorados: media de totalInteractions por color
  const colorRating = useMemo(() => {
    const acc = {}
    cards.forEach(card => {
      const c = card.color || 'green'
      if (!acc[c]) acc[c] = { total: 0, count: 0 }
      acc[c].total += card.totalInteractions || 0
      acc[c].count++
    })
    const labels = { green: 'Verde', blue: 'Azul', yellow: 'Amarillo', red: 'Rojo', black: 'Negro', blanco: 'Trave' }
    return Object.entries(acc)
      .map(([key, v]) => ({ key, label: labels[key] || key, avg: v.count ? (v.total / v.count) : 0, count: v.count }))
      .sort((a, b) => b.avg - a.avg)
  }, [cards])

  // --- Early returns AFTER all hooks ---

  if (loading) {
    return (
      <div className="stats-page stats-page--loading">
        <div className="stats-page__loading-spinner"></div>
        <p>Cargando estadísticas...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="stats-page stats-page--error">
        <p className="stats-page__error">Error: {error}</p>
      </div>
    )
  }

  // Show login if not authenticated - AFTER all hooks and data is loaded
  if (!isAuthenticated) {
    return <AdminLogin
      mode="stats"
      onLogin={() => {
        localStorage.setItem(SESSION_KEY, 'true')
        setIsAuthenticated(true)
      }}
    />
  }

  return (
    <div className="stats-page">
      <div className="stats-page__header">
        <h1>Estadísticas</h1>
        <p className="stats-page__subtitle">
          {stats.totalBlokes} blokes · {stats.interactions.star_1 + stats.interactions.star_2 + stats.interactions.star_3 + stats.interactions.skull} interacciones
        </p>
        {/* 6/12 (Ramiro): editar/retirar blokes vive ahora en Crear/Editar Bloke — aquí solo
            queda un enlace pequeño, nada de la lista/filtros/tabla que había antes. */}
        <Link to="/tareas/crear-bloke" className="stats-page__editar-link">Editar blokes → Crear/Editar Bloke</Link>
      </div>

      <div className="stats-page__content">
        {/* Summary Cards */}
        <div className="stats-page__summary">
          <div className="stats-summary__card">
            <h3>Total Blokes</h3>
            <div className="stats-summary__value">{stats.totalBlokes}</div>
            <div className="stats-summary__intro-trave">
              <span className="stats-summary__intro">INTRO: {stats.totalIntro}</span>
              <span className="stats-summary__trave">TRAVE: {stats.totalTrave}</span>
            </div>
          </div>
          
          <div className="stats-summary__card stats-summary__card--chart">
            <h3>Blokes por Equipador</h3>
            <div className="stats-summary__equipador-chart">
              {(() => {
                const equipadorData = Object.entries(stats.equipadorDistribution).map(([key, value]) => ({
                  key,
                  label: key.substring(0, 2).toUpperCase(),
                  fullName: key.charAt(0).toUpperCase() + key.slice(1),
                  value
                }))
                const maxValue = Math.max(...equipadorData.map(e => e.value), 1)
                
                return equipadorData.length > 0 ? (
                  <div className="stats-summary__bars">
                    {equipadorData.map(item => (
                      <div key={item.key} className="stats-summary__bar-container" title={`${item.fullName}: ${item.value} blokes`}>
                        <div className="stats-summary__bar-value">{item.value}</div>
                        <div className="stats-summary__bar" style={{ height: `${(item.value / maxValue) * 80}px` }}></div>
                        <div className="stats-summary__bar-label">{item.label}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="stats-summary__empty">No hay datos</p>
                )
              })()}
            </div>
          </div>
          
          <div className="stats-summary__card">
            <h3>Distribución por Color</h3>
            <div className="stats-summary__colors">
              {(() => {
                const colorData = [
                  { key: 'green', label: 'Verde', value: stats.colorDistribution.green },
                  { key: 'blue', label: 'Azul', value: stats.colorDistribution.blue },
                  { key: 'yellow', label: 'Amarillo', value: stats.colorDistribution.yellow },
                  { key: 'red', label: 'Rojo', value: stats.colorDistribution.red },
                  { key: 'black', label: 'Negro', value: stats.colorDistribution.black },
                  { key: 'blanco', label: 'Trave', value: stats.colorDistribution.blanco },
                ]
                const maxValue = Math.max(...colorData.map(c => c.value), 1)
                
                return colorData.map(color => (
                  <div key={color.key} className="stats-summary__color-bar">
                    <span className="stats-summary__color-bar-label">{color.label}</span>
                    <div className="stats-summary__color-bar-track">
                      <div 
                        className={`stats-summary__color-bar-fill stats-summary__color-bar-fill--${color.key}`}
                        style={{ width: `${(color.value / maxValue) * 100}%` }}
                      />
                    </div>
                    <span className="stats-summary__color-bar-value">{color.value}</span>
                  </div>
                ))
              })()}
            </div>
          </div>
          
          <div className="stats-summary__card">
            <h3>Interacciones</h3>
            <div className="stats-summary__interactions">
              <div className="stats-summary__interaction">
                <span>⭐ Estrellas:</span>
                <span>{stats.interactions.star_1 + stats.interactions.star_2 + stats.interactions.star_3 + stats.interactions.skull}</span>
              </div>
              <div className="stats-summary__interaction">
                <span>✓ TOPs:</span>
                <span>{stats.totalCompletions}</span>
              </div>
            </div>
          </div>
        </div>
        
        {/* Hall of Fame */}
        <div className="stats-hof">
          <div className="stats-hof__header">
            <h2 className="stats-hof__title">🏆 Hall of Fame</h2>
            <button className="stats-filters__toggle" onClick={() => setShowHallOfFame(v => !v)}>
              {showHallOfFame ? 'Cerrar ▲' : 'Ver los 10 mejores de la historia ▼'}
            </button>
          </div>
          {showHallOfFame && (
            <div className="stats-hof__list">
              {hallOfFame.length === 0 ? (
                <p className="stats-hof__empty">Aún no hay datos. Los blokes más valorados aparecerán aquí automáticamente.</p>
              ) : (
                hallOfFame.map((bloke, idx) => {
                  const liveCard = cards.find(c => c.postId === bloke.postId) || null
                  return (
                    <div key={bloke.postId} className={`stats-hof__row ${!hofPostIds.has(bloke.postId) ? 'stats-hof__row--deleted' : ''}`}>
                      <span className="stats-hof__rank">#{idx + 1}</span>
                      <div className="stats-hof__name-wrap">
                        <button
                          className="stats-hof__name-btn"
                          onClick={() => liveCard && setPreviewBloke(liveCard)}
                          disabled={!liveCard}
                          title={liveCard ? 'Ver bloke' : 'Bloke eliminado'}
                        >
                          {bloke.title}
                        </button>
                        {bloke.timestamp && (
                          <span className="stats-hof__date">
                            {new Date(bloke.timestamp).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' })}
                          </span>
                        )}
                      </div>
                      <span className={`stats-hof__color-dot event-card__color event-card__color--${bloke.color}`}></span>
                      <span className="stats-hof__score">⭐ {bloke.totalInteractions || 0} · ✓ {bloke.completionCount || 0}</span>
                      {!hofPostIds.has(bloke.postId) && <span className="stats-hof__deleted-tag">eliminado</span>}
                      <span className="stats-hof__badge">HALL OF FAME</span>
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>

        {/* Blokes por mes */}
        <div className="stats-monthly">
          <div className="stats-monthly__header">
            <h2>Blokes por mes</h2>
            <button className="stats-filters__toggle" onClick={() => setShowMonthly(v => !v)}>
              {showMonthly ? 'Cerrar ▲' : 'Ver histórico mensual ▼'}
            </button>
          </div>
          {showMonthly && (
            <>
              <p className="stats-monthly__avg">Media mensual: <strong>{monthlyStats.avg} blokes</strong></p>
              <div className="stats-monthly__scroll">
                <table className="stats-monthly__table">
                  <thead>
                    <tr>
                      <th>Mes</th>
                      <th>Total</th>
                      <th title="Verde">🟢</th>
                      <th title="Azul">🔵</th>
                      <th title="Amarillo">🟡</th>
                      <th title="Rojo">🔴</th>
                      <th title="Negro">⚫</th>
                      <th title="Trave">⬜</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyStats.months.map(month => {
                      const d = monthlyStats.map[month]
                      return (
                        <tr key={month}>
                          <td>{month}</td>
                          <td><strong>{d.total}</strong></td>
                          <td>{d.green || 0}</td>
                          <td>{d.blue || 0}</td>
                          <td>{d.yellow || 0}</td>
                          <td>{d.red || 0}</td>
                          <td>{d.black || 0}</td>
                          <td>{d.blanco || 0}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Colores más valorados */}
        <div className="stats-color-rating">
          <div className="stats-color-rating__header">
            <h2>Colores más valorados</h2>
            <button className="stats-filters__toggle" onClick={() => setShowColorRating(v => !v)}>
              {showColorRating ? 'Cerrar ▲' : 'Ver ranking de colores ▼'}
            </button>
          </div>
          {showColorRating && (
            <div className="stats-color-rating__list">
              {colorRating.map((item, idx) => (
                <div key={item.key} className="stats-color-rating__row">
                  <span className="stats-color-rating__rank">#{idx + 1}</span>
                  <span className={`stats-color-rating__dot event-card__color event-card__color--${item.key}`}></span>
                  <span className="stats-color-rating__label">{item.label}</span>
                  <div className="stats-color-rating__bar-wrap">
                    <div
                      className="stats-color-rating__bar"
                      style={{ width: `${colorRating[0].avg > 0 ? (item.avg / colorRating[0].avg) * 100 : 0}%` }}
                    />
                  </div>
                  <span className="stats-color-rating__avg">{item.avg.toFixed(1)} pts/bloke</span>
                  <span className="stats-color-rating__count">({item.count} blokes)</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <EstadoZonasSection />

        <EquipacionPorSemanasSection />

      </div>

      {/* Preview Modal */}
      {previewBloke && (
        <div className="stats-modal-overlay" onClick={() => setPreviewBloke(null)}>
          <div className="stats-modal stats-modal--preview" onClick={(e) => e.stopPropagation()}>
            <div className="stats-modal__preview-header">
              <h3>Vista previa</h3>
              <button className="stats-modal__preview-close" onClick={() => setPreviewBloke(null)}>×</button>
            </div>
            <div className="stats-modal__preview-card">
              <EventCard card={previewBloke} />
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
