<?php

# Serves the station's own TLE file (scripts/schedule.sh writes it to $NOAA_HOME/tmp/orbit.tle)
# at /tle, so the Earth banner on the passes page shows exactly the satellites this station
# schedules. Only that one fixed file is ever read - nothing in the request picks the path.

namespace App\Controllers;

use Config\Config;

class TleController extends \Lib\Controller {
  public function indexAction($args) {
    if (!defined('Config\Config::ENABLE_EARTH_HERO') || Config::ENABLE_EARTH_HERO != 'true' ||
        !defined('Config\Config::TLE_FILE') || !is_readable(Config::TLE_FILE)) {
      header('HTTP/1.0 404 Not Found');
      header('Content-Type: text/plain; charset=utf-8');
      echo "TLE data not available\n";
      exit;
    }

    $modified = filemtime(Config::TLE_FILE);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: public, max-age=3600');
    header('Last-Modified: ' . gmdate('D, d M Y H:i:s', $modified) . ' GMT');
    readfile(Config::TLE_FILE);
  }
}

?>
