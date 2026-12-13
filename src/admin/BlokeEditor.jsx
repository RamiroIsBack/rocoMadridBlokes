import { useState, useEffect } from 'react'
import { useWordPressAuth } from '../hooks/useWordPressAuth'
import { getAdminHeaders } from '../hooks/useWordPressPosts'
import ImageUploader from './ImageUploader'
import './BlokeForm.css'

const WORDPRESS_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'

// 6/12 punto 3: antes el tope era 3 (fotos y vídeos combinados) — se sube a 6.
const MAX_MEDIA = 6

// Category mapping - these should match your WordPress category IDs
const CATEGORIES = [
  { id: 1, name: 'FUERZA', label: 'Fuerza' },
  { id: 2, name: 'TECNICA', label: 'Técnica' },
  { id: 3, name: 'DINAMICO', label: 'Dinámico' },
]

const TIPOS = [
  { value: 'intro', label: 'INTRO' },
  { value: 'trave', label: 'TRAVE' },
  { value: 'bloke', label: 'BLOKE' },
]

const GRADOS = [
  { value: 'suave', label: 'Suave' },
  { value: 'medio', label: 'Medio' },
  { value: 'duro', label: 'Duro' },
]

export const COLOR_PRESAS = [
  { value: 'presas_azules',         label: 'Presas Azules' },
  { value: 'presas_blancas',        label: 'Presas Blancas' },
  { value: 'presas_negras',         label: 'Presas Negras' },
  { value: 'presas_rojas',          label: 'Presas Rojas' },
  { value: 'presas_amarillas',      label: 'Presas Amarillas' },
  { value: 'presas_verdes',         label: 'Presas Verdes' },
  { value: 'presas_moradas',        label: 'Presas Moradas' },
  { value: 'presas_rosas',          label: 'Presas Rosas' },
  { value: 'presas_grises',         label: 'Presas Grises' },
  { value: 'presas_turquesa',       label: 'Presas Turquesa' },
  { value: 'presas_amarillo_fluor', label: 'Presas Amarillo Fluor' },
  { value: 'presas_naranja',        label: 'Presas Naranja' },
  { value: 'presas_color_raro',     label: 'Presas Color Raro' },
]

const ALL_COLORS = [
  { value: 'green', label: 'Verde', color: '#10b981' },
  { value: 'blue', label: 'Azul', color: '#3b82f6' },
  { value: 'yellow', label: 'Amarillo', color: '#e8ff17' },
  { value: 'red', label: 'Rojo', color: '#ef4444' },
  { value: 'black', label: 'Negro', color: '#1f2937' },
  { value: 'blanco', label: 'Trave', color: '#ffffff' },
]

const COLORS_BY_TIPO = {
  intro: [ALL_COLORS[0]],
  trave: [ALL_COLORS[5]],
  bloke: ALL_COLORS.slice(0, 5),
}

const SALAS = [
  { value: 'entrada', label: 'Entrada' },
  { value: 'sala_grande', label: 'Sala Grande' },
  { value: 'cueva', label: 'Cueva' },
]

const SUBSALAS = {
  entrada: [
    { value: '1', label: '1' },
    { value: '2', label: '2' },
  ],
  sala_grande: [
    { value: '3', label: '3' },
    { value: '4', label: '4' },
    { value: '5', label: '5' },
    { value: '6', label: '6' },
    { value: '7', label: '7' },
  ],
  cueva: [
    { value: '8', label: '8' },
  ],
}

export const EQUIPADORES = [
  { value: 'alvaro', label: 'Alvaro' },
  { value: 'sigurd', label: 'Sigurd' },
  { value: 'sara', label: 'Sara' },
  { value: 'lucia', label: 'Lucia' },
  { value: 'ana', label: 'Ana' },
  { value: 'javi', label: 'Javi' },
  { value: 'ramiro', label: 'Ramiro' },
  { value: 'edu', label: 'Edu' },
  { value: 'invitado', label: 'Invitado' },
]

function ColorToggle({ selectedColor, onColorChange, availableColors = ALL_COLORS }) {
  // 6/12 punto 1: las clases de este botón nunca tuvieron CSS propio (eran "color-toggle__*",
  // el formulario solo define "bloke-form__color-*") — se veían como texto plano sin marcar.
  return (
    <>
      <label>Color del bloke</label>
      <div className="bloke-form__color-toggle">
        {availableColors.map((colorOption) => (
          <button
            key={colorOption.value}
            type="button"
            className={`bloke-form__color-option${selectedColor === colorOption.value ? ' bloke-form__color-option--selected' : ''}`}
            onClick={() => onColorChange(colorOption.value)}
            title={colorOption.label}
            aria-label={colorOption.label}
          >
            <span
              className="bloke-form__color-dot"
              style={{ backgroundColor: colorOption.color }}
            />
            <span className="bloke-form__color-label">{colorOption.label}</span>
          </button>
        ))}
      </div>
    </>
  )
}

function camposDesde(bloke) {
  return {
    title: bloke?.title || '',
    description: bloke?.description || '',
    selectedCategories: bloke?.category ? [CATEGORIES.find(c => c.name === bloke.category)?.id].filter(Boolean) : [],
    tipo: bloke?.tipo || 'bloke',
    color: bloke?.color || 'green',
    grado: bloke?.grado || 'medio',
    colorPresa: bloke?.colorPresa || '',
    sala: bloke?.sala || 'entrada',
    subsala: bloke?.subsala || '1',
    equipador: bloke?.equipador || 'alvaro',
    // 6/12 (Ramiro, punto 2): la portada (⭐, puede ser un vídeo) es SIEMPRE images[0] — el orden
    // de esta lista es el estado de verdad, nunca se vuelve a calcular "la primera imagen" al
    // guardar (eso era el bug: un vídeo nunca podía ser portada porque siempre se buscaba la
    // primera IMAGEN de la lista, nunca lo que el usuario hubiera elegido a mano).
    images: (bloke?.images || []).map(img => ({ id: img.id, url: img.url, isVideo: !!img.isVideo })),
  }
}

// 6/12 (Ramiro): formulario compartido de Crear/Editar bloke — antes había dos copias casi
// iguales (BlokeForm.jsx solo creaba, StatsPage.jsx tenía su propio modal de edición). Un bloke
// recién creado se puede abrir en Editar sin recargar: BlokeManagerPage.jsx guarda lo que
// devuelve el backend al crear y lo pasa aquí mismo como `initial` al cambiar de pestaña.
export default function BlokeEditor({ initial, onSaved, onDelete }) {
  const postId = initial?.postId || null
  const [campos, setCampos] = useState(() => camposDesde(initial))
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitStatus, setSubmitStatus] = useState({ type: '', message: '' })
  // 6/12 punto 3: errores marcados en el campo que falta (rojo + texto corto debajo + scroll
  // hasta él), ya no un aviso genérico arriba que no decía cuál era el problema.
  const [fieldErrors, setFieldErrors] = useState({})
  // 6/12 punto 4: falta de imagen/categoría ya no bloquea — se avisa y se deja decidir.
  const [confirmDialog, setConfirmDialog] = useState(null)

  // Si `initial` cambia (p. ej. se elige otro bloke en la pestaña Editar, o se abre aquí el
  // recién creado), el formulario se repinta con sus datos — nunca se mezcla con lo que hubiera
  // quedado a medio escribir del bloke anterior.
  useEffect(() => {
    setCampos(camposDesde(initial))
    setSubmitStatus({ type: '', message: '' })
    setFieldErrors({})
    setConfirmDialog(null)
  }, [initial?.postId])

  const { getAuthHeader } = useWordPressAuth()

  const set = (patch) => setCampos(prev => ({ ...prev, ...patch }))

  const handleTipoChange = (newTipo) => {
    set({
      tipo: newTipo,
      color: newTipo === 'trave' ? 'blanco' : 'green',
    })
  }

  const handleSalaChange = (newSala) => {
    const primeraSubsala = { entrada: '1', sala_grande: '3', cueva: '8' }[newSala] || '1'
    set({ sala: newSala, subsala: primeraSubsala })
  }

  const handleCategoryToggle = (categoryId) => {
    setCampos(prev => ({
      ...prev,
      selectedCategories: prev.selectedCategories.includes(categoryId)
        ? prev.selectedCategories.filter(id => id !== categoryId)
        : [...prev.selectedCategories, categoryId],
    }))
  }

  const handleImagesUploaded = (nuevos) => {
    setCampos(prev => ({ ...prev, images: [...prev.images, ...nuevos].slice(0, MAX_MEDIA) }))
    setSubmitStatus({ type: 'success', message: `${nuevos.length} archivo(s) subidos correctamente` })
  }

  // ⭐ "Poner como portada" (6/12, punto 2) — mueve ese archivo al puesto 0, que es el único
  // sitio que importa: al guardar, images[0] es SIEMPRE el featured_media que se manda, sea
  // imagen o vídeo.
  const ponerComoPortada = (idx) => {
    setCampos(prev => {
      if (idx <= 0 || idx >= prev.images.length) return prev
      const images = [...prev.images]
      const [elegido] = images.splice(idx, 1)
      images.unshift(elegido)
      return { ...prev, images }
    })
  }

  const moverImagen = (idx, dir) => {
    setCampos(prev => {
      const destino = idx + dir
      if (destino < 0 || destino >= prev.images.length) return prev
      const images = [...prev.images]
      ;[images[idx], images[destino]] = [images[destino], images[idx]]
      return { ...prev, images }
    })
  }

  const quitarImagen = (idx) => {
    setCampos(prev => ({ ...prev, images: prev.images.filter((_, i) => i !== idx) }))
  }

  // 6/12 punto 3: en vez de un único aviso genérico, cada campo que falte se marca en rojo y
  // la página se desplaza hasta el primero — el orden de este array es el orden en que aparecen
  // en el formulario, para que "el primero" tenga sentido visualmente.
  const ORDEN_CAMPOS = ['sala', 'subsala', 'colorPresa', 'title', 'description']
  const MENSAJES_CAMPO = {
    sala: 'Falta la sala',
    subsala: 'Falta la subzona',
    colorPresa: 'Elige el color de las presas',
    title: 'Falta el título',
    description: 'Falta la descripción',
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSubmitStatus({ type: '', message: '' })

    const errores = {}
    if (!campos.sala) errores.sala = MENSAJES_CAMPO.sala
    if (!campos.subsala) errores.subsala = MENSAJES_CAMPO.subsala
    if (!campos.colorPresa) errores.colorPresa = MENSAJES_CAMPO.colorPresa
    if (!campos.title.trim()) errores.title = MENSAJES_CAMPO.title
    if (!campos.description.trim()) errores.description = MENSAJES_CAMPO.description

    if (Object.keys(errores).length > 0) {
      setFieldErrors(errores)
      const primerCampo = ORDEN_CAMPOS.find(f => errores[f])
      const el = document.getElementById(primerCampo)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    setFieldErrors({})

    // 6/12 punto 4: ni la foto/vídeo ni la categoría bloquean ya el guardado — se avisa y se
    // deja decidir, en vez del bloqueo de antes (que además solo avisaba de categoría en Crear).
    if (campos.images.length === 0) {
      setConfirmDialog({
        mensaje: 'Este bloke no tiene foto ni vídeo. ¿Guardar igualmente?',
        confirmarTexto: 'Guardar sin imagen',
        onConfirmar: () => { setConfirmDialog(null); continuarTrasAvisos() },
      })
      return
    }
    continuarTrasAvisos()
  }

  const continuarTrasAvisos = () => {
    if (campos.selectedCategories.length === 0) {
      setConfirmDialog({
        mensaje: 'Este bloke no tiene categoría. ¿Guardar igualmente?',
        confirmarTexto: 'Guardar sin categoría',
        onConfirmar: () => { setConfirmDialog(null); guardarDeVerdad() },
      })
      return
    }
    guardarDeVerdad()
  }

  const guardarDeVerdad = async () => {
    setIsSubmitting(true)
    setSubmitStatus({ type: '', message: '' })

    try {
      // images[0] es la portada elegida (⭐) — puede ser un vídeo; el resto, a la galería, en
      // ese mismo orden (ver bloke_featured_id en el backend, progreso-extension1-1.php).
      const featuredId = campos.images[0]?.id || 0
      const galleryIds = campos.images.slice(1).map(img => img.id).filter(Boolean)

      const acfFields = {
        bloke_description: campos.description,
        bloke_gallery: galleryIds,
        bloke_category: campos.selectedCategories.length > 0
          ? (CATEGORIES.find(c => c.id === campos.selectedCategories[0])?.name || 'FUERZA')
          : 'FUERZA',
        bloke_tipo: campos.tipo,
        bloke_color: campos.color,
        bloke_grado: campos.grado,
        bloke_sala: campos.sala,
        bloke_subsala: campos.subsala,
        bloke_equipador: campos.equipador,
        bloke_colorPresa: campos.colorPresa,
      }

      let response
      if (postId) {
        response = await fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/update-acf/${postId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAdminHeaders() },
          body: JSON.stringify({
            title: campos.title.slice(0, 35),
            content: campos.description.slice(0, 300),
            featured_media: featuredId,
            acf: acfFields,
          }),
        })
      } else {
        response = await fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
          body: JSON.stringify({
            title: campos.title.slice(0, 35),
            categories: campos.selectedCategories.map(id => parseInt(id)),
            content: campos.description.slice(0, 300),
            featured_media: featuredId,
            acf: acfFields,
          }),
        })
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.message || `Error al ${postId ? 'actualizar' : 'crear'} el bloke`)
      }

      const resultado = await response.json()
      const savedPostId = postId || resultado.post_id || resultado.id

      setSubmitStatus({
        type: 'success',
        message: postId ? '¡Cambios guardados!' : `¡Bloke creado exitosamente! ID: ${savedPostId}`,
      })

      if (onSaved) {
        onSaved({
          postId: savedPostId,
          title: campos.title,
          description: campos.description,
          category: acfFields.bloke_category,
          tipo: campos.tipo,
          color: campos.color,
          grado: campos.grado,
          colorPresa: campos.colorPresa,
          sala: campos.sala,
          subsala: campos.subsala,
          equipador: campos.equipador,
          images: campos.images,
        })
      }

      if (!postId) {
        // Solo se limpia del todo al CREAR — al editar, el formulario se queda con lo que acaba
        // de guardarse (es lo que hay en pantalla, tiene sentido seguir viéndolo).
        setCampos(camposDesde(null))
      }
    } catch (error) {
      console.error('Error al guardar el bloke:', error)
      setSubmitStatus({ type: 'error', message: `Error: ${error.message}` })
    } finally {
      setIsSubmitting(false)
    }
  }

  const { title, description, selectedCategories, tipo, color, grado, colorPresa, sala, subsala, equipador, images } = campos

  return (
    <div className="bloke-form">
      <div className="bloke-form__header">
        <h1>{postId ? 'Editar Bloke' : 'Crear nuevo Bloke'}</h1>
        <p className="bloke-form__subtitle">
          {postId ? `Editando "${title}" (ID ${postId})` : 'Completa el formulario para agregar un nuevo problema de búlder'}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="bloke-form__form">
        <div className="bloke-form__section">
          <h2>Zona</h2>

          <div className="bloke-form__field">
            <label htmlFor="sala">Sala</label>
            <select id="sala" value={sala} onChange={(e) => handleSalaChange(e.target.value)} className={fieldErrors.sala ? 'bloke-form__input--error' : ''} disabled={isSubmitting}>
              {SALAS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            {fieldErrors.sala && <span className="bloke-form__field-error">{fieldErrors.sala}</span>}
          </div>

          <div className="bloke-form__field">
            <label htmlFor="subsala">Subzona</label>
            <select id="subsala" value={subsala} onChange={(e) => set({ subsala: e.target.value })} className={fieldErrors.subsala ? 'bloke-form__input--error' : ''} disabled={isSubmitting}>
              {SUBSALAS[sala]?.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            {fieldErrors.subsala && <span className="bloke-form__field-error">{fieldErrors.subsala}</span>}
          </div>
        </div>

        <div className="bloke-form__section">
          <h2>Dificultad</h2>

          <div className="bloke-form__field">
            <label htmlFor="tipo">Tipo</label>
            <select id="tipo" value={tipo} onChange={(e) => handleTipoChange(e.target.value)} required disabled={isSubmitting}>
              {TIPOS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>

          <div className="bloke-form__field">
            <ColorToggle selectedColor={color} onColorChange={(c) => set({ color: c })} availableColors={COLORS_BY_TIPO[tipo] || ALL_COLORS} />
          </div>

          <div className="bloke-form__field">
            <label htmlFor="grado">Grado</label>
            <select id="grado" value={grado} onChange={(e) => set({ grado: e.target.value })} required disabled={isSubmitting}>
              {GRADOS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
          </div>

          <div className="bloke-form__field">
            <label htmlFor="colorPresa">Color de Presas</label>
            <select id="colorPresa" value={colorPresa} onChange={(e) => set({ colorPresa: e.target.value })} className={fieldErrors.colorPresa ? 'bloke-form__input--error' : ''} disabled={isSubmitting}>
              <option value="">Selecciona un color</option>
              {COLOR_PRESAS.map(cp => <option key={cp.value} value={cp.value}>{cp.label}</option>)}
            </select>
            {fieldErrors.colorPresa && <span className="bloke-form__field-error">{fieldErrors.colorPresa}</span>}
          </div>
        </div>

        <div className="bloke-form__section">
          <h2>Información básica</h2>

          <div className="bloke-form__field">
            <label htmlFor="equipador">Equipador</label>
            <select id="equipador" value={equipador} onChange={(e) => set({ equipador: e.target.value })} required disabled={isSubmitting}>
              {EQUIPADORES.map(e => <option key={e.value} value={e.value}>{e.label}</option>)}
            </select>
          </div>

          <div className="bloke-form__field">
            <label htmlFor="title">Título (máx. 35 caracteres)</label>
            <input
              id="title" type="text" value={title} onChange={(e) => set({ title: e.target.value })}
              maxLength={35} placeholder="Ej: Salto dinámico" disabled={isSubmitting}
              className={fieldErrors.title ? 'bloke-form__input--error' : ''}
            />
            <div className="bloke-form__counter">{title.length}/35 caracteres</div>
            {fieldErrors.title && <span className="bloke-form__field-error">{fieldErrors.title}</span>}
          </div>

          <div className="bloke-form__field">
            <label htmlFor="description">Descripción (máx. 300 caracteres)</label>
            <textarea
              id="description" value={description} onChange={(e) => set({ description: e.target.value })}
              maxLength={300} rows={4} placeholder="Describe el problema o movimiento..." disabled={isSubmitting}
              className={fieldErrors.description ? 'bloke-form__input--error' : ''}
            />
            <div className="bloke-form__counter">{description.length}/300 caracteres</div>
            {fieldErrors.description && <span className="bloke-form__field-error">{fieldErrors.description}</span>}
          </div>

          <div className="bloke-form__field">
            <label>Categoría (selecciona una o más)</label>
            <div className="category-radio-group">
              {CATEGORIES.map(cat => (
                <label key={cat.id} className="category-radio">
                  <input
                    type="checkbox" checked={selectedCategories.includes(cat.id)}
                    onChange={() => handleCategoryToggle(cat.id)} disabled={isSubmitting} value={cat.id}
                  />
                  <span className="category-radio__label">{cat.label}</span>
                </label>
              ))}
            </div>
            {/* 6/12 punto 4: sin categoría ya no bloquea en ningún caso (Crear o Editar) — se
                avisa al pulsar Guardar/Crear, no aquí con un tono de urgencia. */}
            {selectedCategories.length === 0 && <span className="bloke-form__hint">Sin categoría — se puede guardar igual (se preguntará para confirmar)</span>}
          </div>
        </div>

        <div className="bloke-form__section">
          <h2>Imágenes y vídeos</h2>
          {images.length < MAX_MEDIA && (
            <ImageUploader onImagesUploaded={handleImagesUploaded} maxImages={MAX_MEDIA} alreadyCount={images.length} />
          )}

          {images.length > 0 && (
            <div className="bloke-form__uploaded-images">
              <h3>Listos para publicar — ⭐ marca cuál es la portada:</h3>
              <ul className="bloke-form__media-list">
                {images.map((img, index) => (
                  <li key={img.id ?? index} className="bloke-form__media-item">
                    {index === 0 && <span title="Portada actual">⭐</span>}
                    <span className="bloke-form__media-thumb">
                      {img.isVideo ? (
                        <video src={`${img.url}#t=0.1`} muted preload="metadata" playsInline />
                      ) : (
                        <img src={img.url} alt="" />
                      )}
                    </span>
                    <a href={img.url} target="_blank" rel="noopener noreferrer">
                      {img.isVideo ? 'Vídeo' : 'Imagen'} {index + 1}
                    </a>
                    {index === 0 && <span className="bloke-form__hint"> (portada)</span>}
                    <span className="bloke-form__media-actions">
                      {index !== 0 && (
                        <button type="button" onClick={() => ponerComoPortada(index)} disabled={isSubmitting} title="Poner como portada">
                          ⭐ Portada
                        </button>
                      )}
                      <button type="button" onClick={() => moverImagen(index, -1)} disabled={isSubmitting || index === 0} title="Mover antes">▲</button>
                      <button type="button" onClick={() => moverImagen(index, 1)} disabled={isSubmitting || index === images.length - 1} title="Mover después">▼</button>
                      <button type="button" onClick={() => quitarImagen(index)} disabled={isSubmitting} title="Quitar">×</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {submitStatus.message && (
          <div className={`bloke-form__status bloke-form__status--${submitStatus.type}`} role="alert">
            {submitStatus.message}
          </div>
        )}

        <div className="bloke-form__actions">
          <button type="submit" className="bloke-form__submit" disabled={isSubmitting}>
            {isSubmitting ? 'Guardando...' : postId ? 'Guardar cambios' : 'Crear Bloke'}
          </button>

          <button
            type="button" className="bloke-form__reset"
            onClick={() => setCampos(camposDesde(initial))}
            disabled={isSubmitting}
          >
            {postId ? 'Deshacer cambios' : 'Limpiar formulario'}
          </button>

          {/* 6/12 punto 1 del mensaje de StatsPage: "Borrar" (en realidad retirar — ver
              BlokeManagerPage.jsx) solo existe en Editar, nunca al Crear. */}
          {postId && onDelete && (
            <button type="button" className="bloke-form__delete" onClick={onDelete} disabled={isSubmitting}>
              🗑️ Borrar
            </button>
          )}
        </div>
      </form>

      {confirmDialog && (
        <div className="bloke-form__confirm-overlay" onClick={() => setConfirmDialog(null)}>
          <div className="bloke-form__confirm" onClick={(e) => e.stopPropagation()}>
            <p>{confirmDialog.mensaje}</p>
            <div className="bloke-form__confirm-actions">
              <button type="button" className="bloke-form__reset" onClick={() => setConfirmDialog(null)}>
                Volver
              </button>
              <button type="button" className="bloke-form__submit" onClick={confirmDialog.onConfirmar}>
                {confirmDialog.confirmarTexto}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
