#!/usr/bin/env bash
# Switch between Dark Liquid Glass (MacTahoe-Dark) and Light Ice Glass (MacTahoe-Light)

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
  REFRACTION="0.65"
  BLUR="14.0"
  DISPERSION="0.38"
  FRESNEL="0.75"
  SPECULAR="0.60"
  EDGE_GLOW="0.44"
  TINT_OPACITY="0.36"
  INNER_SHADOW="0.28"
else
  COLOR_SCHEME="prefer-light"
  GTK_THEME="MacTahoe-Light"
  ICON_THEME="MacTahoe-light"
  CURSOR_THEME="MacTahoe-cursors"
  GTK4_SRC="${ASSETS_DIR}/gtk4/light"
  PRESET="tahoe-light"
  REFRACTION="0.62"
  BLUR="15.0"
  DISPERSION="0.34"
  FRESNEL="0.82"
  SPECULAR="0.66"
  EDGE_GLOW="0.36"
  TINT_OPACITY="0.38"
  INNER_SHADOW="0.14"
fi

ag_info "Switching AGlassDesk appearance to '${TARGET}' (${GTK_THEME}) ..."

# Sync GTK4 / libadwaita config
mkdir -p "${USER_GTK4_DIR}"
rm -rf "${USER_GTK4_DIR}/assets" "${USER_GTK4_DIR}/windows-assets" \
       "${USER_GTK4_DIR}/gtk.css" "${USER_GTK4_DIR}/gtk-dark.css"
cp -a "${GTK4_SRC}/." "${USER_GTK4_DIR}/"

# Sync GNOME interface settings
gsettings set org.gnome.desktop.interface color-scheme "${COLOR_SCHEME}"
gsettings set org.gnome.desktop.interface gtk-theme "${GTK_THEME}"
gsettings set org.gnome.desktop.interface icon-theme "${ICON_THEME}"
gsettings set org.gnome.desktop.interface cursor-theme "${CURSOR_THEME}"

# Update wallpaper if installed and not skipped
if [[ "${SKIP_WALLPAPER}" == "false" && -f "${USER_BG_DIR}/MacTahoe-night.jpeg" && -f "${USER_BG_DIR}/MacTahoe-day.jpeg" ]]; then
  if [[ "${TARGET}" == "dark" ]]; then
    gsettings set org.gnome.desktop.background picture-uri "file://${USER_BG_DIR}/MacTahoe-night.jpeg"
    gsettings set org.gnome.desktop.background picture-uri-dark "file://${USER_BG_DIR}/MacTahoe-night.jpeg"
  else
    gsettings set org.gnome.desktop.background picture-uri "file://${USER_BG_DIR}/MacTahoe-day.jpeg"
    gsettings set org.gnome.desktop.background picture-uri-dark "file://${USER_BG_DIR}/MacTahoe-night.jpeg"
  fi
fi

# Sync AGlassDesk Liquid Glass extension parameters
ag_ext_gsettings set "${EXT_SCHEMA_ID}" preset "${PRESET}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" appearance-mode "${TARGET}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" refraction-strength "${REFRACTION}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" blur-radius "${BLUR}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" chromatic-dispersion "${DISPERSION}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" fresnel-gloss "${FRESNEL}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" specular-strength "${SPECULAR}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" edge-glow "${EDGE_GLOW}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" tint-opacity "${TINT_OPACITY}"
ag_ext_gsettings set "${EXT_SCHEMA_ID}" inner-shadow "${INNER_SHADOW}"

ag_ok "Switched to '${TARGET}' mode (${GTK_THEME} / ${PRESET})."
