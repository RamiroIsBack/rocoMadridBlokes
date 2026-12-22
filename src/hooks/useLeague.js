import { useState, useEffect, useCallback } from 'react'

const WP_URL = import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'

function getHeaders() {
  const nonce = window.blokesSiteData?.nonce || ''
  return nonce ? { 'X-WP-Nonce': nonce } : {}
}

export function useLeague() {
  const [myLeague, setMyLeague]       = useState(null)
  const [leaderboard, setLeaderboard] = useState([])
  const [unseen, setUnseen]           = useState([])
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState(null)

  const fetchAll = useCallback(async () => {
    if (!window.blokesSiteData?.isLoggedIn) { setLoading(false); return }

    try {
      const headers = getHeaders()
      const leagueRes = await fetch(`${WP_URL}/wp-json/blokes/v1/leagues/me`, { headers })

      if (!leagueRes.ok) {
        if (leagueRes.status !== 404) setError('Error cargando liga')
        setLoading(false)
        return
      }

      setMyLeague(await leagueRes.json())

      const [lbRes, evRes] = await Promise.all([
        fetch(`${WP_URL}/wp-json/blokes/v1/leagues/me/leaderboard`, { headers }),
        fetch(`${WP_URL}/wp-json/blokes/v1/leagues/me/events`,      { headers }),
      ])

      if (lbRes.ok) setLeaderboard((await lbRes.json()).members || [])
      if (evRes.ok) setUnseen((await evRes.json()).unseen || [])
    } catch (e) {
      setError('Error de conexión')
    }
    setLoading(false)
  }, [])

  // 22/12 (Ramiro, CPU de SiteGround por encima del límite de 1.000 s/h): antes sondeaba cada
  // 30s SIEMPRE, incluso con la pestaña en segundo plano. Ahora cada 5 min, y solo mientras la
  // pestaña está visible (en segundo plano se para del todo y se retoma al volver a mirarla).
  useEffect(() => {
    let interval = null
    const empezar = () => {
      fetchAll()
      interval = setInterval(fetchAll, 300000)
    }
    const parar = () => { if (interval) { clearInterval(interval); interval = null } }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') empezar()
      else parar()
    }
    if (document.visibilityState === 'visible') empezar()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      parar()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [fetchAll])

  const markSeen = useCallback(async () => {
    await fetch(`${WP_URL}/wp-json/blokes/v1/leagues/me/events/seen`, {
      method: 'POST',
      headers: { ...getHeaders(), 'Content-Type': 'application/json' },
    })
    setUnseen([])
  }, [])

  // 21/12 (Ramiro, reajuste único de ligas): aviso neutro aparte de promoted/demoted — nunca
  // dispara LeaguePromotionDialog, solo se oculta de la ficha una vez descartado.
  const dismissReorgAviso = useCallback(async () => {
    setMyLeague(cur => cur ? { ...cur, reorgAviso: null } : cur)
    await fetch(`${WP_URL}/wp-json/blokes/v1/leagues/me/reorg-seen`, {
      method: 'POST',
      headers: { ...getHeaders(), 'Content-Type': 'application/json' },
    })
  }, [])

  return { myLeague, leaderboard, unseen, loading, error, refetch: fetchAll, markSeen, dismissReorgAviso }
}

export function useLeaguesList() {
  const [leagues, setLeagues] = useState([])
  useEffect(() => {
    fetch(`${WP_URL}/wp-json/blokes/v1/leagues`)
      .then(r => r.ok ? r.json() : [])
      .then(setLeagues)
      .catch(() => {})
  }, [])
  return leagues
}

export function useComunidadLeagues() {
  const [leagues, setLeagues] = useState([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    fetch(`${WP_URL}/wp-json/blokes/v1/comunidad/leagues`, { headers: getHeaders() })
      .then(r => r.ok ? r.json() : [])
      .then(data => { setLeagues(Array.isArray(data) ? data : []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [])
  return { leagues, loading }
}
