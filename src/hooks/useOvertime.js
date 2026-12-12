import { useState, useEffect, useCallback } from 'react'

const CLUB_URL = import.meta.env.VITE_CLUB_WORDPRESS_URL || 'https://rocomadrid.com/club'
const BASE     = `${CLUB_URL}/wp-json/superadmin/v1`

function headers() {
  const nonce = window.blokesSiteData?.clubNonce || window.blokesSiteData?.nonce || ''
  return { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce }
}

async function request(path, method = 'GET', body) {
  const res  = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: headers(),
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.message || `HTTP ${res.status}`)
  return json
}

// Horas extra de un mes ('YYYY-MM'), sin importes (los importes están en Nóminas).
export const useOvertime = (month) => useRequest(`/overtime?month=${month}`)

export const createOvertime = (fields)     => request('/overtime', 'POST', fields)
export const updateOvertime = (id, fields) => request(`/overtime/${id}`, 'PUT', fields)
export const deleteOvertime = (id)         => request(`/overtime/${id}`, 'DELETE')

// target: { id } o { month, professor }
export const setOvertimeStatus = (target, status) => request('/overtime-status', 'POST', { ...target, status })

// Tipos de persona en orden de listado. Profesores y voluntarios pueden tener nómina base; externos solo extras.
export const PERSON_TYPES = [
  { id: 'profesor',   label: 'Profesor',   plural: 'Profesores' },
  { id: 'voluntario', label: 'Voluntario', plural: 'Voluntarios' },
  { id: 'externo',    label: 'Externo',    plural: 'Externos' },
  // 23/11: socios con nómina. Solo los ven los socios (el servidor los quita para Gestión) y se
  // dan de alta desde Cherifs › Nóminas › Configuración, no desde Supervisión.
  { id: 'socio',      label: 'Socio',      plural: 'Socios' },
]
// Tipos que se pueden elegir en Supervisión › Horas extra (sin Socio)
export const PERSON_TYPES_SUPERVISION = PERSON_TYPES.filter(t => t.id !== 'socio')
export const typeLabel = id => PERSON_TYPES.find(t => t.id === id)?.label || id
export const hasBase   = type => type !== 'externo'
export const sortByType = people => PERSON_TYPES.flatMap(t => people.filter(p => p.type === t.id))

// Personas (profesores, voluntarios y externos). Añadir: gestion y socio. Editar/desactivar: solo socio.
export const addOvertimePerson    = (name, type)   => request('/overtime-people', 'POST', { name, type })
export const updateOvertimePerson = (id, changes)  => request(`/overtime-people/${id}`, 'PUT', changes)

// ─── Nóminas (SuperAdmin, solo socios) ──────────────────────────────────────
function useRequest(path) {
  const [data,    setData]    = useState(null)
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState(null)

  const reload = useCallback(() => {
    setLoading(true)
    setError(null)
    return request(path)
      .then(json => setData(json))
      .catch(e   => setError(e.message))
      .finally(() => setLoading(false))
  }, [path])

  useEffect(() => { reload() }, [reload])

  return { data, loading, error, reload }
}

// Filas por persona (base + extras), totales, detalle de horas y configuración del mes.
export const usePayroll        = (month)          => useRequest(`/payroll?month=${month}`)
export const usePayrollHistory = (to, months = 12) => useRequest(`/payroll-history?to=${to}&months=${months}`)

// config: { base: {id: €}, rates: {id: €/h} } — un valor vacío borra ese importe
export const savePayrollConfig = (config) => request('/payroll-config', 'PUT', config).then(json => json.config)
export const savePayrollGestoria = (month, amounts) => request('/payroll-gestoria', 'PUT', { month, amounts }).then(json => json.gestoria)
export const setPayrollExtrasVia = (month, person, via) => request('/payroll-extras-via', 'PUT', { month, person, via }).then(json => json.extras_via)
// 30/11: movimientos del banco (los del CSV de Tesorería) del mes y el siguiente, y los ya revisados
export const usePayrollBank = (month) => useRequest(`/payroll-bank?month=${month}`)
export const setPayrollBankDone = (key, action, extra = {}) => request('/payroll-bank-done', 'PUT', { key, action, ...extra })
export const setPayrollCashPlan =(month, person, amount) => request('/payroll-cash-plan', 'PUT', { month, person, amount }).then(json => json.cash_plan)

// Ficha personal (solo socios). fields: { full_name, dni, birth_date, address, phone, email }
export const savePayrollPersonal = (id, fields) =>
  request(`/payroll-personal/${id}`, 'PUT', fields).then(json => json.personal || {})

// "Sin asistencia": ese mes no se reporta la nómina base de la persona (solo socios)
export const setPayrollAbsence = (month, person, absent) =>
  request('/payroll-absence', 'POST', { month, person, absent })

// Pago de nóminas (solo socios)
// payments: [{ person, amount, date }] — ya emparejados en el navegador
export const importPayrollPayments = (month, ref, payments) =>
  request('/payroll-payments/import', 'POST', { month, ref, payments })
export const setPayrollPayment = (month, person, paid) =>
  request('/payroll-payment', 'POST', { month, person, paid })

// Pago mixto: marcar el efectivo del mes como entregado (incluye las horas extra)
export const setPayrollCash = (month, person, paid, amount) =>
  request('/payroll-cash', 'POST', { month, person, paid, amount })

// Pagos parciales en efectivo (solo socios). concept: 'nomina' | 'extras'; note = justificación (obligatoria)
export const addPayrollPartial = (month, fields) =>
  request('/payroll-partials', 'POST', { month, ...fields })
export const addPayrollReminder = text => request('/payroll-reminders', 'POST', { text })
export const deletePayrollReminder = id => request(`/payroll-reminders/${id}`, 'DELETE')
// Ajustes del mes en neto (02/12): sumar o descontar a una persona, con su motivo
export const addPayrollAdjustment = (month, fields) => request('/payroll-adjustments', 'POST', { month, ...fields })
export const setPayrollAdjustmentPaid = (month, id, paid) => request(`/payroll-adjustments/${id}`, 'PUT', { month, paid })
export const deletePayrollAdjustment = (month, id) => request(`/payroll-adjustments/${id}?month=${month}`, 'DELETE')
export const deletePayrollPartial = (month, id) =>
  request(`/payroll-partials/${id}?month=${month}`, 'DELETE')

// Pagos apuntados en un mes que son de otro (23/11): los mueve de 'from' a 'to'
export const movePayrollPayments = (from, to, people) =>
  request('/payroll-payment/move', 'POST', { from, to, people })

// Desde Nóminas (socio): cambiar las horas de una línea y/o su €/h puntual (rate: '' = quitarlo)
export const editPayrollOvertime = (id, body) =>
  request(`/payroll-overtime/${id}`, 'PUT', body).then(json => json.entry)
