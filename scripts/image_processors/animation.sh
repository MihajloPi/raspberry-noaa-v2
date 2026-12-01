#!/bin/bash
#
# Purpose: Build the rolling timelapse shown on the passes page from the Meteor MSA
#          projected images of the last 24 hours, each stamped with its capture time.

# frame size every image is fitted into (padded with black, never stretched): the projected
# images differ in size from pass to pass, and a video needs one fixed frame size
FRAME_SIZE="1280x1600"
VIDEO_OUTPUT="/srv/videos/RollingAnimation.webm"

temp_dir=$(mktemp -d)
trap 'rm -rf "$temp_dir"' EXIT

# Find each image, oldest first, and write it as a numbered frame
i=0
while IFS= read -r -d '' img; do
  # capture time from the filename, e.g. METEOR-M2-4-20250615-091234-MSA_projected.jpg
  timestamp_raw=$(basename "$img" | grep -oP '\d{8}-\d{6}')
  date_part=${timestamp_raw%-*}
  time_part=${timestamp_raw#*-}
  formatted_date="${date_part:0:4}-${date_part:4:2}-${date_part:6:2} ${time_part:0:2}:${time_part:2:2}:${time_part:4:2}"
  readable_time=$(date -d "$formatted_date" "+%Y-%m-%d %H:%M:%S" 2>/dev/null)

  printf -v frame "%s/img%04d.jpg" "$temp_dir" "$i"

  # fit into the frame, then put the time in yellow on black in the top-left corner
  convert "$img" \
    -resize "$FRAME_SIZE" \
    -background black -gravity center -extent "$FRAME_SIZE" \
    -gravity NorthWest -fill yellow -undercolor black -pointsize 50 \
    -annotate +10+10 "$readable_time" \
    "$frame"

  ((i++))
done < <(
  find /srv/images/ -maxdepth 1 -type f -name "*-MSA_projected.jpg" -cmin -1440 -printf '%T@ %p\0' |
  sort -zn |
  cut -z -d' ' -f2-
)

if (( i == 0 )); then
  echo "No MSA projected images from the last 24 hours - keeping the existing animation"
  exit 0
fi

echo "Creating animation from $i image(s)"
if ffmpeg -y -loglevel error \
     -an \
     -framerate 2 \
     -i "$temp_dir/img%04d.jpg" \
     -c:v libvpx-vp9 -b:v 0 -crf 33 -row-mt 1 \
     -pix_fmt yuv420p \
     "$temp_dir/timelapse.webm"; then
  # /srv/videos belongs to this user, so no sudo is needed
  mv "$temp_dir/timelapse.webm" "$VIDEO_OUTPUT"
else
  echo "ffmpeg failed - keeping the existing animation"
  exit 1
fi
