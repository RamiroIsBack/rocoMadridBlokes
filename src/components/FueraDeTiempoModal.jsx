import './FueraDeTiempoModal.css'

// 30/11 (Ramiro, tras probarlo): el aviso de "fuera de tiempo" como texto suelto en la página no
// se notaba — tiene que ser un diálogo encima de todo, que solo se cierre con la X o "Entendido"
// (tocar fuera no lo cierra, para que no se escape sin leerlo). Mismo componente en los 3 sitios
// donde se puede apuntar: Los Blokes (uno mismo y modo tablet), Compe → Apuntar y Recepción.
// `nombre` solo se pasa cuando lo apunta un profe/recepción por otra persona (el título enseña de
// quién es, el texto del aviso se deja igual que pidió Ramiro, en segunda persona).
export default function FueraDeTiempoModal({ numero, nombre, resultado, onCerrar }) {
  return (
    <div className="fdt-overlay">
      <div className="fdt-modal" role="dialog" aria-modal="true" aria-label="Fuera de tiempo">
        <button type="button" className="fdt-close" onClick={onCerrar} aria-label="Cerrar">✕</button>
        {(numero || nombre) && (
          <p className="fdt-titulo">Bloque {numero}{nombre ? ` · ${nombre}` : ''}</p>
        )}
        <p className="fdt-texto">
          ⏱ Fuera de tiempo, ya no cuenta para la compe. Se te guarda este resultado
          como {resultado === 'bonus' ? 'bonus' : 'top'} del bloque cuando acabe la compe para tus
          resultados y las ligas, no te preocupes 😉
        </p>
        <button type="button" className="fdt-btn" onClick={onCerrar}>Entendido</button>
      </div>
    </div>
  )
}
