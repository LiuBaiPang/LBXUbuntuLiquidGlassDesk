#!/usr/bin/env bash
# Switch between macOS 27 Dark Crystal (MacTahoe-Dark) and Light Quartz (MacTahoe-Light)

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

TARGET="${1:-toggle}"
shift || true
SKIP_WALLPAPER="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-wallpaper) SKIP_WALLPAPER="true"; shift ;;
    -h|--help)
      echo "Usage: $(basename "$0") <dark|light|toggle> [--skip-wallpaper]"
      exit 0 ;;
    *)
      ag_err "Unknown option: $1"; exit 1 ;;
  esac
done

if [[ "${TARGET}" == "toggle" ]]; then
  CURRENT="$(gsettings get org.gnome.desktop.interface color-scheme 2>/dev/null || echo "'prefer-dark'")"
  if [[ "${CURRENT}" == "'prefer-light'" ]]; then
    TARGET="dark"
  else
    TARGET="light"
  fi
fi

if [[ "${TARGET}" != "dark" && "${TARGET}" != "light" ]]; then
  ag_err "Invalid mode '${TARGET}'; use dark, light, or toggle."
  exit 1
fi

if [[ "${TARGET}" == "dark" ]]; then
  COLOR_SCHEME="prefer-dark"
  GTK_THEME="MacTahoe-Dark"
  ICON_THEME="MacTahoe-dark"
  CURSOR_THEME="MacTahoe-cursors-dark"
  GTK4_SRC="${ASSETS_DIR}/gtk4/dark"
  PRESET="tahoe-dark"
  CLARITY="0.62"
  REFRACTION="0.72"
  BEZEL="20.0"
  BLUR="12.0"
  DISPERSION="0.28"
  FRESNEL="0.65"
  SPECULAR="0.55"
  EDGE_GLOW="0.34"
  TINT_OPACITY="0.30"
  INNER_SHADOW="0.22"
else
  COLOR_SCHEME="prefer-light"
  GTK_THEME="MacTahoe-Light"
  ICON_THEME="MacTahoe-light"
  CURSOR_THEME="MacTahoe-cursors"
  GTK4_SRC="${ASSETS_DIR}/gtk4/light"
  PRESET="tahoe-light"
  CLARITY="0.64"
  REFRACTION="0.70"
  BEZEL="20.0"
  BLUR="13.0"
  DISPERSION="0.26"
  FRESNEL="0.72"
  SPECULAR="0.60"
  EDGE_GLOW="0.28"
  TINT_OPACITY="0.34"
  INNER_SHADOW="0.14"
fi

ag_info "Switching AGlassDesk appearance to '${TARGET}' (${GTK_THEME}) ..."

mkdir -p "${USER_GTK4_DIR}" "${USER_GTK3_DIR}"
rm -rf "${USER_GTK4_DIR}/assets" "${USER_GTK4_DIR}/windows-assets" \
       "${USER_GTK4_DIR}/gtk.css" "${USER_GTK4_DIR}/gtk-dark.css" \
       "${USER_GTK4_DIR}/aglass-window.css"
cp -a "${GTK4_SRC}/." "${USER_GTK4_DIR}/"

# Sync translucent GTK4 sidebars (Settings/Files), GTK3 headerbars (Terminal top), and GNOME Terminal RGBA profile
SIDEBAR_OPACITY="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" window-sidebar-opacity 2>/dev/null || echo "0.24")"
DARK_TINT_HEX="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" dark-tint-color 2>/dev/null | tr -d "'" || echo "#161618")"
LIGHT_TINT_HEX="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" light-tint-color 2>/dev/null | tr -d "'" || echo "#f7f7f9")"
IS_DARK_BOOL="$([[ "${TARGET}" == "dark" ]] && echo "true" || echo "false")"
SYNC_MODULE="${USER_EXT_DIR}/lib/gtkGlassSync.js"
if [[ ! -f "${SYNC_MODULE}" ]]; then
  SYNC_MODULE="${EXT_SRC_DIR}/lib/gtkGlassSync.js"
fi
python3 - "${SYNC_MODULE}" "${IS_DARK_BOOL}" "${SIDEBAR_OPACITY}" "${DARK_TINT_HEX}" "${LIGHT_TINT_HEX}" <<'PY'
import subprocess, sys, tempfile, os
mod_path, is_dark, opacity, d_hex, l_hex = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]
script = f"""
import {{ syncGtkWindowGlassCss }} from 'file://{mod_path}';
syncGtkWindowGlassCss({{
    isDark: {is_dark},
    sidebarOpacity: {opacity},
    darkTintHex: {d_hex!r},
    lightTintHex: {l_hex!r},
}});
"""
with tempfile.NamedTemporaryFile('w', suffix='.mjs', delete=False) as tf:
    tf.write(script)
    tmp = tf.name
try:
    subprocess.run(['gjs', '-m', tmp], check=False)
finally:
    os.unlink(tmp)
PY

gsettings set org.gnome.desktop.interface color-scheme "${COLOR_SCHEME}"
gsettings set org.gnome.desktop.interface gtk-theme "${GTK_THEME}"
gsettings set org.gnome.desktop.interface icon-theme "${ICON_THEME}"
gsettings set org.gnome.desktop.interface cursor-theme "${CURSOR_THEME}"

if [[ "${SKIP_WALLPAPER}" == "false" && -f "${USER_BG_DIR}/MacTahoe-night.jpeg" && -f "${USER_BG_DIR}/MacTahoe-day.jpeg" ]]; then
  if [[ "${TARGET}" == "dark" ]]; then
    gsettings set org.gnome.desktop.background picture-uri "file://${USER_BG_DIR}/MacTahoe-night.jpeg"
    gsettings set org.gnome.desktop.background picture-uri-dark "file://${USER_BG_DIR}/MacTahoe-night.jpeg"
  else
    gsettings set org.gnome.desktop.background picture-uri "file://${USER_BG_DIR}/MacTahoe-day.jpeg"
    gsettings set org.gnome.desktop.background picture-uri-dark "file://${USER_BG_DIR}/MacTahoe-night.jpeg"
  fi
fi

ag_ext_gsettings set "${EXT_SCHEMA_ID}" preset "${PRESET}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" appearance-mode "${TARGET}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" glass-clarity "${CLARITY}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" refraction-strength "${REFRACTION}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" bezel-width "${BEZEL}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" blur-radius "${BLUR}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" chromatic-dispersion "${DISPERSION}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" fresnel-gloss "${FRESNEL}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" specular-strength "${SPECULAR}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" edge-glow "${EDGE_GLOW}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" tint-opacity "${TINT_OPACITY}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" inner-shadow "${INNER_SHADOW}"

ag_ok "Switched to '${TARGET}' mode (${GTK_THEME} / ${PRESET})."
