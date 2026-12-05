#!/bin/bash

# Makes the smaller copies of each photo that the gallery loads instead of
# the full-size original:
#
#   small 400px, medium 800px, large 1200px   the grid picks one for the screen
#   xlarge 2048px                             the enlarged view
#
# Copies that already exist are left alone; pass --all to remake every one.
# After adding photos, also run `npm run sync` so photos.html lists them.
set -euo pipefail
cd "$(dirname "$0")"

remake=false
[[ "${1:-}" == "--all" ]] && remake=true

# name:longest edge:JPEG quality
sizes=(small:400:70 medium:800:75 large:1200:80 xlarge:2048:78)

made=0
for img in images/*.jpg images/*.jpeg; do
    [[ -f "$img" ]] || continue
    filename=$(basename "$img")
    for spec in "${sizes[@]}"; do
        IFS=: read -r name edge quality <<< "$spec"
        out="images/optimized/$name/$filename"
        if [[ -f "$out" && "$remake" == false ]]; then continue; fi
        mkdir -p "images/optimized/$name"
        sips -Z "$edge" -s format jpeg -s formatOptions "$quality" "$img" --out "$out" >/dev/null
        # Losslessly smaller, and the photo sharpens as it arrives instead of
        # filling in from the top
        if command -v jpegtran >/dev/null; then
            jpegtran -copy all -optimize -progressive -outfile "$out.tmp" "$out" && mv "$out.tmp" "$out"
        fi
        made=$((made + 1))
    done
done

echo "Made $made files."
du -sh images/optimized/*
