import { useState, useEffect } from 'react'
import { createPortal, flushSync } from 'react-dom'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts'
import {
  usePayroll, usePayrollHistory, savePayrollConfig, savePayrollPersonal, setOvertimeStatus, setPayrollAbsence, movePayrollPayments, editPayrollOvertime, setPayrollExtrasVia, setPayrollCashPlan,
  createOvertime, deleteOvertime, usePayrollBank, addPayrollReminder, deletePayrollReminder, addPayrollAdjustment, setPayrollAdjustmentPaid, deletePayrollAdjustment,
  setPayrollPayment, setPayrollCash, deletePayrollPartial, addPayrollPartial,
  typeLabel, hasBase, sortByType, addOvertimePerson, updateOvertimePerson, PERSON_TYPES,
} from '../hooks/useOvertime'
import RemittanceImport from './RemittanceImport'
import GestoriaReview from './GestoriaReview'
import BankPayments, { candidatosBanco } from './BankPayments'
import PartialPayment, { formaPago } from './PartialPayment'
import { todayISO, currentMonth, shiftMonth, monthLabel, monthShort, fmtDate, fmtHours, fmtEur } from '../utils/monthFormat'
import { useHorarios } from '../hooks/useDiario'
import { horasSemanaPorPersona, nombreDePila } from '../utils/horasHorario'

// Horas a la semana de cada persona de Nóminas según el cronograma del Diario (por nombre de pila)
function useHorasHorario() {
  const { data } = useHorarios(true)
  if (!data) return null
  return horasSemanaPorPersona(data.items || [])
}
// Los socios no salen del cronograma: su nombre de pila puede ser el de un profe (Alvaro ↔ Álvaro L.)
const horasDe = (horario, p) => p.type === 'socio' ? 0 : (horario?.[nombreDePila(p.name)]?.hours ?? 0)

// Aviso arriba de Nóminas (23/11): quién no cuadra entre lo pactado y lo que dice el horario
function HorarioVsNomina({ people, config }) {
  const horario = useHorasHorario()
  if (!horario) return null
  const pactadas = config?.weekly_hours || {}
  const activos  = people.filter(p => p.active)
  const avisos   = []
  activos.forEach(p => {
    const pac = parseFloat(pactadas[p.id]) || 0
    const hor = horasDe(horario, p)
    if (pac > 0 && Math.abs(hor - pac) >= 0.5) {
      avisos.push({ p, txt: `el horario suma ${fmtHours(hor)} h/sem y tiene pactadas ${fmtHours(pac)} h/sem (${hor > pac ? '+' : ''}${fmtHours(Math.round((hor - pac) * 10) / 10)} h)` })
    } else if (!pac && hor > 0 && hasBase(p.type)) {
      avisos.push({ p, txt: `sale ${fmtHours(hor)} h/sem en el horario pero no tiene horas pactadas en Configuración`, leve: true })
    }
  })
  if (!avisos.length) return (
    <div className="sa-hvn sa-hvn--ok">✓ Las horas del horario del Diario cuadran con las pactadas en Nóminas.</div>
  )
  // Plegado por defecto (23/11): una sola línea; se abre al pulsar
  const fuertes = avisos.filter(a => !a.leve).length
  return (
    <details className="sa-hvn">
      <summary>
        ⚠ <strong>Horario vs nómina</strong>: {fuertes ? `${fuertes} no cuadran` : ''}{fuertes && avisos.length > fuertes ? ' · ' : ''}{avisos.length > fuertes ? `${avisos.length - fuertes} sin horas pactadas` : ''}
      </summary>
      <ul>
        {avisos.map(({ p, txt, leve }) => (
          <li key={p.id} className={leve ? 'sa-hvn__leve' : ''}><b>{p.name}</b>: {txt}</li>
        ))}
      </ul>
      <span className="sa-pay-muted">El horario sale de Diario › Horarios y cronograma; las horas pactadas, de Configuración (abajo).</span>
    </details>
  )
}

// Mover pagos a otro mes (23/11): «pagué en noviembre las nóminas de octubre». Lista los pagos
// apuntados este mes (banco/a mano y efectivo entregado) para elegir cuáles pasan al otro mes.
function MoverPagos({ month, rows, onDone, onClose }) {
  const conPago = rows.filter(r => r.payment || r.cash_paid)
  const [sel, setSel]   = useState(() => conPago.map(r => r.id))
  const [to, setTo]     = useState(shiftMonth(month, -1))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const opciones = [-3, -2, -1, 1].map(n => shiftMonth(month, n))
  const toggle = id => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])
  const mover = async () => {
    if (!window.confirm(`¿Pasar ${sel.length} ${sel.length === 1 ? 'pago' : 'pagos'} de ${monthLabel(month)} a ${monthLabel(to)}? ${monthLabel(month)} volverá a salir como pendiente para esas personas.`)) return
    setBusy(true); setError('')
    try {
      const res = await movePayrollPayments(month, to, sel)
      const saltados = (res.skipped || []).map(id => rows.find(r => r.id === id)?.name || id)
      onDone(`✓ ${res.moved.length} pagos pasados a ${monthLabel(to)}${saltados.length ? ` · no se han movido (ya tenían pago en ${monthLabel(to)}): ${saltados.join(', ')}` : ''}`)
    } catch (e) { setError(e.message); setBusy(false) }
  }
  return (
    <div className="nomina-mover">
      <strong>Mover pagos de {monthLabel(month)} a otro mes</strong>
      <p className="sa-pay-muted">Para los pagos que apuntaste este mes pero son de otro (por ejemplo, nóminas de octubre pagadas en noviembre). Se mueve el pago de la nómina y, si lo hay, el efectivo entregado.</p>
      {conPago.length === 0 ? <p className="sa-pay-muted">No hay pagos apuntados en {monthLabel(month)}.</p> : (
        <>
          <div className="nomina-mover__list">
            {conPago.map(r => (
              <label key={r.id} className="nomina-mover__item">
                <input type="checkbox" checked={sel.includes(r.id)} onChange={() => toggle(r.id)} />
                <span className="sa-pay-dot" style={{ background: r.color }} />{r.name}
                <span className="sa-pay-muted">
                  {r.payment ? (r.payment.amount != null ? ` banco ${fmtEur(r.payment.amount)}` : ' marcado a mano') : ''}
                  {r.cash_paid ? ` · efectivo ${fmtEur(r.cash_paid.amount)}` : ''}
                </span>
              </label>
            ))}
          </div>
          <div className="nomina-mover__actions">
            <span>Son de</span>
            <select className="sa-pay-input" value={to} onChange={e => setTo(e.target.value)}>
              {opciones.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
            <button className="sa-list-save__btn" disabled={busy || !sel.length} onClick={mover}>{busy ? 'Moviendo…' : `Mover ${sel.length} ${sel.length === 1 ? 'pago' : 'pagos'}`}</button>
            <button className="sa-pay-action" onClick={onClose}>Cancelar</button>
          </div>
        </>
      )}
      {error && <p className="sa-error">{error}</p>}
    </div>
  )
}

// Resumen en lenguaje claro (23/11): qué falta por pagar este mes y a quién, y qué ya está.
function ResumenPagos({ rows, entries, totals, month }) {
  const pend   = rows.filter(r => r.outstanding > 0.01).sort((a, b) => b.outstanding - a.outstanding)
  const pagado = rows.filter(r => r.outstanding <= 0.01 && (r.to_pay || 0) > 0)
  const extrasPend = entries.filter(e => e.status !== 'pagado')
  // 23/11 (Álvaro): agrupado por tipo (profesores, voluntarios, externos, socios) para no confundir
  const grupos = PERSON_TYPES
    .map(t => [t, pend.filter(r => r.type === t.id)])
    .filter(([, list]) => list.length > 0)
  const detalle = r => {
    const partes = []
    if (r.cash_total != null && r.extras_in_bank) {
      // 25/11: horas extra dentro de la nómina (Sigurd): banco = nómina + extras; efectivo = hasta el pactado
      if ((r.nomina_outstanding || 0) > 0.01) {
        const extras = r.pending_extras || 0
        partes.push(`${fmtEur(r.nomina_outstanding)} por banco${extras > 0.01 ? ` (nómina + ${fmtHours(r.hours)} h extra ${fmtEur(extras)})` : ''}`)
      }
      if ((r.extras_outstanding || 0) > 0.01) partes.push(`${fmtEur(r.extras_outstanding)} en efectivo hasta el total pactado`)
      return partes.join(' · ')
    }
    if ((r.contract_extra || 0) > 0.01 && (r.nomina_outstanding || 0) > 0.01) {
      // Lucía: horas pactadas por encima del contrato, sumadas solas a la nómina
      partes.push(`nómina ${fmtEur(r.nomina_outstanding)} (incluye ${fmtEur(r.contract_extra)} de horas fuera de contrato)`)
      if ((r.extras_outstanding || 0) > 0.01) partes.push(`${fmtHours(r.hours)} h extra ${fmtEur(r.extras_outstanding)}`)
      return partes.join(' · ')
    }
    if (r.cash_total != null) {
      // Pago mixto (p. ej. Sigurd): el servidor guarda TODO el efectivo pendiente (lo que falta
      // hasta el total pactado + las horas extra) en extras_outstanding. Antes salía como si
      // fueran solo horas extra («4 h extra 317,91 €») y además repetido como efectivo.
      if ((r.nomina_outstanding || 0) > 0.01) partes.push(`nómina ${fmtEur(r.nomina_outstanding)} por banco`)
      const efectivo = r.extras_outstanding || 0
      if (efectivo > 0.01) {
        const extras  = r.pending_extras || 0
        const pactado = efectivo - extras
        const sinParciales = !((r.partial_nomina || 0) + (r.partial_extras || 0))
        const desglose = sinParciales && extras > 0.01 && pactado > 0.01
          ? ` (${fmtEur(pactado)} del total pactado + ${fmtHours(r.hours)} h extra ${fmtEur(extras)})`
          : sinParciales && extras > 0.01 ? ` (${fmtHours(r.hours)} h extra)` : ''
        partes.push(`${fmtEur(efectivo)} en efectivo${desglose}`)
      }
      return partes.join(' · ')
    }
    if ((r.nomina_outstanding || 0) > 0.01) partes.push(`nómina ${fmtEur(r.nomina_outstanding)}`)
    if ((r.extras_outstanding || 0) > 0.01) partes.push(`${fmtHours(r.hours)} h extra ${fmtEur(r.extras_outstanding)}`)
    return partes.join(' · ')
  }
  return (
    <div className="nomina-resumen">
      <h3 className="nomina-resumen__title">
        {pend.length
          ? <>{monthLabel(month)}: quedan <strong>{fmtEur(totals?.outstanding || 0)}</strong> por pagar a {pend.length} {pend.length === 1 ? 'persona' : 'personas'}</>
          : <>{monthLabel(month)}: <strong>todo pagado</strong> ✓</>}
      </h3>
      {grupos.map(([t, list]) => (
        <div key={t.id} className="nomina-resumen__grupo">
          <p className="nomina-resumen__grupo-title">
            {t.plural} · {fmtEur(list.reduce((s, r) => s + r.outstanding, 0))}
          </p>
          <ul className="nomina-resumen__list">
            {list.map(r => (
              <li key={r.id}>
                <span className="sa-pay-dot" style={{ background: r.color }} />
                <b>{r.name}</b>: {fmtEur(r.outstanding)}
                {detalle(r) && <span className="nomina-resumen__det"> — {detalle(r)}</span>}
                {r.adjustments?.length > 0 && <span className="nomina-resumen__det"> · ajustes: {r.adjustments.map(x => `${x.amount > 0 ? '+' : '−'}${fmtEur(Math.abs(x.amount))} ${x.note}${x.paid ? ' ✓' : ''}`).join(', ')}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {pagado.length > 0 && <p className="nomina-resumen__ok">✓ Ya pagado: {pagado.map(r => r.name).join(', ')}</p>}
      {entries.length > 0 && (
        <p className="nomina-resumen__extra">
          Horas extra del mes: {fmtHours(totals?.hours || 0)} h · {fmtEur(totals?.extras || 0)}
          {extrasPend.length ? ` (${extrasPend.length} sin pagar)` : ' (todas pagadas)'} · las apunta gestión en Supervisión › Horas extra.
        </p>
      )}
    </div>
  )
}

const BASE_COLOR  = '#a78bfa'
const EXTRA_COLOR = '#f5c842'

function StatusBadge({ status, onClick, disabled }) {
  const label = status === 'pagado' ? 'Pagado' : 'Pendiente'
  const cls   = `sa-pay-status sa-pay-status--${status}`
  return onClick
    ? <button className={`${cls} sa-pay-status--btn`} onClick={onClick} disabled={disabled} title="Cambiar estado">{label}</button>
    : <span className={cls}>{label}</span>
}

// ─── Configuración: nómina base + €/h extra ─────────────────────────────────
// Socios con nómina (23/11, Álvaro): se dan de alta, renombran y desactivan solo aquí. Gestión no
// los ve en ningún sitio (el servidor se los quita); su nómina base se pone en la tabla de abajo.
function SociosNomina({ people, onChanged }) {
  const socios = people.filter(p => p.type === 'socio')
  const [name,     setName]     = useState('')
  const [busy,     setBusy]     = useState(false)
  const [feedback, setFeedback] = useState('')

  async function run(action, okMsg) {
    setBusy(true)
    try {
      await action()
      await onChanged()
      setFeedback(okMsg)
      return true
    } catch (e) {
      setFeedback(`✗ ${e.message}`)
      return false
    } finally {
      setBusy(false)
      setTimeout(() => setFeedback(''), 2800)
    }
  }

  async function handleAdd(e) {
    e.preventDefault()
    const clean = name.trim()
    if (!clean) return
    if (await run(() => addOvertimePerson(clean, 'socio'), `✓ ${clean} añadido`)) setName('')
  }

  function handleRename(p) {
    const next = window.prompt('Nuevo nombre', p.name)?.trim()
    if (!next || next === p.name) return
    run(() => updateOvertimePerson(p.id, { name: next }), '✓ Nombre cambiado')
  }

  return (
    <div className="sa-socios">
      <h3 className="sa-pay-subtitle">Socios con nómina</h3>
      <p className="sa-pay-note">
        Solo los ven los socios: Gestión no los ve en Supervisión, ni en Horas extra, ni en ningún otro sitio.
        Después de añadir a alguien, pon su nómina base en la tabla y pulsa «Guardar configuración».
      </p>
      {socios.length > 0 && (
        <ul className="sa-socios__list">
          {socios.map(p => (
            <li key={p.id} className={`sa-socios__item${p.active ? '' : ' sa-socios__item--off'}`}>
              <span className="sa-pay-dot" style={{ background: p.color }} />
              <span>{p.name}</span>
              {!p.active && <span className="sa-pay-muted">inactivo</span>}
              <button type="button" className="sa-pay-action" disabled={busy} onClick={() => handleRename(p)}>Renombrar</button>
              <button
                type="button" className="sa-pay-action" disabled={busy}
                onClick={() => run(() => updateOvertimePerson(p.id, { active: !p.active }), p.active ? `✓ ${p.name} desactivado` : `✓ ${p.name} activado`)}
              >{p.active ? 'Desactivar' : 'Activar'}</button>
            </li>
          ))}
        </ul>
      )}
      <form className="sa-socios__add" onSubmit={handleAdd}>
        <input
          type="text" maxLength={60} placeholder="Nombre del socio" className="sa-pay-file__input"
          value={name} onChange={e => setName(e.target.value)}
        />
        <button type="submit" className="sa-pay-action" disabled={busy || !name.trim()}>+ Añadir socio</button>
        {feedback && <span className="sa-pay-feedback">{feedback}</span>}
      </form>
    </div>
  )
}

// Alta de profesores, voluntarios y externos desde Cherifs (25/11, Álvaro), sin pasar por
// Supervisión. Es la misma lista de personas; renombrar o desactivar sigue en Supervisión › Horas extra.
function AltaPersona({ onChanged }) {
  const [name, setName] = useState('')
  const [type, setType] = useState('profesor')
  const [busy, setBusy] = useState(false)
  const [msg,  setMsg]  = useState('')
  async function handleAdd(e) {
    e.preventDefault()
    const clean = name.trim()
    if (!clean) return
    setBusy(true); setMsg('')
    try {
      await addOvertimePerson(clean, type)
      await onChanged()
      setName('')
      setMsg(`✓ ${clean} añadido: rellena su fila en la tabla y pulsa «Guardar configuración»`)
    } catch (err) {
      setMsg(`✗ ${err.message}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="sa-socios sa-socios__add sa-alta" onSubmit={handleAdd}>
      <b>Añadir persona</b>
      <input type="text" maxLength={60} placeholder="Nombre (si se repite, añade una inicial)" className="sa-pay-file__input"
        value={name} onChange={e => setName(e.target.value)} />
      <select className="sa-pay-file__input sa-pay-mode" value={type} onChange={e => setType(e.target.value)}>
        {PERSON_TYPES.filter(t => t.id !== 'socio').map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      <button type="submit" className="sa-pay-action" disabled={busy || !name.trim()}>+ Añadir</button>
      {msg && <span className="sa-pay-feedback">{msg}</span>}
    </form>
  )
}

// Cómo cobra cada persona (25/11). Igual que payroll_pay_mode() del servidor.
const PAY_MODES = [
  { id: 'nomina', label: 'Nómina' },
  { id: 'horas',  label: 'Por horas' },
  { id: 'fijo',   label: 'Fijo' },
]
function payModeDe(p, cfg) {
  const m = cfg.pay_mode?.[p.id]
  if (PAY_MODES.some(x => x.id === m)) return m
  if (p.type === 'profesor') return 'nomina'
  if (p.type === 'socio') return 'fijo'
  if (p.type === 'voluntario' && cfg.base?.[p.id] != null) return 'fijo'
  return 'horas'
}

function PayrollConfig({ people, config, onSaved }) {
  const active = sortByType(people.filter(p => p.active))
  const toForm = cfg => Object.fromEntries(active.map(p => [p.id, {
    base: cfg.base?.[p.id] ?? '',
    rate: cfg.rates?.[p.id] ?? '',
    note: cfg.notes?.[p.id] ?? '',
    cash: cfg.cash_total?.[p.id] ?? '',
    hours: cfg.weekly_hours?.[p.id] ?? '',
    mode: payModeDe(p, cfg),
    via: cfg.pay_channel?.[p.id] === 'efectivo' ? 'efectivo' : 'transferencia',
    contract: cfg.contract_hours?.[p.id] ?? '',
  }]))
  const horario = useHorasHorario()

  const [form,     setForm]     = useState(() => toForm(config))
  const [saving,   setSaving]   = useState(false)
  const [feedback, setFeedback] = useState('')

  // Solo se rehace el formulario si cambian las personas activas, para no pisar cambios sin guardar.
  const key = active.map(p => p.id).join(',')
  useEffect(() => { setForm(toForm(config)) }, [key])

  const set = (id, field, value) => setForm(f => ({ ...f, [id]: { ...f[id], [field]: value } }))

  // Ramiro, 15/11 14:25: "Isa va en Nóminas como voluntaria con compensación variable (horas ×
  // €/h), igual que Ana y Edu; Carolina como voluntaria con importe fijo" -- pide que el tipo
  // de cada voluntario (fijo vs por horas) se vea, no solo "Voluntario". Se deriva de si tiene
  // nómina base puesta, no es un campo nuevo -- la base ya es editable para cualquier
  // profesor/voluntario (hasBase), así que Carolina a 400 € es solo rellenar esa casilla.
  // 25/11: el «fijo / por horas» ya no se deduce de si hay base: se elige en «Cómo cobra».
  const tipoDetalle = p => typeLabel(p.type)
  // Importe del mes de quien cobra por horas: horas/sem × €/h × 4 (lo mismo que calcula el servidor)
  const importeHoras = id => {
    const h = parseFloat(form[id]?.hours) || 0, r = parseFloat(form[id]?.rate) || 0
    return h > 0 && r > 0 ? Math.round(h * r * 4 * 100) / 100 : null
  }
  // Horas que pasan del contrato (solo nómina): (pactadas − contrato) × €/h × 4
  const extraContrato = id => {
    const h = parseFloat(form[id]?.hours) || 0, c = parseFloat(form[id]?.contract) || 0, r = parseFloat(form[id]?.rate) || 0
    return c > 0 && h > c && r > 0 ? Math.round((h - c) * r * 4 * 100) / 100 : 0
  }

  async function handleSave() {
    setSaving(true)
    try {
      const base  = {}
      const rates = {}
      const notes = {}
      const cash  = {}
      const hours = {}
      const modes = {}
      const contract = {}
      const channel = {}
      for (const p of active) {
        const mode = form[p.id]?.mode
        channel[p.id] = mode !== 'nomina' && form[p.id]?.via === 'efectivo' ? 'efectivo' : ''
        // Por horas: la base la calcula el servidor; no se toca lo que hubiera guardado
        if (hasBase(p.type) && mode !== 'horas') base[p.id] = form[p.id]?.base ?? ''
        if (hasBase(p.type)) cash[p.id] = mode === 'nomina' ? (form[p.id]?.cash ?? '') : ''
        rates[p.id] = form[p.id]?.rate ?? ''
        notes[p.id] = form[p.id]?.note ?? ''
        hours[p.id] = form[p.id]?.hours ?? ''
        modes[p.id] = mode
        contract[p.id] = mode === 'nomina' ? (form[p.id]?.contract ?? '') : ''
      }
      const saved = await savePayrollConfig({ base, rates, notes, cash_total: cash, weekly_hours: hours, pay_mode: modes, contract_hours: contract, pay_channel: channel })
      setForm(toForm(saved))
      setFeedback('✓ Guardado')
      onSaved()
    } catch (e) {
      setFeedback(`✗ ${e.message}`)
    } finally {
      setSaving(false)
      setTimeout(() => setFeedback(''), 2800)
    }
  }

  return (
    <div className="sa-section">
      <div className="sa-section__header">
        <h2 className="sa-section-title">Configuración</h2>
      </div>
      <p className="sa-pay-note">
        <b>Todos los importes son NETOS</b> (lo que recibe la persona), también las horas extra. <b>Cómo cobra</b> cada persona: <b>Nómina</b> (va en la nómina de la gestoría: pon el neto del recibo; las horas extra
        van dentro de la nómina y, si das las «h/sem de contrato», las horas pactadas que pasen del contrato se suman solas
        cada mes a su €/h); <b>Por horas</b> (la web calcula horas/sem × €/h × 4); <b>Fijo</b> (un importe acordado).
        Por horas y fijo se pagan por transferencia o en efectivo (elígelo debajo). «Total pactado» solo en nómina, para quien cobra parte en efectivo: el efectivo es lo que
        falta hasta ese total. Al marcar horas como pagadas se guarda el €/h de ese momento, así que cambiarlo no altera lo ya pagado.
      </p>
      <AltaPersona onChanged={onSaved} />
      <SociosNomina people={people} onChanged={onSaved} />
      <div className="sa-pay-scroll">
        <table className="sa-pay-table">
          <thead>
            <tr>
              <th>Persona</th>
              <th>Tipo</th>
              <th>Cómo cobra</th>
              <th className="sa-pay-num" title="Nómina: neto del recibo · Fijo: importe acordado · Por horas: lo calcula la web">Neto / mes</th>
              <th className="sa-pay-num" title="Solo si cobra parte en efectivo">Total pactado</th>
              <th className="sa-pay-num">€/h extra (neto)</th>
              <th className="sa-pay-num" title="Horas a la semana pactadas">Horas/sem pactadas</th>
              <th className="sa-pay-num" title="Solo nómina: horas a la semana que cubre el contrato">h/sem de contrato</th>
              <th className="sa-pay-num" title="Lo que suma el cronograma del Diario">Según horario</th>
              <th>Justificación de la base</th>
            </tr>
          </thead>
          <tbody>
            {active.map(p => (
              <tr key={p.id}>
                <td className="sa-pay-nowrap"><span className="sa-pay-dot" style={{ background: p.color }} />{p.name}</td>
                <td className="sa-pay-muted">{tipoDetalle(p)}</td>
                <td>
                  <select className="sa-pay-input sa-pay-mode" value={form[p.id]?.mode || 'horas'} onChange={e => set(p.id, 'mode', e.target.value)}>
                    {PAY_MODES.filter(m => hasBase(p.type) || m.id === 'horas').map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                  {/* 27/11: por horas o fijo, ¿por transferencia o en efectivo? */}
                  {form[p.id]?.mode !== 'nomina' && (
                    <select className="sa-pay-input sa-pay-mode" value={form[p.id]?.via || 'transferencia'} onChange={e => set(p.id, 'via', e.target.value)} title="Cómo se le paga">
                      <option value="transferencia">🏦 transferencia</option>
                      <option value="efectivo">💶 efectivo</option>
                    </select>
                  )}
                </td>
                <td className="sa-pay-num">
                  {form[p.id]?.mode === 'horas'
                    ? <span className="sa-pay-auto" title="Horas/sem pactadas × €/h × 4">{importeHoras(p.id) != null ? fmtEur(importeHoras(p.id)) : <span className="sa-pay-muted">—</span>}</span>
                    : hasBase(p.type)
                    ? <>
                        <input
                          type="number" min="0" step="0.01" placeholder="—" className="sa-pay-input"
                          value={form[p.id]?.base ?? ''} onChange={e => set(p.id, 'base', e.target.value)}
                        />
                        {form[p.id]?.mode === 'nomina' && extraContrato(p.id) > 0 && (
                          <span className="sa-pay-auto" title="Horas pactadas que pasan del contrato × €/h × 4, se suman cada mes">+ {fmtEur(extraContrato(p.id))}</span>
                        )}
                      </>
                    : <span className="sa-pay-muted">—</span>}
                </td>
                <td className="sa-pay-num">
                  {hasBase(p.type) && form[p.id]?.mode === 'nomina'
                    ? <input
                        type="number" min="0" step="0.01" placeholder="—" className="sa-pay-input"
                        title="Banco + efectivo. Déjalo vacío si cobra todo por banco"
                        value={form[p.id]?.cash ?? ''} onChange={e => set(p.id, 'cash', e.target.value)}
                      />
                    : <span className="sa-pay-muted">—</span>}
                </td>
                <td className="sa-pay-num">
                  <input
                    type="number" min="0" step="0.01" placeholder="—" className="sa-pay-input"
                    value={form[p.id]?.rate ?? ''} onChange={e => set(p.id, 'rate', e.target.value)}
                  />
                </td>
                <td className="sa-pay-num">
                  <input
                    type="number" min="0" step="0.5" placeholder="—" className="sa-pay-input"
                    value={form[p.id]?.hours ?? ''} onChange={e => set(p.id, 'hours', e.target.value)}
                  />
                </td>
                <td className="sa-pay-num">
                  {form[p.id]?.mode === 'nomina'
                    ? <input
                        type="number" min="0" step="0.5" placeholder="—" className="sa-pay-input"
                        value={form[p.id]?.contract ?? ''} onChange={e => set(p.id, 'contract', e.target.value)}
                      />
                    : <span className="sa-pay-muted">—</span>}
                </td>
                <td className="sa-pay-num">
                  {(() => {
                    const hor = horasDe(horario, p)
                    const pac = parseFloat(form[p.id]?.hours) || 0
                    const mal = pac > 0 && Math.abs(hor - pac) >= 0.5
                    return horario
                      ? <span className={mal ? 'sa-hvn__mal' : hor ? '' : 'sa-pay-muted'} title={mal ? 'No cuadra con lo pactado' : ''}>{hor ? `${fmtHours(hor)} h` : '—'}{mal ? ' ⚠' : ''}</span>
                      : <span className="sa-pay-muted">…</span>
                  })()}
                </td>
                <td className="sa-pay-note-cell">
                  <textarea
                    rows={2} maxLength={1000} className="sa-pay-textarea"
                    placeholder={hasBase(p.type) ? 'Ej. 20 h/semana, 6 clases + coordinación' : 'Ej. colaborador puntual'}
                    value={form[p.id]?.note ?? ''} onChange={e => set(p.id, 'note', e.target.value)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sa-pay-actions">
        <button className="sa-list-save__btn" onClick={handleSave} disabled={saving}>
          {saving ? 'Guardando…' : 'Guardar configuración'}
        </button>
        {feedback && <span className="sa-pay-feedback">{feedback}</span>}
      </div>
    </div>
  )
}

// ─── Evolución últimos 12 meses ─────────────────────────────────────────────
function PayrollHistory({ history }) {
  const { data, loading, error } = history
  const rows = (data?.data || []).map(r => ({ ...r, label: monthShort(r.month) }))

  return (
    <div className="sa-section">
      <div className="sa-section__header">
        <h2 className="sa-section-title">Evolución (12 meses)</h2>
      </div>
      {loading && !data ? <p className="sa-loading">Cargando…</p>
        : error ? <p className="sa-error">Error: {error}</p>
        : (
          <>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1a12" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#666', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#666', fontSize: 11 }} axisLine={false} tickLine={false} width={56}
                  tickFormatter={v => `${Math.round(v / 100) / 10}k`} />
                <Tooltip
                  contentStyle={{ background: '#1b1710', border: '1px solid #3a3020', fontSize: 12 }}
                  formatter={(v, k) => [fmtEur(v), k === 'base' ? 'Nómina base' : 'Extras']}
                  labelFormatter={(_, p) => p?.[0] ? monthLabel(p[0].payload.month) : ''}
                  cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                />
                <Legend formatter={k => (k === 'base' ? 'Nómina base' : 'Extras')} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="base"   stackId="a" fill={BASE_COLOR} />
                <Bar dataKey="extras" stackId="a" fill={EXTRA_COLOR} radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <p className="sa-pay-note">
              La nómina base se calcula con los importes actuales para todos los meses; los extras son los registrados en cada mes.
            </p>
          </>
        )}
    </div>
  )
}

// ─── Fichas de persona ──────────────────────────────────────────────────────
const PERSONAL_FIELDS = [
  { key: 'full_name',  label: 'Nombre y apellidos' },
  { key: 'dni',        label: 'DNI' },
  { key: 'birth_date', label: 'Fecha de nacimiento', type: 'date' },
  { key: 'address',    label: 'Dirección' },
  { key: 'phone',      label: 'Teléfono', type: 'tel' },
  { key: 'email',      label: 'Email', type: 'email' },
  { key: 'iban',       label: 'IBAN', placeholder: 'ES00 0000 0000 0000 0000 0000' },
]

// El IBAN se guarda sin espacios; se muestra en bloques de 4
const fmtPersonal = (field, value) =>
  !value ? '—'
    : field.type === 'date' ? fmtDate(value)
    : field.key === 'iban' ? value.replace(/(.{4})/g, '$1 ').trim()
    : value

function PersonCards({ people, selected, onSelect }) {
  return (
    <div className="sa-pay-chips">
      {/* 27/11: «Todos» vuelve a ver a todo el mundo junto sin salir de la página */}
      <button className={`sa-pay-chip${!selected ? ' sa-pay-chip--active' : ''}`} onClick={() => onSelect(null)} aria-pressed={!selected}>
        Todos
      </button>
      {people.map(p => {
        const isSel = selected === p.id
        return (
          <button
            key={p.id}
            className={`sa-pay-chip${isSel ? ' sa-pay-chip--active' : ''}${p.active ? '' : ' sa-pay-chip--inactive'}`}
            style={{ '--card-color': p.color }}
            onClick={() => onSelect(isSel ? null : p.id)}
            aria-expanded={isSel}
            title={`${typeLabel(p.type)}${p.active ? '' : ' · inactivo'}`}
          >
            <span className="sa-pay-dot" style={{ background: p.color }} />
            {p.name}
          </button>
        )
      })}
    </div>
  )
}

function PersonFile({ person, row, personal, onSaved }) {
  const [editing,  setEditing]  = useState(false)
  const [form,     setForm]     = useState(personal)
  const [saving,   setSaving]   = useState(false)
  const [feedback, setFeedback] = useState('')

  useEffect(() => { setForm(personal); setEditing(false) }, [person.id])

  async function handleSave(e) {
    e.preventDefault()
    setSaving(true)
    try {
      await savePayrollPersonal(person.id, form)
      await onSaved()
      setEditing(false)
      setFeedback('✓ Ficha guardada')
    } catch (err) {
      setFeedback(`✗ ${err.message}`)
    } finally {
      setSaving(false)
      setTimeout(() => setFeedback(''), 2800)
    }
  }

  return (
    <div className="sa-pay-file" style={{ '--card-color': person.color }}>
      <div className="sa-pay-file__head">
        <div>
          <h3 className="sa-pay-file__title">Ficha de {person.name}</h3>
          <p className="sa-pay-file__meta">
            {typeLabel(person.type)}{person.active ? '' : ' · inactivo'}
            {' · '}Total mes: <strong>{row ? fmtEur(row.total) : '—'}</strong>
            {' · '}Horas extra: <strong>{row && row.hours ? `${fmtHours(row.hours)} h` : '0 h'}</strong>
            {row?.absent && <>{' · '}<span className="sa-pay-tag sa-pay-tag--absent">sin asistencia este mes</span></>}
          </p>
        </div>
        {!editing && (
          <button className="sa-pay-action" onClick={() => { setForm(personal); setEditing(true) }}>Editar</button>
        )}
      </div>

      {editing ? (
        <form onSubmit={handleSave}>
          <div className="sa-pay-file__grid">
            {PERSONAL_FIELDS.map(f => (
              <label key={f.key} className="sa-pay-file__field">
                <span>{f.label}</span>
                <input
                  type={f.type || 'text'} maxLength={200} className="sa-pay-file__input"
                  placeholder={f.placeholder}
                  value={form[f.key] || ''}
                  onChange={e => setForm(v => ({ ...v, [f.key]: e.target.value }))}
                />
              </label>
            ))}
          </div>
          <div className="sa-pay-actions">
            <button type="submit" className="sa-list-save__btn" disabled={saving}>{saving ? 'Guardando…' : 'Guardar ficha'}</button>
            <button type="button" className="sa-pay-action" onClick={() => setEditing(false)}>Cancelar</button>
          </div>
        </form>
      ) : (
        <dl className="sa-pay-file__grid">
          {PERSONAL_FIELDS.map(f => (
            <div key={f.key} className="sa-pay-file__item">
              <dt>{f.label}</dt>
              <dd>{fmtPersonal(f, personal[f.key])}</dd>
            </div>
          ))}
        </dl>
      )}
      {feedback && <p className="sa-pay-feedback">{feedback}</p>}
      <p className="sa-pay-note">Datos personales: solo visibles para socios. No los compartas fuera de la app.</p>
    </div>
  )
}

// ─── Pagos del mes de una persona (en la ficha desplegada) ──────────────────
// Controles finos: nómina, horas extra, efectivo del pago mixto y pagos parciales (con ✕).
function CashPlanInput({ row, month, busy, run, value }) {
  const [v, setV] = useState(value != null ? String(value) : '')
  useEffect(() => { setV(value != null ? String(value) : '') }, [value, row.id])
  const n = parseFloat(String(v).replace(',', '.')) || 0
  const cambiado = Math.abs(n - (parseFloat(value) || 0)) > 0.005
  return (
    <div>
      <span className="sa-pay-person-pay__label">De lo que falta ({fmtEur(row.outstanding)}), en efectivo</span>
      <input type="number" min="0" step="0.01" className="sa-pay-input" placeholder="0" value={v} onChange={e => setV(e.target.value)} style={{ maxWidth: 110 }} />
      {cambiado && (
        <button type="button" className="sa-pay-action" disabled={busy}
          onClick={() => run(() => setPayrollCashPlan(month, row.id, n), n > 0 ? `✓ ${row.name}: ${fmtEur(n)} en efectivo y ${fmtEur(Math.max(0, row.outstanding - n))} por transferencia` : `✓ ${row.name}: todo por transferencia`)}>
          Guardar
        </button>
      )}
    </div>
  )
}

// ─── «Que no se me olvide» (02/12, Álvaro) ───────────────────────────────────
// Notas fijas arriba de Nóminas, en todos los meses. No suman ni salen en los informes; solo socios.
function Recordatorios({ list, busy, run }) {
  const [texto, setTexto] = useState('')
  async function guardar(e) {
    e.preventDefault()
    const ok = await run(() => addPayrollReminder(texto.trim()), '✓ Recordatorio guardado')
    if (ok !== false) setTexto('')
  }
  return (
    <div className="sa-socios">
      <b>📌 Que no se me olvide</b> <span className="sa-pay-muted">(solo socios; no suma ni sale en los informes)</span>
      {list.length > 0 && (
        <ul className="sa-pay-person-pay__list">
          {list.map(x => (
            <li key={x.id}>
              {x.text} <span className="sa-pay-muted">· {fmtDate(x.date)}</span>
              <button type="button" className="sa-pay-filter__clear" disabled={busy} aria-label="Quitar recordatorio"
                onClick={() => window.confirm('¿Quitar este recordatorio?') && run(() => deletePayrollReminder(x.id), '✓ Recordatorio quitado')}>✕</button>
            </li>
          ))}
        </ul>
      )}
      <form className="sa-socios__add" onSubmit={guardar}>
        <input type="text" maxLength={500} className="sa-pay-file__input" placeholder="Nuevo recordatorio" value={texto} onChange={e => setTexto(e.target.value)} />
        <button type="submit" className="sa-pay-action" disabled={busy || !texto.trim()}>Añadir</button>
      </form>
    </div>
  )
}

// ─── Cuenta del mes (02/12, Álvaro) ──────────────────────────────────────────
// Paso a paso y en neto: lo que le toca − lo pagado = lo que falta (o lo que cobró de más).
function cuentaDelMes(r) {
  const suma = [], pagos = []
  const ajustes = r.adjustments || []
  const ce = r.cash_total == null ? (r.contract_extra || 0) : 0
  const base = r.total - (r.extras || 0) - ce - ajustes.reduce((t, x) => t + x.amount, 0)
  suma.push([r.cash_total != null ? 'Acuerdo del mes (banco + efectivo)' : r.absent ? 'Sin asistencia' : 'Importe normal del mes', base])
  if (ce > 0.005) suma.push(['Horas fuera de contrato', ce])
  if (r.extras > 0.005) suma.push([`Horas extra (${fmtHours(r.hours)} h)`, r.extras])
  ajustes.forEach(x => suma.push([x.note, x.amount]))
  if (r.payment?.amount != null) pagos.push([`Remesa${r.payment.date ? ` del ${fmtDate(r.payment.date)}` : ''}`, r.payment.amount])
  ;(r.partials || []).forEach(x => pagos.push([`${formaPago(x.method).label} del ${fmtDate(x.date)}: ${x.note}`, x.amount]))
  if (r.cash_paid) pagos.push([`Efectivo del ${fmtDate(r.cash_paid.date)}`, r.cash_paid.amount])
  ajustes.filter(x => x.amount > 0 && x.paid).forEach(x => pagos.push([`Pagado: ${x.note}`, x.amount]))
  const falta = Math.max(0, r.outstanding || 0)
  const resto = Math.round((r.total - pagos.reduce((t, x) => t + x[1], 0) - falta) * 100) / 100
  if (resto > 0.01) pagos.push(['Marcado como pagado a mano', resto])
  return { suma, pagos, total: r.total, falta, deMas: resto < -0.01 ? -resto : 0 }
}

function CuentaDelMes({ row, tabla = 'sa-pay-table' }) {
  const c = cuentaDelMes(row)
  const num = tabla === 'pr-table' ? 'num' : 'sa-pay-num'
  return (
    <table className={tabla}>
      <tbody>
        {c.suma.map(([t, n], i) => <tr key={`s${i}`}><td>{i > 0 && n > 0 ? '+ ' : n < 0 ? '− ' : ''}{t}</td><td className={num}>{fmtEur(Math.abs(n))}</td></tr>)}
        <tr><td><strong>Le toca (neto)</strong></td><td className={num}><strong>{fmtEur(c.total)}</strong></td></tr>
        {c.pagos.map(([t, n], i) => <tr key={`p${i}`}><td>− {t}</td><td className={num}>{fmtEur(n)}</td></tr>)}
        <tr>
          <td><strong>{c.deMas ? 'Cobró de más' : c.falta > 0.01 ? 'Falta pagarle' : 'Todo pagado ✓'}</strong></td>
          <td className={num}><strong>{c.deMas ? fmtEur(c.deMas) : c.falta > 0.01 ? fmtEur(c.falta) : ''}</strong></td>
        </tr>
      </tbody>
    </table>
  )
}

// ─── Ajustes del mes (02/12, Álvaro) ─────────────────────────────────────────
// Sumar o restar dinero neto a una persona este mes, con su motivo (mitad de un curso, regularizar…).
function AjustesMes({ row, month, busy, run }) {
  const [signo, setSigno] = useState('+')
  const [importe, setImporte] = useState('')
  const [motivo, setMotivo] = useState('')
  const [via, setVia] = useState('transferencia')
  const n = Math.abs(parseFloat(String(importe).replace(',', '.')) || 0)
  async function guardar(e) {
    e.preventDefault()
    const ok = await run(
      () => addPayrollAdjustment(month, { person: row.id, amount: signo === '-' ? -n : n, note: motivo.trim(), via }),
      `✓ ${row.name}: ajuste guardado`,
    )
    if (ok !== false) { setImporte(''); setMotivo('') }
  }
  return (
    <div className="sa-socios">
      <b>Ajustes de {monthLabel(month).toLowerCase()} (neto)</b>
      {row.adjustments?.length > 0 && (
        <ul className="sa-pay-person-pay__list">
          {row.adjustments.map(x => (
            <li key={x.id}>
              <b>{x.amount > 0 ? '+' : '−'}{fmtEur(Math.abs(x.amount))}</b> · {x.note}
              {x.amount > 0 ? (
                <button type="button" className="sa-pay-action" disabled={busy}
                  onClick={() => run(() => setPayrollAdjustmentPaid(month, x.id, !x.paid), x.paid ? '✓ Ajuste pendiente' : '✓ Ajuste pagado')}>
                  {x.paid ? `✓ Pagado por ${x.via}` : `Marcar pagado (${x.via})`}
                </button>
              ) : <span className="sa-pay-muted"> · se descuenta de lo que cobra</span>}
              <button type="button" className="sa-pay-filter__clear" disabled={busy} aria-label="Borrar ajuste"
                onClick={() => window.confirm(`¿Borrar el ajuste «${x.note}»?`) && run(() => deletePayrollAdjustment(month, x.id), '✓ Ajuste borrado')}>✕</button>
            </li>
          ))}
        </ul>
      )}
      <form className="sa-socios__add" onSubmit={guardar}>
        <select className="sa-pay-input sa-pay-mode" value={signo} onChange={e => setSigno(e.target.value)} aria-label="Sumar o descontar">
          <option value="+">Sumar</option>
          <option value="-">Descontar</option>
        </select>
        <input type="text" inputMode="decimal" className="sa-pay-input" placeholder="€ netos" value={importe} onChange={e => setImporte(e.target.value)} />
        <input type="text" maxLength={300} className="sa-pay-file__input" placeholder="Motivo" value={motivo} onChange={e => setMotivo(e.target.value)} />
        {signo === '+' && (
          <select className="sa-pay-input sa-pay-mode" value={via} onChange={e => setVia(e.target.value)} aria-label="Cómo se paga">
            <option value="transferencia">🏦 transferencia</option>
            <option value="efectivo">💶 efectivo</option>
          </select>
        )}
        <button type="submit" className="sa-pay-action" disabled={busy || n < 0.01 || !motivo.trim()}>Guardar ajuste</button>
      </form>
    </div>
  )
}

function PersonPayments({ row, month, busy, run, onToggleNomina, extrasVia = {}, cashPlan = {} }) {
  const absenceBtn = row.base_nominal != null && (
    <button
      className={`sa-pay-action${row.absent ? ' sa-pay-action--on' : ''}`} disabled={busy}
      title="La nómina base de este mes no se reporta; el mes siguiente vuelve a contar"
      onClick={() => run(
        () => setPayrollAbsence(month, row.id, !row.absent),
        row.absent ? `✓ ${row.name}: asistencia restaurada` : `✓ ${row.name}: sin asistencia este mes`,
      )}
    >{row.absent ? 'Quitar sin asistencia' : 'Sin asistencia este mes'}</button>
  )
  const hasHours = row.pending + row.paid > 0
  const allPaid  = hasHours && row.pending === 0
  return (
    <div className="sa-pay-person-pay">
      <div className="sa-pay-person-pay__head">
        <h4 className="sa-pay-person-pay__title">Pagos de {monthLabel(month).toLowerCase()}</h4>
        {absenceBtn}
      </div>
      <div className="sa-pay-person-pay__grid">
        {row.nomina_status && (
          <div>
            <span className="sa-pay-person-pay__label">Nómina {fmtEur(row.base)}</span>
            <button
              className={`sa-pay-status sa-pay-status--btn sa-pay-status--${row.nomina_status}`} disabled={busy}
              title={row.payment ? 'Pulsa para quitar el pago' : 'Pulsa para marcar la nómina como pagada'}
              onClick={() => onToggleNomina(row)}
            >{{ pagado: 'Pagado', parcial: 'Parcial', pendiente: 'Pendiente' }[row.nomina_status]}</button>
            {row.payment && (
              <span className="sa-pay-paid">
                {' '}{row.payment.amount != null ? `banco ${fmtEur(row.payment.amount)}` : 'marcado a mano'}
                {row.payment.date ? ` · ${fmtDate(row.payment.date)}` : ''}
              </span>
            )}
            {row.difference != null && Math.abs(row.difference) > 0.01 && (
              <span className="sa-pay-warn"> · dif. {row.difference > 0 ? '+' : ''}{fmtEur(row.difference)}</span>
            )}
          </div>
        )}
        {hasHours && (
          <div>
            <span className="sa-pay-person-pay__label">Horas extra {fmtEur(row.extras)} · {fmtHours(row.hours)} h</span>
            <button
              className={`sa-pay-status sa-pay-status--btn sa-pay-status--${allPaid ? 'pagado' : row.partial_extras > 0 ? 'parcial' : 'pendiente'}`}
              disabled={busy}
              onClick={() => run(
                () => setOvertimeStatus({ month, professor: row.id }, allPaid ? 'pendiente' : 'pagado'),
                allPaid ? `✓ ${row.name}: extras pendientes` : `✓ ${row.name}: extras pagados`,
              )}
            >{allPaid ? 'Pagado' : row.partial_extras > 0 ? `Parcial · falta ${fmtEur(row.extras_outstanding)}` : 'Pendiente'}</button>
          </div>
        )}
        {/* 30/11: las horas fuera de contrato, aparte o en la nómina (las horas extra van línea a línea en el detalle) */}
        {row.pay_mode === 'nomina' && row.cash_total == null && (row.contract_extra || 0) > 0.005 && (
          <div>
            <span className="sa-pay-person-pay__label">Fuera de contrato {fmtEur(row.contract_extra)}</span>
            <select
              className="sa-pay-input sa-pay-mode" disabled={busy} value={extrasVia[row.id] || ''}
              title="Por dónde se pagan este mes las horas fuera de contrato (las horas extra, en «Se paga» de cada línea)"
              onChange={e => run(() => setPayrollExtrasVia(month, row.id, e.target.value), `✓ ${row.name}: ${e.target.value ? `aparte, por ${e.target.value}` : 'en la nómina'}`)}
            >
              <option value="">van en la nómina</option>
              <option value="transferencia">🏦 aparte, por transferencia</option>
              <option value="efectivo">💶 aparte, en efectivo</option>
            </select>
          </div>
        )}
        {/* 30/11: de lo que falta, cuánto se le da en efectivo (el resto va por su vía normal) */}
        {row.pay_mode !== 'nomina' && (row.outstanding > 0.01 || cashPlan[row.id]) && (
          <CashPlanInput row={row} month={month} busy={busy} run={run} value={cashPlan[row.id]} />
        )}
        {row.cash_total != null && (
          <div>
            <span className="sa-pay-person-pay__label">
              Efectivo pactado {fmtEur(row.cash_paid ? row.cash_paid.amount : row.cash_due)}
              {!row.cash_paid && row.cash_estimated ? ' (estimado)' : ''}
            </span>
            <button
              className={`sa-pay-status sa-pay-status--btn sa-pay-status--${row.cash_paid ? 'pagado' : 'pendiente'}`}
              disabled={busy || (!row.cash_paid && row.cash_due <= 0)}
              onClick={() => run(
                () => setPayrollCash(month, row.id, !row.cash_paid, row.cash_due),
                row.cash_paid ? `✓ ${row.name}: efectivo pendiente` : `✓ ${row.name}: efectivo entregado`,
              )}
            >{row.cash_paid ? `Entregado ${fmtDate(row.cash_paid.date).slice(0, 5)}` : 'Pendiente'}</button>
          </div>
        )}
      </div>
      <div className="sa-socios">
        <b>Cuenta de {monthLabel(month).toLowerCase()}</b>
        <CuentaDelMes row={row} />
      </div>
      <AjustesMes key={row.id} row={row} month={month} busy={busy} run={run} />
      {row.partials?.length > 0 && (
        <ul className="sa-pay-person-pay__list">
          {row.partials.map(x => (
            <li key={x.id}>
              {formaPago(x.method).icon} {fmtEur(x.amount)} por {formaPago(x.method).label} · {x.concept === 'extras' ? 'horas extra' : 'nómina'} · {fmtDate(x.date)}
              <span className="sa-pay-muted"> · {x.note}</span>
              <button
                className="sa-pay-filter__clear" disabled={busy} aria-label="Borrar pago parcial"
                onClick={() => {
                  if (!window.confirm(`¿Borrar el pago por ${formaPago(x.method).label} de ${fmtEur(x.amount)} de ${row.name}?`)) return
                  run(() => deletePayrollPartial(month, x.id), '✓ Pago parcial borrado')
                }}
              >✕</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// Texto del desglose del efectivo (para el tooltip de la tabla)
function cashDetail(r) {
  const parts = (r.partials || []).map(x => `${fmtEur(x.amount)} ${x.concept === 'extras' ? 'extras' : 'nómina'} por ${formaPago(x.method).label} ${fmtDate(x.date)} — ${x.note}`)
  if (r.cash_paid) parts.unshift(`${fmtEur(r.cash_paid.amount)} efectivo pactado ${fmtDate(r.cash_paid.date)}`)
  return parts.join('\n')
}

// ─── Informe para imprimir / guardar como PDF ───────────────────────────────
// Se monta directamente en <body> y está oculto en pantalla; al imprimir con printReport()
// es lo único visible (ver SuperAdminPage.css), así no salen páginas en blanco.
// 30/11: las nóminas son del club (no de la Rocoteca): nombre legal y CIF en todos los documentos de Nóminas
const CLUB_NAME = 'Club Deportivo Elemental RocoMadrid Escalada en Tetuán'
const CLUB_CIF  = 'G23915655'
const CLUB_LOGO = 'https://rocomadrid.com/wp-content/uploads/2026/03/logo-estilo-retro1.png'

function reportRef(month, person) {
  return `NOM-${month}-${person ? person.id.toUpperCase() : 'GENERAL'}`
}

// 27/11: «Ya pagado y lo que falta»: por persona, lo que se le ha pagado este mes (remesa, Bizum,
// transferencias, efectivo) y lo que queda, con la vía por la que se le paga lo que falta.
function PagadoYPendiente({ rows, enEfectivo, efectivoDe }) {
  const filas = rows.filter(r => r.total > 0.01).map(r => {
    const hechos = []
    if (r.payment?.amount != null) hechos.push({ icon: '🏦', label: 'remesa', amount: r.payment.amount, date: r.payment.date })
    else if (r.payment) hechos.push({ icon: '✓', label: 'nómina marcada', amount: null, date: r.payment.date })
    ;(r.partials || []).forEach(x => hechos.push({ icon: formaPago(x.method).icon, label: formaPago(x.method).label, amount: x.amount, date: x.date }))
    if (r.cash_paid) hechos.push({ icon: '💶', label: 'efectivo pactado', amount: r.cash_paid.amount, date: r.cash_paid.date })
    const pendiente = Math.max(0, r.outstanding || 0)
    let via = 'transferencia'
    if (r.pay_mode === 'nomina') via = r.payment ? (r.cash_total != null ? 'efectivo' : 'efectivo / transferencia') : (efectivoDe(r) > 0 ? 'remesa + efectivo' : 'remesa')
    else if (enEfectivo(r)) via = 'efectivo'
    return { r, hechos, pendiente, via }
  })
  const totalPend = filas.reduce((s, f) => s + f.pendiente, 0)
  const totalPag  = filas.reduce((s, f) => s + Math.max(0, f.r.total - f.pendiente), 0)
  return (
    <>
      <h2 className="pr-title">3. Ya pagado y lo que falta</h2>
      <table className="pr-table">
        <thead>
          <tr><th>Persona</th><th className="num">Total</th><th>Ya pagado</th><th className="num">Falta</th><th>Lo que falta, por</th></tr>
        </thead>
        <tbody>
          {filas.map(({ r, hechos, pendiente, via }) => (
            <tr key={r.id}>
              <td className="nowrap">{r.name}</td>
              <td className="num">{fmtEur(r.total)}</td>
              <td>{hechos.length ? hechos.map((h, i) => (
                <span key={i} className="nowrap">{i > 0 && ' · '}{h.icon} {h.amount != null ? fmtEur(h.amount) : ''} {h.label}{h.date ? ` ${fmtDate(h.date).slice(0, 5)}` : ''}</span>
              )) : <span className="pr-muted">—</span>}</td>
              <td className="num">{pendiente > 0.01 ? <strong>{fmtEur(pendiente)}</strong> : '✓'}</td>
              <td>{pendiente > 0.01 ? via : ''}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td>Total</td><td className="num">{fmtEur(totalPag + totalPend)}</td><td>pagado {fmtEur(totalPag)}</td><td className="num">{fmtEur(totalPend)}</td><td /></tr>
        </tfoot>
      </table>
    </>
  )
}

// Informe del mes (general): todos agrupados por cómo cobran, con el cálculo de cada importe, y
// al final cuánto sale por remesa (nóminas), por transferencias y en efectivo.
const GRUPOS_COBRO = [
  { id: 'nomina', title: 'Por nómina (gestoría)', desc: 'Neto del recibo + horas fuera de contrato + horas extra (dentro de la nómina). Todo en neto.' },
  { id: 'horas',  title: 'Por transferencia · por horas', desc: 'Horas/semana pactadas × €/h × 4 semanas + horas extra.' },
  { id: 'fijo',   title: 'Por transferencia · importe fijo', desc: 'Importe acordado + horas extra.' },
]

function InformePorFormaDeCobro({ rows, config, gestoria }) {
  const efectivoDe = r => r.cash_total != null ? (r.cash_paid ? r.cash_paid.amount : (r.cash_due || 0)) : 0
  // 27/11: quien cobra por horas o fijo puede cobrar en efectivo (Configuración › Cómo cobra)
  const enEfectivo = r => r.pay_mode !== 'nomina' && config?.pay_channel?.[r.id] === 'efectivo'
  const vias = { remesa: 0, transferencia: 0, efectivo: 0 }
  rows.forEach(r => {
    const ef = efectivoDe(r)
    vias.efectivo += ef
    if (r.pay_mode === 'nomina') vias.remesa += Math.max(0, r.total - ef)
    else if (enEfectivo(r)) vias.efectivo += r.total
    else vias.transferencia += r.total
  })
  // 27/11: lo que dice la gestoría (guardado desde «Revisar nóminas de la gestoría»)
  const gest = gestoria?.amounts || null
  const enNomina = rows.filter(r => r.pay_mode === 'nomina')
  const remesaGestoria = gest ? enNomina.reduce((s, r) => s + (gest[r.id] || 0), 0) : null
  const calculo = r => {
    const via = enEfectivo(r) ? ' · en efectivo' : ''
    if (r.pay_mode === 'horas') {
      const w = parseFloat(config?.weekly_hours?.[r.id]) || 0
      return (w && r.rate != null ? `${fmtHours(w)} h × ${fmtEur(r.rate)} × 4` : 'sin horas pactadas') + via
    }
    if (r.pay_mode === 'fijo') return 'acuerdo' + via
    const partes = []
    if (r.cash_total != null) partes.push(`banco ${fmtEur(Math.max(0, r.total - efectivoDe(r)))} + efectivo ${fmtEur(efectivoDe(r))} (total pactado ${fmtEur(r.cash_total)})`)
    if (r.absent) partes.push('sin asistencia')
    return partes.join(' · ')
  }

  return (
    <section className="pr-section">
      <h2 className="pr-title">1. Qué se paga a cada persona y cómo</h2>
      {GRUPOS_COBRO.map(g => {
        const lista = rows.filter(r => (r.pay_mode || 'nomina') === g.id)
        if (!lista.length) return null
        const sub = lista.reduce((s, r) => s + r.total, 0)
        return (
          <div key={g.id} className="pr-grupo">
            <h3 className="pr-subtitle">{g.title} · {fmtEur(sub)}</h3>
            <p className="pr-muted">{g.desc}</p>
            <table className="pr-table">
              <thead>
                <tr>
                  <th>Persona</th>
                  <th className="num">{g.id === 'nomina' ? 'Nómina' : 'Importe'}</th>
                  {g.id === 'nomina' && <th className="num">Fuera de contrato</th>}
                  <th className="num">Horas extra</th>
                  <th className="num">Extras</th>
                  <th className="num">Total</th>
                  {g.id === 'nomina' && gest && <th className="num">Gestoría</th>}
                  {g.id === 'nomina' && gest && <th className="num">Dif.</th>}
                  <th>Cálculo / cómo se paga</th>
                </tr>
              </thead>
              <tbody>
                {lista.map(r => {
                  // Lo que debería ir por banco (sin el efectivo del pago mixto) frente a lo de la gestoría
                  const porBanco = Math.max(0, r.total - efectivoDe(r))
                  const dif = gest && gest[r.id] != null ? Math.round((gest[r.id] - porBanco) * 100) / 100 : null
                  return (
                    <tr key={r.id}>
                      <td className="nowrap">{r.name}{r.type !== 'profesor' && <span className="pr-tag">{typeLabel(r.type)}</span>}</td>
                      <td className="num">{r.base == null ? '—' : fmtEur(r.base - (r.contract_extra || 0))}</td>
                      {g.id === 'nomina' && <td className="num">{r.contract_extra ? fmtEur(r.contract_extra) : '—'}</td>}
                      <td className="num">{r.hours ? fmtHours(r.hours) : '—'}</td>
                      <td className="num">{r.extras ? fmtEur(r.extras) : '—'}</td>
                      <td className="num"><strong>{fmtEur(r.total)}</strong></td>
                      {g.id === 'nomina' && gest && <td className="num">{gest[r.id] != null ? fmtEur(gest[r.id]) : 'no está'}</td>}
                      {g.id === 'nomina' && gest && <td className={`num${dif != null && Math.abs(dif) > 0.01 ? ' pr-warn' : ''}`}>{dif == null ? '—' : Math.abs(dif) <= 0.01 ? '✓' : `${dif > 0 ? '+' : ''}${fmtEur(dif)}`}</td>}
                      <td>{calculo(r)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      })}

      <h2 className="pr-title">2. Cuánto sale por cada vía</h2>
      <table className="pr-table pr-vias">
        <tbody>
          <tr><td>Remesa de nóminas (gestoría, por banco) · según Blokes</td><td className="num">{fmtEur(vias.remesa)}</td></tr>
          {gest && (
            <tr className={Math.abs(remesaGestoria - vias.remesa) > 0.01 ? 'pr-warn' : ''}>
              <td>Remesa según la gestoría{Math.abs(remesaGestoria - vias.remesa) > 0.01
                ? ` · diferencia ${remesaGestoria - vias.remesa > 0 ? '+' : ''}${fmtEur(remesaGestoria - vias.remesa)}: revisa las filas marcadas antes de mandar la remesa`
                : ' · ✓ coincide'}</td>
              <td className="num">{fmtEur(remesaGestoria)}</td>
            </tr>
          )}
          <tr><td>Transferencias (por horas y fijos)</td><td className="num">{fmtEur(vias.transferencia)}</td></tr>
          <tr><td>Efectivo</td><td className="num">{fmtEur(vias.efectivo)}</td></tr>
        </tbody>
        <tfoot>
          <tr><td>Total del mes</td><td className="num">{fmtEur(vias.remesa + vias.transferencia + vias.efectivo)}</td></tr>
        </tfoot>
      </table>
      {!gest && enNomina.length > 0 && (
        <p className="pr-note">Sin comparar con la gestoría: en «🔍 Revisar nóminas de la gestoría» sube su PDF (se guarda solo).</p>
      )}

      <PagadoYPendiente rows={rows} enEfectivo={enEfectivo} efectivoDe={efectivoDe} />
      <p className="pr-note">
        Todos los importes son netos. Si alguien tiene huelga o baja, su nómina también baja: compruébalo con
        «Revisar nóminas de la gestoría».
      </p>
    </section>
  )
}

// ─── Hoja de control del mes (29/11, Álvaro) ─────────────────────────────────
// El informe general («Nom. RM <mes>») es una lista para ir marcando: qué se paga por la remesa de
// la gestoría, por transferencia y en efectivo, cada línea con su cuenta exacta, lo ya pagado
// descontado, ✓ si ya está pagado en Blokes o ☐ si falta. Lo de la gestoría va junto a la remesa.
// 30/11 (Álvaro): lo que se paga APARTE de lo habitual de la persona, línea a línea: las horas extra
// con «Se paga» (e.via) distinto de su vía normal y, en quien cobra por nómina, las horas fuera de
// contrato si extrasVia[persona] está puesto. Devuelve { transferencia: [...], efectivo: [...] }.
function partesAparte(r, entries, extrasVia = {}, normal = '') {
  const out = { transferencia: [], efectivo: [] }
  const ce = r.contract_extra || 0
  if (r.pay_mode === 'nomina' && ce > 0.005 && out[extrasVia[r.id]]) {
    out[extrasVia[r.id]].push({ txt: `fuera de contrato ${fmtEur(ce)}`, importe: ce, horas: 0, contrato: true, falta: Math.min(ce, r.nomina_outstanding || 0) })
  }
  entries.filter(e => e.professor === r.id && out[e.via] && e.via !== normal).forEach(e => out[e.via].push({
    txt: `${fmtHours(e.hours)} h del ${fmtDate(e.date).slice(0, 5)}${e.reason ? ` (${e.reason})` : ''} ${fmtEur(e.amount || 0)}`,
    importe: e.amount || 0, horas: e.hours, falta: e.status === 'pagado' ? 0 : (e.amount || 0),
  }))
  return out
}
const sumaDe = (ls, k) => ls.reduce((s, l) => s + (l[k] || 0), 0)

function HojaDeControl({ rows, entries = [], config, gestoria, extrasVia = {}, cashPlan = {} }) {
  const gest = gestoria?.amounts || null
  const enEfectivo = r => r.pay_mode !== 'nomina' && config?.pay_channel?.[r.id] === 'efectivo'
  const extrasTxt = (r, h = r.hours, amt = r.extras) => h > 0.001
    ? (r.rate == null && !r.extras ? ` + ${fmtHours(h)} h extra sin precio` : ` + ${fmtHours(h)} h extra ${fmtEur(amt)}`)
    : ''
  // Bloques B/C con lo que va aparte (una línea por persona y vía)
  const empujarAparte = (r, ap, nota) => ['transferencia', 'efectivo'].forEach(via => {
    if (!ap[via].length) return
    ;(via === 'efectivo' ? efect : transf).push({
      r, key: `${r.id}-aparte-${via}`, desc: `${ap[via].map(x => x.txt).join(' + ')} (${nota})`,
      importe: sumaDe(ap[via], 'importe'), falta: sumaDe(ap[via], 'falta'),
    })
  })
  const yaPagado = r => {
    const ps = r.partials || []
    if (!ps.length) return null
    const total = ps.reduce((s, x) => s + x.amount, 0)
    return { total, txt: ps.map(x => `${formaPago(x.method).label} ${fmtEur(x.amount)}`).join(' + ') }
  }
  const remesa = [], transf = [], efect = []
  const ajuste = { total: 0, falta: 0 }   // lo que cambia por usar los importes de la gestoría
  rows.filter(r => r.total > 0.005 || r.hours > 0).forEach(r => {
    const pagado = yaPagado(r)
    // 02/12: ajustes del mes. Los descuentos van en su línea normal; lo que se suma, en línea propia.
    const negs = (r.adjustments || []).filter(x => x.amount < 0)
    const menosAj = negs.map(x => ` − ${fmtEur(-x.amount)} (${x.note})`).join('')
    const menos = menosAj + (pagado ? ` − ya pagado ${fmtEur(pagado.total)} (${pagado.txt})` : '')
    ;(r.adjustments || []).filter(x => x.amount > 0).forEach(x => (x.via === 'efectivo' ? efect : transf).push({
      r, key: x.id, desc: `ajuste: ${x.note}`, importe: x.amount, falta: x.paid ? 0 : x.amount, pagadoEl: x.paid_at,
    }))
    if (r.pay_mode === 'nomina') {
      const nom = r.absent ? 'sin asistencia' : `nómina neta ${fmtEur((r.base || 0) - (r.contract_extra || 0))}`
      const fuera = r.contract_extra ? ` + fuera de contrato ${fmtEur(r.contract_extra)}` : ''
      const mixto = r.cash_total != null
      // 29/11: horas extra y horas fuera de contrato aparte este mes (la gestoría no las mete):
      // la remesa lleva solo la nómina del recibo y lo demás va por transferencia o en efectivo
      // 30/11: ahora línea a línea (cada hora extra con su «Se paga»)
      // (en el pago mixto también cuenta el «Se paga» de cada línea, p. ej. Sigurd: preparación del curso)
      const ap = partesAparte(r, entries, mixto ? {} : extrasVia)
      const apTodo = [...ap.transferencia, ...ap.efectivo]
      const ceAparte = apTodo.some(x => x.contrato)
      const apHoras = sumaDe(apTodo, 'horas'), apImp = sumaDe(apTodo, 'importe')
      const apExtras = apImp - (ceAparte ? (r.contract_extra || 0) : 0)
      // Por banco: en el pago mixto con extras dentro de la nómina, nómina + extras; si no, todo menos lo de aparte
      const extrasDentro = r.extras - apExtras, horasDentro = r.hours - apHoras
      const porBanco = mixto ? (r.extras_in_bank ? (r.base || 0) + extrasDentro : (r.base || 0)) : r.total - (r.adjust_pos || 0) - apImp
      const pendBanco = mixto
        ? Math.max(0, (r.nomina_outstanding || 0) - (r.extras_in_bank ? sumaDe(apTodo, 'falta') : 0))
        : Math.max(0, (r.outstanding || 0) - (r.adjust_outstanding || 0) - sumaDe(apTodo, 'falta'))
      // 30/11: lo que se paga de verdad es lo de la gestoría (huelga, retenciones de las extras…):
      // si está, manda; la línea dice el descuento. Con la remesa ya cargada, manda lo que pagó el banco.
      const g = gest && gest[r.id] != null && !r.payment ? gest[r.id] : null
      const dg = g != null ? Math.round((g - porBanco) * 100) / 100 : 0
      const txtG = Math.abs(dg) > 0.005 ? (dg < 0 ? ` − descuento de la gestoría ${fmtEur(-dg)}` : ` + ajuste de la gestoría ${fmtEur(dg)}`) : ''
      const faltaG = pendBanco > 0.01 ? Math.max(0, pendBanco + dg) : pendBanco
      ajuste.total += dg; ajuste.falta += faltaG - pendBanco
      const enNom = mixto && !r.extras_in_bank ? '' : extrasTxt(r, horasDentro, extrasDentro)
      remesa.push({ r, desc: `${nom}${ceAparte ? '' : fuera}${enNom}${txtG}${mixto ? '' : menos}`, importe: g != null ? g : porBanco, blokes: porBanco, falta: faltaG, sinGestoria: !!gest && gest[r.id] == null && !r.payment, pagadoEl: r.payment?.date })
      empujarAparte(r, ap, 'aparte de la nómina: la gestoría no lo incluye')
      if (mixto) {
        // Si sus extras van en el efectivo, lo que se paga aparte no entra en él
        const apEnEf = r.extras_in_bank ? 0 : apExtras
        let ef = r.cash_paid ? r.cash_paid.amount : Math.max(0, (r.cash_due || 0) - apEnEf)
        let faltaEf = r.cash_paid ? 0 : Math.max(0, (r.extras_outstanding ?? ef) - (r.extras_in_bank ? 0 : sumaDe(apTodo, 'falta')))
        let nota = r.cash_estimated ? ' (estimado hasta la remesa)' : ''
        // Con lo de la gestoría, el efectivo es lo que falta hasta el total pactado sobre su nómina real
        if (g != null && !r.cash_paid && r.cash_estimated) {
          const nominaReal = g - (r.extras_in_bank ? extrasDentro : 0)
          const efReal = Math.max(0, Math.round((r.cash_total - nominaReal + (r.adjust_neg || 0) + (r.extras_in_bank ? 0 : extrasDentro)) * 100) / 100)
          ajuste.total += efReal - ef; ajuste.falta += efReal - faltaEf
          ef = efReal; faltaEf = efReal; nota = ' (según la nómina de la gestoría)'
        }
        efect.push({ r, desc: `hasta el total pactado de ${fmtEur(r.cash_total)}${r.extras_in_bank ? '' : extrasTxt(r, horasDentro, extrasDentro)}${menos}${nota}`, importe: ef, falta: faltaEf, pagadoEl: r.cash_paid?.date })
      }
      return
    }
    let calc
    if (r.pay_mode === 'horas') {
      const w = parseFloat(config?.weekly_hours?.[r.id]) || 0
      calc = r.base != null ? `${fmtHours(w)} h/sem × ${fmtEur(r.rate)} × 4 = ${fmtEur(r.base)}` : ''
    } else {
      calc = r.base != null ? `fijo ${fmtEur(r.base)}` : ''
    }
    // 30/11: horas extra que se pagan por otra vía que la suya (p. ej. en efectivo a quien cobra por transferencia)
    const ap = partesAparte(r, entries, {}, enEfectivo(r) ? 'efectivo' : 'transferencia')
    const apTodo = [...ap.transferencia, ...ap.efectivo]
    const apImp = sumaDe(apTodo, 'importe'), apFalta = sumaDe(apTodo, 'falta')
    const ext = extrasTxt(r, r.hours - sumaDe(apTodo, 'horas'), r.extras - apImp)
    const desc = (calc ? calc + ext : ext.replace(/^ \+ /, '')) + (r.rate != null && !calc && r.hours > 0 ? ` (${fmtEur(r.rate)}/h)` : '') + menos
    const importeR = r.total - (r.adjust_pos || 0) - apImp, faltaR = Math.max(0, (r.outstanding || 0) - (r.adjust_outstanding || 0) - apFalta)
    // 30/11: parte de lo que falta, en efectivo (p. ej. Ana: 303 € → 203 por transferencia y 100 en efectivo).
    // Lo ya entregado en efectivo (pagos parciales en efectivo) se descuenta de esa parte.
    const plan = !enEfectivo(r) ? (parseFloat(cashPlan[r.id]) || 0) : 0
    if (plan > 0.005) {
      const efYa = (r.partials || []).filter(x => (x.method || 'efectivo') === 'efectivo').reduce((s, x) => s + x.amount, 0)
      const faltaEf = Math.min(Math.max(0, plan - efYa), faltaR)
      const faltaTr = Math.max(0, faltaR - faltaEf)
      transf.push({ r, desc: `${desc} · ${fmtEur(plan)} van en efectivo (bloque C)`, importe: importeR, falta: faltaTr })
      efect.push({ r, key: `${r.id}-plan`, desc: `parte acordada en efectivo de lo que falta (el resto, por transferencia)`, importe: plan, falta: faltaEf })
    } else if (importeR > 0.005 || !apTodo.length) {
      ;(enEfectivo(r) ? efect : transf).push({ r, desc, importe: importeR, falta: faltaR })
    }
    empujarAparte(r, ap, 'aparte de su pago habitual')
  })

  const total  = rows.reduce((s, r) => s + (r.total || 0), 0) + ajuste.total
  const falta  = rows.reduce((s, r) => s + Math.max(0, r.outstanding || 0), 0) + ajuste.falta
  const bloque = (letra, titulo, lineas, conGestoria) => {
    if (!lineas.length) return null
    const sumImp = lineas.reduce((s, l) => s + l.importe, 0)
    const sumFal = lineas.reduce((s, l) => s + Math.max(0, l.falta), 0)
    const sumBlk = conGestoria && gest ? lineas.reduce((s, l) => s + (l.blokes ?? l.importe), 0) : null
    return (
      <div className="pr-grupo">
        <h2 className="pr-title">{letra}. {titulo}</h2>
        <table className="pr-table pr-control">
          <thead>
            <tr>
              <th className="pr-control__chk" />
              <th>Persona</th>
              <th>Qué se paga</th>
              <th className="num">{conGestoria && gest ? 'Importe (gestoría)' : 'Importe'}</th>
              {conGestoria && gest && <th className="num">Calculado en Blokes</th>}
              <th className="num">Falta</th>
            </tr>
          </thead>
          <tbody>
            {lineas.map(l => {
              const dif = l.blokes != null ? Math.round((l.importe - l.blokes) * 100) / 100 : 0
              const hecho = l.falta <= 0.01
              return (
                <tr key={l.key || l.r.id} className={hecho ? 'pr-control--hecho' : ''}>
                  <td className="pr-control__chk">{hecho ? '✓' : '☐'}</td>
                  <td className="nowrap"><strong>{l.r.name}</strong></td>
                  <td>{l.desc}{hecho && l.pagadoEl ? ` · pagado ${fmtDate(l.pagadoEl).slice(0, 5)}` : ''}{l.sinGestoria ? <span className="pr-warn"> · no está en lo de la gestoría</span> : ''}</td>
                  <td className="num">{fmtEur(l.importe)}</td>
                  {conGestoria && gest && (
                    <td className="num pr-muted-cell">{Math.abs(dif) > 0.005 ? `${fmtEur(l.blokes)} (${dif > 0 ? '+' : ''}${fmtEur(dif)})` : '='}</td>
                  )}
                  <td className="num">{hecho ? '—' : <strong>{fmtEur(l.falta)}</strong>}</td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr>
              <td /><td>Total</td><td />
              <td className="num">{fmtEur(sumImp)}</td>
              {conGestoria && gest && <td className="num pr-muted-cell">{fmtEur(sumBlk)}</td>}
              <td className="num">{fmtEur(sumFal)}</td>
            </tr>
          </tfoot>
        </table>
        {conGestoria && gest && Math.abs(sumBlk - sumImp) > 0.01 && (
          <p className="pr-note">La remesa va con los importes de la gestoría ({fmtEur(sumImp)}); Blokes calculaba {fmtEur(sumBlk)}. La diferencia ({fmtEur(sumImp - sumBlk)}) son los descuentos de la gestoría (huelga, bajas, retenciones de las horas extra…), explicados en cada línea.</p>
        )}
        {conGestoria && !gest && (
          <p className="pr-note pr-warn">Todavía sin los importes de la gestoría: son los que calcula Blokes, sin descuentos. En «🔍 Revisar nóminas de la gestoría» sube su PDF (se guarda solo).</p>
        )}
      </div>
    )
  }

  return (
    <section className="pr-section">
      <div className="pr-kpis">
        <div className="pr-kpi"><span className="pr-kpi__label">Total del mes</span><span className="pr-kpi__value">{fmtEur(total)}</span></div>
        <div className="pr-kpi"><span className="pr-kpi__label">Ya pagado</span><span className="pr-kpi__value">{fmtEur(total - falta)}</span></div>
        <div className="pr-kpi pr-kpi--total"><span className="pr-kpi__label">Falta por pagar</span><span className="pr-kpi__value">{fmtEur(falta)}</span></div>
      </div>
      {bloque('A', 'Remesa de la gestoría (por banco)', remesa, true)}
      {bloque('B', 'Transferencias', transf, false)}
      {bloque('C', 'Efectivo', efect, false)}
      <p className="pr-note">☐ falta por pagar · ✓ ya pagado en Blokes. <b>Todos los importes son netos.</b> Las horas extra ya están sumadas en cada línea (detalle en el anexo).</p>
    </section>
  )
}

function PayrollReport({ month, person, personal, notes, rows, entries, totals, byId, config, gestoria, extrasVia, cashPlan = {} }) {
  const today = fmtDate(new Date().toISOString().slice(0, 10))
  const row   = person ? rows[0] : null
  // Cifras del informe: las de la persona o las totales del mes
  const sum = person
    ? { base: row?.base ?? null, hours: row?.hours ?? 0, extras: row?.extras ?? 0, total: row?.total ?? 0 }
    : totals || { base: 0, hours: 0, extras: 0, total: 0 }
  const pendingCount = entries.filter(e => e.status !== 'pagado').length

  return createPortal(
    <div className="pay-report-root" aria-hidden="true"><div className="pay-report">
      {/* ── Cabecera corporativa ── */}
      <header className="pr-header">
        <div className="pr-header__brand">
          <img src={CLUB_LOGO} alt="" className="pr-header__logo" />
          <div>
            <p className="pr-header__org">{CLUB_NAME}</p>
            <p className="pr-header__dept">CIF {CLUB_CIF} · Administración · Nóminas</p>
          </div>
        </div>
        <div className="pr-header__doc">
          <p className="pr-header__kind">{person ? 'Informe de nómina' : `Nom. RM ${monthLabel(month)}`}</p>
          <p className="pr-header__period">{monthLabel(month)}</p>
        </div>
      </header>

      <dl className="pr-meta">
        <div><dt>{person ? 'Persona' : 'Alcance'}</dt><dd>{person ? (personal.full_name || person.name) : 'Toda la plantilla'}</dd></div>
        <div><dt>Periodo</dt><dd>{monthLabel(month)}</dd></div>
        <div><dt>Referencia</dt><dd>{reportRef(month, person)}</dd></div>
        <div><dt>Fecha de emisión</dt><dd>{today}</dd></div>
      </dl>

      {/* ── Resumen en cifras (solo en el de una persona; el general lleva los suyos en la hoja de control) ── */}
      {person && <div className="pr-kpis">
        <div className="pr-kpi">
          <span className="pr-kpi__label">Nómina base (neto)</span>
          <span className="pr-kpi__value">{person && !hasBase(person.type) ? '—' : fmtEur(sum.base ?? 0)}</span>
        </div>
        <div className="pr-kpi">
          <span className="pr-kpi__label">Horas extra</span>
          <span className="pr-kpi__value">{fmtHours(sum.hours)} h</span>
        </div>
        <div className="pr-kpi">
          <span className="pr-kpi__label">Importe extras</span>
          <span className="pr-kpi__value">{fmtEur(sum.extras)}</span>
        </div>
        <div className="pr-kpi pr-kpi--total">
          <span className="pr-kpi__label">Total a percibir (neto)</span>
          <span className="pr-kpi__value">{fmtEur(sum.total)}</span>
        </div>
      </div>}

      {/* ── Datos personales ── */}
      {person && (
        <section className="pr-section">
          <h2 className="pr-title">1. Datos de la persona</h2>
          <table className="pr-kv">
            <tbody>
              {PERSONAL_FIELDS.map(f => (
                <tr key={f.key}><th>{f.label}</th><td>{fmtPersonal(f, personal[f.key])}</td></tr>
              ))}
              <tr><th>Vinculación</th><td>{typeLabel(person.type)}</td></tr>
            </tbody>
          </table>
        </section>
      )}

      {/* ── Informe general (25/11): por forma de cobro y cuánto sale por cada vía ── */}
      {/* 29/11: hoja de control (antes: por forma de cobro + vías + pagado/pendiente) */}
      {!person && <HojaDeControl rows={rows} entries={entries} config={config} gestoria={gestoria} extrasVia={extrasVia} cashPlan={cashPlan} />}

      {/* ── Nómina ── */}
      {person && <section className="pr-section">
        <h2 className="pr-title">2. Liquidación del mes</h2>
        {!row ? <p className="pr-empty">Sin nómina ni horas extra este mes.</p> : (
          <table className="pr-table">
            <thead>
              <tr>
                {person ? <th>Concepto</th> : <th>Persona</th>}
                <th className="num">Nómina base (neto)</th>
                <th className="num">Horas extra</th>
                <th className="num">€/h extra</th>
                <th className="num">Extras</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id}>
                  <td>{person ? 'Nómina mensual' : <>{r.name}{r.type !== 'profesor' && <span className="pr-tag">{typeLabel(r.type)}</span>}</>}</td>
                  <td className="num">{!hasBase(r.type) ? '—' : r.absent ? 'Sin asistencia' : fmtEur(r.base)}</td>
                  <td className="num">{fmtHours(r.hours)}</td>
                  <td className="num">{r.rate == null ? '—' : fmtEur(r.rate)}</td>
                  <td className="num">{fmtEur(r.extras)}</td>
                  <td className="num"><strong>{fmtEur(r.total)}</strong></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{person && !hasBase(person.type) ? '—' : fmtEur(sum.base ?? 0)}</td>
                <td className="num">{fmtHours(sum.hours)}</td>
                <td />
                <td className="num">{fmtEur(sum.extras)}</td>
                <td className="num">{fmtEur(sum.total)}</td>
              </tr>
            </tfoot>
          </table>
        )}
        {person && notes[person.id] && (
          <p className="pr-note"><strong>Justificación de la nómina base:</strong> {notes[person.id]}</p>
        )}
        {person && row && (
          <p className="pr-note">
            <strong>Estado del pago:</strong>{' '}
            {row.payment
              ? <>{row.outstanding > 0.01 ? 'Pago parcial' : 'Pagado'}{row.payment.date ? ` el ${fmtDate(row.payment.date)}` : ''}{row.payment.amount != null ? ` · ${fmtEur(row.payment.amount)} por banco` : ' (marcado manualmente)'}{row.outstanding > 0.01 ? ` · pendiente ${fmtEur(row.outstanding)}` : ''}</>
              : `Pendiente · ${fmtEur(row.outstanding)}`}
          </p>
        )}
        {person && row && (
          <div className="pr-grupo">
            <h3 className="pr-subtitle">Cuenta del mes</h3>
            <CuentaDelMes row={row} tabla="pr-table" />
          </div>
        )}
        {person && row && row.adjustments?.length > 0 && (
          <p className="pr-note">
            <strong>Ajustes del mes (neto):</strong>{' '}
            {row.adjustments.map(x => `${x.amount > 0 ? '+' : '−'}${fmtEur(Math.abs(x.amount))} ${x.note}`).join(' · ')}
          </p>
        )}
        {person && row && row.partials?.length > 0 && (
          <p className="pr-note">
            <strong>Pagos en efectivo:</strong>{' '}
            {row.partials.map(x => `${fmtEur(x.amount)} ${x.concept === 'extras' ? 'horas extra' : 'nómina'} por ${formaPago(x.method).label} el ${fmtDate(x.date)} (${x.note})`).join(' · ')}
          </p>
        )}
        {person && row && row.cash_total != null && (
          <p className="pr-note">
            <strong>Pago mixto:</strong> total pactado {fmtEur(row.cash_total)} · banco {fmtEur(row.payment?.amount ?? row.base)}
            {row.payment?.amount == null ? ' (previsto)' : ''} · efectivo {fmtEur(row.cash_paid ? row.cash_paid.amount : row.cash_due)}
            {row.extras_in_bank ? ' (las horas extra van en la nómina)' : ' (incluye horas extra)'}{row.cash_paid ? ` · entregado el ${fmtDate(row.cash_paid.date)}` : ' · pendiente de entregar'}
          </p>
        )}
      </section>}

      {/* ── Detalle de horas extra ── */}
      <section className="pr-section">
        <h2 className="pr-title">{person ? '3. Detalle de horas extra (con su motivo)' : `Anexo · Horas extra de ${monthLabel(month).toLowerCase()} (ya incluidas arriba)`}</h2>
        {entries.length === 0 ? <p className="pr-empty">No hay horas extra registradas este mes.</p> : (
          <>
            <table className="pr-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  {!person && <th>Persona</th>}
                  <th className="num">Horas</th>
                  <th>Motivo</th>
                  <th className="num">€/h</th>
                  <th className="num">Importe</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(e => (
                  <tr key={e.id}>
                    <td className="nowrap">{fmtDate(e.date)}</td>
                    {!person && <td className="nowrap">{byId[e.professor]?.name || e.professor}</td>}
                    <td className="num">{fmtHours(e.hours)}</td>
                    <td>{e.reason}</td>
                    <td className="num">{e.rate == null ? '—' : fmtEur(e.rate)}</td>
                    <td className="num">{fmtEur(e.amount)}</td>
                    <td><span className={`pr-status pr-status--${e.status}`}>{e.status === 'pagado' ? 'Pagado' : 'Pendiente'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="pr-note">
              {entries.length} registro{entries.length === 1 ? '' : 's'} · {pendingCount === 0 ? 'todos pagados' : `${pendingCount} pendiente${pendingCount === 1 ? '' : 's'} de pago`}.
            </p>
          </>
        )}
      </section>

      {/* ── Firmas (informe individual) ── */}
      {person && (
        <section className="pr-signatures">
          <div>
            <div className="pr-signatures__line" />
            <p>Por {CLUB_NAME}</p>
          </div>
          <div>
            <div className="pr-signatures__line" />
            <p>Conforme: {personal.full_name || person.name}</p>
          </div>
        </section>
      )}

      <footer className="pr-footer">
        <span>{CLUB_NAME} · {reportRef(month, person)}</span>
        <span>Documento confidencial{person ? ' · contiene datos personales' : ''} · uso interno</span>
      </footer>
    </div></div>,
    document.body,
  )
}

// ─── Pedido a la gestoría (25/11, Álvaro) ───────────────────────────────────
// Lo que se manda a la gestoría ANTES de que haga las nóminas: por cada persona que cobra por
// nómina, qué hay que añadir este mes (horas fuera de contrato y horas extra pendientes, con
// fecha y motivo), y los criterios fijos. Así las nóminas vienen bien y no hay que explicar
// variaciones después. Quien cobra por transferencia no aparece.
function lineasGestoria(r, entries, config, extrasVia = {}) {
  const lineas = []
  if ((r.contract_extra || 0) > 0.01 && !extrasVia[r.id]) {
    const w = parseFloat(config?.weekly_hours?.[r.id]) || 0
    const c = parseFloat(config?.contract_hours?.[r.id]) || 0
    lineas.push({
      key: 'contrato',
      que: `Horas fuera de contrato: da ${fmtHours(w)} h/semana y su contrato cubre ${fmtHours(c)} h → ${fmtHours(w - c)} h × 4 semanas`,
      horas: (w - c) * 4, rate: r.rate, importe: r.contract_extra,
    })
  }
  // 30/11: las horas extra que se pagan aparte (su «Se paga» en el detalle) no se piden a la gestoría
  entries.filter(e => e.professor === r.id && e.status !== 'pagado' && !e.via).forEach(e => lineas.push({
    key: e.id,
    // 02/12: las vacaciones se apuntan como horas extra, pero a la gestoría van con su nombre
    ...(/vacaciones/i.test(e.reason || '')
      ? { que: `Vacaciones: ${e.reason}`, horas: 0, rate: null }
      : { que: `Horas extra del ${fmtDate(e.date)}${e.reason ? ` · ${e.reason}` : ''}`, horas: e.hours, rate: e.rate }),
    importe: e.amount || 0,
  }))
  // 02/12: descuentos del mes; con total pactado (Sigurd) se descuentan de lo que va fuera de la nómina
  if (r.cash_total == null) (r.adjustments || []).filter(x => x.amount < 0).forEach(x => lineas.push({
    key: x.id, que: `Descuento: ${x.note}`, horas: 0, rate: null, importe: x.amount,
  }))
  return lineas
}

// 30/11: antes de imprimir el pedido, elegir a quién incluir y si es una rectificación de nóminas
// ya hechas (p. ej. noviembre: solo Eva y Lucía; Sigurd y Álvaro L. ya iban con sus pluses).
function PedidoPanel({ month, rows, entries, config, extrasVia, personal, sel, setSel, rect, setRect, onPrint, onClose }) {
  const enNomina = rows.filter(r => r.pay_mode === 'nomina' && r.type !== 'socio')
  const datos = enNomina.map(r => ({ r, lineas: lineasGestoria(r, entries, config, extrasVia) })).filter(d => d.lineas.length)
  const marcado = id => sel ? sel.has(id) : true
  const toggle = id => setSel(s => { const n = new Set(s || datos.map(d => d.r.id)); n.has(id) ? n.delete(id) : n.add(id); return n })
  const elegidos = datos.filter(d => marcado(d.r.id))
  return (
    <div className="sa-pay-file">
      <div className="sa-pay-file__head">
        <div>
          <h3 className="sa-pay-file__title">📨 Pedido a la gestoría · {monthLabel(month)}</h3>
          <p className="sa-pay-file__meta">Marca a quién hay que añadir algo en su nómina. Lo que la gestoría ya ha incluido (por ejemplo, como plus), desmárcalo para no pagarlo dos veces.</p>
        </div>
        <button type="button" className="sa-pay-action" onClick={onClose}>Cerrar</button>
      </div>
      {datos.length === 0 && <p className="sa-pay-muted">Este mes no hay nada que añadir a ninguna nómina.</p>}
      <ul className="sa-pedido">
        {datos.map(({ r, lineas }) => (
          <li key={r.id}>
            <label>
              <input type="checkbox" checked={marcado(r.id)} onChange={() => toggle(r.id)} />{' '}
              <b>{personal[r.id]?.full_name || r.name}</b> · {fmtEur(lineas.reduce((t, l) => t + l.importe, 0))}
            </label>
            <ul>{lineas.map(l => <li key={l.key} className="sa-pay-muted">{l.que}{l.horas ? ` · ${fmtHours(l.horas)} h × ${l.rate == null ? '—' : fmtEur(l.rate)}` : ''} = {fmtEur(l.importe)}</li>)}</ul>
          </li>
        ))}
      </ul>
      <label className="sa-pedido__rect">
        <input type="checkbox" checked={rect} onChange={e => setRect(e.target.checked)} />{' '}
        Es una <b>rectificación</b>: la gestoría ya hizo las nóminas de {monthLabel(month).toLowerCase()} y tiene que corregirlas
      </label>
      <div className="sa-pay-actions">
        <button type="button" className="sa-list-save__btn" disabled={!elegidos.length} onClick={onPrint}>
          📨 Generar PDF ({elegidos.length} {elegidos.length === 1 ? 'persona' : 'personas'})
        </button>
      </div>
    </div>
  )
}

function GestoriaPedido({ month, rows, entries, config, personal, gestoria, extrasVia = {}, sel = null, rect = false }) {
  const today = fmtDate(new Date().toISOString().slice(0, 10))
  // 30/12: desde ahora las horas se piden en BRUTO (Álvaro con Naudy). La nómina que mandó la gestoría (líquido), lo que hay que añadir (bruto) y en cuánto debería
  // quedar (aprox.: el plus lleva retenciones y el neto final lo calcula la gestoría).
  const gest = gestoria?.amounts || null
  const enNomina = rows.filter(r => r.pay_mode === 'nomina' && r.type !== 'socio' && (!sel || sel.has(r.id)))
  const datos = enNomina.map(r => ({ r, lineas: lineasGestoria(r, entries, config, extrasVia) }))
    .filter(d => !(rect || sel) || d.lineas.length)
  const total = datos.reduce((s, d) => s + d.lineas.reduce((t, l) => t + l.importe, 0), 0)

  return createPortal(
    <div className="pay-report-root" aria-hidden="true"><div className="pay-report">
      <header className="pr-header">
        <div className="pr-header__brand">
          <img src={CLUB_LOGO} alt="" className="pr-header__logo" />
          <div>
            <p className="pr-header__org">{CLUB_NAME}</p>
            <p className="pr-header__dept">CIF {CLUB_CIF} · Administración · Nóminas</p>
          </div>
        </div>
        <div className="pr-header__doc">
          <p className="pr-header__kind">{rect ? 'Rectificación de nóminas' : 'Pedido de nóminas a la gestoría'}</p>
          <p className="pr-header__period">{monthLabel(month)}</p>
        </div>
      </header>

      <dl className="pr-meta">
        <div><dt>Para</dt><dd>Soto Asesores (Naudy)</dd></div>
        <div><dt>Nóminas de</dt><dd>{monthLabel(month)}</dd></div>
        <div><dt>Referencia</dt><dd>{rect ? 'RECT' : 'PED'}-{month}</dd></div>
        <div><dt>Fecha</dt><dd>{today}</dd></div>
      </dl>

      {rect ? (
        <p className="pr-note">
          Os pedimos que <b>rectifiquéis las nóminas de {monthLabel(month).toLowerCase()}</b> de las personas siguientes, añadiendo lo que se
          indica. Las horas y su €/h son <b>BRUTOS</b>: aplicad sobre ellos las retenciones que correspondan; van como <b>«Plus Productividad»</b>. El resto de nóminas de {monthLabel(month).toLowerCase()} están bien
          como nos las mandasteis. Cuando las tengáis, ¿nos reenviáis las nóminas rectificadas y el listado para la remesa? Gracias.
        </p>
      ) : (
        <p className="pr-note">
          Os pedimos que en las nóminas de {monthLabel(month).toLowerCase()} incluyáis lo siguiente. Las horas y su €/h son <b>BRUTOS</b>: aplicad sobre ellos
          las retenciones que correspondan; van como <b>«Plus Productividad»</b>. La nómina habitual figura en neto, como referencia. Quien no aparece en la tabla lleva su nómina habitual sin cambios.
        </p>
      )}

      <section className="pr-section">
        <h2 className="pr-title">1. Qué añadir a cada nómina</h2>
        <table className="pr-table">
          <thead>
            <tr>
              <th>Trabajador/a</th>
              <th>Concepto</th>
              <th className="num">Horas</th>
              <th className="num">€/h</th>
              <th className="num">Importe bruto</th>
            </tr>
          </thead>
          <tbody>
            {datos.map(({ r, lineas }) => {
              const nombre = personal[r.id]?.full_name || r.name
              // Neto pactado de un mes normal (sin horas fuera de contrato)
              const habitual = r.base == null ? null : r.base - (r.contract_extra || 0)
              if (!lineas.length) return (
                <tr key={r.id}><td className="nowrap">{nombre}</td><td colSpan={3}>Nómina habitual, sin añadidos (neto)</td><td className="num"><strong>{habitual != null ? fmtEur(habitual) : '—'}</strong></td></tr>
              )
              const sub = lineas.reduce((t, l) => t + l.importe, 0)
              const nom = gest && gest[r.id] != null ? gest[r.id] : null
              return [
                ...lineas.map((l, i) => (
                  <tr key={`${r.id}-${l.key}`}>
                    <td className="nowrap">{i === 0 ? nombre : ''}</td>
                    <td>{l.que}</td>
                    <td className="num">{l.horas ? fmtHours(l.horas) : '—'}</td>
                    <td className="num">{l.rate == null ? '—' : fmtEur(l.rate)}</td>
                    <td className="num">{fmtEur(l.importe)}</td>
                  </tr>
                )),
                <tr key={`${r.id}-hab`}>
                  <td /><td>Nómina habitual pactada (neto)</td><td /><td />
                  <td className="num">{habitual != null ? fmtEur(habitual) : '—'}</td>
                </tr>,
                nom != null && <tr key={`${r.id}-nom`}>
                  <td /><td>Líquido de la nómina de {monthLabel(month).toLowerCase()} que nos mandasteis</td><td /><td />
                  <td className="num">{fmtEur(nom)}</td>
                </tr>,
                <tr key={`${r.id}-sub`}>
                  <td /><td>Total de las líneas de arriba (bruto)</td><td /><td />
                  <td className="num">{sub < 0 ? '' : '+ '}{fmtEur(sub)}</td>
                </tr>,
                <tr key={`${r.id}-tot`} className="pr-subtotal">
                  <td /><td>Orientativo: nómina + añadidos, antes de sus retenciones{nom != null && rect ? ' (sobre la nómina que mandasteis)' : ''}</td><td /><td />
                  <td className="num"><strong>{nom != null && rect ? fmtEur(nom + sub) : habitual != null ? fmtEur(habitual + sub) : '—'}</strong></td>
                </tr>,
              ]
            })}
          </tbody>
          <tfoot>
            <tr><td>Total de cambios (bruto)</td><td /><td /><td /><td className="num">{fmtEur(total)}</td></tr>
          </tfoot>
        </table>
      </section>

      <section className="pr-section">
        <h2 className="pr-title">2. Criterios (todos los meses)</h2>
        <ul className="pr-list">
          <li>Las horas extra y las horas fuera de contrato van <b>dentro de la nómina</b> como «Plus Productividad», y el €/h indicado es <b>bruto</b> (12 €/h brutos; 6 €/h brutos las de media tarifa): las retenciones salen de ahí.</li>
          <li>Las <b>vacaciones</b> no son horas: calculadlas vosotros según convenio (el importe de la tabla es orientativo) y ponedlas con el concepto que corresponda.</li>
          <li>Si una línea lleva un €/h distinto del habitual es un acuerdo puntual para esas horas.</li>
          <li>Los voluntarios y colaboradores <b>no van en nómina</b>: se les paga por transferencia.</li>
          <li>Si hay huelga, baja u otra incidencia, indicadla en Observaciones de la nómina.</li>
        </ul>
      </section>

      <footer className="pr-footer">
        <span>{CLUB_NAME} · PED-{month}</span>
        <span>Documento confidencial · contiene datos personales</span>
      </footer>
    </div></div>,
    document.body,
  )
}

// Imprime solo el informe: marca el body para el CSS de impresión y pone un título
// que el navegador usa como nombre del PDF.
function printReport(filename) {
  const prevTitle = document.title
  const cleanup = () => {
    document.body.classList.remove('pay-printing')
    document.title = prevTitle
    window.removeEventListener('afterprint', cleanup)
  }
  document.title = filename
  document.body.classList.add('pay-printing')
  window.addEventListener('afterprint', cleanup)
  window.print()
}

// ─── Pestaña Nóminas ────────────────────────────────────────────────────────
export default function PayrollSection() {
  const [month,    setMonth]    = useState(currentMonth)
  const [busy,     setBusy]     = useState(false)
  const [feedback, setFeedback] = useState('')

  const { data, loading, error, reload } = usePayroll(month)
  const history = usePayrollHistory(month)
  // 30/11: pagos del banco ya subidos en Tesorería (CSV), para apuntarlos sin subir nada aquí
  const bank = usePayrollBank(month)
  const [showBanco, setShowBanco] = useState(false)

  const rows    = data?.rows || []
  const totals  = data?.totals
  const entries = data?.entries || []
  const people  = data?.people || []
  const byId    = Object.fromEntries(people.map(p => [p.id, p]))
  const notes   = data?.config?.notes || {}
  const personal = data?.personal || {}

  // Ficha seleccionada: filtra las tablas a esa persona
  const [selected, setSelected] = useState(null)
  const [showRemesa, setShowRemesa] = useState(false)
  const [showPartial, setShowPartial] = useState(false)
  const [showMover, setShowMover] = useState(false)
  // 30/11: panel del pedido a la gestoría (a quién incluir y si es rectificación)
  const [showPedido, setShowPedido] = useState(false)
  const [pedidoSel, setPedidoSel]   = useState(null)
  const [pedidoRect, setPedidoRect] = useState(false)
  useEffect(() => { setPedidoSel(null) }, [month])
  const [showGestoria, setShowGestoria] = useState(false)
  const cardPeople   = sortByType(people.filter(p => p.active || rows.some(r => r.id === p.id)))
  const rowById      = Object.fromEntries(rows.map(r => [r.id, r]))
  const selPerson    = selected ? byId[selected] : null
  const [payFilter, setPayFilter] = useState('all')   // all | pending | paid
  const isPending    = r => r.outstanding > 0.01
  const isPaid       = r => r.status === 'pagado'
  const counts       = { all: rows.length, pending: rows.filter(isPending).length, paid: rows.filter(isPaid).length }
  const shownRows    = rows
    .filter(r => !selected || r.id === selected)
    .filter(r => payFilter === 'all' || (payFilter === 'pending' ? isPending(r) : isPaid(r)))
  const shownEntries = selected ? entries.filter(e => e.professor === selected) : entries
  // ✎ en el detalle de horas extra (23/11): horas y €/h puntual de una línea
  const rates = data?.config?.rates || {}
  const [editEntry, setEditEntry] = useState(null)   // { id, hours, rate }
  const guardarEntry = e => run(async () => {
    const body = {}
    if (parseFloat(editEntry.hours) !== e.hours) body.hours = parseFloat(editEntry.hours)
    const nuevo = editEntry.rate === '' ? '' : parseFloat(editEntry.rate)
    if (nuevo !== (e.rate_custom ? e.rate : '')) body.rate = nuevo
    if ((editEntry.reason ?? e.reason).trim() !== e.reason) body.reason = editEntry.reason.trim()
    if (Object.keys(body).length) await editPayrollOvertime(e.id, body)
    setEditEntry(null)
  })
  // 30/11: por dónde se paga cada línea, borrarla y añadir horas sin salir de Nóminas
  const cambiarVia = (e, via) => run(() => editPayrollOvertime(e.id, { via }),
    `✓ ${byId[e.professor]?.name}: ${fmtHours(e.hours)} h del ${fmtDate(e.date).slice(0, 5)} ${via ? `aparte, ${via === 'efectivo' ? 'en efectivo' : 'por transferencia'}` : 'con lo suyo'}`)
  const borrarEntry = e => {
    if (!window.confirm(`¿Borrar ${fmtHours(e.hours)} h de ${byId[e.professor]?.name} del ${fmtDate(e.date)} (${e.reason})? Se borra también en Supervisión.`)) return
    run(() => deleteOvertime(e.id), '✓ Línea borrada')
  }
  const [nuevaHora, setNuevaHora] = useState(null)   // { professor, date, hours, reason, rate, via }
  const abrirNuevaHora = () => setNuevaHora({
    professor: selected || '', date: todayISO().startsWith(month) ? todayISO() : `${month}-01`, hours: '', reason: '', rate: '', via: '',
  })
  const guardarNuevaHora = async ev => {
    ev.preventDefault()
    const f = nuevaHora
    const ok = await run(async () => {
      const { entry } = await createOvertime({ professor: f.professor, date: f.date, hours: parseFloat(String(f.hours).replace(',', '.')), reason: f.reason.trim() })
      const extra = {}
      if (f.rate !== '') extra.rate = parseFloat(String(f.rate).replace(',', '.'))
      if (f.via) extra.via = f.via
      if (Object.keys(extra).length) await editPayrollOvertime(entry.id, extra)
    }, `✓ ${byId[f.professor]?.name}: ${f.hours} h añadidas`)
    if (ok) setNuevaHora(null)
  }
  // Detalle plegado (23/11); se abre solo al elegir a una persona arriba
  const [verDetalle, setVerDetalle] = useState(false)
  useEffect(() => { if (selected) setVerDetalle(true) }, [selected])
  const missingRate  = shownRows.some(r => r.missing_rate)

  // Resumen: el de la persona seleccionada (ceros si no tiene nómina ni horas este mes) o el del mes
  const selRow  = selected ? rowById[selected] : null
  const kpi     = !selected ? totals : {
    base:           selRow?.base ?? 0,
    extras:         selRow?.extras ?? 0,
    hours:          selRow?.hours ?? 0,
    total:          selRow?.total ?? 0,
    pending_extras: selRow?.pending_extras ?? 0,
    outstanding:    selRow?.outstanding ?? 0,
  }
  const kpiWho  = selPerson ? ` · ${selPerson.name}` : ''

  // Qué documento se imprime: el informe del mes/persona o el pedido a la gestoría (25/11).
  // Solo se monta uno a la vez para que el PDF no lleve los dos.
  const [docKind, setDocKind] = useState('informe')
  function handlePrint() {
    // 29/11: el informe se llama «Nom. RM Noviembre 2026» (y el de una persona, «… - Nombre»)
    flushSync(() => setDocKind('informe'))
    printReport(`Nom. RM ${monthLabel(month)}${selPerson ? ` - ${selPerson.name}` : ''}`)
  }
  function handlePedido() {
    flushSync(() => setDocKind('gestoria'))
    printReport(`${pedidoRect ? 'Rectificación nóminas' : 'Pedido gestoría'} ${monthLabel(month)}`)
  }

  async function run(action, okMsg) {
    setBusy(true)
    try {
      await action()
      await Promise.all([reload(), history.reload(), bank.reload()])
      if (okMsg) setFeedback(okMsg)
      return true
    } catch (e) {
      setFeedback(`✗ ${e.message}`)
      return false
    } finally {
      setBusy(false)
      setTimeout(() => setFeedback(''), 2800)
    }
  }

  const refreshAll = () => Promise.all([reload(), history.reload(), bank.reload()])

  // Pulsar la etiqueta de Nómina: pendiente ↔ pagado. Si el pago viene de una remesa se pide
  // confirmación, porque quitarlo borra el importe y la fecha del banco de ese mes.
  function toggleNomina(r) {
    // Pagada solo con pagos parciales en efectivo: se deshace borrando el pago parcial
    if (!r.payment && r.nomina_status === 'pagado') {
      window.alert('Esta nómina está pagada con pagos parciales. Para deshacerlo, borra el pago parcial (✕) en la ficha de la persona.')
      return
    }
    if (r.payment?.amount != null && !window.confirm(
      `¿Volver a pendiente la nómina de ${r.name}? Se borrará el pago de la remesa (${fmtEur(r.payment.amount)}) de este mes.`,
    )) return
    run(
      () => setPayrollPayment(month, r.id, !r.payment),
      r.payment ? `✓ ${r.name}: nómina pendiente` : `✓ ${r.name}: nómina pagada`,
    )
  }

  // Pulsar el estado de la fila. Pendiente/Parcial → marcar pagado todo lo que falta
  // (nómina a mano si no hay remesa, efectivo pactado, horas extra; si la remesa se quedó corta,
  // el resto se registra como pago en efectivo con justificación). Pagado → volver a pendiente.
  function toggleAll(r) {
    if (r.status === 'pagado') {
      if (!window.confirm(`¿Volver a pendiente el mes de ${r.name}?${r.payment?.amount != null ? `\nSe borrará el pago de la remesa (${fmtEur(r.payment.amount)}).` : ''}${r.partials?.length ? '\nLos pagos parciales registrados se mantienen (bórralos desde la ficha).' : ''}`)) return
      run(async () => {
        if (r.payment) await setPayrollPayment(month, r.id, false)
        if (r.cash_paid) await setPayrollCash(month, r.id, false)
        if (r.paid > 0) await setOvertimeStatus({ month, professor: r.id }, 'pendiente')
        for (const x of (r.adjustments || [])) if (x.paid) await setPayrollAdjustmentPaid(month, x.id, false)
      }, `✓ ${r.name}: vuelve a pendiente`)
      return
    }
    let note = null
    const shortBank = r.cash_total == null && r.payment && r.nomina_outstanding > 0.01
    if (shortBank) {
      note = window.prompt(`La remesa no cubre la nómina de ${r.name}: faltan ${fmtEur(r.nomina_outstanding)}.\nSe registrará como pago en efectivo. Justificación:`)
      if (!note || !note.trim()) return
    } else if (!window.confirm(`¿Marcar como pagado todo lo pendiente de ${r.name} (${fmtEur(r.outstanding)})?`)) return
    run(async () => {
      if (r.cash_total != null) {
        if (!r.payment) await setPayrollPayment(month, r.id, true)
        if (!r.cash_paid) await setPayrollCash(month, r.id, true, r.cash_due)
      } else {
        if (!r.payment && r.nomina_outstanding > 0.01 && !(r.partial_nomina > 0)) await setPayrollPayment(month, r.id, true)
        if (shortBank || (r.partial_nomina > 0 && r.nomina_outstanding > 0.01)) {
          await addPayrollPartial(month, { person: r.id, concept: 'nomina', amount: r.nomina_outstanding, date: todayISO(), note: note || 'Resto de nómina' })
        }
        if (r.pending > 0) await setOvertimeStatus({ month, professor: r.id }, 'pagado')
      }
      for (const x of (r.adjustments || [])) if (x.amount > 0 && !x.paid) await setPayrollAdjustmentPaid(month, x.id, true)
    }, `✓ ${r.name}: pagado`)
  }

  return (
    <div className="nomina">
      {data && <HorarioVsNomina people={people} config={data.config} />}

      {/* ── Fichas: solo nombres; al pulsar se despliega la ficha y se filtran las tablas ── */}
      {data && (
        <div className="sa-section sa-pay-people">
          <PersonCards people={cardPeople} selected={selected} onSelect={setSelected} />
          {selPerson && (
            <PersonFile
              person={selPerson} row={rowById[selPerson.id]}
              personal={personal[selPerson.id] || {}} onSaved={reload}
            />
          )}
          {selPerson && rowById[selPerson.id] && (
            <PersonPayments row={rowById[selPerson.id]} month={month} busy={busy} run={run} onToggleNomina={toggleNomina} extrasVia={data.extras_via || {}} cashPlan={data.cash_plan || {}} />
          )}
        </div>
      )}

      <div className="sa-section">
        <div className="sa-section__header">
          <h2 className="sa-section-title">Nóminas</h2>
          <div className="sa-header-controls">
            {data && (
              <button className="sa-pay-action sa-pay-print" onClick={() => setShowGestoria(s => !s)} title="Compara lo que va a pagar la gestoría con lo pactado, sin marcar nada">
                🔍 Revisar nóminas de la gestoría
              </button>
            )}
            {/* 29/11: el informe, destacado y junto a «Revisar» */}
            {data && (
              <button className="sa-pay-action sa-pay-print sa-pay-print--main" onClick={handlePrint}>
                ⎙ {selPerson ? `Informe de ${selPerson.name}` : 'Informe del mes'} (PDF)
              </button>
            )}
            {data && (() => {
              const c = candidatosBanco(bank.data, month, people, personal)
              const n = c.remesas.length + c.transfers.length
              return (
                <button className={`sa-pay-action sa-pay-print${n ? ' sa-pay-print--main' : ''}`} onClick={() => setShowBanco(s => !s)}
                  title="Pagos de nóminas que ya están en el CSV del banco subido en Tesorería">
                  🏦 Pagos del banco{n ? ` (${n} nuevos)` : ''}
                </button>
              )
            })()}
            {data && (
              <button className="sa-pay-action sa-pay-print" onClick={() => setShowRemesa(s => !s)}>
                ⬆ Cargar remesa (PDF)
              </button>
            )}
            {data && (
              <button className="sa-pay-action sa-pay-print" onClick={() => setShowPartial(s => !s)}>
                💶 Pago parcial
              </button>
            )}
            {data && (
              <button className="sa-pay-action sa-pay-print" onClick={() => setShowMover(s => !s)} title="Para pagos apuntados este mes que son de otro mes">
                ↔ Mover pagos a otro mes
              </button>
            )}
            {data && (
              <button className="sa-pay-action sa-pay-print" onClick={() => setShowPedido(s => !s)} title="Lo que hay que añadir a cada nómina este mes (horas extra con su motivo y horas fuera de contrato), para mandarlo a la gestoría">
                📨 Pedido a la gestoría (PDF)
              </button>
            )}
            {/* 25/11: ◀ mes ▶ siempre juntos en una línea (antes se partían al bajar de renglón) */}
            <span className="sa-pay-monthnav">
              <button className="sa-period__btn" onClick={() => setMonth(m => shiftMonth(m, -1))} aria-label="Mes anterior">◀</button>
              <span className="sa-pay-month">{monthLabel(month)}</span>
              <button className="sa-period__btn" onClick={() => setMonth(m => shiftMonth(m, 1))} aria-label="Mes siguiente">▶</button>
            </span>
          </div>
        </div>

        {loading && !data ? <p className="sa-loading">Cargando…</p>
          : error ? <p className="sa-error">Error: {error}</p>
          : (
            <>
              {showGestoria && (
                <GestoriaReview
                  key={month} month={month} people={people} personal={personal} config={data.config} guardada={data.gestoria}
                  onConfigSaved={refreshAll} onClose={() => setShowGestoria(false)}
                />
              )}
              {/* 29/11: se abren aquí arriba, junto a su botón */}
              {showBanco && (
                <BankPayments
                  month={month} bank={bank.data} people={people} personal={personal} rows={rows} gestoria={data.gestoria}
                  onDone={async msg => { await refreshAll(); setFeedback(msg); setTimeout(() => setFeedback(''), 5000) }}
                  onClose={() => setShowBanco(false)}
                />
              )}
              {showRemesa && (
                <RemittanceImport
                  month={month} people={people} rows={rows} personal={personal}
                  onDone={async msg => { await refreshAll(); setFeedback(msg); setTimeout(() => setFeedback(''), 4000) }}
                  onClose={() => setShowRemesa(false)}
                />
              )}
              {showPedido && (
                <PedidoPanel
                  month={month} rows={rows} entries={entries} config={data.config} extrasVia={data.extras_via || {}} personal={personal}
                  sel={pedidoSel} setSel={setPedidoSel} rect={pedidoRect} setRect={setPedidoRect}
                  onPrint={handlePedido} onClose={() => setShowPedido(false)}
                />
              )}
              {showPartial && (
                <PartialPayment
                  month={month} rows={rows}
                  onDone={async msg => { await refreshAll(); setFeedback(msg); setTimeout(() => setFeedback(''), 4000) }}
                  onClose={() => setShowPartial(false)}
                />
              )}
              {showMover && (
                <MoverPagos
                  key={month} month={month} rows={rows}
                  onDone={async msg => { setShowMover(false); await refreshAll(); setFeedback(msg); setTimeout(() => setFeedback(''), 6000) }}
                  onClose={() => setShowMover(false)}
                />
              )}
              {feedback && !verDetalle && <p className="sa-pay-feedback">{feedback}</p>}
              {/* ── Resumen ── */}
              <div className="sa-kpis">
                <div className="sa-kpi" style={{ '--kpi-color': BASE_COLOR }}>
                  <span className="sa-kpi__value">{selPerson && !hasBase(selPerson.type) ? '—' : fmtEur(kpi.base)}</span>
                  <span className="sa-kpi__label">{selPerson ? 'Nómina base' : 'Nóminas base'}{kpiWho}</span>
                </div>
                <div className="sa-kpi" style={{ '--kpi-color': EXTRA_COLOR }}>
                  <span className="sa-kpi__value">{fmtEur(kpi.extras)}</span>
                  <span className="sa-kpi__label">Extras · {fmtHours(kpi.hours)} h{kpiWho}</span>
                </div>
                <div className="sa-kpi" style={{ '--kpi-color': '#34d399' }}>
                  <span className="sa-kpi__value">{fmtEur(kpi.total)}</span>
                  <span className="sa-kpi__label">Total del mes{kpiWho}</span>
                </div>
                <div
                  className="sa-kpi sa-kpi--click" style={{ '--kpi-color': '#f97316' }} role="button" tabIndex={0}
                  title="Ver solo lo pendiente de pago"
                  onClick={() => setPayFilter('pending')} onKeyDown={e => e.key === 'Enter' && setPayFilter('pending')}
                >
                  <span className="sa-kpi__value">{fmtEur(kpi.outstanding)}</span>
                  <span className="sa-kpi__label">Pendiente de pago{kpiWho}</span>
                </div>
              </div>

              <Recordatorios list={data.reminders || []} busy={busy} run={run} />
              {!selPerson && <ResumenPagos rows={rows} entries={entries} totals={totals} month={month} />}



              {/* ── Detalle plegado (23/11): tabla por persona y horas extra; se abre solo al elegir a alguien ── */}
              <details className="nomina-plegable" open={verDetalle} onToggle={e => setVerDetalle(e.currentTarget.open)}>
              <summary>Ver el detalle: nómina por persona y horas extra</summary>
              {/* ── Nómina por persona: A pagar = Banco + Efectivo + Pendiente ── */}
              <div className="sa-pay-table-head">
                <h3 className="sa-pay-subtitle">
                  Nómina por persona{selPerson && <span className="sa-pay-filter"> · {selPerson.name} <button className="sa-pay-filter__clear" onClick={() => setSelected(null)} aria-label="Quitar filtro">✕</button></span>}
                </h3>
                <div className="sa-filters sa-pay-filters">
                  {[['all', 'Todos'], ['pending', 'Con pendiente'], ['paid', 'Pagados']].map(([k, l]) => (
                    <button key={k} className={`sa-filter-btn${payFilter === k ? ' sa-filter-btn--active' : ''}`} onClick={() => setPayFilter(k)}>
                      {l} ({counts[k]})
                    </button>
                  ))}
                </div>
              </div>
              <div className="sa-pay-scroll">
                <table className="sa-pay-table sa-pay-table--wide">
                  <thead>
                    <tr>
                      <th>Persona</th>
                      <th className="sa-pay-num">Nómina</th>
                      <th className="sa-pay-num">Horas extra</th>
                      <th className="sa-pay-num">A pagar</th>
                      <th className="sa-pay-num">Banco</th>
                      <th className="sa-pay-num">Efectivo</th>
                      <th className="sa-pay-num">Pendiente</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.length === 0 && (
                      <tr><td colSpan={8} className="sa-pay-muted">
                        {payFilter === 'pending' ? 'No queda nada pendiente de pago este mes.' : payFilter === 'paid' ? 'Todavía no hay nadie pagado este mes.' : 'Sin nómina ni horas extra este mes.'}
                      </td></tr>
                    )}
                    {shownRows.map(r => {
                      return (
                        <tr key={r.id} className={r.status === 'pagado' ? 'sa-pay-row--paid' : ''}>
                          <td>
                            <button className="sa-pay-name" onClick={() => setSelected(s => s === r.id ? null : r.id)} title="Ver ficha y pagos">
                              <span className="sa-pay-dot" style={{ background: r.color }} />{r.name}
                            </button>
                            {(r.type !== 'profesor' || !r.active || r.absent) && (
                              <div className="sa-pay-tags">
                                {r.type !== 'profesor' && <span className="sa-pay-tag">{typeLabel(r.type).toLowerCase()}</span>}
                                {!r.active && <span className="sa-pay-tag">inactivo</span>}
                                {r.absent && <span className="sa-pay-tag sa-pay-tag--absent">sin asistencia</span>}
                              </div>
                            )}
                          </td>
                          <td className="sa-pay-num" title={notes[r.id] ? `Justificación: ${notes[r.id]}` : undefined}>
                            {!hasBase(r.type) ? <span className="sa-pay-muted">—</span>
                              : r.absent ? <span className="sa-pay-struck" title="Sin asistencia: no se reporta este mes">{fmtEur(r.base_nominal)}</span>
                              : fmtEur(r.base)}
                            {notes[r.id] && <span className="sa-pay-info"> ⓘ</span>}
                            {r.cash_total != null && <div className="sa-pay-paid" title="Total pactado banco + efectivo">de {fmtEur(r.cash_total)} pactado</div>}
                          </td>
                          <td className="sa-pay-num">
                            {r.hours ? fmtEur(r.extras) : <span className="sa-pay-muted">—</span>}
                            {r.missing_rate && <span className="sa-pay-warn" title="Hay horas sin €/h configurado"> *</span>}
                            {r.hours > 0 && <div className="sa-pay-paid">{fmtHours(r.hours)} h × {r.rate == null ? '—' : fmtEur(r.rate)}</div>}
                          </td>
                          <td className="sa-pay-num sa-pay-strong">{fmtEur(r.to_pay)}</td>
                          <td className="sa-pay-num" title={r.payment ? (r.payment.ref ? `Remesa: ${r.payment.ref}` : 'Marcado a mano') : undefined}>
                            {r.bank > 0 ? fmtEur(r.bank) : <span className="sa-pay-muted">—</span>}
                            {r.payment && r.payment.amount == null && <span className="sa-pay-paid"> (a mano)</span>}
                            {r.difference != null && Math.abs(r.difference) > 0.01 && (
                              <span className="sa-pay-warn" title={`Diferencia con lo configurado: ${r.difference > 0 ? '+' : ''}${fmtEur(r.difference)}`}> ⚠</span>
                            )}
                          </td>
                          <td className="sa-pay-num" title={cashDetail(r) || undefined}>
                            {r.cash > 0 ? <>{fmtEur(r.cash)}<span className="sa-pay-info"> ⓘ</span></> : <span className="sa-pay-muted">—</span>}
                            {r.cash_total != null && !r.cash_paid && r.cash_due > 0 && (
                              <div className="sa-pay-paid">a entregar {fmtEur(r.cash_due)}{r.cash_estimated ? ' (est.)' : ''}</div>
                            )}
                          </td>
                          <td className={`sa-pay-num sa-pay-strong${r.outstanding > 0.01 ? ' sa-pay-pending' : ''}`}>
                            {r.outstanding > 0.01 ? fmtEur(r.outstanding) : <span className="sa-pay-ok">0,00 €</span>}
                            {r.manual > 0.01 && <div className="sa-pay-paid" title="Marcado como pagado sin importe registrado">a mano {fmtEur(r.manual)}</div>}
                          </td>
                          <td>
                            {r.status && (
                              <button
                                className={`sa-pay-status sa-pay-status--btn sa-pay-status--${r.status}`} disabled={busy}
                                title={r.status === 'pagado' ? 'Pulsa para volver a pendiente' : 'Pulsa para marcar como pagado lo que falta'}
                                onClick={() => toggleAll(r)}
                              >{{ pagado: 'Pagado', parcial: 'Parcial', pendiente: 'Pendiente' }[r.status]}</button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  {!selected && payFilter === 'all' && <tfoot>
                    <tr className="sa-pay-total">
                      <td>Total</td>
                      <td className="sa-pay-num">{fmtEur(totals.base)}</td>
                      <td className="sa-pay-num">{fmtEur(totals.extras)}<div className="sa-pay-paid">{fmtHours(totals.hours)} h</div></td>
                      <td className="sa-pay-num">{fmtEur(totals.total)}</td>
                      <td className="sa-pay-num">{fmtEur(totals.bank)}</td>
                      <td className="sa-pay-num">{fmtEur(totals.cash_paid)}</td>
                      <td className={`sa-pay-num${totals.outstanding > 0.01 ? ' sa-pay-pending' : ''}`}>{fmtEur(totals.outstanding)}</td>
                      <td />
                    </tr>
                  </tfoot>}
                </table>
              </div>
              <p className="sa-pay-note">
                A pagar = Nómina + Horas extra (o el total pactado + extras si cobra parte en efectivo). Pendiente = A pagar − Banco − Efectivo. Pulsa el nombre para ver la ficha y los pagos por concepto.
              </p>
              {missingRate && (
                <p className="sa-pay-note">* Hay horas extra sin €/h configurado: no se incluyen en el importe. Añádelo en Configuración.</p>
              )}
              {feedback && <p className="sa-pay-feedback">{feedback}</p>}

              {/* ── Detalle de horas extra ── */}
              <h3 className="sa-pay-subtitle">
                Detalle de horas extra{selPerson && <span className="sa-pay-filter"> · {selPerson.name}</span>}
                {!nuevaHora && <button type="button" className="sa-pay-action nomina-add" onClick={abrirNuevaHora}>＋ Añadir horas</button>}
              </h3>
              {nuevaHora && (
                <form className="sa-pay-file nomina-nueva" onSubmit={guardarNuevaHora}>
                  <div className="sa-pay-file__grid">
                    <label className="sa-pay-file__field">
                      <span>Persona</span>
                      <select required className="sa-pay-file__input" value={nuevaHora.professor} onChange={ev => setNuevaHora(x => ({ ...x, professor: ev.target.value }))}>
                        <option value="" disabled>Elegir…</option>
                        {people.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </label>
                    <label className="sa-pay-file__field">
                      <span>Fecha</span>
                      <input type="date" required className="sa-pay-file__input" value={nuevaHora.date} onChange={ev => setNuevaHora(x => ({ ...x, date: ev.target.value }))} />
                    </label>
                    <label className="sa-pay-file__field">
                      <span>Horas</span>
                      <input type="number" required min="0.25" max="24" step="0.25" className="sa-pay-file__input" value={nuevaHora.hours} onChange={ev => setNuevaHora(x => ({ ...x, hours: ev.target.value }))} />
                    </label>
                    <label className="sa-pay-file__field">
                      <span>€/h</span>
                      <input type="number" min="0" step="0.5" className="sa-pay-file__input" placeholder={`general ${rates?.[nuevaHora.professor] ?? '—'}`}
                        title="Vacío = el €/h general de la persona" value={nuevaHora.rate} onChange={ev => setNuevaHora(x => ({ ...x, rate: ev.target.value }))} />
                    </label>
                    <label className="sa-pay-file__field">
                      <span>Se paga</span>
                      <select className="sa-pay-file__input" value={nuevaHora.via} onChange={ev => setNuevaHora(x => ({ ...x, via: ev.target.value }))}>
                        <option value="">{rowById[nuevaHora.professor]?.pay_mode === 'nomina' ? 'en la nómina' : 'con su pago'}</option>
                        <option value="transferencia">🏦 aparte, transferencia</option>
                        <option value="efectivo">💶 aparte, efectivo</option>
                      </select>
                    </label>
                  </div>
                  <label className="sa-pay-file__field">
                    <span>Motivo</span>
                    <input required maxLength={300} className="sa-pay-file__input" placeholder="Ej. Equipación" value={nuevaHora.reason} onChange={ev => setNuevaHora(x => ({ ...x, reason: ev.target.value }))} />
                  </label>
                  <div className="sa-pay-actions">
                    <button type="submit" className="sa-list-save__btn" disabled={busy || !nuevaHora.professor || !nuevaHora.reason.trim() || !nuevaHora.hours}>Añadir</button>
                    <button type="button" className="sa-pay-action" onClick={() => setNuevaHora(null)}>Cancelar</button>
                  </div>
                </form>
              )}
              {shownEntries.length === 0
                ? <p className="sa-pay-muted sa-pay-empty">No hay horas extra registradas este mes.</p>
                : (
                  <div className="sa-pay-scroll">
                    <table className="sa-pay-table">
                      <thead>
                        <tr>
                          <th>Fecha</th>
                          <th>Persona</th>
                          <th className="sa-pay-num">Horas</th>
                          <th>Motivo</th>
                          <th className="sa-pay-num">€/h</th>
                          <th className="sa-pay-num">Importe</th>
                          <th>Se paga</th>
                          <th>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shownEntries.map(e => {
                          const p = byId[e.professor]
                          const editando = editEntry?.id === e.id
                          return (
                            <tr key={e.id}>
                              <td className="sa-pay-nowrap">{fmtDate(e.date)}</td>
                              <td className="sa-pay-nowrap"><span className="sa-pay-dot" style={{ background: p?.color }} />{p?.name || e.professor}</td>
                              <td className="sa-pay-num">
                                {editando
                                  ? <input type="number" min="0.25" step="0.25" className="sa-pay-input" value={editEntry.hours}
                                      onChange={ev => setEditEntry(x => ({ ...x, hours: ev.target.value }))} />
                                  : fmtHours(e.hours)}
                              </td>
                              <td className="sa-pay-reason">
                                {editando
                                  ? <input className="sa-pay-input" maxLength={300} value={editEntry.reason ?? e.reason}
                                      onChange={ev => setEditEntry(x => ({ ...x, reason: ev.target.value }))} />
                                  : e.reason}
                              </td>
                              <td className="sa-pay-num">
                                {editando
                                  ? <input type="number" min="0" step="0.5" className="sa-pay-input" placeholder={`general ${rates?.[e.professor] ?? '—'}`}
                                      title="Vacío = el €/h general de la persona" value={editEntry.rate}
                                      onChange={ev => setEditEntry(x => ({ ...x, rate: ev.target.value }))} />
                                  : e.rate == null ? <span className="sa-pay-muted">sin precio</span>
                                  : <>{fmtEur(e.rate)}{e.rate_custom && <div className="sa-pay-paid" title="Precio solo para esta línea">puntual</div>}</>}
                              </td>
                              <td className="sa-pay-num">{fmtEur(e.amount)}</td>
                              <td>
                                <select className="sa-pay-input sa-pay-mode" disabled={busy} value={e.via || ''} onChange={ev => cambiarVia(e, ev.target.value)}
                                  title="Por dónde se paga esta línea">
                                  <option value="">{rowById[e.professor]?.pay_mode === 'nomina' ? 'en la nómina' : 'con su pago'}</option>
                                  <option value="transferencia">🏦 aparte, transf.</option>
                                  <option value="efectivo">💶 aparte, efectivo</option>
                                </select>
                              </td>
                              <td className="sa-pay-nowrap">
                                {editando ? (
                                  <>
                                    <button className="sa-list-save__btn" disabled={busy} onClick={() => guardarEntry(e)}>Guardar</button>
                                    <button className="sa-pay-action" onClick={() => setEditEntry(null)}>Cancelar</button>
                                  </>
                                ) : (
                                  <>
                                    <StatusBadge
                                      status={e.status} disabled={busy}
                                      onClick={() => run(() => setOvertimeStatus({ id: e.id }, e.status === 'pagado' ? 'pendiente' : 'pagado'))}
                                    />
                                    <button className="sa-pay-action nomina-edit" title="Cambiar las horas, el €/h o el motivo de esta línea"
                                      onClick={() => setEditEntry({ id: e.id, hours: e.hours, rate: e.rate_custom ? e.rate : '', reason: e.reason })}>✎</button>
                                    <button className="sa-pay-action nomina-edit" title="Borrar esta línea" disabled={busy} onClick={() => borrarEntry(e)}>🗑</button>
                                  </>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              <p className="sa-pay-note">
                Las horas las registra gestión en Supervisión → Horas extra, o tú aquí con «＋ Añadir horas». Con ✎ cambias las horas, el
                motivo o el €/h solo de esa línea (vacío = el €/h general); 🗑 la borra. Es el mismo registro que en Supervisión.
                «Se paga» dice si la línea va con lo suyo (en la nómina o en su pago habitual) o aparte, por transferencia o en efectivo:
                lo de aparte no se pide a la gestoría y sale en su bloque de la hoja de control (Nom. RM).
              </p>
              </details>
            </>
          )}
      </div>

      <details className="nomina-plegable nomina-plegable--suelta">
        <summary>Evolución de los últimos 12 meses</summary>
        <PayrollHistory history={history} />
      </details>

      <details className="nomina-plegable nomina-plegable--suelta">
        <summary>Configuración: nómina base, €/h extra y horas a la semana pactadas</summary>
        {data && <PayrollConfig people={people} config={data.config} onSaved={refreshAll} />}
      </details>

      {data && docKind === 'informe' && (
        <PayrollReport
          month={month} person={selPerson} personal={selPerson ? personal[selPerson.id] || {} : {}}
          notes={notes} rows={shownRows} entries={shownEntries} totals={totals} byId={byId} config={data.config}
          gestoria={data.gestoria} extrasVia={data.extras_via || {}} cashPlan={data.cash_plan || {}}
        />
      )}
      {data && docKind === 'gestoria' && (
        <GestoriaPedido month={month} rows={rows} entries={entries} config={data.config} personal={personal} gestoria={data.gestoria} extrasVia={data.extras_via || {}} sel={pedidoSel} rect={pedidoRect} />
      )}
    </div>
  )
}
