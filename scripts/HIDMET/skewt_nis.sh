#!/bin/bash
#
# Purpose: Keep the newest RHMZ (hidmet.gov.rs) radiosonde skew-T diagram ("emagram") for Nis
#          (station 13388) as an image for the passes page. Run from cron every 30 minutes (set
#          up by ansible when enable_skewt_nis is true in config/settings.yml).
#
# The page https://www.hidmet.gov.rs/ciril/meteorologija/aero.php only links PDFs, one per sounding:
#   https://www.hidmet.gov.rs/data/aero/Nis/EMAGRAM_NI_<YYYYMMDD>_<HH>.pdf   (HH = 00 or 12 UTC)
# The 12 UTC sounding is published around 13:20 UTC and the 00 UTC one around 00:20 UTC.
# The PDF is turned into a PNG with pdftoppm (ImageMagick usually may not read PDFs, its policy
# blocks it on Raspberry Pi OS).

. "$HOME/.noaa-v2.conf"
. "$NOAA_HOME/scripts/common.sh"

BASE_URL="https://www.hidmet.gov.rs/data/aero/Nis"
WORK_DIR="${NOAA_HOME}/tmp/skewt"
IMAGE_OUTPUT="/srv/videos/skewt_nis.png"
STATE_FILE="${WORK_DIR}/current"           # <YYYYMMDD>_<HH> of the diagram on the page now

mkdir -p "$WORK_DIR"
current=$(cat "$STATE_FILE" 2>/dev/null)

# soundings that may already be out, newest first
now=$(date -u +%s)
today=$(date -u -d "@$now" +%Y%m%d)
yesterday=$(date -u -d "@$((now - 86400))" +%Y%m%d)
candidates=()
(( 10#$(date -u -d "@$now" +%H) >= 12 )) && candidates+=("${today}_12")
candidates+=("${today}_00" "${yesterday}_12" "${yesterday}_00")

for stamp in "${candidates[@]}"; do
  url="${BASE_URL}/EMAGRAM_NI_${stamp}.pdf"
  curl -sfI --max-time 30 "$url" > /dev/null || continue     # not published (yet)

  if [[ "$stamp" == "$current" && -s "$IMAGE_OUTPUT" ]]; then
    exit 0                                                  # newest one is already on the page
  fi

  temp_dir=$(mktemp -d)
  trap 'rm -rf "$temp_dir"' EXIT
  if ! curl -sf --max-time 120 -o "$temp_dir/emagram.pdf" "$url"; then
    log "Skew-T Nis: download of $url failed" "WARN"
    exit 1
  fi
  if [[ "$(head -c 4 "$temp_dir/emagram.pdf")" != "%PDF" ]]; then
    log "Skew-T Nis: $url is not a PDF" "WARN"
    exit 1
  fi
  if ! pdftoppm -png -r 100 -singlefile "$temp_dir/emagram.pdf" "$temp_dir/emagram" >> "$NOAA_LOG" 2>&1; then
    log "Skew-T Nis: converting $url to PNG failed (is poppler-utils installed?)" "ERROR"
    exit 1
  fi

  mv "$temp_dir/emagram.png" "$IMAGE_OUTPUT"
  echo "$stamp" > "$STATE_FILE"
  log "Skew-T Nis updated to the ${stamp#*_} UTC sounding of ${stamp%_*}" "INFO"
  exit 0
done

log "Skew-T Nis: no sounding from the last two days found at $BASE_URL" "WARN"
