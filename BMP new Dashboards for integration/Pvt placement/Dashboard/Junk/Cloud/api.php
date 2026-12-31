<?php
/* =============================================================================
 *  PPCMS shared-data endpoint  (single source of truth for ALL users)
 *  Runs on the Nextcloud host (bmpcloud.in) under /ppcms/. Same contract as the
 *  office serve-pp.ps1, so the browser app needs no changes:
 *     GET  api/rev            -> {"rev":N}
 *     GET  api/data           -> body = JSON, header X-Data-Rev: N
 *     POST api/data           -> header X-Base-Rev: B, body = JSON
 *                                 B == current rev  -> write, rev++, 200 {ok,rev}
 *                                 else              -> 409 + current data (no lost writes)
 *  Data + backups live in ./data/ (self-protected from the web).
 * ============================================================================= */

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-Base-Rev');
header('Access-Control-Expose-Headers: X-Data-Rev');
header('Cache-Control: no-store');

$method = $_SERVER['REQUEST_METHOD'];
if ($method === 'OPTIONS') { http_response_code(204); exit; }

$op       = isset($_GET['op']) ? $_GET['op'] : '';
$dir      = __DIR__ . '/data';
$dataFile = $dir . '/ppcms-data.json';
$revFile  = $dir . '/ppcms-data.rev';

if (!is_dir($dir)) {
  @mkdir($dir, 0770, true);
  // Keep the data folder unreachable from the web even if it sits under the web root.
  @file_put_contents($dir . '/.htaccess', "Require all denied\nDeny from all\n");
}

function pp_rev($revFile)   { return is_file($revFile) ? (int)trim(@file_get_contents($revFile)) : 0; }
function pp_data($dataFile) { return is_file($dataFile) ? (string)@file_get_contents($dataFile) : ''; }

if ($op === 'rev') {
  echo json_encode(array('rev' => pp_rev($revFile)));
  exit;
}

if ($op === 'data' && ($method === 'GET' || $method === 'HEAD')) {
  header('X-Data-Rev: ' . pp_rev($revFile));
  header('Content-Type: application/json; charset=utf-8');
  echo pp_data($dataFile);
  exit;
}

if ($op === 'data' && $method === 'POST') {
  $body = file_get_contents('php://input');
  $base = isset($_SERVER['HTTP_X_BASE_REV']) ? (int)$_SERVER['HTTP_X_BASE_REV'] : 0;

  $lock = fopen($dir . '/.lock', 'c');
  flock($lock, LOCK_EX);                       // serialise concurrent writers
  $cur = pp_rev($revFile);
  if ($base === $cur) {                        // no one else changed it -> accept
    file_put_contents($dataFile . '.tmp', $body, LOCK_EX);
    rename($dataFile . '.tmp', $dataFile);     // atomic swap
    $new = $cur + 1;
    file_put_contents($revFile, (string)$new, LOCK_EX);

    // Throttled timestamped backup (once / 15 min, keep last 40).
    $bdir = $dir . '/backups';
    if (!is_dir($bdir)) { @mkdir($bdir, 0770, true); }
    $lastMark = $bdir . '/.last';
    $last = @filemtime($lastMark);
    if ($last === false || (time() - $last) >= 900) {
      @copy($dataFile, $bdir . '/ppcms-data-' . date('Ymd-His') . '.json');
      @touch($lastMark);
      $files = glob($bdir . '/ppcms-data-*.json');
      if ($files && count($files) > 40) {
        usort($files, function ($a, $b) { return filemtime($a) - filemtime($b); });
        foreach (array_slice($files, 0, count($files) - 40) as $f) { @unlink($f); }
      }
    }

    flock($lock, LOCK_UN); fclose($lock);
    header('X-Data-Rev: ' . $new);
    echo json_encode(array('ok' => true, 'rev' => $new));
  } else {                                     // someone saved first -> return theirs, client reloads
    flock($lock, LOCK_UN); fclose($lock);
    http_response_code(409);
    header('X-Data-Rev: ' . $cur);
    header('Content-Type: application/json; charset=utf-8');
    echo pp_data($dataFile);
  }
  exit;
}

http_response_code(404);
echo 'Not found';
