// 06/12 (Ramiro): una tanda de blokes publicada de golpe (una compe, una equipación semanal)
// cae casi en el mismo timestamp — ordenar solo por fecha deja el orden que devuelva la API
// (ID descendente: 18, 17, 16...1) en vez de 1, 2, 3...18. Se agrupa por DÍA (más reciente
// primero) y, dentro del mismo día, por el número que lleve el título (ascendente).
export function diaDe(timestamp) {
  const d = new Date(timestamp)
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()
}

export function numeroDeTitulo(title) {
  const m = String(title || '').match(/\d+/)
  return m ? parseInt(m[0], 10) : Number.MAX_SAFE_INTEGER
}

export function compararPorDiaYNumero(a, b) {
  const diff = diaDe(b.timestamp) - diaDe(a.timestamp)
  return diff !== 0 ? diff : numeroDeTitulo(a.title) - numeroDeTitulo(b.title)
}
