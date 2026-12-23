import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import './ImageGallery.css'

// 22/12 (Ramiro, velocidad — PageSpeed descarga 129 MB al abrir /blokes, "casi todo mp4 de las
// tarjetas"): preload="none" + un póster fijo (foto propia del bloke si tiene otra imagen; si no
// hay ninguna, sin póster) para que el navegador no pida ni un byte del vídeo hasta que haga
// falta. width/height (cuando WordPress los tiene) reservan el hueco para evitar el salto de
// layout; ver también el aspect-ratio de respaldo en ImageGallery.css.
// 23/12 (Ramiro — recuperar la reproducción automática sin volver a descargar todo al abrir la
// página): un único IntersectionObserver compartido por todas las tarjetas decide cuál vídeo
// reproducir — como mucho uno a la vez, el más visible (≥60% en pantalla) — y el <video> no
// tiene `src` hasta que le toca reproducirse (se guarda en data-src mientras tanto), así que
// PageSpeed, que no hace scroll, solo puede llegar a descargar el vídeo que ya esté visible al
// cargar la página, nunca los demás.
const blokesAutoplay = {
  observer: null,
  ratios: new Map(), // <video> -> ratio visible (0 si no se ve)
  current: null,
}

function blokesAutoplayReconciliar() {
  let mejor = null, mejorRatio = 0.6
  for (const [el, ratio] of blokesAutoplay.ratios) {
    if (ratio >= mejorRatio) { mejor = el; mejorRatio = ratio }
  }
  if (mejor === blokesAutoplay.current) return
  if (blokesAutoplay.current) blokesAutoplay.current.pause()
  blokesAutoplay.current = mejor
  if (mejor) {
    if (!mejor.getAttribute('src') && mejor.dataset.src) mejor.src = mejor.dataset.src
    mejor.play().catch(() => {})
  }
}

function blokesAutoplayObserver() {
  if (!blokesAutoplay.observer) {
    blokesAutoplay.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        blokesAutoplay.ratios.set(entry.target, entry.isIntersecting ? entry.intersectionRatio : 0)
      }
      blokesAutoplayReconciliar()
    }, { threshold: [0, 0.6] })
  }
  return blokesAutoplay.observer
}

function CardVideo({ src, poster, width, height, className, alt }) {
  const videoRef = useRef(null)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    // Ahorro de datos o movimiento reducido: se queda en póster + ▶, como antes — nunca autoplay.
    const saveData = typeof navigator !== 'undefined' && navigator.connection?.saveData
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (saveData || reducedMotion) return

    const observer = blokesAutoplayObserver()
    blokesAutoplay.ratios.set(el, 0)
    observer.observe(el)
    return () => {
      observer.unobserve(el)
      blokesAutoplay.ratios.delete(el)
      if (blokesAutoplay.current === el) blokesAutoplay.current = null
    }
  }, [])

  return (
    <div className="gallery__video-wrap">
      <video
        ref={videoRef}
        data-src={src}
        poster={poster || undefined}
        width={width || undefined}
        height={height || undefined}
        className={className}
        muted
        loop
        playsInline
        preload="none"
        aria-label={alt}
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
 * @param {{ images: Array<{url: string, isVideo?: boolean} | string>, title: string }} props
 */
export default function ImageGallery({ images, title }) {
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

  // Póster del vídeo de la tarjeta: la primera foto propia del bloke que no sea vídeo (si no
  // tiene ninguna, sin póster — el play badge se ve igual sobre fondo vacío).
  const posterParaVideo = normalizedImages.find(i => !i.isVideo)?.thumbUrl || null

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
            <CardVideo src={singleMedia.url} poster={posterParaVideo} width={singleMedia.width} height={singleMedia.height} className="gallery__image" alt={`Vídeo del problema: ${title}`} />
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
            <CardVideo src={currentMedia.url} poster={posterParaVideo} width={currentMedia.width} height={currentMedia.height} className="gallery__image" alt={`Vídeo ${currentIndex + 1} de ${normalizedImages.length} del problema: ${title}`} />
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
