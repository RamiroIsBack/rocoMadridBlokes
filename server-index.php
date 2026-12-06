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

// Locate built assets in this same directory
$app_dir = __DIR__ . '/';
$app_url = trailingslashit(home_url($slug));

// 6/12 (URGENTE en producción, aplicado aquí también para que no pase lo mismo en
// blokes-dev): "el más reciente por fecha de modificación" entre TODOS los .js de assets/
// fallaba en cuanto aparecía algún chunk suelto que no es la entrada real (ffmpeg-core,
// mp4-muxer...) con fecha de subida más nueva que el propio index-*.js — cogía ESE chunk, que
// no arranca la app. La fuente de verdad es dist/assets/entry.json (lo genera vite.config.js
// en cada build, plugin emitEntryManifest, leyendo el dist/index.html real) con los nombres
// exactos {"js":"index-HASH.js","css":"index-HASH.css"}; viaja al servidor como un fichero
// más de dist/assets/. Solo si entry.json faltara o no se pudiera leer, se cae al glob() de
// antes pero restringido a "index-*" (nunca cualquier *.js/*.css) y ordenado por fecha de
// modificación, como red de seguridad.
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

// Subscription data (club WP, blog 3)
switch_to_blog(3);
$club_nonce   = wp_create_nonce('wp_rest');
$subscription = null;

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

$spa_url   = home_url('/' . $slug . '/');
$site_data = [
    'nonce'           => wp_create_nonce('wp_rest'),
    'clubNonce'       => $club_nonce,
    'isLoggedIn'      => is_user_logged_in(),
    'userId'          => get_current_user_id(),
    'loginUrl'        => wp_login_url($spa_url),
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
<meta name="robots" content="noindex,nofollow">
<title>Blokes — Rocoteca Madrid</title>
<!-- App instalable (PWA): manifest + iconos + service worker (lo registra main.jsx) -->
<link rel="manifest" href="<?php echo esc_url($app_url . 'manifest.webmanifest'); ?>">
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
<link rel="icon" type="image/png" sizes="32x32" href="<?php echo esc_url($app_url . 'icons/favicon-32.png?v=dev1'); ?>">
<link rel="apple-touch-icon" href="<?php echo esc_url($app_url . 'icons/apple-touch-icon.png?v=dev1'); ?>">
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
<?php if ($js_url): ?>
<script type="module" src="<?php echo esc_url($js_url); ?>"></script>
<?php endif; ?>
</body>
</html>
<?php
exit;
