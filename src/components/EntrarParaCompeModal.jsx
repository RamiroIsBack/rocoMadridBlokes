import './FueraDeTiempoModal.css'

// 1/12 (Ramiro): sin sesión, tocar un bloque de la compe (o su ✓/★) abría el diálogo de
// apuntar/valorar como si se pudiera guardar algo — el backend lo habría rechazado (401) pero la
// app ni avisaba. Mismo tono visual que FueraDeTiempoModal (fdt-*): diálogo encima de todo, solo
// se cierra con la X o "Cerrar" — "Entrar" lleva al login del club (loginUrl YA trae
// redirect_to=/blokes/, calculado en server-index.php) donde también está el botón de Google.
export default function EntrarParaCompeModal({ texto, loginUrl, onCerrar }) {
  return (
    <div className="fdt-overlay">
      <div className="fdt-modal" role="dialog" aria-modal="true" aria-label="Entra con tu cuenta">
        <button type="button" className="fdt-close" onClick={onCerrar} aria-label="Cerrar">✕</button>
        <p className="fdt-texto">{texto}</p>
        <a className="fdt-btn" href={loginUrl} style={{ display: 'block', textDecoration: 'none', textAlign: 'center', boxSizing: 'border-box' }}>Entrar</a>
        <button type="button" className="fdt-btn" style={{ background: 'none', color: 'var(--color-text-primary)', border: '1.5px solid var(--color-border)', marginTop: 10 }} onClick={onCerrar}>Cerrar</button>
      </div>
    </div>
  )
}
