import { useState, useRef, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import ImageGallery from './ImageGallery'
import UserAvatar from './UserAvatar'
import './EventCard.css'

const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'

// 6/12: los globos "🏴 primero en hacer top" se quedaban abiertos a la vez en varias tarjetas
// (cada EventCard tenía su propio estado, sin enterarse de los demás). Un solo "cerrador"
// compartido fuera de React: al abrir uno nuevo, cierra el anterior si no es el mismo.
let faPopoverAbiertoCerrar = null

const COLOR_MAP = {
  green: { name: 'Verde', class: 'event-card__color--green' },
  blue: { name: 'Azul', class: 'event-card__color--blue' },
  yellow: { name: 'Amarillo', class: 'event-card__color--yellow' },
  red: { name: 'Rojo', class: 'event-card__color--red' },
  black: { name: 'Negro', class: 'event-card__color--black' },
  blanco: { name: 'Trave', class: 'event-card__color--blanco' },
}

const SALA_MAP = {
  entrada: { name: 'Entrada', class: 'event-card__sala--entrada' },
  sala_grande: { name: 'Sala Grande', class: 'event-card__sala--grande' },
  cueva: { name: 'Cueva', class: 'event-card__sala--cueva' },
}

// Ramiro, 13/11: fondo/texto por variables CSS (index.css, --chip-*), no colores fijos — así
// funcionan en los dos modos (antes eran pálidos pensados solo para claro, y luego saturados
// pensados solo para oscuro; con 2 modos de verdad hace falta una pareja para cada uno).
const COLOR_PRESA_MAP = {
  presas_azules:        { name: 'Presas Azules',         bg: 'var(--chip-azules-bg)',         text: 'var(--chip-azules-text)' },
  presas_blancas:       { name: 'Presas Blancas',        bg: 'var(--chip-blancas-bg)',        text: 'var(--chip-blancas-text)' },
  presas_negras:        { name: 'Presas Negras',         bg: 'var(--chip-negras-bg)',         text: 'var(--chip-negras-text)' },
  presas_rojas:         { name: 'Presas Rojas',          bg: 'var(--chip-rojas-bg)',          text: 'var(--chip-rojas-text)' },
  presas_amarillas:     { name: 'Presas Amarillas',      bg: 'var(--chip-amarillas-bg)',      text: 'var(--chip-amarillas-text)' },
  presas_verdes:        { name: 'Presas Verdes',         bg: 'var(--chip-verdes-bg)',         text: 'var(--chip-verdes-text)' },
  presas_moradas:       { name: 'Presas Moradas',        bg: 'var(--chip-moradas-bg)',        text: 'var(--chip-moradas-text)' },
  presas_rosas:         { name: 'Presas Rosas',          bg: 'var(--chip-rosas-bg)',          text: 'var(--chip-rosas-text)' },
  presas_grises:        { name: 'Presas Grises',         bg: 'var(--chip-grises-bg)',         text: 'var(--chip-grises-text)' },
  presas_turquesa:      { name: 'Presas Turquesa',       bg: 'var(--chip-turquesa-bg)',       text: 'var(--chip-turquesa-text)' },
  presas_amarillo_fluor:{ name: 'Presas Amarillo Fluor', bg: 'var(--chip-amarillo-fluor-bg)', text: 'var(--chip-amarillo-fluor-text)' },
  presas_naranja:       { name: 'Presas Naranja',        bg: 'var(--chip-naranja-bg)',        text: 'var(--chip-naranja-text)' },
  presas_color_raro:    { name: 'Presas Color Raro',     bg: 'var(--chip-color-raro-bg)',     text: 'var(--chip-color-raro-text)' },
}

function HoldIcon() {
  return (
    <img
      className="event-card__hold-icon"
      src="https://rocomadrid.com/wp-content/uploads/2026/03/presas.png"
      alt="presa"
      aria-hidden="true"
    />
  )
}

const RATING_ICONS = [
  { id: 'star_1', emoji: '⭐', title: '¡Blokazo!', type: 'star' },
]

export default function EventCard({ card, isNew = false, isHof = false, isDone = false, isMyFirstAscent = false, completionCount = 0, onToggleDone, isLoggedIn = false, loginUrl = '/wp-login.php', myRating = null, ratingCounts, onRate, tutorialTarget = false }) {
  const { images, title, description, color, sala, tipo, postId, colorPresa, ratings: cardRatings = {}, firstAscent } = card
  const ratings = ratingCounts || cardRatings
  const colorInfo = COLOR_MAP[color] || COLOR_MAP.green
  const salaInfo = SALA_MAP[sala] || SALA_MAP.entrada
  const colorPresaInfo = COLOR_PRESA_MAP[colorPresa] || null
  const isIntro = tipo === 'intro'
  const isTrave = tipo === 'trave' || color === 'blanco'

  const [showCompleters, setShowCompleters] = useState(false)
  const [completers, setCompleters] = useState(null)
  const [loadingCompleters, setLoadingCompleters] = useState(false)
  const [popoverPos, setPopoverPos] = useState(null)
  const fetchedRef = useRef(false)
  const badgeRef = useRef(null)

  const [showFaInfo, setShowFaInfo] = useState(false)
  const [faPopoverPos, setFaPopoverPos] = useState(null)
  const faBadgeRef = useRef(null)
  const faAutoCierreRef = useRef(null)

  // Llamar al cerrador guardado de un globo que ya se cerró por su cuenta es un no-op
  // inofensivo (setShowFaInfo(false) sobre un estado que ya es false) — no hace falta
  // comparar identidades de función para saber si "es el mío", solo cerrar lo que hubiera
  // antes de abrir uno nuevo.
  const cerrarFaPopover = () => {
    clearTimeout(faAutoCierreRef.current)
    setShowFaInfo(false)
  }
  // Toque/clic (móvil y ordenador): cierra cualquier otro globo abierto en la página (nunca
  // más de uno a la vez) y se cierra solo a los 3 s si nadie lo cierra antes.
  const abrirFaPopoverPorToque = () => {
    if (faPopoverAbiertoCerrar) faPopoverAbiertoCerrar()
    faPopoverAbiertoCerrar = cerrarFaPopover
    setShowFaInfo(true)
    clearTimeout(faAutoCierreRef.current)
    faAutoCierreRef.current = setTimeout(cerrarFaPopover, 3000)
  }
  // Ratón (ordenador): solo mientras el puntero está encima, sin temporizador — igual que antes.
  const abrirFaPopoverPorRaton = () => {
    if (faPopoverAbiertoCerrar) faPopoverAbiertoCerrar()
    faPopoverAbiertoCerrar = cerrarFaPopover
    setShowFaInfo(true)
  }
  const cerrarFaPopoverPorRaton = () => {
    clearTimeout(faAutoCierreRef.current)
    setShowFaInfo(false)
  }

  // 6/12 (Ramiro): preview de vídeo al pasar el ratón por CUALQUIER parte de la tarjeta, no
  // solo por encima de la imagen — el hover vive aquí (la tarjeta entera) y baja como prop
  // hasta CardVideo dentro de ImageGallery.jsx.
  const [cardHover, setCardHover] = useState(false)

  const loadCompleters = () => {
    if (fetchedRef.current || loadingCompleters) return
    fetchedRef.current = true
    setLoadingCompleters(true)
    fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/completers/${postId}`)
      .then(r => r.ok ? r.json() : null)
      .then(json => setCompleters(json?.data || { users: [], total: 0 }))
      .catch(() => setCompleters({ users: [], total: 0 }))
      .finally(() => setLoadingCompleters(false))
  }

  const openCompleters = () => {
    if (completionCount <= 0) return
    loadCompleters()
    setShowCompleters(true)
  }

  // Recompute the popover position fresh, synchronously after layout, every
  // time it opens — reading the rect inside the click/hover handler could
  // race with pending layout (e.g. images loading) and produce a stale box.
  useLayoutEffect(() => {
    if (!showCompleters || !badgeRef.current) return
    const POPOVER_WIDTH = 150
    const POPOVER_EST_HEIGHT = 90
    const rect = badgeRef.current.getBoundingClientRect()
    const left = Math.min(
      Math.max(rect.right - POPOVER_WIDTH, 8),
      window.innerWidth - POPOVER_WIDTH - 8
    )
    const fitsBelow = rect.bottom + 6 + POPOVER_EST_HEIGHT <= window.innerHeight
    const top = fitsBelow ? rect.bottom + 6 : Math.max(rect.top - 6 - POPOVER_EST_HEIGHT, 8)
    setPopoverPos({ top, left })
  }, [showCompleters])

  // 6/12 (Ramiro, captura real): siempre POR ENCIMA de la bandera (nunca por debajo) — "por
  // debajo" era lo que hacía que, con la bandera cerca del borde de la tarjeta, el globo
  // pintara sobre la tarjeta de abajo. Ancla el borde derecho (no un ancho fijo en px, ya
  // que el texto ahora es una sola línea de ancho variable) y clampa para no salirse por
  // la izquierda de la pantalla.
  useLayoutEffect(() => {
    if (!showFaInfo || !faBadgeRef.current) return
    const POPOVER_EST_HEIGHT = 30
    const rect = faBadgeRef.current.getBoundingClientRect()
    const top = Math.max(rect.top - 6 - POPOVER_EST_HEIGHT, 8)
    const right = Math.max(window.innerWidth - rect.right, 8)
    setFaPopoverPos({ top, right })
  }, [showFaInfo])

  // Al hacer scroll, la posición (calculada una vez al abrir, con getBoundingClientRect) deja
  // de corresponder a dónde está ahora la bandera — mejor cerrarlo que dejarlo "flotando" sobre
  // otra tarjeta. capture:true para enterarse también si quien scrollea es un contenedor
  // interno, no solo la ventana.
  useLayoutEffect(() => {
    if (!showFaInfo) return
    const cerrar = () => cerrarFaPopover()
    window.addEventListener('scroll', cerrar, { passive: true, capture: true })
    return () => window.removeEventListener('scroll', cerrar, { capture: true })
  }, [showFaInfo])

  // On touch devices there is no mouseleave, so close on any tap elsewhere.
  useLayoutEffect(() => {
    if (!showFaInfo) return
    const closeIfOutside = () => cerrarFaPopover()
    document.addEventListener('click', closeIfOutside)
    return () => document.removeEventListener('click', closeIfOutside)
  }, [showFaInfo])

  const handleDoneClick = () => {
    if (!isLoggedIn) {
      window.location.href = loginUrl
      return
    }
    if (onToggleDone) onToggleDone()
  }

  const handleRateClick = (iconId) => {
    if (!onRate) return
    if (starActive) return
    onRate(iconId)
  }

  const starCount = (ratings.star_1 || 0) + (ratings.star_2 || 0) + (ratings.star_3 || 0) + (ratings.skull || 0)
  const starActive = myRating === 'star_1' || myRating === 'star_2' || myRating === 'star_3' || myRating === 'skull'

  return (
    <article className="event-card" onMouseEnter={() => setCardHover(true)} onMouseLeave={() => setCardHover(false)}>
      <ImageGallery images={images} title={title} cardHover={cardHover} />
      <div className="event-card__done-anchor">
        <div className="event-card__rating-wrap">
          {RATING_ICONS.map(icon => {
            const isActive = icon.type === 'star' ? starActive : myRating === icon.id
            const count = icon.type === 'star' ? starCount : skullCount
            return (
              <button
                key={icon.id}
                className={`event-card__rating-btn event-card__rating-btn--${icon.type}${isActive ? ' event-card__rating-btn--active' : ''}`}
                onClick={() => handleRateClick(icon.id)}
                title={icon.title}
                aria-label={icon.title}
                {...(tutorialTarget && icon.type === 'star' ? { 'data-tutorial': 'star-btn' } : {})}
              >
                <span className={`event-card__rating-emoji${!isActive ? ' event-card__rating-emoji--inactive' : ''}`}>
                  {icon.emoji}
                </span>
                {count > 0 && (
                  <span className="event-card__rating-count event-card__rating-count--star">
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <div className="event-card__done-wrap">
          {isLoggedIn ? (
            <div
              ref={badgeRef}
              className="event-card__done-count"
              title={`${completionCount} TOPs`}
              onMouseEnter={openCompleters}
              onMouseLeave={() => setShowCompleters(false)}
              onClick={() => (showCompleters ? setShowCompleters(false) : openCompleters())}
            >
              <span className="event-card__done-tops">tops</span>
              <span>{completionCount}</span>
              {showCompleters && completionCount > 0 && popoverPos && createPortal(
                <div
                  className="event-card__completers"
                  style={{ top: popoverPos.top, left: popoverPos.left }}
                  onClick={e => e.stopPropagation()}
                >
                  {loadingCompleters && !completers ? (
                    <p className="event-card__completers-loading">Cargando...</p>
                  ) : (
                    <>
                      {(completers?.users || []).map(u => (
                        <div key={u.user_id} className="event-card__completer-row">
                          <UserAvatar
                            size="xs"
                            avatarType={u.avatarType || ''}
                            avatarData={u.avatarData || {}}
                            nickname={u.nickname || ''}
                            name={u.name || ''}
                            showNickname
                            nicknameStyle="right"
                          />
                        </div>
                      ))}
                      {completers && completers.total > completers.users.length && (
                        <p className="event-card__completers-more">
                          +{completers.total - completers.users.length} más
                        </p>
                      )}
                      {completers && completers.total === 0 && (
                        <p className="event-card__completers-loading">Sin datos</p>
                      )}
                    </>
                  )}
                </div>,
                document.body
              )}
            </div>
          ) : (
            <div
              className="event-card__done-count event-card__done-count--locked"
              title="Número de TOPs"
              onClick={handleDoneClick}
            >
              <span className="event-card__done-tops">tops</span>
              <span>?</span>
            </div>
          )}
          <button
            className={`event-card__done-btn${isDone ? ' event-card__done-btn--active' : ''}`}
            onClick={handleDoneClick}
            title={isDone ? 'Marcar como no completado' : isLoggedIn ? 'Marcar como completado' : 'Inicia sesión para marcarlo como completado'}
            aria-label={isDone ? 'Marcar como no completado' : 'Marcar como completado'}
            {...(tutorialTarget ? { 'data-tutorial': 'done-btn' } : {})}
          >
            ✓
          </button>
        </div>
      </div>
      {isNew && (
        <div className="event-card__new-badge" aria-label="Nuevo">
          <span>NUEVO</span>
        </div>
      )}
      {isHof && (
        <div className="event-card__hof-badge" aria-label="Hall of Fame">
          🏆 Hall of Fame
        </div>
      )}
      {firstAscent?.name && (
        <div
          ref={faBadgeRef}
          className={`event-card__fa-badge${isMyFirstAscent ? ' event-card__fa-badge--mine' : ''}`}
          title="Primer TOP del gym"
          onPointerEnter={e => { if (e.pointerType === 'mouse') abrirFaPopoverPorRaton() }}
          onPointerLeave={e => { if (e.pointerType === 'mouse') cerrarFaPopoverPorRaton() }}
          onClick={e => { e.stopPropagation(); abrirFaPopoverPorToque() }}
        >
          🏴
          {showFaInfo && faPopoverPos && createPortal(
            <div
              className="event-card__fa-popover"
              style={{ top: faPopoverPos.top, right: faPopoverPos.right }}
              onClick={e => e.stopPropagation()}
            >
              🏴 {firstAscent.name} · primero en hacer top
            </div>,
            document.body
          )}
        </div>
      )}
      <div className="event-card__body">
        <div className="event-card__header">
          <div className="event-card__title-row">
            <h2 className="event-card__title">{title}</h2>
            {isIntro ? (
              <span className={`event-card__color event-card__color--intro`}>
                INTRO
              </span>
            ) : isTrave ? (
              <span className={`event-card__color ${colorInfo.class}`}>
                Trave
              </span>
            ) : (
              <span
                className={`event-card__color ${colorInfo.class}`}
                title={`Color: ${colorInfo.name}`}
                aria-label={`Color: ${colorInfo.name}`}
              />
            )}
            <span className={`event-card__sala ${salaInfo.class}`}>
              {salaInfo.name}
            </span>
          </div>
        </div>

        {description && (
          <p className="event-card__description">{description}</p>
        )}

        {colorPresaInfo && (
          <div
            className="event-card__colorpresa"
            style={{ backgroundColor: colorPresaInfo.bg, color: colorPresaInfo.text, borderColor: colorPresaInfo.bg }}
          >
            <HoldIcon />
            <span className="event-card__colorpresa-text">{colorPresaInfo.name}</span>
          </div>
        )}
      </div>
    </article>
  )
}
