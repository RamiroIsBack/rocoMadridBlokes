import { useState, useEffect } from 'react'
import { CATEGORIES } from '../utils/expensesParser'
import { gestionExpenseVariacionesGet, gestionExpenseVariacionSet } from '../hooks/useSuperAdmin'
import { useIncomeGoal } from '../hooks/useBudget'
import { sum, round2, signedAmount, groupOf, REPORT_MERGE, TOLERANCE_PCT, TOLERANCE_MIN } from '../utils/budget'
import { monthLabel, fmtEur, fmtDate, todayISO } from '../utils/monthFormat'
import { INFORMES } from '../data/informes'

const pad = n => String(n).padStart(2, '0')
const noteKey = (monthKey, cat) => `motivo|${monthKey}|${cat}`
const catLabel = cat => CATEGORIES[cat] || cat
const tol = b => Math.max(Math.abs(b) * TOLERANCE_PCT, TOLERANCE_MIN)
const signed = v => `${v > 0.005 ? '+' : v < -0.005 ? '−' : ''}${fmtEur(Math.abs(v))}`
const signCls = v => (v < -0.5 ? 'bud-neg' : v > 0.5 ? 'bud-pos' : '')

// Misma identidad que el informe de Nóminas (PayrollSection)
const CLUB_NAME = 'Rocoteca Madrid'
const CLUB_LOGO = 'https://rocomadrid.com/wp-content/uploads/2026/03/logo-estilo-retro1.png'

// Partida "mensual": tiene presupuesto en casi todos los meses presupuestados del año. Las que no
// (trimestrales, anuales) y los impuestos se pagan cuando toca, así que un mes sin gasto no es ahorro.
function isMonthly(c, coveredIdx) {
  if (!coveredIdx.length) return false
  const withBudget = coveredIdx.filter(i => Math.abs(c.budget[i]) > 0.005).length
  return withBudget / coveredIdx.length >= 0.8
}

// Imprime solo el informe: la clase en <body> esconde el resto de la página al imprimir
function printReport() {
  document.body.classList.add('bud-printing')
  const done = () => { document.body.classList.remove('bud-printing'); window.removeEventListener('afterprint', done) }
  window.addEventListener('afterprint', done)
  window.print()
}

// Análisis escrito a mano: párrafos, listas con "- " y **negrita**
function Analysis({ text }) {
  const inline = s => s.split(/(\*\*[^*]+\*\*)/).map((p, i) =>
    p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p)
  return text.trim().split(/\n\s*\n/).map((block, i) => {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean)
    return lines.every(l => l.startsWith('- '))
      ? <ul key={i}>{lines.map((l, j) => <li key={j}>{inline(l.slice(2))}</li>)}</ul>
      : <p key={i}>{inline(lines.join(' '))}</p>
  })
}

// Movimientos de una partida, en una línea: "concepto importe · concepto importe…"
function Movs({ items, max = 4 }) {
  if (!items.length) return null
  const sorted = [...items].sort((a, b) => signedAmount(a) - signedAmount(b))
  return (
    <div className="bud-rep-movs">
      {sorted.slice(0, max).map((it, i) => <span key={i}>{it.fecha?.slice(0, 5)} {it.concepto} <b>{fmtEur(signedAmount(it))}</b></span>)}
      {sorted.length > max && <span className="sa-pay-muted">y {sorted.length - max} más</span>}
    </div>
  )
}

// month: el mes elegido en "Por mes" (0–11); el informe no tiene selector propio
// Junta en una sola partida las que comparten presupuesto (REPORT_MERGE: voluntarios → nóminas)
function mergeCats(cats) {
  const out = {}
  for (const [cat, c] of Object.entries(cats)) {
    const to = REPORT_MERGE[cat] && cats[REPORT_MERGE[cat]] ? REPORT_MERGE[cat] : cat
    const t = out[to]
    out[to] = !t ? { ...c, merged: to !== cat ? [cat] : [] } : {
      ...t,
      budget: t.budget.map((v, i) => v + (c.budget[i] || 0)),
      real: t.real.map((v, i) => v + (c.real[i] || 0)),
      items: t.items.map((v, i) => [...(v || []), ...(c.items[i] || [])]),
      lines: [...(t.lines || []), ...(c.lines || [])],
      merged: [...t.merged, ...(to !== cat ? [cat] : [])],
    }
  }
  return out
}

export default function BudgetReport({ year, month: m, cats: rawCats, loaded, income }) {
  const cats = mergeCats(rawCats)
  const list = Object.entries(cats).map(([cat, c]) => ({ cat, c }))
  const totB = Array.from({ length: 12 }, (_, i) => sum(list.map(({ c }) => c.budget[i])))
  const totR = Array.from({ length: 12 }, (_, i) => sum(list.map(({ c }) => c.real[i])))
  const { goalIn, covered, ready } = useIncomeGoal(year, totB)
  // Motivos escritos desde la app: notas compartidas del servidor (mismo almacén que las notas de
  // "Variaciones a revisar" de Gastos banco, con claves propias "motivo|AAAA-MM|categoría")
  const [notes, setNotes] = useState({})
  const [editing, setEditing] = useState({})
  const [saving, setSaving] = useState(null)
  const [noteErr, setNoteErr] = useState('')
  useEffect(() => {
    let alive = true
    gestionExpenseVariacionesGet().then(map => { if (alive && map && typeof map === 'object') setNotes(map) }).catch(() => {})
    return () => { alive = false }
  }, [])
  useEffect(() => { setEditing({}); setNoteErr('') }, [year, m])
  if (!ready) return <p className="sa-loading">Cargando…</p>
  const coveredIdx = covered.map((v, i) => (v ? i : null)).filter(i => i !== null)
  const inR = income || Array(12).fill(0)

  const has = loaded.has(m)
  const key = `${year}-${pad(m + 1)}`
  const rows = list.map(({ cat, c }) => ({ cat, b: c.budget[m], r: round2(c.real[m]), items: c.items[m], lines: c.lines, merged: c.merged || [], monthly: isMonthly(c, coveredIdx) }))
  // Nombre de la partida; si lleva otras dentro (voluntarios en nóminas), se dice
  const rowLabel = x => x.merged.length ? `${catLabel(x.cat)} + ${x.merged.map(k => catLabel(k).replace(/^Personal · /, '')).join(', ')}` : catLabel(x.cat)

  // Pagos (presupuesto negativo): sobrecoste si se gasta más de lo previsto, fuera del margen
  const over = rows.filter(x => x.b < -0.005 && x.r < x.b - tol(x.b)).map(x => ({ ...x, d: x.r - x.b })).sort((a, b) => a.d - b.d)
  // Cobros presupuestados (p. ej. una devolución de IVA) que no han llegado o llegaron de menos
  const missingIn = rows.filter(x => x.b > 0.005 && x.r < x.b - tol(x.b)).map(x => ({ ...x, d: x.r - x.b }))
  const unbudgeted = rows.filter(x => Math.abs(x.b) < 0.005 && x.r < -0.005).sort((a, b) => a.r - b.r)
  const zero = rows.filter(x => x.b < -0.005 && Math.abs(x.r) < 0.01)
  const saved = zero.filter(x => x.monthly && groupOf(x.cat) !== 'impuestos').sort((a, b) => a.b - b.b)
  const later = zero.filter(x => !x.monthly || groupOf(x.cat) === 'impuestos').sort((a, b) => a.b - b.b)
  const less = rows.filter(x => x.b < -0.005 && x.r < -0.005 && x.r > x.b + tol(x.b)).map(x => ({ ...x, d: x.r - x.b })).sort((a, b) => b.d - a.d)

  const overTotal  = sum(over.map(x => x.d))
  const unbTotal   = sum(unbudgeted.map(x => x.r))
  const savedTotal = -sum(saved.map(x => x.b))
  const laterTotal = -sum(later.map(x => x.b))
  const lessTotal  = sum(less.map(x => x.d))

  const resB = goalIn[m] + totB[m]
  const resR = inR[m] + totR[m]
  const prev = m > 0 && loaded.has(m - 1) ? inR[m - 1] + totR[m - 1] : null
  // Cada mes: texto del análisis, o { analisis, motivos: { categoría: 'por qué' } }
  const entry = INFORMES[key]
  const text = typeof entry === 'string' ? entry : entry?.analisis
  const motivos = (typeof entry === 'object' && entry?.motivos) || {}
  // Lo escrito en la app (servidor) manda sobre lo escrito en informes.js
  const motivoOf = cat => notes[noteKey(key, cat)] || motivos[cat] || ''
  const saveMotivo = async (cat) => {
    const k = noteKey(key, cat)
    const txt = (editing[cat] || '').replace(/\s+/g, ' ').trim()
    setSaving(cat); setNoteErr('')
    try {
      const map = await gestionExpenseVariacionSet(k, txt)
      setNotes(map && typeof map === 'object' ? map : (p => { const n = { ...p }; txt ? n[k] = txt : delete n[k]; return n }))
      setEditing(e => { const n = { ...e }; delete n[cat]; return n })
    } catch (e) {
      setNoteErr(`No se pudo guardar el motivo: ${e.message || e}`)
    } finally { setSaving(null) }
  }
  // Se llama como función (no como componente) para que el cuadro de texto no pierda el foco al escribir
  const renderMotivo = cat => {
    const txt = motivoOf(cat)
    if (editing[cat] !== undefined) {
      return (
        <div className="bud-rep-motivo bud-rep-motivo--edit no-print">
          <textarea value={editing[cat]} rows={2} maxLength={500} autoFocus placeholder="¿Por qué se pasó esta partida?"
            onChange={e => { const v = e.target.value; setEditing(p => ({ ...p, [cat]: v })) }} />
          <div className="bud-rep-motivo__actions">
            <button className="sa-pay-action" disabled={saving === cat} onClick={() => saveMotivo(cat)}>{saving === cat ? 'Guardando…' : 'Guardar'}</button>
            <button className="sa-pay-action" disabled={saving === cat} onClick={() => setEditing(p => { const n = { ...p }; delete n[cat]; return n })}>Cancelar</button>
          </div>
        </div>
      )
    }
    return (
      <div className={`bud-rep-motivo${txt ? '' : ' bud-rep-motivo--pending'}`}>
        <b>Motivo:</b> {txt || 'pendiente de justificar'}
        {' '}<button className="bud-rep-motivo__edit no-print" title="Escribir el motivo"
          onClick={() => setEditing(p => ({ ...p, [cat]: notes[noteKey(key, cat)] || motivos[cat] || '' }))}>✏️</button>
      </div>
    )
  }

  const today = fmtDate(todayISO())
  // Número de cada apartado, según los que salen este mes
  let n = 0
  const num = () => `${++n}.`

  return (
    <div className="bud-report-wrap">
      <div className="bud-rep-tools no-print">
        <button className="sa-pay-action" onClick={printReport}>🖨 Imprimir / PDF</button>
      </div>

      <div className="bud-report pay-report">
        {/* ── Cabecera corporativa (igual que el informe de Nóminas) ── */}
        <header className="pr-header">
          <div className="pr-header__brand">
            <img src={CLUB_LOGO} alt="" className="pr-header__logo" />
            <div>
              <p className="pr-header__org">{CLUB_NAME}</p>
              <p className="pr-header__dept">Tesorería · Presupuesto anual</p>
            </div>
          </div>
          <div className="pr-header__doc">
            <p className="pr-header__kind">Informe mensual del presupuesto</p>
            <p className="pr-header__period">{monthLabel(key)}</p>
          </div>
        </header>

        <dl className="pr-meta">
          <div><dt>Alcance</dt><dd>Club + Rocoteca (todas las cuentas)</dd></div>
          <div><dt>Datos del banco</dt><dd>{has ? 'Cargados' : 'Sin extracto'}</dd></div>
          <div><dt>Referencia</dt><dd>PRE-{key}</dd></div>
          <div><dt>Fecha de emisión</dt><dd>{today}</dd></div>
        </dl>

        {!has && <p className="bud-rep-warn">Aún no hay extracto del banco de este mes: el informe solo puede enseñar lo presupuestado.</p>}
        {!covered[m] && <p className="bud-rep-warn">Este mes no tiene presupuesto en {year}.</p>}

        {/* ── Resumen en cifras ── */}
        <div className="pr-kpis">
          <div className="pr-kpi">
            <span className="pr-kpi__label">Ingresos</span>
            <span className="pr-kpi__value">{has ? fmtEur(inR[m]) : '—'}</span>
            <span className="pr-kpi__sub">objetivo {fmtEur(goalIn[m])}{has && <> · <b className={signCls(inR[m] - goalIn[m])}>{signed(inR[m] - goalIn[m])}</b></>}</span>
          </div>
          <div className="pr-kpi">
            <span className="pr-kpi__label">Pagos</span>
            <span className="pr-kpi__value">{has ? fmtEur(totR[m]) : '—'}</span>
            <span className="pr-kpi__sub">presupuesto {fmtEur(totB[m])}{has && <> · <b className={signCls(totR[m] - totB[m])}>{signed(totR[m] - totB[m])}</b></>}</span>
          </div>
          <div className="pr-kpi">
            <span className="pr-kpi__label">Mes anterior</span>
            <span className="pr-kpi__value">{prev != null ? signed(prev) : '—'}</span>
            <span className="pr-kpi__sub">{prev != null && has ? <>este mes <b className={signCls(resR - prev)}>{signed(resR - prev)}</b></> : 'sin extracto'}</span>
          </div>
          <div className="pr-kpi pr-kpi--total">
            <span className="pr-kpi__label">Resultado del mes</span>
            <span className="pr-kpi__value">{has ? signed(resR) : '—'}</span>
            <span className="pr-kpi__sub">previsto {signed(resB)}</span>
          </div>
        </div>

        {has && (
          <>
            {/* ── Sobrecostes ── */}
            <section className="pr-section">
              <h2 className="pr-title">{num()} Sobrecostes <span className="bud-rep-total bud-neg">{signed(overTotal + unbTotal)}</span></h2>
              {noteErr && <p className="bud-rep-warn no-print">{noteErr}</p>}
              {over.length === 0 && unbudgeted.length === 0
                ? <p className="pr-empty">Ninguna partida se ha pasado de lo presupuestado.</p>
                : (
                  <table className="pr-table">
                    <thead><tr><th>Partida</th><th className="num">Presupuesto</th><th className="num">Real</th><th className="num">Exceso</th></tr></thead>
                    <tbody>
                      {over.map(x => (
                        <tr key={x.cat}>
                          <td><strong>{rowLabel(x)}</strong><Movs items={x.items} />{renderMotivo(x.cat)}</td>
                          <td className="num">{fmtEur(x.b)}</td>
                          <td className="num">{fmtEur(x.r)}</td>
                          <td className="num bud-neg">{signed(x.d)}</td>
                        </tr>
                      ))}
                      {unbudgeted.map(x => (
                        <tr key={x.cat}>
                          <td><strong>{catLabel(x.cat)}</strong> <span className="pr-tag">sin presupuesto</span><Movs items={x.items} />{renderMotivo(x.cat)}</td>
                          <td className="num">—</td>
                          <td className="num">{fmtEur(x.r)}</td>
                          <td className="num bud-neg">{signed(x.r)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
            </section>

            {/* ── Ahorro ── */}
            <section className="pr-section">
              <h2 className="pr-title">{num()} Ahorro del mes <span className="bud-rep-total bud-pos">{signed(savedTotal)}</span></h2>
              <p className="pr-note">Partidas mensuales con presupuesto y sin ningún gasto este mes.</p>
              {saved.length === 0 ? <p className="pr-empty">Ninguna.</p> : (
                <table className="pr-table">
                  <thead><tr><th>Partida</th><th className="num">Ahorro</th></tr></thead>
                  <tbody>
                    {saved.map(x => (
                      <tr key={x.cat}><td><strong>{rowLabel(x)}</strong></td><td className="num bud-pos">{signed(-x.b)}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
              {later.length > 0 && (
                <p className="pr-note">
                  Sin gasto, pero probablemente se paga más adelante (no cuenta como ahorro), {fmtEur(laterTotal)}:
                  {' '}{later.map(x => `${catLabel(x.cat)} ${fmtEur(-x.b)}`).join(' · ')}.
                </p>
              )}
              {less.length > 0 && (
                <p className="pr-note">
                  Además, se gastó <b className="bud-pos">{fmtEur(lessTotal)}</b> menos de lo previsto en {less.length} {less.length === 1 ? 'partida' : 'partidas'}:
                  {' '}{less.map(x => `${rowLabel(x)} (${signed(x.d)})`).join(', ')}.
                </p>
              )}
            </section>

            {/* ── Cobros previstos que no han llegado: no son sobrecoste ni ahorro, solo un aviso ── */}
            {missingIn.length > 0 && (
              <section className="pr-section">
                <h2 className="pr-title">{num()} Cobros previstos pendientes <span className="bud-rep-total">{fmtEur(-sum(missingIn.map(x => x.d)))}</span></h2>
                <p className="pr-note">Cobros del presupuesto que aún no han entrado. No cuentan como sobrecoste ni como ahorro.</p>
                <table className="pr-table">
                  <thead><tr><th>Partida</th><th className="num">Previsto</th><th className="num">Llegó</th></tr></thead>
                  <tbody>
                    {missingIn.map(x => (
                      <tr key={x.cat}><td><strong>{catLabel(x.cat)}</strong></td><td className="num">{fmtEur(x.b)}</td><td className="num">{fmtEur(x.r)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </>
        )}

        {/* ── Análisis ── */}
        <section className="pr-section">
          <h2 className="pr-title">{num()} Análisis</h2>
          <div className="bud-rep-analysis">
            {text ? <Analysis text={text} /> : <p className="pr-empty">El análisis de {monthLabel(key)} todavía no está escrito.</p>}
          </div>
        </section>

        <footer className="bud-rep-foot">{CLUB_NAME} · Informe mensual del presupuesto · {monthLabel(key)} · Datos del banco y del presupuesto anual</footer>
      </div>
    </div>
  )
}
