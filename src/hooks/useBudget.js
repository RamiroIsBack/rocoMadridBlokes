import { useState, useEffect, useCallback } from 'react'
import { salesByMonth, incomeTargets, sum } from '../utils/budget'

const CLUB_URL = import.meta.env.VITE_CLUB_WORDPRESS_URL || 'https://rocomadrid.com/club'
const BASE     = `${CLUB_URL}/wp-json/superadmin/v1`

function headers() {
  const nonce = window.blokesSiteData?.clubNonce || window.blokesSiteData?.nonce || ''
  return { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce }
}

async function request(path, method = 'GET', body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: headers(),
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.message || `HTTP ${res.status}`)
  return json
}

// { budget, items, months_loaded, income } de un año. income = 12 cifras de cobros por ventas del banco.
export function useBudget(year) {
  const [data,    setData]    = useState(null)
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState(null)

  const reload = useCallback(() => {
    setLoading(true)
    setError(null)
    return Promise.all([
      request(`/budget?year=${year}`),
      // Si falla, el presupuesto se ve igual, solo sin ingresos reales
      request(`/expenses?from=${year}-01&entity=all`).catch(() => null),
    ])
      .then(([json, exp]) => setData({ ...json, income: exp ? salesByMonth(exp.data, year) : null }))
      .catch(e   => setError(e.message))
      .finally(() => setLoading(false))
  }, [year])

  useEffect(() => { reload() }, [reload])
  return { data, loading, error, reload }
}

// Solo el presupuesto guardado de un año (sin movimientos), o null si no hay
export const getBudget = (year) => request(`/budget?year=${year}`).then(j => j.budget || null)

const monthTotals = b => Array.from({ length: 12 }, (_, i) => sum(b.lines.map(l => Number(l.months[i]) || 0)))

// Objetivo de ingresos de cada mes a partir de los pagos presupuestados (totB, 12 cifras).
// Solo hay objetivo en los meses con presupuesto. Si el año no tiene los 12 meses (p. ej. 2026, que
// solo va de octubre a diciembre), el objetivo de esos meses es el del presupuesto del año siguiente.
export function useIncomeGoal(year, totB) {
  // Pagos por mes del presupuesto del año siguiente: base del objetivo si este año no está completo.
  // undefined = aún cargando; null = no hay presupuesto del año siguiente
  const [refPayments, setRefPayments] = useState(undefined)
  const covered = totB.map(v => Math.abs(v) > 0.5)
  const partial = covered.some(c => !c)
  useEffect(() => {
    if (!partial) { setRefPayments(null); return }
    let alive = true
    setRefPayments(undefined)
    getBudget(year + 1)
      .then(b => { if (alive) setRefPayments(b ? monthTotals(b) : null) })
      .catch(() => { if (alive) setRefPayments(null) })
    return () => { alive = false }
  }, [year, partial])
  const goalFromNext = partial && !!refPayments
  const goalIn = incomeTargets(goalFromNext ? refPayments : totB).map((v, i) => (covered[i] ? v : 0))
  // ready = false mientras se carga el año siguiente: el objetivo todavía no es el bueno
  return { goalIn, covered, partial, goalFromNext, ready: !partial || refPayments !== undefined }
}

export const saveBudget = (year, lines, file) => request('/budget', 'POST', { year, lines, file })

// Reglas aprendidas "concepto → categoría"
export const getExpenseRules  = () => request('/expense-rules').then(j => j.rules || {})
export const saveExpenseRules = (rules) => request('/expense-rules', 'POST', { rules }).then(j => j.rules || {})

// Cambia la categoría de un movimiento ya guardado y, si se pasa ruleKey, la recuerda para próximas importaciones.
export const setItemCategory = (item, category, ruleKey) =>
  request('/expense-item-category', 'POST', {
    month: item.month, entity: item.entity, key: item.key, category, rule_key: ruleKey || '',
  })
