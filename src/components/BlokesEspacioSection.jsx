import { useState, useEffect, useCallback } from 'react'
import { getAdminHeaders } from '../hooks/useWordPressPosts'
import './BlokesEspacioSection.css'

const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'
const BASE = `${WORDPRESS_URL}/wp-json/blokes/v1`

async function request(path, method = 'GET') {
  const res = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: { ...getAdminHeaders(), 'Content-Type': 'application/json' },
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.message || `HTTP ${res.status}`)
  return json
}

// 6/12 (Ramiro, "Vídeos y espacio en servidor" — SiteGround StartUp 10GB, 7,55GB usados, solo
// 12 vídeos recientes ya suman 770MB): botón para socios que borra los VÍDEOS de los blokes ya
// retirados (dejando solo su foto de portada en pequeño para el histórico), salvo los que estén
// en el Hall of Fame. Simula primero (archivos y MB) y solo libera de verdad tras confirmar —
// nunca se dispara solo, siempre a mano.
export default function BlokesEspacioSection() {
  const [resumen, setResumen] = useState(null)
  const [resumenError, setResumenError] = useState('')
  const [cargandoResumen, setCargandoResumen] = useState(true)

  const [simulacion, setSimulacion] = useState(null)
  const [cargandoSimular, setCargandoSimular] = useState(false)
  const [liberando, setLiberando] = useState(false)
  const [resultado, setResultado] = useState(null)
  const [error, setError] = useState('')

  const cargarResumen = useCallback(async () => {
    setCargandoResumen(true)
    setResumenError('')
    try {
      setResumen(await request('/almacenamiento'))
    } catch (err) {
      setResumenError(err.message)
    } finally {
      setCargandoResumen(false)
    }
  }, [])

  useEffect(() => { cargarResumen() }, [cargarResumen])

  const simular = async () => {
    setCargandoSimular(true)
    setError('')
    setResultado(null)
    try {
      setSimulacion(await request('/retirados-espacio'))
    } catch (err) {
      setError(err.message)
    } finally {
      setCargandoSimular(false)
    }
  }

  const liberar = async () => {
    if (!window.confirm('Esto borra de verdad los vídeos de los blokes retirados (no los del Hall of Fame). No se puede deshacer. ¿Seguro?')) return
    setLiberando(true)
    setError('')
    try {
      const r = await request('/retirados-liberar', 'POST')
      setResultado(r)
      setSimulacion(null)
      cargarResumen()
    } catch (err) {
      setError(err.message)
    } finally {
      setLiberando(false)
    }
  }

  return (
    <div className="be">
      <h2 className="be__title">Espacio en servidor</h2>
      <p className="be__hint">
        Los vídeos son lo que más pesa (SiteGround StartUp, disco limitado). Al retirar un bloke
        a partir de ahora se borran sus vídeos solos; aquí se puede hacer lo mismo con los que ya
        estaban retirados desde antes. El Hall of Fame nunca se toca.
      </p>

      <div className="be__block">
        <h3 className="be__block-title">Medios de blokes (ahora)</h3>
        {cargandoResumen && <p className="be__muted">Calculando…</p>}
        {resumenError && <p className="be__error">{resumenError}</p>}
        {resumen && (
          <div className="be__stats">
            <div className="be__stat"><strong>{resumen.fotos.mb} MB</strong><span>Fotos ({resumen.fotos.n})</span></div>
            <div className="be__stat"><strong>{resumen.videos.mb} MB</strong><span>Vídeos ({resumen.videos.n})</span></div>
            <div className="be__stat"><strong>{resumen.total_mb} MB</strong><span>Total medios</span></div>
            <div className="be__stat">
              <strong>{resumen.retirados.fotos_mb + resumen.retirados.videos_mb} MB</strong>
              <span>En blokes retirados ({resumen.retirados.n})</span>
            </div>
          </div>
        )}
      </div>

      <div className="be__block">
        <h3 className="be__block-title">Liberar espacio de blokes retirados</h3>
        {error && <p className="be__error">{error}</p>}

        {!simulacion && !resultado && (
          <button type="button" className="be__btn" onClick={simular} disabled={cargandoSimular}>
            {cargandoSimular ? 'Calculando…' : '1. Ver cuánto se liberaría'}
          </button>
        )}

        {simulacion && !resultado && (
          <div className="be__simulacion">
            <p>
              {simulacion.blokes_afectados} blokes retirados con vídeo, {simulacion.archivos} archivos
              (~{simulacion.mb} MB). {simulacion.omitidos_hall_of_fame > 0 && (
                <>{simulacion.omitidos_hall_of_fame} en el Hall of Fame, no se tocan.</>
              )}
            </p>
            {simulacion.archivos === 0 ? (
              <p className="be__muted">Nada que liberar ahora mismo.</p>
            ) : (
              <div className="be__acciones">
                <button type="button" className="be__btn be__btn--peligro" onClick={liberar} disabled={liberando}>
                  {liberando ? 'Borrando…' : '2. Borrar esos vídeos de verdad'}
                </button>
                <button type="button" className="be__btn be__btn--secundario" onClick={() => setSimulacion(null)} disabled={liberando}>
                  Cancelar
                </button>
              </div>
            )}
          </div>
        )}

        {resultado && (
          <div className="be__resultado">
            <p>
              Hecho: {resultado.blokes_afectados} blokes, {resultado.archivos} vídeos borrados
              (~{resultado.mb} MB liberados).
            </p>
            <button type="button" className="be__btn" onClick={() => setResultado(null)}>Volver a comprobar</button>
          </div>
        )}
      </div>
    </div>
  )
}
