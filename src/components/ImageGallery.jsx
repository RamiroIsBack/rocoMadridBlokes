import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import './ImageGallery.css'

// 5/12 (Ramiro): preview del vídeo de una tarjeta — en ordenador al pasar el ratón, en móvil/
// tablet con la tarjeta centrada en pantalla al hacer scroll ("como YouTube"). Coordinador a
// nivel de módulo (no de componente): solo UN vídeo de tarjeta puede estar reproduciéndose a la
// vez en toda la página — no hace falta Context para esto, con una variable de módulo compartida
// basta, y es lo más simple que pide este codebase para algo tan puntual.
let elementoVideoActivo = null
function pararOtrosVideos(exceptoEl) {
  if (elementoVideoActivo && elementoVideoActivo !== exceptoEl) {
    try { elementoVideoActivo.pause(); elementoVideoActivo.currentTime = 0 } catch { /* noop */ }
  }
  elementoVideoActivo = exceptoEl
}
function prefiereSinReproduccionAuto() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches || !!navigator.connection?.saveData
  } catch { return false }
}
// Mismo criterio que ya usa ImageGallery.css (`@media (hover: none) and (pointer: coarse)`)
// para distinguir táctil de ordenador — aquí en JS para decidir cuál de los dos preview usar.
function esDispositivoTactil() {
  try { return window.matchMedia('(hover: none)').matches } catch { return false }
}

// Vídeo embebido en una tarjeta: primer fotograma en reposo (preload="metadata" + fragmento
// #t=0.1, sin pedir el vídeo entero de golpe), con el preview (silencioso, en bucle de 10 s,
// máximo un vídeo a la vez) solo al pasar el ratón (ordenador) o al quedar centrado en pantalla
// durante el scroll (móvil/tablet, umbral 0,6). Nunca se reproduce solo con "reducir
// movimiento" o ahorro de datos — en reposo. Tocar/hacer clic sigue abriendo el lightbox de
// siempre con sonido; esto es solo el preview silencioso de la propia tarjeta.
function CardVideo({ src, className, alt, cardHover }) {
  const videoRef = useRef(null)
  const wrapRef = useRef(null)
  const [centrada, setCentrada] = useState(false)

  useEffect(() => {
    if (!esDispositivoTactil()) return
    const el = wrapRef.current
    if (!el) return
    const obs = new IntersectionObserver(
      entries => entries.forEach(entry => setCentrada(entry.isIntersecting && entry.intersectionRatio >= 0.6)),
      { threshold: [0, 0.6, 1] }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  // Móvil/tablet: autoplay automático al centrarse en el scroll — esto SÍ lo frena "reducir
  // movimiento"/ahorro de datos, tal cual estaba.
  useEffect(() => {
    const v = videoRef.current
    if (!v || !centrada || prefiereSinReproduccionAuto()) return
    pararOtrosVideos(v)
    v.play().catch(() => { /* noop — autoplay bloqueado, se queda en el primer fotograma */ })
    return () => { if (v) { v.pause(); v.currentTime = 0 } }
  }, [centrada])

  // 6/12 (Ramiro): hover de ordenador en CUALQUIER parte de la tarjeta (prop `cardHover`, la
  // pone EventCard al pasar el ratón por toda la tarjeta, no solo por encima de la imagen) — es
  // una acción explícita del usuario, así que "reducir movimiento" NO la frena (esa preferencia
  // solo frena el autoplay automático del móvil, arriba). Sigue sin reaccionar en táctil (ahí
  // ya manda el centrado por scroll).
  useEffect(() => {
    if (esDispositivoTactil()) return
    const v = videoRef.current
    if (!v) return
    if (cardHover) {
      pararOtrosVideos(v)
      v.play().catch(() => { /* noop */ })
    } else {
      v.pause()
      v.currentTime = 0
    }
  }, [cardHover])

  const onTimeUpdate = () => {
    const v = videoRef.current
    if (v && v.currentTime >= 10) v.currentTime = 0
  }

  return (
    <div ref={wrapRef} className="gallery__video-wrap">
      <video
        ref={videoRef}
        src={`${src}#t=0.1`}
        className={className}
        muted
        playsInline
        loop
        preload="metadata"
        aria-label={alt}
        onTimeUpdate={onTimeUpdate}
      />
      <span className="gallery__play-badge" aria-hidden="true">▶</span>
    </div>
  )
}

/**
 * Displays 1 image statically, or 2–3 images as a carousel.
 * Clicking opens a lightbox with larger image and navigation.
 * Supports touch swipe for navigation on mobile.
 *
 * @param {{ images: Array<{url: string, isVideo?: boolean} | string>, title: string, cardHover?: boolean }} props
 */
export default function ImageGallery({ images, title, cardHover }) {
  const [currentIndex, setCurrentIndex] = useState(0)
  const [isHovering, setIsHovering] = useState(false)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  
  // Touch handling refs
  const touchStartX = useRef(0)
  const touchEndX = useRef(0)
  const touchStartY = useRef(0)
  const touchEndY = useRef(0)
  const didSwipe = useRef(false)

  // Normalize images to array of objects with url and isVideo
  // 22/12 (Ramiro, velocidad — CLS 0,21 e imágenes sin ancho/alto): thumbUrl/width/height vienen
  // de useWordPressPosts.js (tamaño "medium" de WordPress) — en la tarjeta/lista se usa thumbUrl
  // con su ancho/alto reales para que el navegador reserve el hueco sin esperar a la descarga; el
  // lightbox (abrir a pantalla completa) sigue usando siempre `url`, el tamaño completo.
  const normalizedImages = (images || []).map(img => {
    if (typeof img === 'string') {
      return { url: img, thumbUrl: img, width: null, height: null, isVideo: false }
    }
    const url = img.url || img
    return {
      url,
      thumbUrl: img.thumbUrl || url,
      width: img.width || null,
      height: img.height || null,
      isVideo: img.isVideo || false
    }
  })

  // Lock body scroll when lightbox is open
  useEffect(() => {
    if (lightboxOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => { document.body.style.overflow = '' }
  }, [lightboxOpen])

  // Handle keyboard navigation in lightbox
  useEffect(() => {
    if (!lightboxOpen) return

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false)
        setIsFullscreen(false)
      } else if (e.key === 'ArrowLeft') {
        goToPrev()
      } else if (e.key === 'ArrowRight') {
        goToNext()
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [lightboxOpen, normalizedImages.length])

  // Touch handlers for swipe
  const handleTouchStart = (e) => {
    touchStartX.current = e.changedTouches[0].screenX
    touchStartY.current = e.changedTouches[0].screenY
    didSwipe.current = false
  }

  const handleTouchEnd = (e) => {
    touchEndX.current = e.changedTouches[0].screenX
    touchEndY.current = e.changedTouches[0].screenY
    const deltaX = touchEndX.current - touchStartX.current
    const deltaY = touchEndY.current - touchStartY.current
    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 40) {
      didSwipe.current = true
      if (deltaX > 0) goToPrev()
      else goToNext()
    }
  }

  const toggleFullscreen = () => {
    setIsFullscreen(!isFullscreen)
  }

  if (!normalizedImages || normalizedImages.length === 0) {
    return (
      <div className="gallery gallery--empty" aria-hidden="true">
        <span className="gallery__placeholder">Sin imagen</span>
      </div>
    )
  }

  const goToPrev = (e) => {
    e?.stopPropagation()
    setCurrentIndex((i) => (i - 1 + normalizedImages.length) % normalizedImages.length)
  }

  const goToNext = (e) => {
    e?.stopPropagation()
    setCurrentIndex((i) => (i + 1) % normalizedImages.length)
  }

  const openLightbox = () => {
    if (normalizedImages.length > 0) {
      setCurrentIndex(0)
      setLightboxOpen(true)
    }
  }

  const closeLightbox = () => {
    setLightboxOpen(false)
    setIsFullscreen(false)
  }

  const currentMedia = normalizedImages[currentIndex]
  const isCurrentVideo = currentMedia?.isVideo

  if (normalizedImages.length === 1) {
    const singleMedia = normalizedImages[0]
    const isVideo = singleMedia.isVideo
    
    return (
      <>
        <div 
          className="gallery gallery--single"
          onClick={openLightbox}
          onMouseEnter={() => setIsHovering(true)}
          onMouseLeave={() => setIsHovering(false)}
        >
          {isVideo ? (
            <CardVideo src={singleMedia.url} className="gallery__image" alt={`Vídeo del problema: ${title}`} cardHover={cardHover} />
          ) : (
            <img
              src={singleMedia.thumbUrl}
              width={singleMedia.width || undefined}
              height={singleMedia.height || undefined}
              alt={`Imagen del problema: ${title}`}
              className="gallery__image"
              loading="lazy"
            />
          )}
          <div className="gallery__zoom-hint">
            <span>{isVideo ? '▶️ Click para reproducir' : '🔍 Click para ampliar'}</span>
          </div>
        </div>

        {lightboxOpen && createPortal(
          <div
            className={`lightbox ${isFullscreen ? 'lightbox--fullscreen' : ''}`}
            onClick={closeLightbox}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            role="dialog"
            aria-modal="true"
            aria-label={`${isVideo ? 'Video' : 'Imagen'} ampliada: ${title}`}
          >
            <button
              className="lightbox__close"
              onClick={closeLightbox}
              aria-label="Cerrar"
            >
              ×
            </button>
            <div className="lightbox__content" onClick={(e) => e.stopPropagation()}>
              {isVideo ? (
                <video
                  src={singleMedia.url}
                  className="lightbox__media"
                  controls
                  autoPlay
                  playsInline
                />
              ) : (
                <img
                  src={singleMedia.url}
                  alt={`Imagen del problema: ${title}`}
                  className="lightbox__media"
                />
              )}
            </div>
          </div>,
          document.body
        )}
      </>
    )
  }

  return (
    <>
      <div
        className="gallery gallery--carousel"
        onMouseEnter={() => setIsHovering(true)}
        onMouseLeave={() => setIsHovering(false)}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div
          className="gallery__image-container"
          onClick={() => { if (!didSwipe.current) openLightbox() }}
        >
          {isCurrentVideo ? (
            <CardVideo src={currentMedia.url} className="gallery__image" alt={`Vídeo ${currentIndex + 1} de ${normalizedImages.length} del problema: ${title}`} cardHover={cardHover} />
          ) : (
            <img
              src={currentMedia.thumbUrl}
              width={currentMedia.width || undefined}
              height={currentMedia.height || undefined}
              alt={`Imagen ${currentIndex + 1} de ${normalizedImages.length} del problema: ${title}`}
              className="gallery__image"
              loading="lazy"
            />
          )}
          <div className="gallery__zoom-hint">
            <span>{isCurrentVideo ? '▶️ Click para reproducir' : '🔍 Click para ampliar'}</span>
          </div>
        </div>
        
        <div className="gallery__controls">
          <button
            className="gallery__btn gallery__btn--prev"
            onClick={goToPrev}
            onMouseEnter={() => setIsHovering(true)}
            aria-label="Imagen anterior"
          >
            ‹
          </button>
          <span className="gallery__counter">
            {currentIndex + 1} / {normalizedImages.length}
          </span>
          <button
            className="gallery__btn gallery__btn--next"
            onClick={goToNext}
            onMouseEnter={() => setIsHovering(true)}
            aria-label="Imagen siguiente"
          >
            ›
          </button>
        </div>
      </div>

      {lightboxOpen && createPortal(
        <div
          className={`lightbox ${isFullscreen ? 'lightbox--fullscreen' : ''}`}
          onClick={closeLightbox}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          role="dialog"
          aria-modal="true"
          aria-label={`Galería de imágenes: ${title}`}
        >
          <button
            className="lightbox__close"
            onClick={closeLightbox}
            aria-label="Cerrar"
          >
            ×
          </button>

          {normalizedImages.length > 1 && (
            <>
              <button
                className="lightbox__nav lightbox__nav--prev"
                onClick={goToPrev}
                aria-label="Imagen anterior"
              >
                ‹
              </button>
              <button
                className="lightbox__nav lightbox__nav--next"
                onClick={goToNext}
                aria-label="Imagen siguiente"
              >
                ›
              </button>
            </>
          )}

          <div className="lightbox__content" onClick={(e) => e.stopPropagation()}>
            {isCurrentVideo ? (
              <video
                src={currentMedia.url}
                className="lightbox__media"
                controls
                autoPlay
                playsInline
              />
            ) : (
              <img
                src={currentMedia.url}
                alt={`Imagen ${currentIndex + 1} de ${normalizedImages.length}: ${title}`}
                className="lightbox__media"
              />
            )}
            {normalizedImages.length > 1 && (
              <div className="lightbox__counter">
                {currentIndex + 1} / {normalizedImages.length}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
