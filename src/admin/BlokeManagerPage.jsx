import { useState, useMemo } from 'react'
import AdminLogin from './AdminLogin'
import BlokeEditor from './BlokeEditor'
import { useWordPressPosts, deleteBloke } from '../hooks/useWordPressPosts'
import { compararPorDiaYNumero } from '../utils/ordenBlokes'
import './BlokeManagerPage.css'

const FILTROS_VACIOS = { category: '', sala: '', color: '', tipo: '', grado: '', equipador: '', colorPresa: '' }

// 6/12 punto 2: mismo texto que EventCard.jsx (SALA_MAP) — la lista mostraba el slug crudo
// ("sala_grande") en vez del nombre bonito.
const SALA_LABEL = { entrada: 'Entrada', sala_grande: 'Sala Grande', cueva: 'Cueva' }

// 6/12 (Ramiro): "Crear/Editar Bloke" — sustituye a AdminApp.jsx (que solo creaba) en
// /tareas/crear-bloke y /setter. Dos pestañas sobre el MISMO formulario (BlokeEditor.jsx):
// "Crear" por defecto, "Editar" con los mismos filtros que ya usa Colección para encontrar el
// bloke rápido. Un bloke recién creado se abre en Editar sin recargar (recienCreado, más abajo).
export default function BlokeManagerPage() {
  const role = window.blokesSiteData?.userRole
  const puedeEntrar = ['profesor', 'gestion', 'socio'].includes(role)

  const [tab, setTab] = useState('crear')
  const [recienCreado, setRecienCreado] = useState(null)
  const [seleccionadoId, setSeleccionadoId] = useState(null)
  const [filtros, setFiltros] = useState(FILTROS_VACIOS)
  const [deleteConfirm, setDeleteConfirm] = useState(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const { cards, loading, refresh } = useWordPressPosts()

  if (!puedeEntrar) return <AdminLogin mode="setter" />

  const handleFilterChange = (key, value) => setFiltros(prev => ({ ...prev, [key]: value }))

  const filtrados = useMemo(() => {
    return cards.filter(card => (
      (!filtros.category || card.category === filtros.category) &&
      (!filtros.sala || (card.sala || 'entrada') === filtros.sala) &&
      (!filtros.color || card.color === filtros.color) &&
      (!filtros.tipo || (card.tipo || 'bloke') === filtros.tipo) &&
      (!filtros.grado || (card.grado || 'medio') === filtros.grado) &&
      (!filtros.equipador || (card.equipador || 'alvaro') === filtros.equipador) &&
      (!filtros.colorPresa || (card.colorPresa || '') === filtros.colorPresa)
    )).sort(compararPorDiaYNumero)
  }, [cards, filtros])

  // El recién creado puede no estar aún en `cards` (el refresh tarda un poco) — se usa su propia
  // copia en memoria mientras tanto, nunca se espera a un refetch para poder abrirlo en Editar.
  const editando = seleccionadoId
    ? cards.find(c => c.postId === seleccionadoId) || (recienCreado?.postId === seleccionadoId ? recienCreado : null)
    : null

  const handleSaved = (bloke) => {
    if (!bloke.postId) return
    setRecienCreado(bloke)
    if (refresh) refresh()
  }

  const abrirEnEditar = () => {
    if (!recienCreado) return
    setSeleccionadoId(recienCreado.postId)
    setTab('editar')
  }

  // 6/12: "Borrar" se mueve aquí desde StatsPage.jsx — mismo endpoint/flujo que ya había
  // (blokes/v1/delete). Hasta ahora era un retiro puro (pasaba a borrador, conservaba todo). A
  // partir de ahora (espacio en servidor) también borra sus VÍDEOS y deja solo la portada en
  // pequeño — salvo que el bloke esté en el Hall of Fame, que no se toca (lo decide el backend;
  // aquí solo se avisa si el bloke tiene algún vídeo, para no asustar con un aviso que no aplica).
  const handleDeleteClick = (card) => setDeleteConfirm({
    postId: card.postId,
    title: card.title,
    tieneVideo: Array.isArray(card.images) && card.images.some(img => img.isVideo),
  })
  const handleDeleteCancel = () => setDeleteConfirm(null)
  const handleDeleteConfirm = async () => {
    if (!deleteConfirm) return
    setIsDeleting(true)
    try {
      await deleteBloke(deleteConfirm.postId)
      setDeleteConfirm(null)
      setSeleccionadoId(null)
      if (refresh) refresh()
    } catch (err) {
      alert('Error al retirar el bloke: ' + err.message)
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="bloke-manager">
      <nav className="bloke-manager__tabs">
        <button type="button" className={`bloke-manager__tab${tab === 'crear' ? ' bloke-manager__tab--activo' : ''}`} onClick={() => setTab('crear')}>
          Crear
        </button>
        <button type="button" className={`bloke-manager__tab${tab === 'editar' ? ' bloke-manager__tab--activo' : ''}`} onClick={() => setTab('editar')}>
          Editar
        </button>
      </nav>

      {tab === 'crear' && (
        <>
          <BlokeEditor initial={null} onSaved={handleSaved} />
          {recienCreado && (
            <div className="bloke-manager__recien-creado">
              <p>
                ¡Bloke "{recienCreado.title}" creado!{' '}
                <button type="button" className="bloke-manager__abrir-editar" onClick={abrirEnEditar}>
                  Abrir en Editar →
                </button>
              </p>
            </div>
          )}
        </>
      )}

      {tab === 'editar' && (
        <div className="bloke-manager__editar">
          <div className="bloke-manager__picker">
            <h2>Elige un bloke</h2>
            <div className="bloke-manager__filtros">
              <label>
                Categoría
                <select value={filtros.category} onChange={(e) => handleFilterChange('category', e.target.value)}>
                  <option value="">Todas</option>
                  <option value="FUERZA">Fuerza</option>
                  <option value="TECNICA">Técnica</option>
                  <option value="DINAMICO">Dinámico</option>
                </select>
              </label>
              <label>
                Sala
                <select value={filtros.sala} onChange={(e) => handleFilterChange('sala', e.target.value)}>
                  <option value="">Todas</option>
                  <option value="entrada">Entrada</option>
                  <option value="sala_grande">Sala Grande</option>
                  <option value="cueva">Cueva</option>
                </select>
              </label>
              <label>
                Color
                <select value={filtros.color} onChange={(e) => handleFilterChange('color', e.target.value)}>
                  <option value="">Todos</option>
                  <option value="green">Verde</option>
                  <option value="blue">Azul</option>
                  <option value="yellow">Amarillo</option>
                  <option value="red">Rojo</option>
                  <option value="black">Negro</option>
                  <option value="blanco">Trave</option>
                </select>
              </label>
              <label>
                Tipo
                <select value={filtros.tipo} onChange={(e) => handleFilterChange('tipo', e.target.value)}>
                  <option value="">Todos</option>
                  <option value="intro">INTRO</option>
                  <option value="trave">TRAVE</option>
                  <option value="bloke">BLOKE</option>
                </select>
              </label>
              <label>
                Grado
                <select value={filtros.grado} onChange={(e) => handleFilterChange('grado', e.target.value)}>
                  <option value="">Todos</option>
                  <option value="suave">Suave</option>
                  <option value="medio">Medio</option>
                  <option value="duro">Duro</option>
                </select>
              </label>
              <label>
                Equipador
                <select value={filtros.equipador} onChange={(e) => handleFilterChange('equipador', e.target.value)}>
                  <option value="">Todos</option>
                  <option value="alvaro">Alvaro</option>
                  <option value="sigurd">Sigurd</option>
                  <option value="sara">Sara</option>
                  <option value="lucia">Lucia</option>
                  <option value="ana">Ana</option>
                  <option value="javi">Javi</option>
                  <option value="ramiro">Ramiro</option>
                  <option value="edu">Edu</option>
                  <option value="invitado">Invitado</option>
                </select>
              </label>
              {Object.values(filtros).some(Boolean) && (
                <button type="button" className="bloke-manager__reset" onClick={() => setFiltros(FILTROS_VACIOS)}>
                  Quitar filtros
                </button>
              )}
            </div>

            {loading ? (
              <p className="bloke-manager__hint">Cargando…</p>
            ) : filtrados.length === 0 ? (
              <p className="bloke-manager__hint">Ningún bloke coincide con estos filtros.</p>
            ) : (
              <ul className="bloke-manager__lista">
                {filtrados.map(card => (
                  <li key={card.postId}>
                    <button
                      type="button"
                      className={`bloke-manager__item${seleccionadoId === card.postId ? ' bloke-manager__item--activo' : ''}`}
                      onClick={() => setSeleccionadoId(card.postId)}
                    >
                      <span className="bloke-manager__item-thumb">
                        {card.images?.[0] && (
                          card.images[0].isVideo ? (
                            <video src={`${card.images[0].url}#t=0.1`} muted preload="metadata" playsInline />
                          ) : (
                            <img src={card.images[0].url} alt="" />
                          )
                        )}
                      </span>
                      <span className={`event-card__color event-card__color--${card.color}`}></span>
                      <span className="bloke-manager__item-title">{card.title}</span>
                      <span className="bloke-manager__item-sala">{SALA_LABEL[card.sala || 'entrada'] || card.sala}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="bloke-manager__form">
            {editando ? (
              // 6/12 punto 2: en móvil/tablet vertical (≤999px, mismo corte que el resto de la
              // app) este envoltorio se convierte en un diálogo a pantalla completa con Guardar/
              // Deshacer/Borrar fijos abajo (ver BlokeManagerPage.css) — en escritorio es
              // transparente, sigue igual que antes (al lado del listado).
              <div className="bloke-manager__editor-dialog">
                <button
                  type="button"
                  className="bloke-manager__editor-close"
                  onClick={() => setSeleccionadoId(null)}
                  aria-label="Cerrar"
                >
                  ×
                </button>
                <BlokeEditor initial={editando} onSaved={handleSaved} onDelete={() => handleDeleteClick(editando)} />
              </div>
            ) : (
              <p className="bloke-manager__hint">Elige un bloke de la lista para editarlo.</p>
            )}
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div className="bloke-manager__modal-overlay" onClick={handleDeleteCancel}>
          <div className="bloke-manager__modal" onClick={(e) => e.stopPropagation()}>
            <h3>Confirmar retirada</h3>
            <p>¿Seguro que quieres retirar el bloke <strong>"{deleteConfirm.title}"</strong>?</p>
            {deleteConfirm.tieneVideo ? (
              <p className="bloke-manager__modal-warning">Desaparecerá de la colección pública. Se borrarán sus vídeos; se guarda una foto para el histórico.</p>
            ) : (
              <p className="bloke-manager__modal-warning">Desaparecerá de la colección pública, pero queda guardado (con sus fotos) para el histórico.</p>
            )}
            <div className="bloke-manager__modal-actions">
              <button type="button" className="bloke-manager__modal-cancel" onClick={handleDeleteCancel} disabled={isDeleting}>
                Cancelar
              </button>
              <button type="button" className="bloke-manager__modal-confirm" onClick={handleDeleteConfirm} disabled={isDeleting}>
                {isDeleting ? 'Retirando...' : 'Retirar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
