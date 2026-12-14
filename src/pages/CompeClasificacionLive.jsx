import { useEffect, useRef, useState } from 'react'
import { colorPorNumeroBloque } from '../utils/compeColorScale'
import mapaEquipacion from '../assets/mapa-equipacion.jpg'
import './CompeClasificacionLive.css'

// Clasificación en directo de la tele (20/11 06:30, punto 2) — puerto a producción del
// prototipo media_para_code/prototipo_clasificacion_tele.html, con datos reales en vez de
// inventados. Animación y disposición (rotativo tipo panel de estación / 3 columnas) hechas
// con DOM directo vía refs, igual que el prototipo — un componente React "de verdad" que
// recalculase posiciones en cada render sería mucho más frágil para esta coreografía concreta
// (cola de eventos, una fila moviéndose a su puesto nuevo mientras las demás se recolocan).
// React aquí solo monta el esqueleto y decide CUÁNDO hay un evento nuevo que animar; el cómo
// lo hace el mismo código imperativo del prototipo, adaptado.
//
// 22/11 14:00/14:05 (Ramiro — "se sale por abajo con muchos"): antes se repartía SIEMPRE un
// número fijo de filas (11 en rotativa, 13 en columnas) dividiendo la altura real de la caja
// entre ese número — con pocas pantallas (la tele de verdad del Roco, 960×540 según las fotos
// tele_cortada_*.jpg) esas 11/13 filas no cabían sin encoger la letra por debajo de lo legible,
// y con MÁS gente de la que cabía no había ningún mecanismo para verla, solo se cortaba por
// abajo. Ahora: nunca un número fijo — se calculan cuántas filas caben de verdad con una altura
// mínima legible por fila, los 3 primeros quedan fijos arriba (podio) y el resto se reparte en
// páginas (4-13, 14-23…) que van rotando solas, como un panel de estación de tren.
const PAGE_MS = 8000
const MIN_ROW_PX_ROT = 30 // alto mínimo de fila legible en la vista rotativa (1 lista grande)
const MIN_ROW_PX_TRI = 24 // igual, pero en columnas (letra más pequeña, 3 listas a la vez)
// 29/11 20:5x (Ramiro): "Últimos tops" pasa a ser fijo (solo los 3 más recientes, ~1/4 de la
// columna); debajo, "⭐ Bloques más valorados" se reparte el resto y sí es dinámico (nunca un
// número fijo, "los que quepan bien grandes" — mismo principio que el resto de esta pantalla).
const MIN_VAL_PX = 34
// 1/12 (Ramiro): "otra slide con el mapa y debajo los bloques con sus tops, que dure igual que
// las otras secciones" — se añade como una pestaña más de la rotativa (id especial, nunca choca
// con un id de categoría real del backend), con 1 sola "página" de PAGE_MS — exactamente lo que
// dura cualquier otra página de categoría. En la vista de columnas no aparece (no tiene sentido
// una 4ª columna ahí); se filtra igual que ya se filtraba el id='' de categoría vieja.
const MAPA_TAB_ID = '__mapa__'

// Proporción real de mapa-equipacion.jpg — la misma que usa MapaCompeHeader en la cabecera.
const MAPA_RATIO = 1600 / 570
// A partir del tamaño REAL del hueco (box.clientWidth/clientHeight, nunca una unidad vh/vw
// inventada): hasta un 55% del alto para el mapa, y de ahí el ancho que le toque por la
// proporción real — nunca al revés. 1/12 (Ramiro, prueba en vivo a 1568×726): antes el marco
// fijaba ancho:100% Y alto:55% a la vez con aspect-ratio en CSS — con los dos ejes ya
// "definidos" el navegador deja de poder respetar la proporción de verdad, la imagen queda
// letterboxed más estrecha que el marco, y las burbujas (en % DEL MARCO) caen fuera de la foto.
// Igual que ya hace el resto de este fichero para encajar sin cortar (filasPorPaginaDesde/
// rowHDesde), aquí se calculan los px exactos en JS y se ponen como estilo en línea — el marco
// y la foto visible son entonces EXACTAMENTE la misma caja, en cualquier resolución.
function medidasMarcoMapa(boxWidth, boxHeight) {
  let h = Math.max(1, Math.floor((boxHeight || 0) * 0.55))
  let w = Math.round(h * MAPA_RATIO)
  if (boxWidth && w > boxWidth) { w = Math.floor(boxWidth); h = Math.round(w / MAPA_RATIO) }
  return { w, h }
}

// Construye el mapa + fichas de tops/bonus para la pestaña especial de arriba — mismos datos
// (xPct/yPct/color/tops/bonus) que ya consume MapaCompeHeader en la cabecera de la app.
function construirMapaSlide(bloques, totalBloques, boxWidth, boxHeight) {
  const { w: marcoW, h: marcoH } = medidasMarcoMapa(boxWidth, boxHeight)
  const wrap = document.createElement('div')
  wrap.className = 'cl-mapa'
  const frame = document.createElement('div')
  frame.className = 'cl-mapa-frame'
  frame.style.width = marcoW + 'px'
  frame.style.height = marcoH + 'px'
  const img = document.createElement('img')
  img.src = mapaEquipacion
  img.alt = 'Mapa del rocódromo'
  img.className = 'cl-mapa-img'
  frame.appendChild(img)
  const colocados = (bloques || []).filter(b => b.xPct != null && b.yPct != null)
  colocados.forEach(b => {
    const col = colorPorNumeroBloque(b.numero, totalBloques)
    const bub = document.createElement('div')
    bub.className = 'cl-mapa-bloque'
    bub.style.left = b.xPct + '%'
    bub.style.top = b.yPct + '%'
    bub.style.background = col.bg
    bub.style.color = col.text
    bub.textContent = b.numero
    frame.appendChild(bub)
  })
  wrap.appendChild(frame)

  const fichas = document.createElement('div')
  fichas.className = 'cl-mapa-fichas'
  const ordenados = [...(bloques || [])].sort((a, b) => (+a.numero || 0) - (+b.numero || 0))
  ordenados.forEach(b => {
    const col = colorPorNumeroBloque(b.numero, totalBloques)
    const ficha = document.createElement('div')
    ficha.className = 'cl-mapa-ficha'
    ficha.innerHTML = `<span class="cl-mapa-ficha__num" style="background:${col.bg};color:${col.text}">${b.numero}</span><span class="cl-mapa-ficha__dato"><small>Tops</small>${b.tops || 0}</span><span class="cl-mapa-ficha__dato"><small>Bonus</small>${b.bonus || 0}</span>`
    fichas.appendChild(ficha)
  })
  wrap.appendChild(fichas)
  return wrap
}

// "?vista=rotativo|columnas" en la URL de la tele (20/11 06:30) — para comparar las dos en la
// tele real sin tocar código, igual que ya existe "?escala=" en esta misma página.
function vistaInicialDesdeUrl() {
  const v = new URLSearchParams(window.location.search).get('vista')
  return v === 'columnas' ? '3' : 'rot'
}
function debugActivo() {
  return new URLSearchParams(window.location.search).get('debug') === '1'
}

// Cuántas filas de página caben (sin contar el podio) y qué alto le queda a cada una, a partir
// de la altura REAL de la caja — nunca un número inventado, y nunca por debajo de minRowPx.
function filasPorPaginaDesde(boxHeight, minRowPx) {
  if (!boxHeight) return 8 // antes de que el layout asiente (primer pintado) — se corrige solo
  return Math.max(1, Math.floor(boxHeight / minRowPx) - 3)
}
function rowHDesde(boxHeight, filasPorPagina) {
  return boxHeight > 0 ? boxHeight / (filasPorPagina + 3) : 40
}
function totalPaginasDe(orden, filasPorPagina) {
  return Math.max(1, Math.ceil(Math.max(0, orden.length - 3) / filasPorPagina))
}
// Lo que se ve EN PANTALLA ahora mismo para una categoría: el podio (3 primeros, fijos) +
// la página actual de el resto.
function filasVisibles(orden, filasPorPagina, pagina) {
  const ini = 3 + (pagina - 1) * filasPorPagina
  return orden.slice(0, 3).concat(orden.slice(ini, ini + filasPorPagina))
}
// 23/11 06:50: el puesto ya viene del backend en cada fila (`p.puesto`) — con empates que
// comparten puesto, la posición en el array (i) ya no es lo mismo que el puesto real.

// 5/12 (Ramiro): "Resultados <compe>" en el carrusel de la tele — este mismo componente, pero
// para una compe ya cerrada, dentro del bloque de anuncios. `onVueltaCompleta` (opcional, nunca
// se pasa en directo — nada cambia ahí) avisa cuando se ha dado una vuelta completa a todas las
// categorías + el Mapa, para que quien lo use pueda pasar al siguiente anuncio del carrusel.
export default function CompeClasificacionLive({ clasif, totalBloques, bloques, onVueltaCompleta, modoFinal }) {
  const stageRef = useRef(null)
  const listRef = useRef(null)
  const tabsRef = useRef(null)
  const catTitleRef = useRef(null)
  const catPagRef = useRef(null)
  const triRef = useRef(null)
  const valRef = useRef(null)

  const [view, setView] = useState(vistaInicialDesdeUrl())
  const viewRef = useRef(view)
  useEffect(() => { viewRef.current = view }, [view])

  const debugOn = useRef(debugActivo()).current
  const [debugInfo, setDebugInfo] = useState(null)
  const [valoradosCount, setValoradosCount] = useState(8)
  // 1/12: mientras se ve la pestaña especial del mapa, "Últimos tops"/"⭐ valorados" (columna
  // derecha) se ocultan para darle todo el ancho — puente simple entre el estado imperativo de
  // abajo (que decide cuándo toca esa pestaña) y React (que pinta esa columna).
  const [mapaActivo, setMapaActivo] = useState(false)

  // Estado imperativo de la animación — no re-renderiza React, solo pinta el DOM directamente.
  const st = useRef({
    cats: [], // [{id, nombre}] — de clasif.categorias (masculina/femenina/infantil) + la pestaña de mapa
    bloques: [], // último valor del prop `bloques`, para pintar la pestaña de mapa
    orden: {}, // catId -> array [{clave, nombreMostrar, tops}] en el orden MOSTRADO ahora mismo
    pagina: {}, // catId -> página actual (1-indexada) de la zona NO podio
    totalPaginasRot: {}, // catId -> nº de páginas, calculado la última vez que se mostró en rotativa
    totalPaginasTri: {}, // catId -> nº de páginas, calculado la última vez que se mostró en columnas
    catIdx: 0,
    rotTimer: null,
    triTimer: null,
    busy: false,
    queue: [],
    vistoIds: null, // null hasta el primer dato — así nunca se anima el histórico al cargar
  }).current

  const $ = ref => ref.current
  const minRowPxActual = () => (viewRef.current === 'rot' ? MIN_ROW_PX_ROT : MIN_ROW_PX_TRI)

  function actualizarDebug(filasPorPagina, rowH) {
    if (!debugOn) return
    setDebugInfo({
      w: window.innerWidth, h: window.innerHeight,
      dpr: window.devicePixelRatio || 1,
      escala: parseFloat(new URLSearchParams(window.location.search).get('escala')) || 1,
      vista: viewRef.current === 'rot' ? 'rotativa' : 'columnas',
      filasPorPagina, rowH: Math.round(rowH),
    })
  }

  function drawTabs(paused) {
    const tabs = $(tabsRef)
    if (!tabs) return
    tabs.innerHTML = st.cats.map((c, i) => {
      const dur = (st.totalPaginasRot[c.id] || 1) * PAGE_MS
      return `<div class="cl-tab${i === st.catIdx ? ' on' : ''}${paused ? ' paused' : ''}" style="--rot:${dur}ms">${c.nombre}<span class="cl-bar"></span></div>`
    }).join('')
  }
  // Rotativa: cada categoría se queda en pantalla lo que haga falta para pasar TODAS sus
  // páginas (≈8 s cada una) antes de saltar a la siguiente — nunca un tiempo fijo por categoría.
  function startRot() {
    clearTimeout(st.rotTimer)
    drawTabs(false)
    if (st.cats.length === 0) return
    st.rotTimer = setTimeout(() => {
      if (st.busy) { startRot(); return }
      const cat = st.cats[st.catIdx]
      const totalPag = cat ? (st.totalPaginasRot[cat.id] || 1) : 1
      const paginaActual = cat ? (st.pagina[cat.id] || 1) : 1
      if (cat && paginaActual < totalPag) {
        st.pagina[cat.id] = paginaActual + 1
        showCat(st.catIdx, false)
      } else {
        const sigIdx = st.cats.length > 1 ? (st.catIdx + 1) % st.cats.length : st.catIdx
        const sigCat = st.cats[sigIdx]
        if (sigCat) st.pagina[sigCat.id] = 1
        showCat(sigIdx, true)
        // 5/12: vuelta completa — de la última categoría (o del Mapa) de vuelta a la primera.
        if (sigIdx === 0 && onVueltaCompleta) onVueltaCompleta()
      }
      startRot()
    }, PAGE_MS)
  }
  function pauseRot() { clearTimeout(st.rotTimer); drawTabs(true) }
  // Columnas: cada columna pasa de página por su cuenta, a la vez (mismo intervalo, cada una
  // envuelve en su propio número de páginas) — nunca se cortan por abajo ni esperan a las otras.
  function startTriRot() {
    clearInterval(st.triTimer)
    st.triTimer = setInterval(() => {
      if (st.busy) return
      st.cats.filter(c => c.id !== '').forEach(c => {
        const total = st.totalPaginasTri[c.id] || 1
        const actual = st.pagina[c.id] || 1
        st.pagina[c.id] = actual < total ? actual + 1 : 1
      })
      renderTri()
    }, PAGE_MS)
  }
  function stopTriRot() { clearInterval(st.triTimer) }

  function label(p) {
    return p.nombreMostrar || 'Alguien'
  }
  // 14/12 (Ramiro): "misma puntuación → mismo puesto, marcado con =" — el backend ya manda
  // `empatado` resuelto (2+ en el mismo puesto); aquí solo se pinta el texto, nunca se decide
  // quién empata.
  function puestoTexto(puesto, empatado) {
    return `${puesto}${empatado ? '=' : ''}`
  }
  function makeRow(p, i, rowH, puestoLabel) {
    const el = document.createElement('div')
    el.className = 'cl-row' + (i < 3 ? ` r${i + 1}` : '')
    el.dataset.clave = p.clave
    el.style.top = (i * rowH) + 'px'
    el.style.height = rowH + 'px'
    el.style.setProperty('--i', i)
    // 30/11 (Ramiro): "⏱ te quedan X min" junto al nombre de quien tenga la ventana de 2 h
    // abierta — minutosRestantes llega del backend (null en cuanto se cierra, no se enseña nada).
    const ventanaHtml = (p.minutosRestantes != null) ? `<span class="cl-ventana">⏱ ${p.minutosRestantes}′</span>` : ''
    el.innerHTML = `<span class="cl-pos">${puestoLabel}</span><span class="cl-nm">${label(p)}</span>${ventanaHtml}<span class="cl-tp">${p.puntos}</span>`
    return el
  }
  // Pinta una categoría entera (podio + la página que toque) en su caja — se usa tanto para la
  // lista grande de rotativa como para cada columna de la vista de columnas.
  function renderCategoria(box, pagEl, orden, pagina, flip) {
    const boxHeight = box?.clientHeight || 0
    const minRowPx = minRowPxActual()
    const filasPorPagina = filasPorPaginaDesde(boxHeight, minRowPx)
    const rowH = rowHDesde(boxHeight, filasPorPagina)
    const totalPaginas = totalPaginasDe(orden, filasPorPagina)
    const paginaFinal = Math.min(Math.max(1, pagina), totalPaginas)
    const filas = filasVisibles(orden, filasPorPagina, paginaFinal)
    if (box) {
      box.innerHTML = ''
      filas.forEach((p, i) => box.appendChild(makeRow(p, i, rowH, puestoTexto(p.puesto, p.empatado))))
      if (flip) { box.classList.remove('flip'); void box.offsetWidth; box.classList.add('flip') }
    }
    if (pagEl) pagEl.textContent = totalPaginas > 1 ? `pág. ${paginaFinal}/${totalPaginas}` : ''
    actualizarDebug(filasPorPagina, rowH)
    return { filasPorPagina, rowH, totalPaginas, pagina: paginaFinal }
  }
  function showCat(i, flip) {
    st.catIdx = i
    const cat = st.cats[i]
    if (!cat) return
    const esMapa = cat.id === MAPA_TAB_ID
    setMapaActivo(esMapa)
    if (esMapa) {
      if ($(catTitleRef)) $(catTitleRef).textContent = 'Mapa del rocódromo'
      if ($(catPagRef)) $(catPagRef).textContent = ''
      const box = $(listRef)
      if (box) {
        box.innerHTML = ''
        box.appendChild(construirMapaSlide(st.bloques, totalBloques, box.clientWidth, box.clientHeight))
        if (flip) { box.classList.remove('flip'); void box.offsetWidth; box.classList.add('flip') }
      }
      st.pagina[cat.id] = 1
      st.totalPaginasRot[cat.id] = 1 // 1 sola "página", igual que dura cualquier otra página de categoría (PAGE_MS)
      drawTabs(false)
      return
    }
    if ($(catTitleRef)) $(catTitleRef).textContent = 'Clasificación ' + cat.nombre.toLowerCase()
    const r = renderCategoria($(listRef), $(catPagRef), st.orden[cat.id] || [], st.pagina[cat.id] || 1, flip)
    st.pagina[cat.id] = r.pagina
    st.totalPaginasRot[cat.id] = r.totalPaginas
    drawTabs(false)
  }
  // 22/11: el backend ya no manda nunca "Sin categoría" (nadie puede quedar sin categoría en
  // la compe) — este filtro es solo defensivo, por si algún dato viejo la trajera de antes. La
  // pestaña de mapa (1/12) tampoco entra aquí — no tiene sentido una 4ª columna para ella.
  function renderTri() {
    const tri = $(triRef)
    if (!tri) return
    const cats = st.cats.filter(c => c.id !== '' && c.id !== MAPA_TAB_ID)
    tri.innerHTML = cats.map(c => `<div><div class="cl-h2"><span>${c.nombre}</span><span class="cl-pag"></span><span>pts</span></div><div class="cl-list" data-cat="${c.id}"></div></div>`).join('')
    cats.forEach(c => {
      const box = tri.querySelector(`.cl-list[data-cat="${c.id}"]`)
      const pagEl = box?.previousElementSibling?.querySelector('.cl-pag')
      const r = renderCategoria(box, pagEl, st.orden[c.id] || [], st.pagina[c.id] || 1, false)
      st.pagina[c.id] = r.pagina
      st.totalPaginasTri[c.id] = r.totalPaginas
    })
  }

  const wait = ms => new Promise(r => setTimeout(r, ms))

  // Una actualización animada: ev = { catId, clave, nombreMostrar, numero, tops, ordenCompletoNuevo }
  // "clave" (20/11, causa real del punto 3 de la prueba de cowork del 09:45: número de puesto
  // duplicado durante la animación): identifica la fila de forma estable (tipo:id), nunca por el
  // texto nombreMostrar — dos participantes distintos pueden mostrar el mismo texto (p. ej. dos
  // "Carlos G." sin alias, o los participantes de prueba antes de este arreglo) y con la clave
  // vieja (nombreMostrar) el querySelector encontraba la fila equivocada.
  // 22/11 14:00: "ordenCompletoNuevo" es el ranking COMPLETO (no solo lo visible) — hace falta
  // para saber en qué página cae de verdad la persona, y saltar ahí antes de animar.
  async function animate(ev) {
    st.busy = true
    const ci = st.cats.findIndex(c => c.id === ev.catId)
    const ordenCompletoNuevo = ev.ordenCompletoNuevo
    const afterFull = ordenCompletoNuevo.findIndex(x => x.clave === ev.clave)

    if (viewRef.current === 'rot') {
      pauseRot()
      if (ci >= 0 && ci !== st.catIdx) { showCat(ci, true); await wait(900); pauseRot() }
    }
    let box = viewRef.current === 'rot' ? $(listRef) : $(triRef)?.querySelector(`.cl-list[data-cat="${ev.catId}"]`)
    if (!box) { st.orden[ev.catId] = ordenCompletoNuevo; st.busy = false; return next() }

    const minRowPx = minRowPxActual()
    const filasPorPagina = filasPorPaginaDesde(box.clientHeight || 0, minRowPx)
    const totalPaginas = totalPaginasDe(ordenCompletoNuevo, filasPorPagina)
    // A qué página salta: la del podio no cuenta (siempre visible); si no, la que le toque por
    // su puesto nuevo — "si sube de página (del 15º al 9º), se ve entrar en la página destino".
    const paginaDestino = afterFull < 3 ? (st.pagina[ev.catId] || 1) : Math.min(totalPaginas, Math.floor((afterFull - 3) / filasPorPagina) + 1)

    if ((st.pagina[ev.catId] || 1) !== paginaDestino) {
      st.pagina[ev.catId] = paginaDestino
      if (viewRef.current === 'rot') showCat(st.catIdx, false)
      else renderTri()
      box = viewRef.current === 'rot' ? $(listRef) : $(triRef)?.querySelector(`.cl-list[data-cat="${ev.catId}"]`)
      if (!box) { st.orden[ev.catId] = ordenCompletoNuevo; st.busy = false; return next() }
    }

    const rowH = rowHDesde(box.clientHeight || 0, filasPorPagina)
    const ordenAntesCompleto = st.orden[ev.catId] || []
    const visibleAntes = filasVisibles(ordenAntesCompleto, filasPorPagina, paginaDestino)
    const visibleDespues = filasVisibles(ordenCompletoNuevo, filasPorPagina, paginaDestino)
    const max = visibleDespues.length

    const filaNueva = ordenCompletoNuevo[afterFull]
    const puestoNuevo = filaNueva?.puesto ?? (afterFull + 1)
    const puestoNuevoTexto = puestoTexto(puestoNuevo, filaNueva?.empatado)
    const puntosAntes = ev.puntosTotal - ev.puntosGanados

    let before = visibleAntes.findIndex(x => x.clave === ev.clave)
    let row = before >= 0 ? box.querySelector(`.cl-row[data-clave="${CSS.escape(ev.clave)}"]`) : null
    if (!row) {
      // No estaba en la página destino (era nuevo, o venía de otra página) — entra con fundido,
      // nunca se intenta animar el salto de página en sí, solo la fila entrando aquí.
      row = makeRow({ clave: ev.clave, nombreMostrar: ev.nombreMostrar, puntos: puntosAntes }, max, rowH, puestoNuevoTexto)
      row.style.opacity = '0'
      box.appendChild(row)
      void row.offsetWidth
      row.style.opacity = '1'
      before = max
    }
    row.classList.add('moving')

    const hl = document.createElement('div')
    hl.className = 'cl-hl'
    const h = rowH + 8, w = box.clientWidth + 8, per = 2 * (w + h)
    hl.style.cssText = `top:${before * rowH - 4}px;height:${h}px;--per:${per}`
    hl.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" rx="4"></rect></svg><span class="cl-tag">+${ev.puntosGanados} pts${ev.numero ? ` · bloque ${ev.numero}` : ''}</span>`
    box.appendChild(hl)
    void hl.offsetWidth
    hl.classList.add('draw')
    await wait(750)
    hl.classList.add('tagon')

    row.querySelector('.cl-tp').textContent = ev.puntosTotal
    row.classList.add('bump')
    await wait(450)

    const after = visibleDespues.findIndex(x => x.clave === ev.clave)
    const shown = after >= 0 && after < max ? after : max
    visibleDespues.forEach((x, i) => {
      if (i >= max && x.clave !== ev.clave) return
      let el = box.querySelector(`.cl-row[data-clave="${CSS.escape(x.clave)}"]`)
      if (!el) return
      const esMovida = x.clave === ev.clave
      const slot = esMovida ? shown : i
      el.style.top = (slot * rowH) + 'px'
      el.className = 'cl-row' + (slot < 3 ? ` r${slot + 1}` : '') + (esMovida ? ' moving' : '')
      const posEl = el.querySelector('.cl-pos')
      if (posEl) posEl.textContent = esMovida ? puestoNuevoTexto : puestoTexto(x.puesto, x.empatado)
      if (i >= max && !esMovida) el.style.opacity = '0'
    })
    hl.style.top = (shown * rowH - 4) + 'px'
    await wait(1100 + 1400)
    hl.style.opacity = '0'
    row.classList.remove('moving', 'bump')
    await wait(400)
    hl.remove()
    st.orden[ev.catId] = ordenCompletoNuevo
    renderCategoria(
      box,
      viewRef.current === 'rot' ? $(catPagRef) : box.previousElementSibling?.querySelector('.cl-pag'),
      ordenCompletoNuevo, paginaDestino, false
    )
    st.busy = false
    next()
  }
  function next() {
    if (st.queue.length) animate(st.queue.shift())
    else if (viewRef.current === 'rot') startRot()
  }
  function enqueue(ev) { st.queue.push(ev); if (!st.busy) animate(st.queue.shift()) }

  // 1/12: se sincroniza aparte (antes del efecto de abajo, mismo commit) para que la pestaña de
  // mapa que ese efecto añade a st.cats ya tenga los bloques puestos al pintarla.
  useEffect(() => { st.bloques = bloques || [] }, [bloques]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- aplicar datos nuevos del sondeo ----
  useEffect(() => {
    if (!clasif) return
    const cats = (clasif.categorias || []).map(c => ({ id: c.id, nombre: c.nombre }))
    // 1/12 (Ramiro): "otra slide con el mapa y debajo los bloques con sus tops" — una pestaña
    // más en la misma rotativa, solo si hay bloques ya colocados en el mapa.
    if ((st.bloques || []).some(b => b.xPct != null && b.yPct != null)) {
      cats.push({ id: MAPA_TAB_ID, nombre: 'Mapa' })
    }
    const catsCambiaron = cats.length !== st.cats.length || cats.some((c, i) => c.id !== st.cats[i]?.id)
    st.cats = cats

    const esPrimeraVez = st.vistoIds === null
    if (esPrimeraVez) st.vistoIds = new Set()

    // Nuevos tops: por id estable del resultado (ultimosValidados ya viene más reciente primero).
    const nuevos = (clasif.ultimosValidados || []).filter(u => !st.vistoIds.has(u.id))
    nuevos.forEach(u => st.vistoIds.add(u.id))
    // Límite de memoria del set — una tele encendida todo el día no necesita acumular para siempre.
    if (st.vistoIds.size > 500) {
      const ultimosIds = new Set((clasif.ultimosValidados || []).map(u => u.id))
      st.vistoIds = ultimosIds
    }

    if (esPrimeraVez || catsCambiaron) {
      // Primera carga, o la compe cambió de categorías disponibles: pinta directo, sin animar.
      (clasif.categorias || []).forEach(c => { st.orden[c.id] = (c.clasificacion || []).slice(); if (!st.pagina[c.id]) st.pagina[c.id] = 1 })
      if (!tabsRef.current) return
      drawTabs(false)
      if (viewRef.current === '3') { renderTri(); startTriRot() }
      else { st.catIdx = 0; showCat(0, false); startRot() }
      return
    }

    // Ya había datos: lo que no sea un top nuevo se sincroniza en silencio (sin animación) —
    // cubre ediciones/correcciones manuales que no son "alguien acaba de hacer top".
    const catIdsConEvento = new Set(nuevos.map(u => u.categoria || ''))
    ;(clasif.categorias || []).forEach(c => {
      if (catIdsConEvento.has(c.id)) return
      st.orden[c.id] = (c.clasificacion || []).slice()
      if (viewRef.current === 'rot' && st.cats[st.catIdx]?.id === c.id && !st.busy) {
        showCat(st.catIdx, false)
      } else if (viewRef.current === '3') {
        const box = $(triRef)?.querySelector(`.cl-list[data-cat="${c.id}"]`)
        if (box) {
          const pagEl = box.previousElementSibling?.querySelector('.cl-pag')
          renderCategoria(box, pagEl, st.orden[c.id], st.pagina[c.id] || 1, false)
        }
      }
    })

    // En orden cronológico (más antiguo primero) para que la cola anime en el orden real.
    nuevos.slice().reverse().forEach(u => {
      const catId = u.categoria || ''
      const nueva = (clasif.categorias || []).find(c => c.id === catId)
      if (!nueva) return
      enqueue({
        catId, clave: u.clave, nombreMostrar: u.nombreMostrar, numero: u.numero,
        // 23/11 06:50: puntosGanados es de ESTE resultado concreto (top o bonus, el que sea);
        // puntosTotal es la suma acumulada de la persona, que es lo que se pinta en la fila.
        puntosGanados: u.puntos ?? 0,
        puntosTotal: nueva.clasificacion.find(x => x.clave === u.clave)?.puntos ?? (u.puntos ?? 0),
        ordenCompletoNuevo: nueva.clasificacion.slice(),
      })
    })

    // "Últimos tops" — lista simple, React la pinta directo (no hace falta animación propia,
    // el prototipo solo la hacía entrar con fade, lo cubre la propia animación CSS de .cl-ult li).
  }, [clasif]) // eslint-disable-line react-hooks/exhaustive-deps

  function cambiarVista(v) {
    setView(v)
    viewRef.current = v
    if (st.busy) return
    if (v === '3') { pauseRot(); renderTri(); startTriRot() } else { stopTriRot(); showCat(st.catIdx, true); startRot() }
  }

  // 22/11 14:00/14:05: cuántas filas caben depende de la pantalla REAL (960×540 en la tele de
  // verdad del Roco, no solo el monitor donde se prueba) — se recalcula si cambia el tamaño de
  // la ventana, no solo al cargar.
  useEffect(() => {
    function onResize() {
      if (st.busy) return
      if (viewRef.current === 'rot') showCat(st.catIdx, false)
      else renderTri()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { clearTimeout(st.rotTimer); clearInterval(st.triTimer) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // "⭐ Bloques más valorados": mismo principio que la clasificación — cuántos caben con la
  // altura real, nunca un número fijo, para que tampoco se corte por abajo (22/11 14:00).
  useEffect(() => {
    const el = valRef.current
    if (!el) return
    const medir = () => {
      const h = el.clientHeight || 0
      setValoradosCount(h > 0 ? Math.max(1, Math.floor(h / MIN_VAL_PX)) : 8)
    }
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Solo los 3 más recientes (antes eran "los que quepan" — ahora el hueco de "Últimos tops" es
  // fijo, ~1/4 de la columna, y el resto es para "Bloques más valorados").
  const ultimos = (clasif?.ultimosValidados || []).slice(0, 3)
  // 5/12 (Ramiro): "solo los que tienen ≥1 estrella" — bloquesValorados trae TODOS los bloques
  // de la compe (para poder ordenarlos), el filtro de verdad va aquí, antes de recortar cuántos
  // caben.
  const valorados = (clasif?.bloquesValorados || []).filter(b => (b.estrellas || 0) >= 1).slice(0, valoradosCount)
  // 5/12 (Ramiro, tele con la compe ya cerrada): dentro del bloque «Resultados <compe>» ya no
  // entran tops nuevos — "Últimos tops" no tiene sentido ahí, se sustituye por un cierre fijo:
  // los 3 bloques con más tops de toda la compe (mismo dato que ya trae `bloques`, el de la
  // pestaña Mapa — no hace falta pedir nada nuevo al backend).
  const masTops = modoFinal
    ? [...(bloques || [])].filter(b => (b.tops || 0) > 0).sort((a, b) => (b.tops || 0) - (a.tops || 0)).slice(0, 3)
    : []

  return (
    <div className={`cl-stage${view === '3' ? ' v3' : ''}`} ref={stageRef}>
      <div className="cl-tabs" ref={tabsRef}></div>
      <div className="cl-body">
        <section className="cl-col-c">
          <div className="cl-h2"><span ref={catTitleRef}>Clasificación</span><span className="cl-pag" ref={catPagRef}></span>{!mapaActivo && <span>pts</span>}</div>
          <div className="cl-list" ref={listRef}></div>
        </section>
        <section className={`cl-col-u${mapaActivo ? ' cl-col-u--oculta' : ''}`}>
          <div className="cl-ult-wrap">
            <div className="cl-h2"><span>{modoFinal ? '🏅 Bloques con más tops' : 'Últimos tops'}</span></div>
            {modoFinal ? (
              <ul className="cl-ult">
                {masTops.map((b, i) => (
                  <li key={i}>
                    <span className="cl-dot" style={{ background: colorPorNumeroBloque(b.numero, totalBloques).bg }} />
                    <span><strong>Bloque {b.numero}</strong> · {b.tops} top{b.tops === 1 ? '' : 's'}{b.sala ? ` · ${b.sala}` : ''}</span>
                  </li>
                ))}
                {masTops.length === 0 && <li style={{ color: '#6b7280', border: 'none' }}>Nadie hizo top en esta compe.</li>}
              </ul>
            ) : (
              <ul className="cl-ult">
                {ultimos.map((u, i) => (
                  <li key={u.id ?? i}>
                    <span className="cl-dot" style={{ background: colorPorNumeroBloque(u.numero, totalBloques).bg }} />
                    <span><strong>{u.nombreMostrar}</strong> · +{u.puntos} pts · bloque {u.numero} · {u.hace}</span>
                  </li>
                ))}
                {ultimos.length === 0 && <li style={{ color: '#6b7280', border: 'none' }}>Nada apuntado todavía.</li>}
              </ul>
            )}
          </div>
          <div className="cl-val-wrap">
            <div className="cl-h2"><span>⭐ Bloques más valorados</span></div>
            <ul className="cl-val" ref={valRef}>
              {valorados.map((b, i) => (
                <li key={i}>
                  <span className="cl-val-num" style={{ background: colorPorNumeroBloque(b.numero, totalBloques).bg, color: colorPorNumeroBloque(b.numero, totalBloques).text }}>{b.numero}</span>
                  <span className="cl-val-sala">{b.sala || ''}</span>
                  <span className="cl-val-estr">⭐ {b.estrellas}</span>
                </li>
              ))}
              {valorados.length === 0 && <li className="cl-val-vacio">Todavía nadie ha valorado ningún bloque.</li>}
            </ul>
          </div>
        </section>
      </div>
      <div className="cl-tri" ref={triRef}></div>
      <button type="button" className="cl-vista-btn" onClick={() => cambiarVista(view === 'rot' ? '3' : 'rot')} title="Cambiar diseño (rotativo / 3 columnas) — también ?vista=rotativo|columnas en la URL">
        {view === 'rot' ? '⊞' : '⟳'}
      </button>
      {/* ?debug=1 (22/11 14:05, Ramiro): para leer en la tele de verdad qué está midiendo —
          tamaño real de ventana, devicePixelRatio, ?escala= y cuántas filas caben. */}
      {debugOn && debugInfo && (
        <div className="cl-debug">
          {debugInfo.w}×{debugInfo.h}px · dpr {debugInfo.dpr} · escala {debugInfo.escala} · {debugInfo.vista} ·
          {' '}{debugInfo.filasPorPagina} filas/pág. · fila {debugInfo.rowH}px
        </div>
      )}
    </div>
  )
}
