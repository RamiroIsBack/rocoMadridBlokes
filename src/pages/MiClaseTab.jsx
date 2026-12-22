import { useRef, useState, useEffect } from 'react'
import { useOutletContext } from 'react-router-dom'
import BodyDiagram, { ZONES, TESTS, visibleZoneTests } from '../components/BodyDiagram'
import UserAvatar from '../components/UserAvatar'
import './MiClaseTab.css'
import '../components/GatePreview.css'

function ClassmatesList({ members }) {
  const [show, setShow] = useState(false)
  const [pos, setPos] = useState(null)
  const anchorRef = useRef(null)

  const open = () => {
    if (anchorRef.current) {
      const rect = anchorRef.current.getBoundingClientRect()
      setPos({ top: rect.bottom + 6, left: rect.left })
    }
    setShow(true)
  }

  return (
    <span
      ref={anchorRef}
      className="mi-clase__alumnos-trigger"
      onMouseEnter={open}
      onMouseLeave={() => setShow(false)}
      onClick={() => (show ? setShow(false) : open())}
    >
      {members.length} {members.length === 1 ? 'alumno' : 'alumnos'}
      {show && pos && (
        <div className="mi-clase__alumnos-pop" style={{ top: pos.top, left: pos.left }} onClick={e => e.stopPropagation()}>
          {members.map(m => (
            <div key={m.user_id ?? m.name} className="mi-clase__alumnos-pop-row">
              <UserAvatar
                size="xs"
                avatarType={m.avatarType || ''}
                avatarData={m.avatarData || {}}
                nickname={m.nickname || ''}
                name={m.is_me ? 'Tú' : (m.name || '')}
                isMe={m.is_me}
                showNickname
                nicknameStyle="right"
              />
            </div>
          ))}
        </div>
      )}
    </span>
  )
}

const CLUB_URL = 'https://rocomadrid.com/club/actividades-para-socios'

const COLOR_INFO = {
  green:  { name: 'Verde',    bg: '#22c55e' },
  blue:   { name: 'Azul',     bg: '#3b82f6' },
  yellow: { name: 'Amarillo', bg: '#eab308' },
  red:    { name: 'Rojo',     bg: '#ef4444' },
  black:  { name: 'Negro',    bg: '#1f2937' },
  blanco: { name: 'Trave',    bg: '#e5e7eb' },
}

const RATING_ICONS = [
  { id: 'star_1', emoji: '⭐', label: 'Me gusta' },
]

export default function MiClaseTab() {
  const { isLoggedIn, loginUrl, classData } = useOutletContext()
  const [activeZone, setActiveZone] = useState('lower')
  const [activeTest, setActiveTest] = useState(10)
  const [animated, setAnimated]     = useState(false)
  const [testInfoId, setTestInfoId] = useState(null)
  const data    = classData
  const loading = !data && isLoggedIn

  useEffect(() => {
    if (!data) return
    setAnimated(false)
    const t = setTimeout(() => setAnimated(true), 150)
    return () => clearTimeout(t)
  }, [data, activeTest])

  if (!isLoggedIn) {
    return (
      <div className="mi-clase__gate">
        <span className="mi-clase__gate-icon">🏫</span>
        <p className="mi-clase__gate-title">Inicia sesión para ver tu clase</p>
        <a href={loginUrl || '/wp-login.php'} className="mi-clase__gate-btn">Iniciar sesión</a>

        <div className="gate-preview">
          <p className="gate-preview__label">¿Qué verás aquí?</p>
          <p className="gate-preview__intro">
            Compara tu rendimiento con el resto de tu clase: ranking de blokes,
            posición en tests físicos y los problemas más populares de tu grupo.
          </p>
          <div className="gate-preview__cards">

            <div className="gate-preview__card">
              <div className="gate-preview__card-title">Ranking de blokes</div>
              <div className="gate-preview__leaderboard">
                {[
                  { name: 'Ana',    pct: 100, me: false },
                  { name: 'Tú',    pct: 78,  me: true  },
                  { name: 'Carlos', pct: 62,  me: false },
                  { name: 'Laura',  pct: 40,  me: false },
                ].map((r, i) => (
                  <div key={i} className={`gate-preview__lb-row${r.me ? ' gate-preview__lb-row--me' : ''}`}>
                    <span className="gate-preview__lb-pos">#{i + 1}</span>
                    <span className="gate-preview__lb-name">{r.name}</span>
                    <div className="gate-preview__lb-bar-wrap">
                      <div className="gate-preview__lb-bar" style={{ width: `${r.pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              <p className="gate-preview__card-desc">Blokes conseguidos por cada alumno</p>
            </div>

            <div className="gate-preview__card">
              <div className="gate-preview__card-title">Tests físicos</div>
              <div className="gate-preview__leaderboard">
                {[
                  { name: 'Carlos', pct: 100, me: false },
                  { name: 'Tú',    pct: 85,  me: true  },
                  { name: 'Ana',   pct: 72,  me: false },
                  { name: 'Laura', pct: 55,  me: false },
                ].map((r, i) => (
                  <div key={i} className={`gate-preview__lb-row${r.me ? ' gate-preview__lb-row--me' : ''}`}>
                    <span className="gate-preview__lb-pos">#{i + 1}</span>
                    <span className="gate-preview__lb-name">{r.name}</span>
                    <div className="gate-preview__lb-bar-wrap">
                      <div
                        className="gate-preview__lb-bar"
                        style={{ width: `${r.pct}%`, background: r.me ? undefined : 'rgba(59,130,246,0.22)' }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <p className="gate-preview__card-desc">Tu posición en fuerza y resistencia</p>
            </div>

          </div>
        </div>
      </div>
    )
  }
  if (loading) return <div className="mi-clase__loading">Cargando tu clase…</div>
  if (!data?.class) {
    return (
      <div className="mi-clase__gate">
        <span className="mi-clase__gate-icon">🔒</span>
        <p className="mi-clase__gate-title">Esta sección es para alumnos de clases dirigidas</p>
        <p className="mi-clase__gate-text">Apúntate a clases con instructor para ver el progreso de tu clase.</p>
        <a href={CLUB_URL} className="mi-clase__gate-btn">Ver clases disponibles</a>
      </div>
    )
  }

  const { class: cls, members, top_blokes: topBlokes = [], recent_completions: recentCompletions = [] } = data

  // ── Training ──
  const testEntries = members
    .filter(m => m.tests?.[activeTest] !== undefined)
    .sort((a, b) => b.tests[activeTest].pct - a.tests[activeTest].pct)
  const maxPct   = Math.max(1, ...testEntries.map(m => Math.abs(m.tests[activeTest].pct)))
  const myRank   = testEntries.findIndex(m => m.is_me) + 1
  const withData = members.filter(m => Object.keys(m.tests).length > 0).length

  // ── Blokes ──
  const blokeSorted = [...members]
    .filter(m => (m.bloke_total ?? 0) > 0 || m.is_me)
    .sort((a, b) => (b.bloke_total ?? 0) - (a.bloke_total ?? 0))
  const hasBlokes   = blokeSorted.some(m => (m.bloke_total ?? 0) > 0)

  // ── Ratings ──
  const ratingSorted = [...members]
    .filter(m => (m.rating_total ?? 0) > 0)
    .sort((a, b) => (b.rating_total ?? 0) - (a.rating_total ?? 0))

  return (
    <div className="mi-clase">

      {/* Header */}
      <div className="mi-clase__header">
        <div>
          <h2 className="mi-clase__title">Tu clase</h2>
          <p className="mi-clase__subtitle">{cls.dia} · {cls.horario} · <ClassmatesList members={members} /></p>
        </div>
        {withData > 0 && (
          <div className="mi-clase__stat-pill">
            <span className="mi-clase__stat-num">{withData}</span>
            <span className="mi-clase__stat-lbl">con datos</span>
          </div>
        )}
      </div>

      {/* ─── ESTA SEMANA ─── */}
      {recentCompletions.length > 0 && (
        <section className="mi-clase__section">
          <h3 className="mi-clase__section-title">Esta semana en tu clase</h3>
          <div className="mi-clase__recent">
            {recentCompletions.map((r, i) => (
              <div key={r.post_id} className="mi-clase__recent-row" style={{ animationDelay: `${i * 40}ms` }}>
                <span className="mi-clase__recent-dot" style={{ background: COLOR_INFO[r.color]?.bg ?? '#ccc' }} />
                <span className="mi-clase__recent-title">{r.title}</span>
                <span className="mi-clase__recent-count">{r.count} {r.count === 1 ? 'compañero' : 'compañeros'}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ─── ENTRENAMIENTO ─── */}
      <section className="mi-clase__section">
        <h3 className="mi-clase__section-title">Entrenamiento</h3>

        {myRank > 0 && (
          <div className="mi-clase__my-rank" style={{ '--zone-color': ZONES[activeZone].color }}>
            <span className="mi-clase__my-rank-pos">#{myRank}</span>
            <span className="mi-clase__my-rank-lbl">en {TESTS[activeTest].label} · {ZONES[activeZone].label}</span>
          </div>
        )}

        <div className="training-block">
          <BodyDiagram
            activeZone={activeZone}
            onSelectZone={zone => {
              setActiveZone(zone)
              setActiveTest(visibleZoneTests(zone)[0])
            }}
          />
          <div className="training-select-row">
            <select
              value={activeTest}
              onChange={e => setActiveTest(Number(e.target.value))}
              className="training-test-select"
            >
              {visibleZoneTests(activeZone).map(tid => (
                <option key={tid} value={tid}>{TESTS[tid].label} ({TESTS[tid].unit})</option>
              ))}
            </select>
            <button className="test-info-btn" onClick={() => setTestInfoId(activeTest)} title="Descripción del test">ℹ</button>
          </div>
          {testEntries.length === 0 ? (
            <p className="mi-clase__no-data">Sin datos en este test todavía</p>
          ) : (
            <div className="mi-clase__leaderboard">
              {testEntries.map((m, i) => {
                const pct    = m.tests[activeTest].pct
                const barPct = Math.abs(pct) / maxPct * 100
                return (
                  <div
                    key={i}
                    className={`mi-clase__row${m.is_me ? ' mi-clase__row--me' : ''}`}
                    style={{ '--zone-color': ZONES[activeZone].color, animationDelay: `${i * 55}ms` }}
                  >
                    <span className="mi-clase__pos">#{i + 1}</span>
                    <span className="mi-clase__name">
                      <UserAvatar
                        size="xs"
                        avatarType={m.avatarType || ''}
                        avatarData={m.avatarData || {}}
                        nickname={m.nickname || ''}
                        name={m.is_me ? 'Tú' : (m.name || '')}
                        isMe={m.is_me}
                        showNickname
                        nicknameStyle="right"
                      />
                    </span>
                    <div className="mi-clase__bar-wrap">
                      <div
                        className="mi-clase__bar"
                        style={{
                          width: animated ? `${barPct}%` : '0%',
                          background: pct >= 0 ? 'var(--zone-color)' : '#f97316',
                        }}
                      />
                    </div>
                    <span className={`mi-clase__pct${pct < 0 ? ' mi-clase__pct--neg' : ''}`}>
                      {pct >= 0 ? '+' : ''}{pct}%
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {/* ─── BLOKES ─── */}
      {hasBlokes && (
        <section className="mi-clase__section">
          <h3 className="mi-clase__section-title">Blokes</h3>
          <div className="mi-clase__bloke-list">
            {blokeSorted.map((m, i) => {
              const total   = m.bloke_total ?? 0
              const byColor = m.bloke_by_color ?? {}
              return (
                <div
                  key={i}
                  className={`mi-clase__bloke-row${m.is_me ? ' mi-clase__bloke-row--me' : ''}`}
                  style={{ animationDelay: `${i * 55}ms` }}
                >
                  <span className="mi-clase__bloke-pos">#{i + 1}</span>
                  <span className="mi-clase__bloke-name">
                    <UserAvatar
                      size="xs"
                      avatarType={m.avatarType || ''}
                      avatarData={m.avatarData || {}}
                      nickname={m.nickname || ''}
                      name={m.is_me ? 'Tú' : (m.name || '')}
                      isMe={m.is_me}
                      showNickname
                      nicknameStyle="right"
                    />
                  </span>
                  <div className="mi-clase__color-bar">
                    {Object.entries(COLOR_INFO).map(([key, info]) => {
                      const cnt = byColor[key] ?? 0
                      if (!cnt || !total) return null
                      return (
                        <div
                          key={key}
                          className="mi-clase__color-seg"
                          title={`${info.name}: ${cnt}`}
                          style={{
                            background: info.bg,
                            width: animated ? `${(cnt / total) * 100}%` : '0%',
                          }}
                        />
                      )
                    })}
                  </div>
                  <span className="mi-clase__bloke-total">{total}</span>
                </div>
              )
            })}
          </div>
          <div className="mi-clase__color-legend">
            {Object.entries(COLOR_INFO).map(([key, info]) => (
              <span key={key} className="mi-clase__legend-item">
                <span className="mi-clase__legend-dot" style={{ background: info.bg }} />
                {info.name}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* ─── TOP BLOKES ─── */}
      {topBlokes.length > 0 && (
        <section className="mi-clase__section">
          <h3 className="mi-clase__section-title">Blokes más populares</h3>
          <div className="mi-clase__top-blokes">
            {topBlokes.map((b, i) => (
              <div
                key={b.post_id}
                className="mi-clase__top-bloke"
                style={{ animationDelay: `${i * 70}ms` }}
              >
                <div
                  className="mi-clase__top-bloke-stripe"
                  style={{ background: COLOR_INFO[b.color]?.bg ?? '#ccc' }}
                />
                <div className="mi-clase__top-bloke-body">
                  <span className="mi-clase__top-bloke-title">{b.title}</span>
                  <span className="mi-clase__top-bloke-count">
                    {b.count} <span>{b.count === 1 ? 'alumno' : 'alumnos'}</span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ─── VALORACIONES ─── */}
      {ratingSorted.length > 0 && (
        <section className="mi-clase__section">
          <h3 className="mi-clase__section-title">Valoraciones</h3>
          <div className="mi-clase__rating-list">
            {ratingSorted.map((m, i) => (
              <div
                key={i}
                className={`mi-clase__rating-row${m.is_me ? ' mi-clase__rating-row--me' : ''}`}
                style={{ animationDelay: `${i * 55}ms` }}
              >
                <span className="mi-clase__rating-name">
                  <UserAvatar
                    size="xs"
                    avatarType={m.avatarType || ''}
                    avatarData={m.avatarData || {}}
                    nickname={m.nickname || ''}
                    name={m.is_me ? 'Tú' : (m.name || '')}
                    isMe={m.is_me}
                    showNickname
                    nicknameStyle="right"
                  />
                </span>
                <div className="mi-clase__rating-chips">
                  {RATING_ICONS.map(({ id, emoji, label }) => {
                    const r = m.rating_by_type || {}
                    const cnt = Number(r.star_1 ?? 0) + Number(r.star_2 ?? 0) + Number(r.star_3 ?? 0) + Number(r.skull ?? 0)
                    if (!cnt) return null
                    return (
                      <span
                        key={id}
                        className="mi-clase__rating-chip"
                        title={`${label}: ${cnt}`}
                        style={{ animationDelay: `${i * 55 + 80}ms` }}
                      >
                        {emoji} <b>{cnt}</b>
                      </span>
                    )
                  })}
                </div>
                <span className="mi-clase__rating-total">{m.rating_total}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {testInfoId !== null && (
        <div className="test-info-overlay" onClick={() => setTestInfoId(null)}>
          <div className="test-info-card" onClick={e => e.stopPropagation()}>
            <div className="test-info-card__header">
              <span className="test-info-card__name">{TESTS[testInfoId].label}</span>
              <span className="test-info-card__unit">({TESTS[testInfoId].unit})</span>
            </div>
            <button className="test-info-card__close" onClick={() => setTestInfoId(null)}>×</button>
            <p className="test-info-card__desc">{TESTS[testInfoId].desc}</p>
          </div>
        </div>
      )}
    </div>
  )
}
