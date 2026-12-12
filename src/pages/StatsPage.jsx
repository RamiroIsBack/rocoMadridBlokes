import { useState, useMemo, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useWordPressPosts, getAdminHeaders } from '../hooks/useWordPressPosts'
import AdminLogin from '../admin/AdminLogin'
import EventCard from '../components/EventCard'
import './StatsPage.css'

// Session storage key for simple password auth
const SESSION_KEY = 'blokes_auth'
const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'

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
