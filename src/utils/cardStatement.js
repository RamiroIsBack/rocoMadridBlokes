// Extracto de la tarjeta (TC) del Club: desglosa el "RECIBO VISA" del banco en las compras que paga.
//
// El banco solo enseña el cargo total del recibo; el CSV de la tarjeta trae cada compra. El desglose
// se guarda en el servidor (notas compartidas, clave "tc|AAAA-MM|<clave del recibo>") y en Presupuesto
// anual el recibo se sustituye por sus compras, cada una en su categoría y con el concepto "TC · …".
// El movimiento del banco no se toca: Gastos banco y el cuadre de saldo siguen viendo el recibo entero.
import { conceptKey, normStr } from './expensesParser'
import { round2 } from './budget'

export const CARD_NOTE_PREFIX = 'tc|'
export const cardNoteKey = (month, receiptKey) => `${CARD_NOTE_PREFIX}${month}|${receiptKey}`
export const isCardReceipt = item => /RECIBO VISA/i.test(item.concepto || '')

const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const num = s => {
  const t = String(s ?? '').trim().replace(/\s|€/g, '')
  if (!t) return NaN
  // 1.234,56 → 1234.56 ; -21,61 → -21.61
  return parseFloat(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
}

// "Octubre 2026" → "2026-10" (o null)
function extractMonth(label) {
  const m = normStr(label || '').toLowerCase().match(/([a-z]+)\s+(\d{4})/)
  const i = m ? MONTHS_ES.indexOf(m[1]) : -1
  return i >= 0 ? `${m[2]}-${String(i + 1).padStart(2, '0')}` : null
}

// Nombre del comercio sin el código de pedido: "WWW.AMAZON*K413R4YH5" → "WWW.AMAZON"
export const merchantBase = comercio => String(comercio || '').split('*')[0].replace(/\s+/g, ' ').trim()
// Regla aprendida "comercio de la tarjeta → categoría", en el mismo sitio que las del banco
export const cardRuleKey = comercio => conceptKey(`TC ${merchantBase(comercio)}`, false)

// Categorías obvias por comercio; el resto se elige al subir el extracto (y se aprende)
const CARD_RULES = [
  [/SITEGROUND/i, 'web'],
  [/\bBAR\b|CAFETER|TERRAZA|RESTAUR/i, 'bar'],
  [/FERRETER|LEROY|BRICO/i, 'mantenimiento'],
]
export function guessCardCategory(comercio, learned = {}) {
  const k = cardRuleKey(comercio)
  if (k && learned[k]) return learned[k]
  const hit = CARD_RULES.find(([re]) => re.test(comercio))
  return hit ? hit[1] : 'otros'
}

// Lee el CSV de la tarjeta (columnas: …;Extracto;Fecha;Establecimiento;Tipo;Usuario;Tarjeta;Importe).
// Devuelve [{ label, month, total, items: [{ fecha, comercio, importe }] }], del más reciente al más antiguo.
// Los abonos (devoluciones) se restan de las compras del mismo comercio en el mismo extracto.
export function parseCardCSV(text) {
  const rows = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim()).map(l => l.split(';').map(c => c.trim().replace(/^"|"$/g, '')))
  const hi = rows.findIndex(r => r.some(c => /establecimiento/i.test(c)) && r.some(c => /importe/i.test(c)))
  if (hi < 0) throw new Error('No parece un extracto de tarjeta: falta la cabecera con «Establecimiento» e «Importe».')
  const head = rows[hi].map(c => normStr(c).toLowerCase())
  const col = name => head.findIndex(c => c.includes(name))
  const cE = col('extracto'), cF = col('fecha'), cC = col('establecimiento'), cT = col('tipo'), cI = col('importe')

  const byExtract = new Map()
  for (const r of rows.slice(hi + 1)) {
    const importe = num(r[cI])
    if (!Number.isFinite(importe) || Math.abs(importe) < 0.005) continue
    const label = r[cE] || 'Extracto'
    if (!byExtract.has(label)) byExtract.set(label, [])
    const abono = /abono|devoluc/i.test(r[cT] || '') || importe > 0
    byExtract.get(label).push({ fecha: r[cF] || '', comercio: r[cC] || '', importe: abono ? Math.abs(importe) : -Math.abs(importe) })
  }

  return [...byExtract.entries()].map(([label, movs]) => {
    const compras = movs.filter(x => x.importe < 0).map(x => ({ ...x }))
    const sobrantes = []
    for (const ab of movs.filter(x => x.importe > 0)) {
      const same = compras.filter(c => merchantBase(c.comercio) === merchantBase(ab.comercio) && c.importe < 0)
      // Primero la compra del mismo importe; si no, se descuenta de las más grandes
      let rest = ab.importe
      const exact = same.find(c => Math.abs(c.importe + rest) < 0.005)
      for (const c of exact ? [exact] : same.sort((a, b) => a.importe - b.importe)) {
        if (rest < 0.005) break
        const take = Math.min(rest, -c.importe)
        c.importe = round2(c.importe + take)
        rest = round2(rest - take)
      }
      if (rest > 0.005) sobrantes.push({ ...ab, importe: rest })
    }
    const items = [...compras.filter(c => Math.abs(c.importe) > 0.005), ...sobrantes]
    return { label, month: extractMonth(label), items, total: round2(items.reduce((s, x) => s + x.importe, 0)) }
  }).sort((a, b) => (b.month || '').localeCompare(a.month || ''))
}

// Recibo Visa del banco que paga un extracto: mismo importe, cobrado ese mes o en los dos siguientes
export function findReceipt(extract, items) {
  const [y, m] = (extract.month || '0-0').split('-').map(Number)
  const okMonth = month => { const [yy, mm] = month.split('-').map(Number); const d = (yy - y) * 12 + (mm - m); return d >= 0 && d <= 2 }
  return items.find(it => isCardReceipt(it) && okMonth(it.month) && Math.abs(Math.abs(it.importe) - Math.abs(extract.total)) < 0.015) || null
}

// Lo que se guarda en la nota: compacto para no ocupar de más
export const encodeCardNote = (extract, cats) => JSON.stringify({
  e: extract.label, t: extract.total,
  i: extract.items.map((x, i) => [x.fecha, x.comercio, x.importe, cats[i] || 'otros']),
})
export function decodeCardNote(txt) {
  try {
    const o = JSON.parse(txt)
    return Array.isArray(o?.i) ? o : null
  } catch { return null }
}

// Sustituye cada recibo Visa con desglose guardado por sus compras. Si las compras no suman lo mismo
// que el recibo (p. ej. el recibo cambió), se deja el recibo tal cual.
export function applyCardDetail(items, notes) {
  const detail = new Map()
  for (const [k, v] of Object.entries(notes || {})) {
    if (!k.startsWith(CARD_NOTE_PREFIX)) continue
    const rest = k.slice(CARD_NOTE_PREFIX.length)
    const month = rest.slice(0, 7)
    const o = decodeCardNote(v)
    if (o) detail.set(`${month}|${rest.slice(8)}`, { noteKey: k, o })
  }
  if (!detail.size) return items
  return items.flatMap(it => {
    const d = detail.get(`${it.month}|${it.key}`)
    if (!d) return [it]
    const sumD = d.o.i.reduce((s, x) => s + Number(x[2] || 0), 0)
    if (Math.abs(Math.abs(sumD) - Math.abs(it.importe)) > 0.015) return [it]
    return d.o.i.map(([fecha, comercio, importe, category], idx) => ({
      month: it.month, entity: it.entity, fecha: it.fecha,
      key: `${it.key}#tc${idx}`,
      concepto: `TC ${String(fecha).slice(0, 5)} · ${comercio}`,
      importe: Number(importe), category: category || 'otros',
      section: Number(importe) > 0 ? 'ingresos' : 'costes',
      tc: { noteKey: d.noteKey, idx, comercio, receipt: it.concepto },
    }))
  })
}

// Cambia la categoría de una compra de la tarjeta dentro de su nota (devuelve el texto nuevo)
export function recategorizeCardNote(noteText, idx, category) {
  const o = decodeCardNote(noteText)
  if (!o || !o.i[idx]) return null
  o.i[idx][3] = category
  return JSON.stringify(o)
}
