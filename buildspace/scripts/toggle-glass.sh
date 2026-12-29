#!/usr/bin/env bash
# Quick CLI controller for AGlassDesk GNOME 46 Liquid Glass extension

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

CMD="${1:-status}"
shift || true

case "${CMD}" in
  on|enable)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" enabled true
    ag_ok "Liquid Glass enabled."
    ;;
  off|disable)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" enabled false
    ag_ok "Liquid Glass paused (master switch OFF)."
    ;;
  toggle)
    CUR="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enabled)"
    if [[ "${CUR}" == "true" ]]; then
      ag_ext_gsettings set "${EXT_SCHEMA_ID}" enabled false
      ag_ok "Liquid Glass paused (OFF)."
    else
      ag_ext_gsettings set "${EXT_SCHEMA_ID}" enabled true
      ag_ok "Liquid Glass resumed (ON)."
    fi
    ;;
  dynamic|eco)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" backdrop-mode "${CMD}"
    ag_ok "Backdrop mode set to '${CMD}'."
    ;;
  preset)
    NAME="${1:-}"
    case "${NAME}" in
      tahoe-dark)
        "${SCRIPT_DIR}/switch-mode.sh" dark --skip-wallpaper ;;
      tahoe-light)
        "${SCRIPT_DIR}/switch-mode.sh" light --skip-wallpaper ;;
      clear-crystal)
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" preset 'clear-crystal'
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" refraction-strength 0.95
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" bezel-width 28.0
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" blur-radius 8.0
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" chromatic-dispersion 0.62
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" fresnel-gloss 1.05
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" specular-strength 0.88
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" edge-glow 0.62
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" tint-opacity 0.20
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" inner-shadow 0.18
        ag_ok "Preset 'clear-crystal' applied."
        ;;
      subtle-frost)
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" preset 'subtle-frost'
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" refraction-strength 0.32
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" bezel-width 16.0
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" blur-radius 18.0
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" chromatic-dispersion 0.14
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" fresnel-gloss 0.48
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" specular-strength 0.35
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" edge-glow 0.20
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" tint-opacity 0.42
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" inner-shadow 0.20
        ag_ok "Preset 'subtle-frost' applied."
        ;;
      *)
        ag_err "Unknown preset '${NAME}'. Available: tahoe-dark, tahoe-light, clear-crystal, subtle-frost"
        exit 1 ;;
    esac
    ;;
  prefs)
    exec gnome-extensions prefs "${EXT_UUID}"
    ;;
  status)
    echo "Extension UUID  : ${EXT_UUID}"
    echo "Master Enabled  : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enabled)"
    echo "Preset          : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" preset)"
    echo "Appearance Mode : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" appearance-mode)"
    echo "Backdrop Mode   : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" backdrop-mode)"
    echo "Refraction      : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" refraction-strength)"
    echo "Blur Radius     : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" blur-radius)"
    echo "Dispersion      : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" chromatic-dispersion)"
    echo "Fresnel Gloss   : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" fresnel-gloss)"
    echo "Specular        : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" specular-strength)"
    ;;
  -h|--help)
    cat <<EOF
Usage: $(basename "$0") <command>
Commands:
  on | off | toggle               Toggle Liquid Glass live
  dynamic | eco                   Switch live backdrop vs eco mode
  preset <name>                   Apply preset (tahoe-dark|tahoe-light|clear-crystal|subtle-frost)
  prefs                           Open native GTK4/Libadwaita settings UI
  status                          Show active Liquid Glass parameters
EOF
    ;;
  *)
    ag_err "Unknown command: ${CMD}"; exit 1 ;;
esac
