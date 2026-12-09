import { useState, useMemo, useRef, useEffect } from 'react'
import { useBudget, saveBudget, getExpenseRules, saveExpenseRules, setItemCategory, getBudgetItems, setSharedNote } from '../hooks/useBudget'
import {
  parseCardCSV, findReceipt, guessCardCategory, merchantBase, cardRuleKey, cardNoteKey,
  encodeCardNote, decodeCardNote, recategorizeCardNote,
} from '../utils/cardStatement'
import { CATEGORIES, SALES_CATEGORIES, conceptKey } from '../utils/expensesParser'
import {
  parseBudgetFile, buildComparison, statusOf, STATUS_LABELS, TOLERANCE_PCT, TOLERANCE_MIN, sum, round2, signedAmount,
  EXPENSE_GROUPS, groupOf, REPORT_MERGE,
} from '../utils/budget'
import { monthLabel, fmtEur } from '../utils/monthFormat'
import BudgetMatrix from './BudgetMatrix'
import BudgetReport from './BudgetReport'

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const CATEGORY_OPTIONS = Object.entries(CATEGORIES).filter(([k]) => !SALES_CATEGORIES.includes(k))
const catLabel = cat => CATEGORIES[cat] || cat
const pad = n => String(n).padStart(2, '0')

function fmtDiff(v) {
  if (Math.abs(v) < 0.005) return fmtEur(0)
  return `${v > 0 ? '+' : '−'}${fmtEur(Math.abs(v))}`
}

// Color de la diferencia según el estado: lo que pasa al mes siguiente va en gris (no es ahorro todavía)
const STATUS_CLASS = { ahorro: 'bud-pos', sobrecoste: 'bud-neg', imprevisto: 'bud-neg', arrastra: 'sa-pay-muted', 'sin-movimiento': 'sa-pay-muted' }
const diffClass = (target, real, isFinal) => STATUS_CLASS[statusOf(target, real, true, isFinal)] || ''
const fmtShort = d => Math.abs(d) < 0.5 ? '0' : `${d > 0 ? '+' : '−'}${Math.round(Math.abs(d)).toLocaleString('es-ES', { useGrouping: 'always' })}`

function Status({ status }) {
  if (!status) return null
  const s = STATUS_LABELS[status]
  return <span className={`bud-status bud-status--${status}`}>{s.icon} {s.label}</span>
}

function CategorySelect({ value, onChange, disabled }) {
  return (
    <select className="bud-select" value={value} onChange={e => onChange(e.target.value)} disabled={disabled}>
      {CATEGORY_OPTIONS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      {!CATEGORIES[value] && <option value={value}>{value}</option>}
    </select>
  )
}

// ─── Movimientos del banco con selector de categoría ─────────────────────────
function ItemsTable({ items, onRecategorize, busyKey, showMonth }) {
  if (!items.length) return <p className="sa-pay-note">No hay movimientos del banco en esta partida.</p>
  return (
    <table className="sa-pay-table bud-items">
      <thead>
        <tr>
          <th>Fecha</th>
          <th>Concepto</th>
          <th className="sa-pay-num">Importe</th>
          <th>Categoría</th>
        </tr>
      </thead>
      <tbody>
        {items.map(item => {
          const key = `${item.month}|${item.entity}|${item.key}`
          return (
            <tr key={key}>
              <td className="sa-pay-nowrap">{showMonth ? item.fecha || item.month : item.fecha}</td>
              <td>{item.concepto}</td>
              <td className={`sa-pay-num ${signedAmount(item) < 0 ? 'bud-neg' : 'bud-pos'}`}>{fmtEur(signedAmount(item))}</td>
              <td>
                <CategorySelect value={item.category} disabled={busyKey === key} onChange={cat => onRecategorize(item, cat)} />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// ─── Importar el Excel del presupuesto ───────────────────────────────────────
function BudgetImport({ year, current, onSaved, onClose }) {
  const fileRef = useRef()
  const [lines,  setLines]  = useState(null)
  const [file,   setFile]   = useState('')
  const [error,  setError]  = useState(null)
  const [saving, setSaving] = useState(false)

  async function handleFile(e) {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f) return
    setError(null)
    try {
      const parsed = await parseBudgetFile(f)
      // Si ya había presupuesto, se respetan las categorías elegidas antes para las partidas con el mismo nombre
      const prev = Object.fromEntries((current?.lines || []).map(l => [l.name, l.category]))
      setLines(parsed.map(l => ({ ...l, category: prev[l.name] || l.category })))
      setFile(f.name)
    } catch (err) {
      setLines(null)
      setError(err.message)
    }
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      await saveBudget(year, lines, file)
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const monthTotals = lines ? Array.from({ length: 12 }, (_, i) => sum(lines.map(l => l.months[i]))) : []

  return (
    <div className="bud-import">
      <div className="sa-pay-actions" style={{ marginTop: 0 }}>
        <button className="sa-pay-action" onClick={() => fileRef.current?.click()}>📂 Elegir archivo (Excel o CSV)</button>
        <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt" onChange={handleFile} style={{ display: 'none' }} />
        {file && <span className="sa-pay-muted bud-small">{file}</span>}
        <button className="sa-pay-action" onClick={onClose}>Cancelar</button>
      </div>
      <p className="sa-pay-note">
        Una fila por partida y una columna por mes (ene … dic). Pagos en negativo y cobros en positivo, como en tu Excel.
        Las filas de subtotal o total se ignoran.
      </p>
      {error && <p className="sa-error">Error: {error}</p>}

      {lines && (
        <>
          <h3 className="sa-pay-subtitle">Vista previa · {lines.length} partidas</h3>
          <div className="sa-pay-scroll">
            <table className="sa-pay-table">
              <thead>
                <tr>
                  <th>Partida del Excel</th>
                  <th>Categoría del banco</th>
                  <th className="sa-pay-num">Total {year}</th>
                  <th>Nota</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td className="sa-pay-strong">{l.name}</td>
                    <td>
                      <CategorySelect
                        value={l.category}
                        onChange={cat => setLines(ls => ls.map((x, j) => j === i ? { ...x, category: cat } : x))}
                      />
                    </td>
                    <td className={`sa-pay-num ${sum(l.months) < -0.005 ? 'bud-neg' : sum(l.months) > 0.005 ? 'bud-pos' : 'sa-pay-muted'}`}>{fmtEur(sum(l.months))}</td>
                    <td className="sa-pay-muted bud-small">{l.note}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="sa-pay-total">
                  <td colSpan={2}>Total del año</td>
                  <td className="sa-pay-num">{fmtEur(sum(monthTotals))}</td>
                  <td className="sa-pay-muted bud-small">Media mensual {fmtEur(sum(monthTotals) / 12)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="sa-pay-actions">
            <button className="sa-pay-action bud-primary" onClick={handleSave} disabled={saving}>
              {saving ? 'Guardando…' : current ? `Reemplazar presupuesto ${year}` : `Guardar presupuesto ${year}`}
            </button>
            <span className="sa-pay-note" style={{ margin: 0 }}>
              Si una partida cae en "Otros", elige su categoría para que se pueda cruzar con el banco.
            </span>
          </div>
        </>
      )}
    </div>
  )
}

// ─── Reglas aprendidas ───────────────────────────────────────────────────────
function LearnedRules() {
  const [open,  setOpen]  = useState(false)
  const [rules, setRules] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!open || rules) return
    getExpenseRules().then(setRules).catch(e => setError(e.message))
  }, [open, rules])

  async function remove(key) {
    try { setRules(await saveExpenseRules({ [key]: null })) } catch (e) { setError(e.message) }
  }

  const entries = rules ? Object.entries(rules).sort(([a], [b]) => a.localeCompare(b)) : []

  return (
    <div className="bud-rules">
      <button className="sa-pay-action" onClick={() => setOpen(o => !o)}>
        {open ? '▾' : '▸'} Reglas aprendidas del banco{rules ? ` (${entries.length})` : ''}
      </button>
      {open && (
        <>
          <p className="sa-pay-note">
            Cada vez que cambias a mano la categoría de un movimiento, se recuerda aquí y se aplica sola en las
            próximas importaciones del banco. Bórrala si se aprendió mal.
          </p>
          {error && <p className="sa-error">Error: {error}</p>}
          {rules && !entries.length && <p className="sa-pay-empty sa-pay-muted">Todavía no hay reglas aprendidas.</p>}
          {entries.length > 0 && (
            <table className="sa-pay-table">
              <thead><tr><th>Concepto del banco</th><th>Tipo</th><th>Categoría</th><th></th></tr></thead>
              <tbody>
                {entries.map(([key, cat]) => (
                  <tr key={key}>
                    <td>{key.slice(1)}</td>
                    <td className="sa-pay-muted">{key[0] === '+' ? 'Cobro' : 'Pago'}</td>
                    <td>{catLabel(cat)}</td>
                    <td><button className="sa-pay-action" onClick={() => remove(key)} title="Borrar regla">✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  )
}

// ─── Extracto de la tarjeta: desglosar el recibo Visa en sus compras ─────────
function CardImport({ notes, onSaved, onClose }) {
  const fileRef = useRef()
  const [extracts, setExtracts] = useState(null)   // [{ ...extract, receipt, cats, saved }]
  const [file, setFile]       = useState('')
  const [error, setError]     = useState(null)
  const [busy, setBusy]       = useState(null)
  const [msg, setMsg]         = useState('')

  async function handleFile(e) {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f) return
    setError(null); setMsg(''); setExtracts(null)
    try {
      const parsed = parseCardCSV(await f.text())
      if (!parsed.length) throw new Error('El archivo no trae ninguna compra.')
      // Recibos Visa del banco: del año de cada extracto y del siguiente (diciembre se cobra en enero)
      const years = [...new Set(parsed.flatMap(x => x.month ? [Number(x.month.slice(0, 4)), Number(x.month.slice(0, 4)) + 1] : []))]
      const [learned, ...itemsByYear] = await Promise.all([getExpenseRules().catch(() => ({})), ...years.map(y => getBudgetItems(y).catch(() => []))])
      const bank = itemsByYear.flat()
      setExtracts(parsed.map(x => {
        const receipt = findReceipt(x, bank)
        const nk = receipt ? cardNoteKey(receipt.month, receipt.key) : null
        const prev = nk && notes?.[nk] ? decodeCardNote(notes[nk]) : null
        // Si ya estaba desglosado, se respetan las categorías que se eligieron entonces
        const prevCat = new Map((prev?.i || []).map(r => [`${r[0]}|${r[1]}|${r[2]}`, r[3]]))
        return {
          ...x, receipt, noteKey: nk, saved: !!prev,
          cats: x.items.map(it => prevCat.get(`${it.fecha}|${it.comercio}|${it.importe}`) || guessCardCategory(it.comercio, learned)),
        }
      }))
      setFile(f.name)
    } catch (err) { setError(err.message) }
  }

  const setCat = (xi, i, cat) => setExtracts(xs => xs.map((x, j) => {
    if (j !== xi) return x
    // Mismo comercio en el mismo extracto: misma categoría (p. ej. todas las de Amazon)
    const base = merchantBase(x.items[i].comercio)
    return { ...x, cats: x.cats.map((c, k) => (k === i || (merchantBase(x.items[k].comercio) === base && c === 'otros')) ? cat : c) }
  }))

  async function save(xi) {
    const x = extracts[xi]
    setBusy(xi); setError(null); setMsg('')
    try {
      await setSharedNote(x.noteKey, encodeCardNote(x, x.cats))
      // Recordar comercio → categoría para los próximos extractos
      const rules = {}
      x.items.forEach((it, i) => { const k = cardRuleKey(it.comercio); if (k && x.cats[i] !== 'otros') rules[k] = x.cats[i] })
      if (Object.keys(rules).length) await saveExpenseRules(rules).catch(() => {})
      setExtracts(xs => xs.map((e, j) => (j === xi ? { ...e, saved: true } : e)))
      setMsg(`✓ Desglose de ${x.label} guardado: el recibo del ${x.receipt.fecha} se reparte en ${x.items.length} compras.`)
      onSaved()
    } catch (err) { setError(`No se pudo guardar: ${err.message}`) } finally { setBusy(null) }
  }

  return (
    <div className="bud-import">
      <div className="sa-pay-actions" style={{ marginTop: 0 }}>
        <button className="sa-pay-action" onClick={() => fileRef.current?.click()}>📂 Elegir extracto de la tarjeta (CSV)</button>
        <input ref={fileRef} type="file" accept=".csv,.txt" onChange={handleFile} style={{ display: 'none' }} />
        {file && <span className="sa-pay-muted bud-small">{file}</span>}
        <button className="sa-pay-action" onClick={onClose}>Cerrar</button>
      </div>
      <p className="sa-pay-note">
        El banco solo enseña el cargo del «RECIBO VISA». Con el extracto de la tarjeta, cada compra pasa a su partida
        del presupuesto (con el concepto «TC · …») en el mes en que se cobró el recibo. Gastos banco y el saldo no cambian.
      </p>
      {error && <p className="sa-error">Error: {error}</p>}
      {msg && <p className="sa-pay-feedback">{msg}</p>}

      {extracts?.map((x, xi) => (
        <div key={x.label} className="bud-card-extract">
          <h3 className="sa-pay-subtitle">
            Extracto {x.label} · {x.items.length} {x.items.length === 1 ? 'compra' : 'compras'} · {fmtEur(x.total)}
          </h3>
          {x.receipt
            ? <p className="sa-pay-note">Lo paga el recibo del banco del <b>{x.receipt.fecha}</b> ({x.receipt.concepto}, {fmtEur(signedAmount(x.receipt))}) ✓{x.saved && <> · <b>ya desglosado</b></>}</p>
            : <p className="sa-pay-warn bud-small">No se encuentra el recibo Visa de {fmtEur(Math.abs(x.total))} en el banco. ¿Falta subir el extracto del banco del mes en que se cobró? No se puede guardar todavía.</p>}
          <div className="sa-pay-scroll">
            <table className="sa-pay-table bud-items">
              <thead><tr><th>Fecha</th><th>Comercio</th><th className="sa-pay-num">Importe</th><th>Categoría</th></tr></thead>
              <tbody>
                {x.items.map((it, i) => (
                  <tr key={i}>
                    <td className="sa-pay-nowrap">{it.fecha}</td>
                    <td>{it.comercio}</td>
                    <td className={`sa-pay-num ${it.importe < 0 ? 'bud-neg' : 'bud-pos'}`}>{fmtEur(it.importe)}</td>
                    <td><CategorySelect value={x.cats[i]} onChange={cat => setCat(xi, i, cat)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {x.receipt && (
            <div className="sa-pay-actions">
              <button className="sa-pay-action bud-primary" disabled={busy !== null} onClick={() => save(xi)}>
                {busy === xi ? 'Guardando…' : x.saved ? 'Actualizar desglose' : 'Guardar desglose'}
              </button>
              {x.cats.some(c => c === 'otros') && <span className="sa-pay-note" style={{ margin: 0 }}>Las que queden en «Otros» saldrán en Imprevistos.</span>}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ─── Sección principal ───────────────────────────────────────────────────────
export default function BudgetSection() {
  const [year, setYear]         = useState(2027)
  const { data, loading, error, reload } = useBudget(year)
  const [view, setView]         = useState('matriz')
  const [showReport, setShowReport] = useState(false)
  const [month, setMonth]       = useState(null)   // 0..11
  const [expanded, setExpanded] = useState(new Set())
  const [showImport, setShowImport] = useState(false)
  const [showCard, setShowCard] = useState(false)
  const [busyKey, setBusyKey]   = useState(null)
  const [feedback, setFeedback] = useState('')

  const budget = data?.budget || null
  const { cats, loaded } = useMemo(
    () => buildComparison(budget, data?.items || [], data?.months_loaded || [], year),
    [budget, data, year],
  )

  // Mes por defecto: el último con extracto del banco; si no hay, el actual (o enero si es otro año)
  useEffect(() => {
    if (!data) return
    const now = new Date()
    const fallback = now.getFullYear() === year ? now.getMonth() : 0
    setMonth(loaded.size ? Math.max(...loaded) : fallback)
  }, [data, year]) // eslint-disable-line react-hooks/exhaustive-deps

  async function recategorize(item, category) {
    const key = `${item.month}|${item.entity}|${item.key}`
    setBusyKey(key)
    setFeedback('')
    try {
      if (item.tc) {
        // Compra de la tarjeta: se cambia dentro de su desglose (el banco solo tiene el recibo entero)
        const txt = recategorizeCardNote(data?.notes?.[item.tc.noteKey], item.tc.idx, category)
        if (!txt) throw new Error('No se encuentra el desglose de la tarjeta de esta compra.')
        await setSharedNote(item.tc.noteKey, txt)
        const rk = cardRuleKey(item.tc.comercio)
        if (rk) await saveExpenseRules({ [rk]: category }).catch(() => {})
        await reload()
        setFeedback(`"${item.concepto}" → ${catLabel(category)}. Se recordará en los próximos extractos de la tarjeta.`)
        return
      }
      await setItemCategory(item, category, conceptKey(item.concepto, item.section === 'ingresos'))
      await reload()
      setFeedback(`"${item.concepto}" → ${catLabel(category)}. Se recordará en las próximas importaciones.`)
    } catch (e) {
      setFeedback(`Error: ${e.message}`)
    } finally {
      setBusyKey(null)
    }
  }

  const toggle = cat => setExpanded(s => {
    const n = new Set(s)
    n.has(cat) ? n.delete(cat) : n.add(cat)
    return n
  })

  // ── Filas del mes seleccionado ──
  // b = presupuesto del mes, k = arrastrado de meses anteriores, t = disponible (b + k), r = real, out = pasa al siguiente
  const m = month ?? 0
  const monthRows = Object.entries(cats)
    .map(([cat, c]) => ({ cat, ...c, b: c.budget[m], k: c.carry[m], t: c.target[m], r: round2(c.real[m]), out: c.carryOut[m], list: c.items[m] }))
    .filter(row => Math.abs(row.b) > 0.005 || Math.abs(row.k) > 0.005 || Math.abs(row.r) > 0.005)
    .sort((a, b) => a.t - b.t || a.r - b.r)
  const hasMonth = loaded.has(m)
  const mBudget  = sum(monthRows.map(r => r.b))
  const mCarry   = sum(monthRows.map(r => r.k))
  const mTarget  = sum(monthRows.map(r => r.t))
  const mReal    = sum(monthRows.map(r => r.r))
  const mOut     = sum(monthRows.map(r => r.out))
  // Sobrecostes: lo gastado de más sobre lo disponible, más los gastos sin presupuesto
  const mOver    = sum(monthRows.map(r => (r.t <= 0.005 && r.r < r.t ? r.r - r.t : 0)))
  const nextLabel = m < 11 ? MONTHS[m + 1] : 'cierre'

  // Una categoría del mes; al pulsarla se despliegan sus movimientos del banco
  const renderMonthRow = row => {
    const open = expanded.has(row.cat)
    return [
      <tr key={row.cat} className="bud-row bud-indent" onClick={() => toggle(row.cat)}>
        <td>
          <span className="bud-caret">{open ? '▾' : '▸'}</span>
          <span className="sa-pay-strong">{catLabel(row.cat)}</span>
          {row.list.length > 0 && <span className="sa-pay-tag">{row.list.length} mov.</span>}
          {row.lines.length > 0 && <div className="bud-lines">{row.lines.join(' · ')}</div>}
        </td>
        <td className="sa-pay-num">{fmtEur(row.b)}</td>
        <td className="sa-pay-num sa-pay-muted">{Math.abs(row.k) > 0.005 ? fmtEur(row.k) : '—'}</td>
        <td className="sa-pay-num sa-pay-strong">{fmtEur(row.t)}</td>
        <td className="sa-pay-num">{hasMonth ? fmtEur(row.r) : '—'}</td>
        <td className={`sa-pay-num ${!hasMonth ? '' : diffClass(row.t, row.r)}`}>
          {hasMonth ? fmtDiff(row.r - row.t) : '—'}
        </td>
        <td><Status status={statusOf(row.t, row.r, hasMonth)} /></td>
        <td className="sa-pay-num sa-pay-muted">{hasMonth && Math.abs(row.out) > 0.005 ? fmtEur(row.out) : '—'}</td>
      </tr>,
      open && (
        <tr key={`${row.cat}-items`} className="bud-detail">
          <td colSpan={8}>
            <ItemsTable items={row.list} onRecategorize={recategorize} busyKey={busyKey} />
          </td>
        </tr>
      ),
    ]
  }

  // ── Acumulado: solo meses con extracto del banco ──
  const loadedIdx  = [...loaded]
  const lastLoaded = loadedIdx.length ? Math.max(...loadedIdx) : null
  const isFinal    = lastLoaded === 11
  const ytdBudget  = sum(Object.values(cats).map(c => sum(loadedIdx.map(i => c.budget[i]))))
  const ytdReal    = sum(Object.values(cats).map(c => sum(loadedIdx.map(i => c.real[i]))))
  const ytdPending = lastLoaded == null ? 0 : sum(Object.values(cats).map(c => c.carryOut[lastLoaded]))
  const yearBudget = sum(Object.values(cats).map(c => sum(c.budget)))

  // ── Imprevistos: movimientos en categorías sin presupuesto en todo el año, u "Otros" ──
  const unbudgeted = Object.entries(cats)
    // Las que comparten presupuesto con otra partida (voluntarios → nóminas, REPORT_MERGE) no son imprevistos
    .filter(([cat, c]) => cat === 'otros' || (!REPORT_MERGE[cat] && c.budget.every(v => Math.abs(v) < 0.005)))
    .flatMap(([, c]) => c.items.flat())
    .sort((a, b) => a.month.localeCompare(b.month) || signedAmount(a) - signedAmount(b))

  return (
    <div className="sa-section">
      <div className="sa-section__header">
        <h2 className="sa-section-title">Presupuesto de pagos {year}</h2>
        <div className="sa-header-controls">
          <button className="sa-pay-action" onClick={() => setShowImport(s => !s)}>
            ⬆ {budget ? 'Actualizar presupuesto' : 'Subir presupuesto'} (Excel)
          </button>
          <button className="sa-pay-action" onClick={() => setShowCard(s => !s)}>💳 Extracto de tarjeta</button>
          <button className="sa-period__btn" onClick={() => setYear(y => y - 1)} aria-label="Año anterior">◀</button>
          <span className="sa-pay-month">{year}</span>
          <button className="sa-period__btn" onClick={() => setYear(y => y + 1)} aria-label="Año siguiente">▶</button>
        </div>
      </div>

      {showImport && (
        <BudgetImport
          year={year}
          current={budget}
          onClose={() => setShowImport(false)}
          onSaved={() => { setShowImport(false); reload() }}
        />
      )}

      {showCard && <CardImport notes={data?.notes} onSaved={reload} onClose={() => setShowCard(false)} />}

      {loading && !data ? <p className="sa-loading">Cargando…</p>
        : error ? <p className="sa-error">Error: {error}</p>
        : !budget ? (
          !showImport && (
            <p className="sa-pay-note">
              Todavía no hay presupuesto para {year}. Pulsa "Subir presupuesto" y elige tu Excel.
            </p>
          )
        ) : (
          <>
            <p className="sa-pay-note" style={{ marginTop: 0 }}>
              Presupuesto: {budget.file || 'archivo'} · {budget.lines.length} partidas · total año {fmtEur(yearBudget)}.
              {' '}Extractos del banco cargados: {loadedIdx.length
                ? `${loadedIdx.length} ${loadedIdx.length === 1 ? 'mes' : 'meses'} (hasta ${monthLabel(`${year}-${pad(lastLoaded + 1)}`)})`
                : 'ninguno todavía (se suben en "Gastos banco")'}.
            </p>

            {/* ── Resumen ── */}
            <div className="sa-kpis">
              <div className="sa-kpi" style={{ '--kpi-color': '#a78bfa' }}>
                <span className="sa-kpi__value">{fmtEur(mTarget)}</span>
                <span className="sa-kpi__label">
                  Disponible · {MONTHS[m]}
                  {Math.abs(mCarry) > 0.005 && <> · {fmtEur(mBudget)} + {fmtEur(mCarry)} arrastrado</>}
                </span>
              </div>
              <div className="sa-kpi" style={{ '--kpi-color': '#60a5fa' }}>
                <span className="sa-kpi__value">{hasMonth ? fmtEur(mReal) : '—'}</span>
                <span className="sa-kpi__label">Real banco · {MONTHS[m]}</span>
              </div>
              <div className="sa-kpi" style={{ '--kpi-color': !hasMonth ? '#555' : mOver < -0.005 ? '#f87171' : '#34d399' }}>
                <span className="sa-kpi__value">{hasMonth ? fmtDiff(mOver) : '—'}</span>
                <span className="sa-kpi__label">
                  Sobrecostes del mes
                  {hasMonth && Math.abs(mOut) > 0.005 && <> · pasan {fmtEur(mOut)} a {nextLabel}</>}
                </span>
              </div>
              <div className="sa-kpi" style={{ '--kpi-color': !loadedIdx.length ? '#555' : ytdReal - ytdBudget >= 0 ? '#34d399' : '#f87171' }}>
                <span className="sa-kpi__value">{loadedIdx.length ? fmtDiff(ytdReal - ytdBudget) : '—'}</span>
                <span className="sa-kpi__label">
                  Diferencia acumulada{loadedIdx.length ? ` (${loadedIdx.length} ${loadedIdx.length === 1 ? 'mes' : 'meses'})` : ''}
                  {!isFinal && Math.abs(ytdPending) > 0.005 && <> · {fmtEur(ytdPending)} aún pendiente (arrastrado)</>}
                </span>
              </div>
            </div>

            <div className="sa-pl-tabs">
              {[['matriz', 'Matriz'], ['mes', 'Por mes'], ['anual', 'Año completo'], ['imprevistos', `Imprevistos (${unbudgeted.length})`]].map(([k, l]) => (
                <button key={k} className={`sa-pl-tab${view === k ? ' sa-pl-tab--active' : ''}`} onClick={() => setView(k)}>{l}</button>
              ))}
            </div>

            {feedback && <p className={feedback.startsWith('Error') ? 'sa-error' : 'sa-pay-feedback'}>{feedback}</p>}

            {/* ── Matriz: partidas × meses, como el Excel ── */}
            {view === 'matriz' && <BudgetMatrix year={year} budget={budget} cats={cats} loaded={loaded} income={data?.income} />}

            {/* ── Vista por mes ── */}
            {view === 'mes' && (
              <>
                <div className="bud-month-nav">
                  <button className="sa-period__btn" onClick={() => setMonth(x => Math.max(0, x - 1))} disabled={m === 0} aria-label="Mes anterior">◀</button>
                  <span className="sa-pay-month">{monthLabel(`${year}-${pad(m + 1)}`)}</span>
                  <button className="sa-period__btn" onClick={() => setMonth(x => Math.min(11, x + 1))} disabled={m === 11} aria-label="Mes siguiente">▶</button>
                  {!hasMonth && <span className="sa-pay-warn bud-small">Aún no hay extracto del banco de este mes</span>}
                  <button className={`sa-pay-action bud-report-btn${showReport ? ' bud-report-btn--on' : ''}`} onClick={() => setShowReport(s => !s)}>
                    {showReport ? '← Volver al detalle' : '📄 Informe del mes'}
                  </button>
                </div>
                {/* Informe del mes seleccionado: sobrecostes, ahorro y análisis escrito a mano */}
                {showReport ? <BudgetReport year={year} month={m} cats={cats} loaded={loaded} income={data?.income} /> : (<>
                <div className="sa-pay-scroll bud-sticky-head">
                  <table className="sa-pay-table">
                    <thead>
                      <tr>
                        <th>Partida</th>
                        <th className="sa-pay-num">Presupuesto</th>
                        <th className="sa-pay-num" title="Lo que no se gastó en meses anteriores">Arrastrado</th>
                        <th className="sa-pay-num">Disponible</th>
                        <th className="sa-pay-num">Real banco</th>
                        <th className="sa-pay-num">Diferencia</th>
                        <th>Estado</th>
                        <th className="sa-pay-num">Pasa a {nextLabel}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {EXPENSE_GROUPS.map(([g, gLabel]) => {
                        const gRows = monthRows.filter(row => groupOf(row.cat) === g)
                        if (!gRows.length) return null
                        const s = key => sum(gRows.map(row => row[key]))
                        const [gB, gK, gT, gR, gOut] = ['b', 'k', 't', 'r', 'out'].map(s)
                        return [
                          <tr key={`g-${g}`} className="bud-group-row">
                            <td>{gLabel}</td>
                            <td className="sa-pay-num">{fmtEur(gB)}</td>
                            <td className="sa-pay-num sa-pay-muted">{Math.abs(gK) > 0.005 ? fmtEur(gK) : '—'}</td>
                            <td className="sa-pay-num">{fmtEur(gT)}</td>
                            <td className="sa-pay-num">{hasMonth ? fmtEur(gR) : '—'}</td>
                            <td className={`sa-pay-num ${!hasMonth ? '' : diffClass(gT, gR)}`}>{hasMonth ? fmtDiff(gR - gT) : '—'}</td>
                            <td></td>
                            <td className="sa-pay-num sa-pay-muted">{hasMonth && Math.abs(gOut) > 0.005 ? fmtEur(gOut) : '—'}</td>
                          </tr>,
                          ...gRows.map(renderMonthRow),
                        ]
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="sa-pay-total">
                        <td>Total del mes</td>
                        <td className="sa-pay-num">{fmtEur(mBudget)}</td>
                        <td className="sa-pay-num">{Math.abs(mCarry) > 0.005 ? fmtEur(mCarry) : '—'}</td>
                        <td className="sa-pay-num">{fmtEur(mTarget)}</td>
                        <td className="sa-pay-num">{hasMonth ? fmtEur(mReal) : '—'}</td>
                        <td className="sa-pay-num">{hasMonth ? fmtDiff(mReal - mTarget) : '—'}</td>
                        <td></td>
                        <td className="sa-pay-num">{hasMonth && Math.abs(mOut) > 0.005 ? fmtEur(mOut) : '—'}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <p className="sa-pay-note">
                  Lo que no se gasta en un mes pasa al siguiente ("Arrastrado") y se suma a su presupuesto ("Disponible").
                  Si se gasta más de lo disponible, el exceso es sobrecoste y no se resta de los meses siguientes.
                  "Cumplido" admite un margen de ±{Math.round(TOLERANCE_PCT * 100)} % (mínimo {TOLERANCE_MIN} €).
                  Pulsa una partida para ver sus movimientos del banco y corregir su categoría.
                </p>
                </>)}
              </>
            )}

            {/* ── Vista anual ── */}
            {view === 'anual' && (
              <>
                <div className="sa-pay-scroll">
                  <table className="sa-pay-table bud-year">
                    <thead>
                      <tr>
                        <th>Partida</th>
                        <th className="sa-pay-num">Presup. año</th>
                        <th className="sa-pay-num">Presup. a la fecha</th>
                        <th className="sa-pay-num">Real a la fecha</th>
                        <th className="sa-pay-num">Diferencia</th>
                        <th className="sa-pay-num" title="Lo no gastado que sigue pasando al mes siguiente">Pendiente</th>
                        <th>Estado</th>
                        {MONTHS.map(mm => <th key={mm} className="sa-pay-num" title="Real − disponible del mes">{mm}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(cats)
                        .map(([cat, c]) => ({
                          cat, c,
                          by: sum(loadedIdx.map(i => c.budget[i])),
                          ry: round2(sum(loadedIdx.map(i => c.real[i]))),
                          pend: lastLoaded == null ? 0 : c.carryOut[lastLoaded],
                          total: sum(c.budget),
                        }))
                        .filter(r => Math.abs(r.total) > 0.005 || Math.abs(r.ry) > 0.005)
                        .sort((a, b) => a.total - b.total || a.ry - b.ry)
                        .map(({ cat, c, by, ry, pend, total }) => (
                          <tr key={cat}>
                            <td>
                              <span className="sa-pay-strong">{catLabel(cat)}</span>
                              {c.lines.length > 0 && <div className="bud-lines">{c.lines.join(' · ')}</div>}
                            </td>
                            <td className="sa-pay-num">{fmtEur(total)}</td>
                            <td className="sa-pay-num">{loadedIdx.length ? fmtEur(by) : '—'}</td>
                            <td className="sa-pay-num">{loadedIdx.length ? fmtEur(ry) : '—'}</td>
                            <td className={`sa-pay-num ${!loadedIdx.length ? '' : diffClass(by, ry, isFinal)}`}>
                              {loadedIdx.length ? fmtDiff(ry - by) : '—'}
                            </td>
                            <td className="sa-pay-num sa-pay-muted">{!isFinal && Math.abs(pend) > 0.005 ? fmtEur(pend) : '—'}</td>
                            <td><Status status={statusOf(by, ry, loadedIdx.length > 0, isFinal)} /></td>
                            {MONTHS.map((mm, i) => {
                              if (!loaded.has(i)) return <td key={mm} className="sa-pay-num sa-pay-muted">—</td>
                              const d = c.real[i] - c.target[i]
                              return (
                                <td key={mm} className={`sa-pay-num bud-cell ${diffClass(c.target[i], c.real[i], i === 11) || 'sa-pay-muted'}`}
                                    title={`Presupuesto ${fmtEur(c.budget[i])} · Arrastrado ${fmtEur(c.carry[i])} · Real ${fmtEur(c.real[i])}`}>
                                  {fmtShort(d)}
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                    </tbody>
                    <tfoot>
                      <tr className="sa-pay-total">
                        <td>Total</td>
                        <td className="sa-pay-num">{fmtEur(yearBudget)}</td>
                        <td className="sa-pay-num">{loadedIdx.length ? fmtEur(ytdBudget) : '—'}</td>
                        <td className="sa-pay-num">{loadedIdx.length ? fmtEur(ytdReal) : '—'}</td>
                        <td className="sa-pay-num">{loadedIdx.length ? fmtDiff(ytdReal - ytdBudget) : '—'}</td>
                        <td className="sa-pay-num">{!isFinal && Math.abs(ytdPending) > 0.005 ? fmtEur(ytdPending) : '—'}</td>
                        <td></td>
                        {MONTHS.map((mm, i) => {
                          if (!loaded.has(i)) return <td key={mm} className="sa-pay-num sa-pay-muted">—</td>
                          const d = sum(Object.values(cats).map(c => c.real[i] - c.target[i]))
                          return <td key={mm} className="sa-pay-num bud-cell">{fmtShort(d)}</td>
                        })}
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <p className="sa-pay-note">
                  "A la fecha" suma solo los meses con extracto del banco. "Pendiente" es lo no gastado que sigue
                  pasando al mes siguiente; solo cuenta como ahorro al cerrar diciembre. En las columnas de meses,
                  rojo = sobrecoste y gris = sobra y pasa al mes siguiente. Pasa el ratón por una cifra para ver el detalle.
                </p>
              </>
            )}

            {/* ── Imprevistos ── */}
            {view === 'imprevistos' && (
              <>
                <p className="sa-pay-note" style={{ marginTop: 0 }}>
                  Movimientos del banco que no encajan en ninguna partida del presupuesto (o que están en "Otros").
                  Si alguno pertenece a una partida, cámbialo de categoría y se recordará para las próximas importaciones.
                </p>
                {unbudgeted.length
                  ? <ItemsTable items={unbudgeted} onRecategorize={recategorize} busyKey={busyKey} showMonth />
                  : <p className="sa-pay-empty sa-pay-muted">No hay gastos imprevistos en {year}.</p>}
                {unbudgeted.length > 0 && (
                  <p className="sa-pay-note">Total imprevistos: <strong>{fmtEur(sum(unbudgeted.map(signedAmount)))}</strong></p>
                )}
              </>
            )}
          </>
        )}

      <LearnedRules />
    </div>
  )
}
