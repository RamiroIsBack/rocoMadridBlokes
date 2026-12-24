<?php
/**
 * React SPA entry point — serves /blokes/ or /blokes-dev/.
 * Auto-detects the app slug from the request URI.
 * Requires progreso-extension1-1.php plugin to be active for full role/data support.
 */

ob_start();
require dirname(__DIR__) . '/wp-load.php';
ob_end_clean();

nocache_headers();

// Detect which slug we're serving from the request URI
$_path  = trim(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH), '/');
$_parts = explode('/', $_path);
$slug   = !empty($_parts[0]) ? $_parts[0] : 'blokes';

// 23/12 (Ramiro, PageSpeed: "ninguna página de Blokes se indexa"): decisión — indexar solo las
// pantallas públicas (home "Los blokes", /ligas, /compe sin subruta), todo lo demás (gestión,
// fichaje, diario, superadmin...) se queda con noindex,nofollow como hasta ahora. /compe/directo
// (control en vivo) no es público aunque empiece por /compe, por eso se mira la subruta aparte.
$_ruta       = $_parts[1] ?? '';
$_subruta    = $_parts[2] ?? '';
$_es_publica = in_array($_ruta, ['', 'ligas', 'compe'], true) && !($_ruta === 'compe' && $_subruta !== '');
$_robots_meta = $_es_publica ? 'index,follow' : 'noindex,nofollow';
// 24/12 (Ramiro): "RocoMadrid", igual que la web principal, en vez de "Rocoteca Madrid".
$_seo = [
    ''      => ['title' => 'Los blokes — RocoMadrid',       'desc' => 'Los blokes de boulder de esta semana en Rocoteca Madrid: foto, dificultad y zona de cada bloque puesto en la pared.'],
    'ligas' => ['title' => 'Ligas — RocoMadrid',             'desc' => 'Ligas y clasificación de boulder de Rocoteca Madrid.'],
    'compe' => ['title' => 'Competición — RocoMadrid',       'desc' => 'Competición de boulder en Rocoteca Madrid: bloques, puntuación y clasificación.'],
][$_ruta] ?? ['title' => 'Blokes — RocoMadrid', 'desc' => ''];

// Locate built assets in this same directory
$app_dir = __DIR__ . '/';
$app_url = trailingslashit(home_url($slug));

// 6/12 (URGENTE, caída en producción): "el más reciente por fecha de modificación" entre
// TODOS los .js de assets/ fallaba en cuanto aparecía algún chunk suelto que no es la entrada
// real (ffmpeg-core, mp4-muxer...) con fecha de subida más nueva que el propio index-*.js —
// cogía ESE chunk, que no arranca la app. La fuente de verdad es dist/assets/entry.json
// (lo genera vite.config.js en cada build, plugin emitEntryManifest, leyendo el dist/index.html
// real) con los nombres exactos {"js":"index-HASH.js","css":"index-HASH.css"}; viaja al
// servidor como un fichero más de dist/assets/. Solo si entry.json faltara o no se pudiera
// leer, se cae al glob() de antes pero restringido a "index-*" (nunca cualquier *.js/*.css) y
// ordenado por fecha de modificación, como red de seguridad.
$mas_reciente = function($archivos) {
    if (!$archivos) return '';
    usort($archivos, function($a, $b) { return filemtime($b) <=> filemtime($a); });
    return $archivos[0];
};
$css_url = '';
$js_url  = '';
$entry_json = @file_get_contents($app_dir . 'assets/entry.json');
$entry = $entry_json ? json_decode($entry_json, true) : null;
if (!empty($entry['js'])) {
    $js_url = $app_url . 'assets/' . basename($entry['js']);
}
if (!empty($entry['css'])) {
    $css_url = $app_url . 'assets/' . basename($entry['css']);
}
if (!$js_url) {
    $js_file = $mas_reciente(glob($app_dir . 'assets/index-*.js') ?: []);
    $js_url  = $js_file ? $app_url . 'assets/' . basename($js_file) : '';
}
if (!$css_url) {
    $css_file = $mas_reciente(glob($app_dir . 'assets/index-*.css') ?: []);
    $css_url  = $css_file ? $app_url . 'assets/' . basename($css_file) : '';
}
$spa_url   = home_url('/' . $slug . '/');

// Subscription data (club WP, blog 3)
switch_to_blog(3);
$club_nonce     = wp_create_nonce('wp_rest');
// Comprobado (27/11): los usuarios son de toda la red, la cookie de sesión vale para todo
// rocomadrid.com, y /blokes no comprueba pertenencia a ningún blog — basta con que el login
// sea el del club (p.ej. ahí es donde vive el botón "Continuar con Google" de la fase 1).
// $spa_url ya está calculada con el blog principal cargado (arriba), antes de este switch.
$club_login_url = wp_login_url($spa_url);
$subscription   = null;

if (is_user_logged_in() && class_exists('RocoMadrid_SF_Stats')) {
    $me         = get_current_user_id();
    $all        = RocoMadrid_SF_Stats::get_all_subscription_data();
    $active_sub = null;
    $any_sub    = null;

    foreach ($all as $sub) {
        $uid = intval(get_post_meta($sub['id'], '_customer_user', true));
        if (!$uid && !empty($sub['email'])) {
            $u = get_user_by('email', $sub['email']);
            if ($u) $uid = $u->ID;
        }
        if ($uid !== $me) continue;
        $info = [
            'status'  => $sub['status']   ?? 'unknown',
            'name'    => $sub['producto'] ?? '',
            'dia'     => $sub['dia']      ?? '',
            'horario' => $sub['horario']  ?? '',
        ];
        if ($sub['status'] === 'active') { $active_sub = $info; break; }
        if (!$any_sub) $any_sub = $info;
    }

    $found = $active_sub ?? $any_sub;
    if ($found) {
        $found['renewUrl'] = function_exists('wc_get_account_endpoint_url')
            ? wc_get_account_endpoint_url('subscriptions')
            : home_url('/mi-cuenta/');
        $subscription = $found;
    }
}
restore_current_blog();

$user_name = '';
if (is_user_logged_in()) {
    $cu    = wp_get_current_user();
    $first = trim((string) ($cu->first_name ?? ''));
    if ($first) {
        $user_name = $first;
    } else {
        $parts     = explode(' ', trim((string) ($cu->display_name ?? '')));
        $user_name = $parts[0] ?? '';
    }
}

$app_role = function_exists('blokes_get_app_role')
    ? blokes_get_app_role()
    : (is_user_logged_in() ? 'member' : 'guest');

$site_data = [
    'nonce'           => wp_create_nonce('wp_rest'),
    'clubNonce'       => $club_nonce,
    'isLoggedIn'      => is_user_logged_in(),
    'userId'          => get_current_user_id(),
    'loginUrl'        => $club_login_url,
    'logoutUrl'       => wp_logout_url($spa_url),
    'userName'        => $user_name,
    'subscription'    => $subscription,
    'appBasename'     => '/' . $slug,
    'userRole'        => $app_role,
    'canSupervise'    => function_exists('blokes_can_supervise') ? blokes_can_supervise() : false,
    'emailLists'      => (function_exists('blokes_get_email_lists') && in_array($app_role, ['socio', 'superadmin']))
                             ? blokes_get_email_lists() : null,
    'fichajeEmbedUrl' => '',
    'timeOffEmbedUrl' => '',
    'profileComplete' => is_user_logged_in() && function_exists('blokes_is_profile_complete')
                             ? blokes_is_profile_complete(get_current_user_id()) : false,
    'userNickname'    => is_user_logged_in() && function_exists('blokes_get_user_nickname')
                             ? blokes_get_user_nickname(get_current_user_id()) : '',
];

setcookie('blokes_last_app', $slug, 0, '/', '', is_ssl(), true);
header('Content-Type: text/html; charset=UTF-8');
?><!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="<?php echo esc_attr($_robots_meta); ?>">
<title><?php echo esc_html($_seo['title']); ?></title>
<?php if ($_seo['desc']): ?><meta name="description" content="<?php echo esc_attr($_seo['desc']); ?>"><?php endif; ?>
<!-- App instalable (PWA): manifest + iconos + service worker (lo registra main.jsx) -->
<link rel="manifest" href="<?php echo esc_url($app_url . 'manifest.webmanifest?v=2'); ?>">
<meta name="theme-color" content="#e9eef6">
<script>
  // Modo claro/oscuro fijado antes del CSS para que no parpadee; por defecto claro (21/11).
  (function () {
    try {
      var t = localStorage.getItem('blokes_tema')
      document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light')
    } catch (e) {
      document.documentElement.setAttribute('data-theme', 'light')
    }
  })()
</script>
<link rel="icon" type="image/png" sizes="32x32" href="<?php echo esc_url($app_url . 'icons/favicon-32.png?v=2'); ?>">
<link rel="apple-touch-icon" href="<?php echo esc_url($app_url . 'icons/apple-touch-icon.png?v=2'); ?>">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Blokes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<?php if ($css_url): ?>
<link rel="stylesheet" href="<?php echo esc_url($css_url); ?>">
<?php endif; ?>
<script>window.blokesSiteData = <?php echo wp_json_encode($site_data); ?>;</script>
</head>
<body>
<div id="root"></div>
<script>
  // Rescate (30/11, Álvaro): en un móvil Blokes se quedaba en blanco al arrancar y en incógnito
  // sí iba (datos guardados del propio móvil). Si a los 12 s la app no ha pintado nada, o falla
  // al arrancar, se enseña el error y un botón que borra lo guardado en este dispositivo, cierra
  // la sesión y vuelve a cargar. Va aquí (y no en la app) para que funcione aunque la app no arranque.
  (function () {
    var errores = []
    function anota(t) { if (t && errores.length < 4) errores.push(String(t).slice(0, 300)) }
    window.addEventListener('error', function (e) { anota((e.message || 'Error') + (e.filename ? ' — ' + e.filename.split('/').pop() + ':' + e.lineno : '')); revisaPronto() })
    window.addEventListener('unhandledrejection', function (e) { anota('Promesa: ' + ((e.reason && (e.reason.message || e.reason)) || '?')); revisaPronto() })
    function vacia() { var r = document.getElementById('root'); return !r || !r.firstElementChild }
    function borrarTodo() {
      try { localStorage.clear() } catch (e) {}
      try { sessionStorage.clear() } catch (e) {}
      try { document.cookie.split(';').forEach(function (c) { var n = c.split('=')[0].trim(); if (n) { document.cookie = n + '=; Max-Age=0; path=/'; document.cookie = n + '=; Max-Age=0; path=/blokes/' } }) } catch (e) {}
      var pasos = []
      try { if (navigator.serviceWorker) pasos.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister() })) })) } catch (e) {}
      try { if (window.caches) pasos.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k) })) })) } catch (e) {}
      var salir = window.blokesSiteData && window.blokesSiteData.logoutUrl
      Promise.all(pasos).catch(function () {}).then(function () { if (salir) location.href = salir; else location.reload() })
    }
    window.blokesRescate = function (motivo) {
      if (motivo) anota(motivo)
      if (document.getElementById('blokes-rescate')) return
      var d = document.createElement('div')
      d.id = 'blokes-rescate'
      d.setAttribute('style', 'position:fixed;inset:0;z-index:99999;background:#D0962B;color:#1f1f1f;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;padding:20px;text-align:center')
      d.innerHTML = '<div style="max-width:420px;background:#fff;border-radius:16px;padding:22px 20px;box-shadow:0 10px 30px rgba(0,0,0,.25)">'
        + '<p style="font-size:18px;font-weight:700;margin:0 0 8px">Blokes no ha podido arrancar en este dispositivo</p>'
        + '<p style="font-size:14px;margin:0 0 14px">Suele arreglarse borrando lo que la web tiene guardado en este móvil. Tendrás que volver a iniciar sesión.</p>'
        + '<button id="blokes-rescate-borrar" style="display:block;width:100%;padding:12px;border:0;border-radius:10px;background:#1f1f1f;color:#fff;font-size:16px;font-weight:700;margin-bottom:8px">Borrar datos y volver a cargar</button>'
        + '<button id="blokes-rescate-reintentar" style="display:block;width:100%;padding:10px;border:1px solid #1f1f1f;border-radius:10px;background:#fff;color:#1f1f1f;font-size:15px">Reintentar</button>'
        + '<p id="blokes-rescate-error" style="font-size:11px;color:#555;margin:14px 0 0;text-align:left;word-break:break-word"></p></div>'
      document.body.appendChild(d)
      document.getElementById('blokes-rescate-error').textContent = errores.length ? 'Detalle (para soporte): ' + errores.join(' | ') + ' · ' + navigator.userAgent : 'Detalle (para soporte): la app no respondió a tiempo · ' + navigator.userAgent
      document.getElementById('blokes-rescate-borrar').onclick = borrarTodo
      document.getElementById('blokes-rescate-reintentar').onclick = function () { location.reload() }
    }
    var pronto = null
    // Tras un error: si a los 6 s sigue sin pintarse nada. Sin errores: 8 s después de cargar la
    // página entera (el JS pesa ~2,6 MB y en datos móviles tarda), y como tope 45 s.
    function revisaPronto() { if (!pronto) pronto = setTimeout(function () { pronto = null; if (vacia()) window.blokesRescate() }, 6000) }
    window.addEventListener('load', function () { setTimeout(function () { if (vacia()) window.blokesRescate() }, 8000) })
    setTimeout(function () { if (vacia()) window.blokesRescate() }, 45000)
  })()
</script>
<?php if ($js_url): ?>
<script type="module" src="<?php echo esc_url($js_url); ?>"></script>
<?php endif; ?>
</body>
</html>
<?php
exit;
