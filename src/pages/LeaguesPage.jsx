import { useEffect, useMemo, useRef, useState } from 'react'
import { useLeague, useComunidadLeagues } from '../hooks/useLeague'
import { useClassProgress } from '../hooks/useClassProgress'
import LeaguePromotionDialog from '../components/LeaguePromotionDialog'
import OnboardingTutorial, { tutorialSeen } from '../components/OnboardingTutorial'
import UserAvatar from '../components/UserAvatar'
import './LeaguesPage.css'

const LIGAS_TUTORIAL_KEY = 'blokes_tutorial_seen_ligas'
const LIGAS_SLIDES = [
  { icon: '🏆', title: '¿Qué son las ligas?', text: 'Compite de forma amistosa con el resto de la comunidad según los blokes que vayas completando.' },
  { icon: '🚀', title: '¿Cómo entro?', text: 'En cuanto marques tu primer bloke como hecho, entras automáticamente en Liga Pedri.' },
]

function ClassmateTag() {
  const [show, setShow] = useState(false)
  return (
    <span
      className="league-classmate-tag"
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
      onClick={e => { e.stopPropagation(); setShow(s => !s) }}
      title="Está en tu clase"
    >
      ●
      {show && <span className="league-classmate-tooltip">Está en tu clase</span>}
    </span>
  )
}

// Cowork 11/11 12:15: el color de cada liga usado como texto («Liga Albarracín») fallaba en
// claro (1.7:1) — eran colores vivos pensados para fondo oscuro. Las variables --state-* ya
// están pensadas para texto de color legible en los dos modos (oscurecidas en claro, vivas en
// oscuro — NOTAS_PARA_CODE_contraste.md), así que reaprovechan la misma identidad de color por
// nivel en vez de un hex fijo.
const TIER_META = {
  1: { color: 'var(--color-text-secondary)', emoji: '⛰️' },
  2: { color: 'var(--state-ok)', emoji: '🌿' },
  3: { color: 'var(--state-info)', emoji: '💧' },
  4: { color: 'var(--state-warn)', emoji: '🌄' },
  5: { color: 'var(--state-orange)', emoji: '🔥' },
  6: { color: 'var(--state-bad)', emoji: '💎' },
}

function MemberRow({ member, isClassmate }) {
  const rowRef = useRef(null)
  useEffect(() => {
    if (member.isMe && rowRef.current) {
      rowRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [member.isMe])

  return (
    <div
      ref={rowRef}
      className={`league-member${member.isMe ? ' league-member--me' : ''}`}
    >
      <span className="league-member__rank">#{member.rank}</span>
      <UserAvatar
        size="xs"
        avatarType={member.avatarType || ''}
        avatarData={member.avatarData || {}}
        nickname={member.nickname || ''}
        name={member.name || ''}
        isMe={member.isMe}
        showNickname
        nicknameStyle="right"
        className="league-member__avatar"
      />
      {isClassmate && <ClassmateTag />}
      <span className="league-member__pts">{member.totalPoints} pts</span>
    </div>
  )
}

function OtherLeagues({ classmateIds }) {
  const { leagues, loading } = useComunidadLeagues()
  const [openId, setOpenId] = useState(null)

  const others = leagues.filter(l => !l.isMyLeague)
  if (loading || others.length === 0) return null

  return (
    <div className="league-others">
      <div className="league-others__title">Otras ligas</div>
      {others.map(league => {
        const meta = TIER_META[league.tier] || TIER_META[1]
        const isOpen = openId === league.leagueId
        return (
          <div key={league.leagueId} className="league-other">
            <button
              className={`league-other__header${isOpen ? ' league-other__header--open' : ''}`}
              onClick={() => setOpenId(isOpen ? null : league.leagueId)}
            >
              <span className="league-other__emoji">{meta.emoji}</span>
              <span className="league-other__name" style={{ color: meta.color }}>{league.name}</span>
              <span className="league-other__count">{(league.members || []).length} miembros</span>
              <span className="league-other__chevron">{isOpen ? '▲' : '▼'}</span>
            </button>
            {isOpen && (
              <div className="league-other__body">
                {(league.members || []).map(m => (
                  <div key={m.userId} className="league-other__member">
                    <UserAvatar
                      size="xs"
                      avatarType={m.avatarType || ''}
                      avatarData={m.avatarData || {}}
                      nickname={m.nickname || ''}
                      name={m.nickname || ''}
                      isMe={m.isMe}
                      showNickname
                      nicknameStyle="right"
                    />
                    {classmateIds?.has(m.userId) && <ClassmateTag />}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export default function LeaguesPage() {
  const { myLeague, leaderboard, unseen, loading, error, markSeen, dismissReorgAviso } = useLeague()
  const { data: classData } = useClassProgress(!!window.blokesSiteData?.isLoggedIn)
  const sd = window.blokesSiteData || {}
  const [showLigasTutorial, setShowLigasTutorial] = useState(() => !tutorialSeen(LIGAS_TUTORIAL_KEY))

  const classmateIds = useMemo(() => {
    const ids = new Set()
    for (const m of classData?.members || []) {
      if (!m.is_me && m.user_id) ids.add(m.user_id)
    }
    return ids
  }, [classData])

  if (sd.isLoggedIn && loading) return <div className="league-loading">Cargando liga...</div>

  if (!sd.isLoggedIn || (error && !myLeague) || !myLeague) {
    return (
      <div className="league-page">
        {showLigasTutorial && (
          <OnboardingTutorial
            storageKey={LIGAS_TUTORIAL_KEY}
            slides={LIGAS_SLIDES}
            onClose={() => setShowLigasTutorial(false)}
          />
        )}
        <div className="league-empty">
          <p>
            {sd.userRole === 'tablet'
              ? 'Hasta que no tengas un usuario con email y contraseña vinculado a tu cuenta no podrás aparecer en las ligas, si no apareces pregunta en el mostrador.'
              : !sd.isLoggedIn
              ? 'Inicia sesión y completa tu primer bloke para entrar en Liga Pedri.'
              : (error || 'Aún no estás en ninguna liga.')}
          </p>
          {sd.userRole === 'tablet' ? null : !sd.isLoggedIn ? (
            sd.loginUrl && <a href={sd.loginUrl} className="league-login__btn">Iniciar sesión</a>
          ) : (
            !error && <p className="league-empty__sub">Completa tu primer bloke para entrar en Liga Pedri.</p>
          )}
        </div>
        <OtherLeagues classmateIds={classmateIds} />
      </div>
    )
  }

  const meta = TIER_META[myLeague.tier] || TIER_META[1]

  return (
    <div className="league-page">
      {/* Promotion / demotion dialogs */}
      {unseen.length > 0 && (
        <LeaguePromotionDialog event={unseen[0]} onClose={markSeen} />
      )}

      {/* 21/12 (Ramiro, reajuste único de ligas): aviso neutro, no un diálogo de ascenso —
          banner descartable en la propia ficha, nunca la "tele" de LeaguePromotionDialog. */}
      {myLeague.reorgAviso && (
        <div className="league-reorg-aviso">
          <p>{myLeague.reorgAviso.texto}</p>
          <button type="button" onClick={dismissReorgAviso}>Entendido</button>
        </div>
      )}

      {/* League header */}
      <div className="league-header" style={{ borderColor: meta.color }}>
        <div className="league-header__emoji">{meta.emoji}</div>
        <div>
          <div className="league-header__name" style={{ color: meta.color }}>{myLeague.name}</div>
          <div className="league-header__stats">
            Puesto <strong>#{myLeague.rank}</strong> · {myLeague.totalPoints} pts
          </div>
        </div>
      </div>

      {/* Opciones 2 y 4 de NOTAS_PARA_CODE_ligas_incentivo.md: que se vea también aquí, no solo
          al apuntar un top. */}
      {(myLeague.pointsToPromote != null && myLeague.nextLeagueName) || myLeague.rachaSemanas > 0 ? (
        <div className="league-incentivo">
          {myLeague.pointsToPromote != null && myLeague.nextLeagueName && (
            <p className="league-incentivo__linea">
              Te faltan <strong>{myLeague.pointsToPromote}</strong> pts para subir a {myLeague.nextLeagueName}
            </p>
          )}
          {myLeague.rachaSemanas > 0 && (
            <p className="league-incentivo__linea">
              🔥 Racha: {myLeague.rachaSemanas} semana{myLeague.rachaSemanas === 1 ? '' : 's'}
            </p>
          )}
        </div>
      ) : null}

      {/* Leaderboard */}
      <div className="league-leaderboard">
        {leaderboard.map(member => (
          <MemberRow key={member.userId} member={member} isClassmate={classmateIds.has(member.userId)} />
        ))}
        {leaderboard.length === 0 && (
          <p className="league-empty__sub">Nadie en esta liga todavía.</p>
        )}
      </div>

      {/* Other leagues — secondary, collapsible */}
      <OtherLeagues classmateIds={classmateIds} />
    </div>
  )
}
