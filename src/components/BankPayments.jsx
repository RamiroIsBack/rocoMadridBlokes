import { useState } from 'react'
import { setPayrollBankDone, importPayrollPayments, addPayrollPartial } from '../hooks/useOvertime'
import { monthLabel, shiftMonth, fmtEur } from '../utils/monthFormat'

// «🏦 Pagos del banco» (30/11, Álvaro): el CSV que se sube en Tesorería › Gastos banco ya tiene los
// pagos hechos por banco, así que no hace falta subir nada más en Nóminas. Aquí salen los cargos del
// mes (y de primeros del siguiente) que parecen de Nóminas:
//  · la remesa de la gestoría → marca a cada persona como pagada con el importe de su nómina
//    (el que se guardó al subir el PDF en «Revisar»), si el total cuadra;
//  · transferencias con el nombre de alguien de Nóminas → se apuntan como pago (nómina u horas
//    extra) o se descartan («no es nómina»: reembolsos de material, etc.).
// Nada se apunta solo: cada movimiento se confirma, y queda marcado como revisado para no repetirlo.

const norm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
const words = s => norm(s).split(/[^A-Z0-9]+/).filter(w => w.length > 1)
const esRemesa = it => /REMESA DE (TRANSFERENCIAS|NOMINAS)/i.test(norm(it.concepto)) && -it.importe >= 100
const NO_NOMINA = /MATERIAL|FACTURA|REEMBOLS|GASTO|COMPRA|VARIOS|TICKET/

// dd/mm/aaaa (o aaaa-mm-dd) → aaaa-mm-dd
export const isoDe = f => {
  const m = String(f || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(f || '').slice(0, 10)
}

// ¿A quién nombra el concepto? (por el nombre corto o el nombre completo de la ficha)
function personaDe(concepto, people, personal) {
  const ws = new Set(words(concepto))
  const hits = people.filter(p => {
    const short = words(p.name)
    const full = words(personal[p.id]?.full_name || '')
    return (short.length && short.every(w => ws.has(w))) || (full.length > 1 && full.every(w => ws.has(w)))
  })
  const activos = hits.filter(p => p.active !== false)
  return (activos.length ? activos : hits)[0] || null
}

// Remesa del mes: fecha desde el día 20 del mes hasta el 10 del siguiente
function remesaDelMes(it, month) {
  const d = isoDe(it.fecha)
  return (d.startsWith(month) && +d.slice(8, 10) >= 20) || (d.startsWith(shiftMonth(month, 1)) && +d.slice(8, 10) <= 10)
}

export function candidatosBanco(bank, month, people, personal) {
  if (!bank?.items) return { remesas: [], transfers: [], hechos: [] }
  const done = bank.done || {}
  const remesas = [], transfers = [], hechos = []
  bank.items.forEach(it => {
    if (esRemesa(it)) {
      if (!remesaDelMes(it, month)) return
      ;(done[it.key] ? hechos : remesas).push({ ...it, tipo: 'remesa' })
      return
    }
    const p = personaDe(it.concepto, people, personal)
    if (!p) return
    ;(done[it.key] ? hechos : transfers).push({ ...it, tipo: 'transfer', person: p.id })
  })
  return { remesas, transfers, hechos }
}

export default function BankPayments({ month, bank, people, personal, rows, gestoria, onDone, onClose }) {
  const { remesas, transfers, hechos } = candidatosBanco(bank, month, people, personal)
  const [busy, setBusy]   = useState(false)
  const [error, setError] = useState('')
  const [elec, setElec]   = useState({})   // key → { person, month, concept }
  const rowById = Object.fromEntries((rows || []).map(r => [r.id, r]))
  const byId = Object.fromEntries(people.map(p => [p.id, p]))
  const gest = gestoria?.amounts || null
  const enNomina = (rows || []).filter(r => r.pay_mode === 'nomina' && gest && gest[r.id] != null)
  const totalGest = Math.round(enNomina.reduce((s, r) => s + gest[r.id], 0) * 100) / 100

  const eleccion = it => {
    const e = elec[it.key] || {}
    const person = e.person ?? it.person
    const r = rowById[person]
    const defConcept = NO_NOMINA.test(norm(it.concepto)) ? 'no' : r?.pay_mode === 'nomina' ? 'extras' : 'nomina'
    return { person, month: e.month ?? month, concept: e.concept ?? defConcept }
  }
  const setE = (key, campo, v) => setElec(x => ({ ...x, [key]: { ...(x[key] || {}), [campo]: v } }))

  async function go(fn, msg) {
    setBusy(true); setError('')
    try { await fn(); await onDone(msg) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const aplicarRemesa = it => go(async () => {
    const date = isoDe(it.fecha)
    await importPayrollPayments(month, `Banco ${it.fecha} · ${it.concepto}`, enNomina.map(r => ({ person: r.id, amount: gest[r.id], date })))
    await setPayrollBankDone(it.key, 'aplicado', { month, note: `remesa ${enNomina.length} nóminas` })
  }, `✓ Remesa del ${it.fecha}: ${enNomina.length} nóminas de ${monthLabel(month).toLowerCase()} marcadas como pagadas`)

  const aplicarTransfer = it => {
    const e = eleccion(it)
    if (e.concept === 'no') {
      return go(() => setPayrollBankDone(it.key, 'ignorado', { month: e.month, person: e.person, note: 'no es nómina' }), `✓ «${it.concepto}» marcado como «no es nómina»`)
    }
    return go(async () => {
      await addPayrollPartial(e.month, {
        person: e.person, concept: e.concept, amount: -it.importe, date: isoDe(it.fecha), method: 'transferencia',
        note: `Banco ${it.fecha}: «${it.concepto}»`,
      })
      await setPayrollBankDone(it.key, 'aplicado', { month: e.month, person: e.person })
    }, `✓ ${byId[e.person]?.name}: ${fmtEur(-it.importe)} por transferencia apuntados en ${monthLabel(e.month).toLowerCase()}`)
  }

  const deshacer = it => go(() => setPayrollBankDone(it.key, ''), '✓ Vuelve a la lista (lo que se apuntó en Nóminas sigue apuntado: bórralo allí si hace falta)')

  const cargados = bank?.loaded || []
  return (
    <div className="sa-pay-file banco">
      <div className="sa-pay-file__head">
        <div>
          <h3 className="sa-pay-file__title">🏦 Pagos del banco · {monthLabel(month)}</h3>
          <p className="sa-pay-file__meta">
            Lo que ya está en el CSV de <b>Tesorería › Gastos banco</b> ({cargados.length ? `subido: ${cargados.map(monthLabel).join(', ')}` : 'aún no hay movimientos de este mes'}).
            Confirma cada pago para apuntarlo en Nóminas; el efectivo y los Bizum se siguen apuntando con «💶 Pago parcial».
          </p>
        </div>
        <button className="sa-pay-action" onClick={onClose}>Cerrar</button>
      </div>
      {error && <p className="sa-error">✗ {error}</p>}

      {!remesas.length && !transfers.length && (
        <p className="sa-pay-muted">No hay pagos de nóminas nuevos en el banco para {monthLabel(month).toLowerCase()}.</p>
      )}

      {remesas.map(it => {
        const dif = Math.round((-it.importe - totalGest) * 100) / 100
        const cuadra = gest && Math.abs(dif) <= 1
        return (
          <div key={it.key} className="banco__remesa">
            <p><b>Remesa del {it.fecha}</b> · {it.concepto} · <b>{fmtEur(-it.importe)}</b></p>
            {!gest ? (
              <p className="sa-pay-warn">Para repartirla por persona hacen falta las nóminas de la gestoría: súbelas en «🔍 Revisar nóminas de la gestoría» (se guardan solas). O usa «⬆ Cargar remesa (PDF)» con el detalle del banco.</p>
            ) : cuadra ? (
              <p className="sa-pay-ok">✓ Cuadra con las nóminas de la gestoría ({enNomina.length} personas, {fmtEur(totalGest)}).</p>
            ) : (
              <p className="sa-pay-warn">No cuadra con las nóminas de la gestoría ({fmtEur(totalGest)}; diferencia {dif > 0 ? '+' : ''}{fmtEur(dif)}). Puede llevar pagos de otro mes o de otra gente: usa «⬆ Cargar remesa (PDF)» con el detalle del banco.</p>
            )}
            <div className="sa-pay-actions">
              <button className="sa-list-save__btn" disabled={busy || !cuadra} onClick={() => aplicarRemesa(it)}>
                Marcar {enNomina.length} nóminas como pagadas el {it.fecha}
              </button>
              <button className="sa-pay-action" disabled={busy} onClick={() => go(() => setPayrollBankDone(it.key, 'ignorado', { month, note: 'remesa no aplicada' }), '✓ Remesa descartada')}>No usar</button>
            </div>
          </div>
        )
      })}

      {transfers.length > 0 && (
        <div className="sa-pay-scroll">
          <table className="sa-pay-table">
            <thead>
              <tr><th>Fecha</th><th>Concepto en el banco</th><th className="sa-pay-num">Importe</th><th>Persona</th><th>Mes</th><th>Es</th><th /></tr>
            </thead>
            <tbody>
              {transfers.map(it => {
                const e = eleccion(it)
                return (
                  <tr key={it.key}>
                    <td className="sa-pay-nowrap">{it.fecha}</td>
                    <td>{it.concepto}</td>
                    <td className="sa-pay-num">{fmtEur(-it.importe)}</td>
                    <td>
                      <select className="sa-pay-input" value={e.person} onChange={ev => setE(it.key, 'person', ev.target.value)}>
                        {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </td>
                    <td>
                      <select className="sa-pay-input" value={e.month} onChange={ev => setE(it.key, 'month', ev.target.value)}>
                        {[-2, -1, 0, 1].map(d => shiftMonth(month, d)).map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
                      </select>
                    </td>
                    <td>
                      <select className="sa-pay-input" value={e.concept} onChange={ev => setE(it.key, 'concept', ev.target.value)}>
                        <option value="nomina">pago de nómina</option>
                        <option value="extras">horas extra / efectivo pactado</option>
                        <option value="no">no es nómina (material, reembolso…)</option>
                      </select>
                    </td>
                    <td><button className="sa-list-save__btn" disabled={busy} onClick={() => aplicarTransfer(it)}>{e.concept === 'no' ? 'Descartar' : 'Apuntar'}</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {hechos.length > 0 && (
        <details className="banco__hechos">
          <summary>Ya revisados ({hechos.length})</summary>
          <ul>
            {hechos.map(it => {
              const d = bank.done[it.key]
              return (
                <li key={it.key} className="sa-pay-muted">
                  {it.fecha} · {it.concepto} · {fmtEur(-it.importe)} → {d.action === 'aplicado' ? `apuntado${d.person ? ` a ${byId[d.person]?.name || d.person}` : ''}${d.month ? ` en ${monthLabel(d.month).toLowerCase()}` : ''}` : (d.note || 'descartado')}
                  {' '}<button className="sa-pay-action" disabled={busy} onClick={() => deshacer(it)}>Deshacer</button>
                </li>
              )
            })}
          </ul>
        </details>
      )}
      <p className="sa-pay-note">
        Salen los cargos del banco con el nombre de alguien de Nóminas y la remesa de la gestoría (del día 20 a primeros del mes siguiente).
        «Deshacer» solo lo devuelve a la lista: si ya estaba apuntado en Nóminas, bórralo allí.
      </p>
    </div>
  )
}
