#!/bin/bash
#
# Purpose: Keep a rolling animation of the RHMZ (hidmet.gov.rs) Serbian radar composite for the
#          passes page. Run from cron every 15 minutes (set up by ansible when
#          enable_radar_animation is true in config/settings.yml).
#
# The composite is published every 15 minutes, about 8-10 minutes after the slot time, as
#   https://www.hidmet.gov.rs/data/radarska_slika/kompozit/ko<YYYYMMDDHHmm>0000dBZ.cappi.png  (UTC)
# Some slots are never published, so every run tries all slots in the window that are not on
# disk yet, drops frames that have left the window, and rebuilds the video only when it changed.

. "$HOME/.noaa-v2.conf"
. "$NOAA_HOME/scripts/common.sh"

RADAR_URL="https://www.hidmet.gov.rs/data/radarska_slika/kompozit"
RADAR_HOURS=3                                  # how much history the animation shows
FRAME_DIR="${NOAA_HOME}/tmp/radar"
VIDEO_OUTPUT="/srv/videos/RadarAnimation.webm"

mkdir -p "$FRAME_DIR"
changed=0

# 1) download the frames of the window that are missing, newest slot first
now=$(date -u +%s)
latest_slot=$(( now / 900 * 900 ))
for (( slot = latest_slot; slot > now - RADAR_HOURS * 3600; slot -= 900 )); do
  name="ko$(date -u -d "@$slot" +%Y%m%d%H%M)0000dBZ.cappi.png"
  [[ -s "$FRAME_DIR/$name" ]] && continue
  if curl -sf --max-time 60 -o "$FRAME_DIR/$name.part" "$RADAR_URL/$name"; then
    mv "$FRAME_DIR/$name.part" "$FRAME_DIR/$name"
    changed=1
  else
    rm -f "$FRAME_DIR/$name.part"   # not published (yet)
  fi
done

# 2) drop frames older than the window (the timestamp in the name is the slot time)
cutoff=$(date -u -d "@$(( now - RADAR_HOURS * 3600 ))" +%Y%m%d%H%M)
for frame in "$FRAME_DIR"/ko*dBZ.cappi.png; do
  [[ -e "$frame" ]] || continue
  stamp=$(basename "$frame" | cut -c3-14)
  if [[ "$stamp" < "$cutoff" ]]; then
    rm -f "$frame"
    changed=1
  fi
done

[[ -f "$VIDEO_OUTPUT" ]] || changed=1
if (( changed == 0 )); then
  exit 0
fi

frames=("$FRAME_DIR"/ko*dBZ.cappi.png)       # glob order = chronological order
if [[ ! -e "${frames[0]}" ]]; then
  log "Radar animation: no radar frames from the last ${RADAR_HOURS} h - keeping the existing video" "WARN"
  exit 0
fi

# 3) build the video; each frame already shows its own time, so no annotation is needed
temp_dir=$(mktemp -d)
trap 'rm -rf "$temp_dir"' EXIT
i=0
for frame in "${frames[@]}"; do
  printf -v link "%s/img%04d.png" "$temp_dir" "$i"
  ln -s "$frame" "$link"
  ((i++))
done

if $FFMPEG -y -loglevel error -an \
     -framerate 4 -i "$temp_dir/img%04d.png" \
     -vf "pad=ceil(iw/2)*2:ceil(ih/2)*2,tpad=stop_mode=clone:stop_duration=1.5" \
     -c:v libvpx-vp9 -b:v 0 -crf 32 -row-mt 1 -pix_fmt yuv420p \
     "$temp_dir/radar.webm" >> "$NOAA_LOG" 2>&1; then
  mv "$temp_dir/radar.webm" "$VIDEO_OUTPUT"
  log "Radar animation updated with ${#frames[@]} frame(s)" "INFO"
else
  log "Radar animation: ffmpeg failed - keeping the existing video" "ERROR"
  exit 1
fi
