import { useState } from 'react'
import { CATEGORIES } from '../utils/expensesParser'
import { useIncomeGoal } from '../hooks/useBudget'
import { sum, round2, signedAmount, groupOf, TOLERANCE_PCT, TOLERANCE_MIN } from '../utils/budget'
import { monthLabel, fmtEur } from '../utils/monthFormat'
import { INFORMES } from '../data/informes'

const pad = n => String(n).padStart(2, '0')
const catLabel = cat => CATEGORIES[cat] || cat
const tol = b => Math.max(Math.abs(b) * TOLERANCE_PCT, TOLERANCE_MIN)
const signed = v => `${v > 0.005 ? '+' : v < -0.005 ? '−' : ''}${fmtEur(Math.abs(v))}`
const signCls = v => (v < -0.5 ? 'bud-neg' : v > 0.5 ? 'bud-pos' : '')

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

export default function BudgetReport({ year, cats, loaded, income, initialMonth }) {
  const [m, setM] = useState(initialMonth)
  const list = Object.entries(cats).map(([cat, c]) => ({ cat, c }))
  const totB = Array.from({ length: 12 }, (_, i) => sum(list.map(({ c }) => c.budget[i])))
  const totR = Array.from({ length: 12 }, (_, i) => sum(list.map(({ c }) => c.real[i])))
  const { goalIn, covered } = useIncomeGoal(year, totB)
  const coveredIdx = covered.map((v, i) => (v ? i : null)).filter(i => i !== null)
  const inR = income || Array(12).fill(0)

  const has = loaded.has(m)
  const key = `${year}-${pad(m + 1)}`
  const rows = list.map(({ cat, c }) => ({ cat, b: c.budget[m], r: round2(c.real[m]), items: c.items[m], lines: c.lines, monthly: isMonthly(c, coveredIdx) }))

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
  const text = INFORMES[key]

  return (
    <div className="bud-report">
      <div className="bud-month-nav no-print">
        <button className="sa-period__btn" onClick={() => setM(x => Math.max(0, x - 1))} disabled={m === 0} aria-label="Mes anterior">◀</button>
        <span className="sa-pay-month">{monthLabel(key)}</span>
        <button className="sa-period__btn" onClick={() => setM(x => Math.min(11, x + 1))} disabled={m === 11} aria-label="Mes siguiente">▶</button>
        <button className="sa-pay-action" onClick={printReport}>🖨 Imprimir / PDF</button>
      </div>

      <h3 className="bud-rep-title">Informe del presupuesto · {monthLabel(key)}</h3>
      {!has && <p className="sa-pay-warn">Aún no hay extracto del banco de este mes: el informe solo puede enseñar lo presupuestado.</p>}
      {!covered[m] && <p className="sa-pay-warn">Este mes no tiene presupuesto en {year}.</p>}

      {/* ── Resumen ── */}
      <div className="sa-pay-scroll">
        <table className="sa-pay-table bud-rep-table">
          <thead>
            <tr><th></th><th className="sa-pay-num">Previsto</th><th className="sa-pay-num">Real</th><th className="sa-pay-num">Diferencia</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>Ingresos <span className="sa-pay-muted bud-small">(objetivo)</span></td>
              <td className="sa-pay-num">{fmtEur(goalIn[m])}</td>
              <td className="sa-pay-num">{has ? fmtEur(inR[m]) : '—'}</td>
              <td className={`sa-pay-num ${has ? signCls(inR[m] - goalIn[m]) : ''}`}>{has ? signed(inR[m] - goalIn[m]) : '—'}</td>
            </tr>
            <tr>
              <td>Pagos</td>
              <td className="sa-pay-num">{fmtEur(totB[m])}</td>
              <td className="sa-pay-num">{has ? fmtEur(totR[m]) : '—'}</td>
              <td className={`sa-pay-num ${has ? signCls(totR[m] - totB[m]) : ''}`}>{has ? signed(totR[m] - totB[m]) : '—'}</td>
            </tr>
            <tr className="sa-pay-total">
              <td>Resultado del mes</td>
              <td className={`sa-pay-num ${signCls(resB)}`}>{signed(resB)}</td>
              <td className={`sa-pay-num ${has ? signCls(resR) : ''}`}>{has ? signed(resR) : '—'}</td>
              <td className={`sa-pay-num ${has ? signCls(resR - resB) : ''}`}>{has ? signed(resR - resB) : '—'}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {has && prev != null && (
        <p className="sa-pay-note">
          Mes anterior ({monthLabel(`${year}-${pad(m)}`)}): resultado real {signed(prev)} → este mes {signed(resR)}
          {' '}(<span className={signCls(resR - prev)}>{signed(resR - prev)}</span>).
        </p>
      )}

      {has && (
        <>
          {/* ── Sobrecostes ── */}
          <h4 className="bud-rep-h">🔴 Sobrecostes <span className="bud-neg">{signed(overTotal + unbTotal)}</span></h4>
          {over.length === 0 && <p className="sa-pay-muted">Ninguna partida se ha pasado de lo presupuestado.</p>}
          {over.map(x => (
            <div key={x.cat} className="bud-rep-row">
              <div className="bud-rep-line">
                <span><strong>{catLabel(x.cat)}</strong> <span className="sa-pay-muted bud-small">presupuesto {fmtEur(x.b)} · real {fmtEur(x.r)}</span></span>
                <span className="bud-neg">{signed(x.d)}</span>
              </div>
              <Movs items={x.items} />
            </div>
          ))}
          {unbudgeted.length > 0 && (
            <>
              <p className="bud-rep-sub">Gastos sin presupuesto (imprevistos) · <span className="bud-neg">{signed(unbTotal)}</span></p>
              {unbudgeted.map(x => (
                <div key={x.cat} className="bud-rep-row">
                  <div className="bud-rep-line"><strong>{catLabel(x.cat)}</strong><span className="bud-neg">{signed(x.r)}</span></div>
                  <Movs items={x.items} />
                </div>
              ))}
            </>
          )}

          {/* ── Ahorro ── */}
          <h4 className="bud-rep-h">🟢 Ahorro del mes <span className="bud-pos">{signed(savedTotal)}</span></h4>
          <p className="sa-pay-muted bud-small">Partidas mensuales con presupuesto y sin ningún gasto este mes.</p>
          {saved.length === 0 && <p className="sa-pay-muted">Ninguna.</p>}
          {saved.map(x => (
            <div key={x.cat} className="bud-rep-line">
              <span><strong>{catLabel(x.cat)}</strong> <span className="sa-pay-muted bud-small">{x.lines.join(' · ')}</span></span>
              <span className="bud-pos">{signed(-x.b)}</span>
            </div>
          ))}
          {later.length > 0 && (
            <>
              <p className="bud-rep-sub">Sin gasto, pero probablemente se paga más adelante · {fmtEur(laterTotal)} <span className="sa-pay-muted bud-small">(no cuenta como ahorro)</span></p>
              {later.map(x => (
                <div key={x.cat} className="bud-rep-line sa-pay-muted">
                  <span>{catLabel(x.cat)} <span className="bud-small">{groupOf(x.cat) === 'impuestos' ? 'impuesto' : 'no se paga todos los meses'}</span></span>
                  <span>{fmtEur(-x.b)}</span>
                </div>
              ))}
            </>
          )}
          {less.length > 0 && (
            <p className="sa-pay-note">
              Además, se gastó <span className="bud-pos">{fmtEur(lessTotal)}</span> menos de lo previsto en {less.length} {less.length === 1 ? 'partida' : 'partidas'}:
              {' '}{less.map(x => `${catLabel(x.cat)} (${signed(x.d)})`).join(', ')}.
            </p>
          )}

          {/* ── Cobros previstos que no han llegado: no son sobrecoste ni ahorro, solo un aviso ── */}
          {missingIn.length > 0 && (
            <>
              <h4 className="bud-rep-h">⏳ Cobros previstos pendientes <span>{fmtEur(-sum(missingIn.map(x => x.d)))}</span></h4>
              <p className="sa-pay-muted bud-small">Cobros del presupuesto (p. ej. una devolución de IVA) que aún no han entrado. No cuentan como sobrecoste ni como ahorro.</p>
              {missingIn.map(x => (
                <div key={x.cat} className="bud-rep-line">
                  <span><strong>{catLabel(x.cat)}</strong> <span className="sa-pay-muted bud-small">previsto {fmtEur(x.b)} · llegó {fmtEur(x.r)}</span></span>
                  <span>{fmtEur(-x.d)}</span>
                </div>
              ))}
            </>
          )}
        </>
      )}

      {/* ── Análisis ── */}
      <h4 className="bud-rep-h">📝 Análisis</h4>
      <div className="bud-rep-analysis">
        {text ? <Analysis text={text} /> : <p className="sa-pay-muted">El análisis de {monthLabel(key)} todavía no está escrito.</p>}
      </div>
    </div>
  )
}
