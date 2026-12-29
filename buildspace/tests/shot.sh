#!/usr/bin/env bash
# Visual verification harness: boots an ISOLATED headless GNOME Shell 46 with AGlassDesk 2.0
# and saves screenshots (desktop+widgets / quicksettings / datemenu / popupmenu / overview / appgrid)
# Usage:
#   ./tests/shot.sh dark
#   ./tests/shot.sh light
#   ./tests/shot.sh grid    # LBX Liquid Glass acceptance test: high-contrast grid, blur=0, strong refraction
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
B="$(cd "${TESTS_DIR}/.." && pwd)"
MODE="${1:-dark}"
UUID="aglassdesk@aglassdesk.local"
OUT="${B}/.shots/${MODE}${AG_TAG:-}"
SB="$(mktemp -d "${B}/.shot-sandbox.XXXXXX")"

rm -rf "${OUT}"
mkdir -p "${OUT}" \
  "${SB}/home/.local/share/gnome-shell/extensions" \
  "${SB}/home/.themes" \
  "${SB}/home/.config" \
  "${SB}/home/.cache" \
  "${SB}/home/Desktop" \
  "${SB}/run" \
  "${SB}/home/.local/share/backgrounds" \
  "${SB}/home/.local/share/icons"
chmod 700 "${SB}/run"

cleanup() {
  for m in "${SB}/run/doc" "${SB}/run/gvfs"; do
    mountpoint -q "$m" 2>/dev/null && fusermount3 -u "$m" || true
  done
  rm -rf "${SB}" 2>/dev/null || true
}
trap cleanup EXIT

glib-compile-schemas --strict "${B}/extension/${UUID}/schemas"
cp -a "${B}/extension/${UUID}" "${SB}/home/.local/share/gnome-shell/extensions/"
cp -a "${B}/assets/themes/MacTahoe-Dark" "${B}/assets/themes/MacTahoe-Light" "${SB}/home/.themes/"
cp -a "${B}/assets/icons/"* "${SB}/home/.local/share/icons/"
cp "${B}/assets/wallpapers/MacTahoe-"*.jpeg "${SB}/home/.local/share/backgrounds/"

WP="MacTahoe-night.jpeg"
SCHEME="prefer-dark"
APP_MODE="dark"
ICON_MODE="dark"
EXTRA_EXT_CMDS=""

if [[ "${MODE}" == "light" ]]; then
  WP="MacTahoe-day.jpeg"
  SCHEME="prefer-light"
  APP_MODE="light"
  ICON_MODE="light"
elif [[ "${MODE}" == "grid" ]]; then
  # Generate synthetic calibration grid wallpaper (no user privacy data, crisp straight lines)
  python3 - "${SB}/home/.local/share/backgrounds/calib-grid.png" <<'PY'
from PIL import Image, ImageDraw
W, H = 1920, 1080
im = Image.new('RGB', (W, H), (24, 52, 118))
dr = ImageDraw.Draw(im)
for x in range(0, W, 48):
    col = (120, 210, 255) if (x // 48) % 4 == 0 else (66, 135, 225)
    dr.rectangle([x, 0, x + 3, H], fill=col)
for y in range(0, H, 48):
    col = (255, 195, 110) if (y // 48) % 4 == 0 else (66, 135, 225)
    dr.rectangle([0, y, W, y + 3], fill=col)
im.save(__import__('sys').argv[1])
PY
  WP="calib-grid.png"
  SCHEME="prefer-dark"
  APP_MODE="dark"
  ICON_MODE="dark"
  EXTRA_EXT_CMDS="
    gsettings --schemadir \$SD set org.gnome.shell.extensions.aglassdesk blur-radius 0.0
    gsettings --schemadir \$SD set org.gnome.shell.extensions.aglassdesk refraction-strength 1.20
    gsettings --schemadir \$SD set org.gnome.shell.extensions.aglassdesk bezel-width 28.0
    gsettings --schemadir \$SD set org.gnome.shell.extensions.aglassdesk tint-opacity 0.14
    gsettings --schemadir \$SD set org.gnome.shell.extensions.aglassdesk glass-clarity 0.92
  "
fi

SETCMDS=""
for kv in ${AG_SET:-}; do
  SETCMDS+="gsettings --schemadir \$SD set org.gnome.shell.extensions.aglassdesk ${kv%%=*} ${kv#*=}; "
done

env HOME="${SB}/home" \
    XDG_CONFIG_HOME="${SB}/home/.config" \
    XDG_DATA_HOME="${SB}/home/.local/share" \
    XDG_CACHE_HOME="${SB}/home/.cache" \
    XDG_RUNTIME_DIR="${SB}/run" \
    AGLASSDESK_SHOT_DIR="${OUT}" \
    MUTTER_DEBUG_DUMMY_MODE_SPECS="1920x1080" \
  dbus-run-session -- bash -c "
    gsettings set org.gnome.shell disable-user-extensions false
    gsettings set org.gnome.shell enabled-extensions \"['${UUID}', 'ubuntu-dock@ubuntu.com']\"
    gsettings set org.gnome.desktop.interface color-scheme '${SCHEME}'
    gsettings set org.gnome.desktop.background picture-uri 'file://${SB}/home/.local/share/backgrounds/${WP}'
    gsettings set org.gnome.desktop.background picture-uri-dark 'file://${SB}/home/.local/share/backgrounds/${WP}'
    gsettings set org.gnome.desktop.background picture-options 'zoom'
    gsettings set org.gnome.desktop.interface icon-theme 'MacTahoe-${ICON_MODE}'
    gsettings set org.gnome.shell.extensions.dash-to-dock dock-position BOTTOM
    gsettings set org.gnome.shell.extensions.dash-to-dock extend-height false
    gsettings set org.gnome.shell.extensions.dash-to-dock dock-fixed true
    gsettings set org.gnome.shell.extensions.dash-to-dock transparency-mode FIXED
    gsettings set org.gnome.shell.extensions.dash-to-dock background-opacity 0.0
    SD='${SB}/home/.local/share/gnome-shell/extensions/${UUID}/schemas'
    gsettings --schemadir \$SD set org.gnome.shell.extensions.aglassdesk appearance-mode '${APP_MODE}'
    ${EXTRA_EXT_CMDS}
    ${SETCMDS}
    gnome-shell --headless --wayland --virtual-monitor 1920x1080 >'${OUT}/shell.log' 2>&1 &
    PID=\$!
    for i in \$(seq 1 80); do
      grep -q 'AGlassDesk-debug: done' '${OUT}/shell.log' 2>/dev/null && break
      sleep 0.5
    done
    kill -TERM \$PID 2>/dev/null || true
    wait \$PID 2>/dev/null || true
  " >/dev/null 2>&1 || true

grep -iE "aglass" "${OUT}/shell.log" | head -n 30 || true
ls -la "${OUT}"/*.png 2>/dev/null || echo "NO SCREENSHOTS PRODUCED"
