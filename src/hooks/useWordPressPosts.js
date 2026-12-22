import {
    useState,
    useEffect,
    useCallback
} from 'react'

// WordPress REST API configuration
const WORDPRESS_URL =
    import.meta.env.VITE_WORDPRESS_URL || 'https://rocomadrid.com'

// WordPress Application Password credentials
const ENV_AUTH =
    import.meta.env.VITE_WORDPRESS_AUTH

// Get auth header for API calls - exported for use in other modules
export function getAuthHeader() {
    if (ENV_AUTH) {
        const [username, password] = ENV_AUTH.split(':')
        return `Basic ${btoa(`${username}:${password}`)}`
    }
    // Try to get from localStorage
    try {
        const saved = localStorage.getItem('wordpress_auth')
        if (saved) {
            const auth = JSON.parse(saved)
            return auth.encoded ? `Basic ${auth.encoded}` : null
        }
    } catch (e) {
        console.warn('Could not get auth from localStorage:', e)
    }
    return null
}

// Prefer the logged-in WordPress session nonce over Application Password
export function getAdminHeaders() {
    const nonce = window.blokesSiteData?.nonce || ''
    if (nonce) return { 'X-WP-Nonce': nonce }
    const auth = getAuthHeader()
    return auth ? { 'Authorization': auth } : {}
}

// Normalize legacy numeric category IDs to string names
const CATEGORY_ID_MAP = { 1: 'FUERZA', 2: 'TECNICA', 3: 'DINAMICO' }
function normalizeCategory(raw) {
    if (!raw) return 'FUERZA'
    const str = String(raw).trim()
    return CATEGORY_ID_MAP[str] || CATEGORY_ID_MAP[Number(str)] || str
}

// Normalize legacy equipador values
const EQUIPADOR_MAP = { sigur: 'sigurd' }
function normalizeEquipador(raw) {
    if (!raw) return 'alvaro'
    const str = String(raw).trim().toLowerCase()
    return EQUIPADOR_MAP[str] || str
}

// Mock data for local testing without WordPress
const MOCK_CARDS = [{
        id: 'post-1',
        postId: 1,
        timestamp: '2024-01-15T10:00:00Z',
        images: [{
            url: 'https://rocomadrid.com/wp-content/uploads/2025/12/categoria-bebidas-comida.jpg',
            isVideo: false
        }],
        description: 'Un problema clásico de entrenamiento para mejorar la técnica de pies.',
        title: 'Problema de Prueba',
        category: 'ENTRENAMIENTO',
        sala: 'entrada',
            subsala: '1',
            tipo: 'intro',
            grado: 'suave',
        color: 'green',
        interactions: {
            star_1: 5,
            star_2: 3,
            star_3: 1,
            skull: 0
        },
        totalInteractions: 9
    },
    {
        id: 'post-2',
        postId: 2,
        timestamp: '2024-01-16T14:30:00Z',
        images: [
            {
                url: 'https://rocomadrid.com/wp-content/uploads/2025/12/categoria-bebidas-comida.jpg',
                isVideo: false
            }, {
                url: 'https://rocomadrid.com/wp-content/uploads/2025/12/categoria-ropa.jpg',
                isVideo: false
            }
        ],
        description: 'Problema técnico de precisión.',
        title: 'El Techo',
        category: 'TECNICO',
        color: 'blue',
        interactions: {
            star_1: 2,
            star_2: 4,
            star_3: 2,
            skull: 1
        },
        totalInteractions: 9
    },
    {
        id: 'post-3',
        postId: 3,
        timestamp: '2024-01-17T09:15:00Z',
        images: [
            {
                url: 'https://rocomadrid.com/wp-content/uploads/2025/12/categoria-bebidas-comida.jpg',
                isVideo: false
            }, {
                url: 'https://rocomadrid.com/wp-content/uploads/2025/12/categoria-ropa.jpg',
                isVideo: false
            }, {
                url: 'https://sample-videos.com/video321/mp4/720/big_buck_bunny_720p_1mb.mp4',
                isVideo: true
            }
        ],
        description: 'Puzzle de movimientos complejos.',
        title: 'El Laberinto',
        category: 'PUZLE',
        color: 'yellow',
        interactions: {
            star_1: 8,
            star_2: 6,
            star_3: 3,
            skull: 2
        },
        totalInteractions: 19
    },
    {
        id: 'post-4',
        postId: 4,
        timestamp: '2024-01-18T16:45:00Z',
        images: [],
        description: 'Coordinación y dinámica.',
        title: 'El Mono',
        category: 'COORDINACION',
        color: 'red',
        interactions: {
            star_1: 1,
            star_2: 0,
            star_3: 5,
            skull: 3
        },
        totalInteractions: 9
    }
]

/**
 * Custom hook that fetches and normalizes data from WordPress posts with ACF fields.
 * 
 * Priority:
 * 1. If VITE_USE_MOCK=true, always use mock data
 * 2. Try WordPress - if it returns posts, use them
 * 3. If WordPress returns no data or error, fall back to mock
 *
 * @returns {{ cards: Object[], loading: boolean, error: string|null }}
 */
export function useWordPressPosts() {
    const [cards, setCards] = useState([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(null)
    const [dataSource, setDataSource] = useState('loading')

    useEffect(() => {
        async function fetchData() {
            // Check if we should force mock data (for local testing)
            const forceMock =
                import.meta.env.VITE_USE_MOCK === 'true'

            // If forcing mock mode, use mock data
            if (forceMock) {
                console.log('Using mock data (forced via VITE_USE_MOCK)')
                setCards(MOCK_CARDS)
                setDataSource('mock')
                setLoading(false)
                return
            }

            // Siempre se intenta de verdad: los blokes publicados son públicos en la REST API de
            // WordPress, no hace falta `VITE_WORDPRESS_AUTH` para leerlos (solo para editar). Antes
            // esto se saltaba entero si la build no tenía esa variable puesta (p. ej. un build local
            // sin el .env completo) y mandaba a producción los 4 blokes de prueba sin ningún error
            // visible — "los blokes no aparecen en Colección" sin que nadie se entere de por qué.
            try {
                    // Build the WordPress REST API URL
                    const url = `${WORDPRESS_URL}/wp-json/wp/v2/blokes?` + new URLSearchParams({
                        per_page: 100,
                        _embed: '',
                        acf_format: 'standard',
                    })

                    const authHeader = getAuthHeader()
                    const fetchOptions = authHeader ? {
                        headers: {
                            'Authorization': authHeader
                        }
                    } : {}

                    const response = await fetch(url, fetchOptions)

                    if (!response.ok) {
                        const errorData = await response.json().catch(() => ({}))
                        const message = errorData && errorData.message ? errorData.message : `HTTP ${response.status}`
                        throw new Error(`Error al cargar datos de WordPress: ${message}`)
                    }

                    const posts = await response.json()

                    // If we have WordPress posts, use them
                    if (posts && posts.length > 0) {
                        // Transform WordPress posts to card format
                        const parsedCards = posts.map((post) => {
                            const acf = post.acf || {}
                            const images = []

                            // Featured image
                            if (post._embedded && post._embedded['wp:featuredmedia'] && post._embedded['wp:featuredmedia'][0]) {
                                const featuredMedia = post._embedded['wp:featuredmedia'][0]
                                const isVideo = featuredMedia.mime_type && featuredMedia.mime_type.startsWith('video/')
                                // 22/12 (Ramiro, velocidad — PageSpeed móvil 61, "descarga 30MB al abrir"):
                                // la lista/mapa de tarjetas no necesita la foto a tamaño completo — usa
                                // "medium" (800px) si WordPress ya la generó, y cae a la original si no
                                // (fotos de antes del arreglo de Ajustes>Medios que aún no se regeneraron).
                                const sizesF = featuredMedia.media_details?.sizes || {}
                                const mediumF = sizesF.medium
                                images.push({
                                    id: featuredMedia.id,
                                    url: featuredMedia.source_url,
                                    thumbUrl: mediumF?.source_url || featuredMedia.source_url,
                                    width: mediumF?.width || featuredMedia.media_details?.width || null,
                                    height: mediumF?.height || featuredMedia.media_details?.height || null,
                                    isVideo
                                })
                            }

                            // ACF gallery - check mime type for each media
                            if (acf.bloke_gallery && Array.isArray(acf.bloke_gallery)) {
                                acf.bloke_gallery.forEach(img => {
                                    // Handle different ACF return formats
                                    let mediaUrl = img.url || img
                                    let isVideo = false

                                    // If img has mime_type, check it
                                    if (img.mime_type) {
                                        isVideo = img.mime_type.startsWith('video/')
                                    } else if (img.media_details && img.media_details.mime_type) {
                                        isVideo = img.media_details.mime_type.startsWith('video/')
                                    } else if (mediaUrl) {
                                        const videoExtensions = ['.mp4', '.webm', '.mov', '.avi', '.m4v']
                                        isVideo = videoExtensions.some(ext => mediaUrl.toLowerCase().endsWith(ext))
                                    }

                                    if (mediaUrl && !images.some(i => i.url === mediaUrl)) {
                                        // ACF "Array"/"standard" format trae tamaños sueltos tipo
                                        // img.sizes.medium + img.sizes['medium-width']/['medium-height'].
                                        // 22/12 (Ramiro, CLS — "tarjetas de vídeo sin alto reservado"): el
                                        // vídeo también puede traer width/height reales (WordPress los
                                        // saca con getID3 igual que de una foto) cuando sí se regeneraron
                                        // los metadatos — antes se forzaba null solo por ser vídeo y nunca
                                        // se reservaba su hueco.
                                        const acfSizes = img.sizes || {}
                                        images.push({
                                            id: img.id || null,
                                            url: mediaUrl,
                                            thumbUrl: !isVideo ? (acfSizes.medium || mediaUrl) : mediaUrl,
                                            width: !isVideo ? (acfSizes['medium-width'] || img.width || null) : (img.width || null),
                                            height: !isVideo ? (acfSizes['medium-height'] || img.height || null) : (img.height || null),
                                            isVideo
                                        })
                                    }
                                })
                            }

                            // 6/12 (Ramiro, punto 2): portada elegida a mano (puede ser un vídeo)
                            // — bloke_featured_id (post meta, ver rest_prepare_blokes en el
                            // backend) manda sobre el featured_media NATIVO de WordPress (que
                            // nunca puede ser un vídeo: set_post_thumbnail lo descarta en
                            // silencio). Si no está puesto, se deja el orden de siempre (el
                            // featured nativo ya quedó primero, arriba).
                            const featuredId = post.bloke_featured_id ? parseInt(post.bloke_featured_id, 10) : null
                            if (featuredId) {
                                const idxDestacado = images.findIndex(i => i.id === featuredId)
                                if (idxDestacado > 0) {
                                    const [destacado] = images.splice(idxDestacado, 1)
                                    images.unshift(destacado)
                                }
                            }

                            const category = normalizeCategory(acf.bloke_category)

                            const color = acf.bloke_color || 'green'
                            const sala = acf.bloke_sala || 'entrada'
                            const subsala = acf.bloke_subsala || '1'
                            const tipo = acf.bloke_tipo || 'bloke'
                            const grado = acf.bloke_grado || 'medio'
                            const equipador = normalizeEquipador(acf.bloke_equipador)
                            // Read colorPresa: ACF field, rest_prepare filter injection, or post meta fallback
                            const meta = post.meta || {}
                            const colorPresa = acf.bloke_colorPresa || acf.bloke_colorpresa || post.bloke_colorPresa || meta.bloke_colorPresa || ''
                            const blokeInteractions = acf.bloke_interactions || {}
                            const interactions = {
                                    star_1: Number(blokeInteractions.star_1 || 0),
                                    star_2: Number(blokeInteractions.star_2 || 0),
                                    star_3: Number(blokeInteractions.star_3 || 0),
                                    skull: Number(blokeInteractions.skull || 0)
                            }

                            const blokeRatings = post.bloke_ratings || {}
                            const ratings = {
                                star_1: Number(blokeRatings.star_1 || 0),
                                star_2: Number(blokeRatings.star_2 || 0),
                                star_3: Number(blokeRatings.star_3 || 0),
                                skull:  Number(blokeRatings.skull  || 0),
                            }

                            return {
                                id: `post-${post.id}`,
                                postId: post.id,
                                timestamp: post.date || '',
                                images,
                                description: (acf.bloke_description || (post.excerpt && post.excerpt.rendered) || '').slice(0, 300),
                                title: ((post.title && post.title.rendered) || 'Sin título').slice(0, 30),
                                category,
                                sala,
                                subsala,
                                tipo,
                                grado,
                                color,
                                colorPresa,
                                equipador,
                                interactions,
                                totalInteractions: interactions.star_1 + interactions.star_2 + interactions.star_3 + interactions.skull,
                                completionCount: parseInt(post.bloke_completion_count || 0, 10),
                                ratings,
                                firstAscent: post.bloke_first_ascent || null,
                            }
                        })

                        console.log(`Using WordPress data: ${parsedCards.length} posts`)
                        setCards(parsedCards)
                        setDataSource('wordpress')
                        setError(null)
                        setLoading(false)
                        return
                    } else {
                        // Sin blokes publicados de verdad (p. ej. se retiraron todos antes de una
                        // compe) — vacío de verdad, nunca los de prueba (Ramiro, 29/11: se le
                        // enseñaron "El Mono"/"El Laberinto"/etc. al quitar los últimos 3 blokes).
                        console.log('No WordPress posts found')
                        setCards([])
                        setDataSource('empty')
                        setError(null)
                        setLoading(false)
                        return
                    }
                } catch (err) {
                    console.error('Error fetching WordPress posts:', err)
                    // Fall back to mock data on error
                    console.log('WordPress error, using mock data')
                    setCards(MOCK_CARDS)
                    setDataSource('mock')
                    setError(null)
                    setLoading(false)
                    return
                }
        }

        fetchData()
    }, [])

    return {
        cards,
        loading,
        error,
        dataSource,
        refresh: useCallback(() => {
            // Trigger a reload by calling fetchData again
            setLoading(true)
            setError(null)
            // Use a timeout to ensure state is set first
            setTimeout(() => {
                // Re-trigger the effect by manually fetching
                const forceMock =
                    import.meta.env.VITE_USE_MOCK === 'true'
                if (forceMock) {
                    setCards(MOCK_CARDS)
                    setDataSource('mock')
                    setLoading(false)
                    return
                }

                // Igual que en la carga inicial: se intenta siempre, con o sin credenciales
                // (los blokes publicados son públicos).
                {
                    const authHeader = getAuthHeader()
                    fetch(`${WORDPRESS_URL}/wp-json/wp/v2/blokes?` + new URLSearchParams({
                            per_page: 100,
                            _embed: '',
                            acf_format: 'standard',
                        }), authHeader ? { headers: { 'Authorization': authHeader } } : {})
                        .then(res => res.json())
                        .then(posts => {
                            if (posts && posts.length > 0) {
                                const parsedCards = posts.map((post) => {
                                    const acf = post.acf || {}
                                    const images = []
                                    if (post._embedded && post._embedded['wp:featuredmedia'] && post._embedded['wp:featuredmedia'][0]) {
                                        const featuredMedia = post._embedded['wp:featuredmedia'][0]
                                        const isVideo = featuredMedia.mime_type && featuredMedia.mime_type.startsWith('video/')
                                        images.push({
                                            url: featuredMedia.source_url,
                                            isVideo,
                                            id: featuredMedia.id
                                        })
                                    }
                                    if (acf.bloke_gallery) {
                                        acf.bloke_gallery.forEach(att => {
                                            if (att && att.url) {
                                                images.push({
                                                    url: att.url,
                                                    isVideo: att.is_video || false,
                                                    id: att.id || 0
                                                })
                                            }
                                        })
                                    }
                                    const featuredId = post.bloke_featured_id ? parseInt(post.bloke_featured_id, 10) : null
                                    if (featuredId) {
                                        const idxDestacado = images.findIndex(i => i.id === featuredId)
                                        if (idxDestacado > 0) {
                                            const [destacado] = images.splice(idxDestacado, 1)
                                            images.unshift(destacado)
                                        }
                                    }
                                    const category = normalizeCategory(acf.bloke_category)
                                    const blokeInteractions = acf.bloke_interactions || {}
                                    const interactions = {
                                        star_1: Number(blokeInteractions.star_1 || 0),
                                        star_2: Number(blokeInteractions.star_2 || 0),
                                        star_3: Number(blokeInteractions.star_3 || 0),
                                        skull: Number(blokeInteractions.skull || 0)
                                    }
                                    return {
                                        id: `post-${post.id}`,
                                        postId: post.id,
                                        timestamp: post.date || '',
                                        images,
                                        description: (acf.bloke_description || (post.excerpt && post.excerpt.rendered) || '').slice(0, 300),
                                        title: ((post.title && post.title.rendered) || 'Sin título').slice(0, 30),
                                        category,
                                        sala: acf.bloke_sala || 'entrada',
                                        subsala: acf.bloke_subsala || '1',
                                        tipo: acf.bloke_tipo || 'bloke',
                                        grado: acf.bloke_grado || 'medio',
                                        color: acf.bloke_color || 'green',
                                        colorPresa: acf.bloke_colorPresa || acf.bloke_colorpresa || post.bloke_colorPresa || (post.meta && post.meta.bloke_colorPresa) || '',
                                        equipador: normalizeEquipador(acf.bloke_equipador),
                                        interactions
                                    }
                                })
                                setCards(parsedCards)
                                setDataSource('wordpress')
                            } else {
                                setCards([])
                                setDataSource('empty')
                            }
                            setLoading(false)
                        })
                        .catch(err => {
                            setError(err.message)
                            setLoading(false)
                        })
                }
            }, 100)
        }, [])
        }
}

/**
 * Record an interaction (icon click)
 * @param {number} postId - WordPress post ID
 * @param {string} type - 'star_1', 'star_2', 'star_3', or 'skull'
 * @returns {Promise<Object>}
 */
export async function recordInteraction(postId, type) {
        // Use the public custom endpoint - no authentication needed
        // The endpoint handles incrementing the count server-side
        try {
            const response = await fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/interact/${postId}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    type
                })
            })

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}))
                throw new Error(errorData.message || 'Failed to record interaction')
            }

        const result = await response.json()
        return {
            success: true,
            mock: false,
                interactions: result.interactions
            }
            }
            catch (err) {
                console.error('Error recording interaction:', err)
                return {
                    success: false,
                    error: err.message
                }
            }
            }
            /**
             * Delete a bloke and its associated media
             * @param {number} postId - The ID of the bloke to delete
             * @returns {Promise<Object>}
             */
            export async function deleteBloke(postId) {
    try {
        const response = await fetch(`${WORDPRESS_URL}/wp-json/blokes/v1/delete/${postId}`, {
            method: 'DELETE',
            credentials: 'include',
            headers: {
                ...getAdminHeaders(),
                'Content-Type': 'application/json'
            }
        })

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}))
            throw new Error(errorData.message || 'Failed to delete bloke')
        }

        return await response.json()
        }
        catch (err) {
            console.error('Error deleting bloke:', err)
            throw err
        }
        }

/**
 * Update an existing bloke (data only, not media)
 * @param {number} postId - The ID of the bloke to update
 * @param {Object} data - The bloke data to update
 * @returns {Promise<Object>}
 */
export async function updateBloke(postId, data) {
        const authHeader = getAuthHeader()
        if (!authHeader) {
            throw new Error('No authentication configured')
        }

    try {
        const response = await fetch(`${WORDPRESS_URL}/wp-json/wp/v2/blokes/${postId}`, {
            method: 'POST',
            headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(data)
        })

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}))
            throw new Error(errorData.message || 'Failed to update bloke')
        }

        return await response.json()
    } catch (err) {
        console.error('Error updating bloke:', err)
        throw err
    }
}