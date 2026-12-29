#!/usr/bin/env bash
# Quick CLI controller for AGlassDesk 2.0 (macOS 27 Golden Gate x LBX Liquid Glass)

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
  dynamic|ultra)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" backdrop-mode 'dynamic'
    ag_ok "Rendering tier set to Ultra (dynamic full optical refraction)."
    ;;
  eco|standard)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" backdrop-mode 'eco'
    ag_ok "Rendering tier set to Standard (eco low-power glass)."
    ;;
  lite)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" backdrop-mode 'lite'
    ag_ok "Rendering tier set to Lite (high-contrast solid fallback)."
    ;;
  clarity)
    VAL="${1:-0.62}"
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" glass-clarity "${VAL}"
    ag_ok "macOS 27 glass clarity set to ${VAL} (0.0=frosted .. 1.0=clear)."
    ;;
  widgets)
    STATE="${1:-toggle}"
    if [[ "${STATE}" == "on" ]]; then
      ag_ext_gsettings set "${EXT_SCHEMA_ID}" enable-desktop-widgets true
    elif [[ "${STATE}" == "off" ]]; then
      ag_ext_gsettings set "${EXT_SCHEMA_ID}" enable-desktop-widgets false
    else
      CUR="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enable-desktop-widgets)"
      [[ "${CUR}" == "true" ]] && ag_ext_gsettings set "${EXT_SCHEMA_ID}" enable-desktop-widgets false \
                               || ag_ext_gsettings set "${EXT_SCHEMA_ID}" enable-desktop-widgets true
    fi
    ag_ok "Desktop Liquid Glass widgets: $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enable-desktop-widgets)"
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
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" glass-clarity 0.90
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" refraction-strength 1.05
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" bezel-width 26.0
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" blur-radius 6.0
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" chromatic-dispersion 0.48
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" fresnel-gloss 0.88
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" specular-strength 0.78
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" edge-glow 0.55
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" tint-opacity 0.18
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" inner-shadow 0.16
        ag_ok "Preset 'clear-crystal' applied."
        ;;
      subtle-frost)
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" preset 'subtle-frost'
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" glass-clarity 0.28
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" refraction-strength 0.36
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" bezel-width 15.0
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" blur-radius 18.0
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" chromatic-dispersion 0.12
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" fresnel-gloss 0.50
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" specular-strength 0.36
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" edge-glow 0.18
        ag_ext_gsettings set "${EXT_SCHEMA_ID}" tint-opacity 0.52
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
    MODE_RAW="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" backdrop-mode)"
    TIER="Ultra (dynamic)"
    [[ "${MODE_RAW}" == "'eco'" ]] && TIER="Standard (eco)"
    [[ "${MODE_RAW}" == "'lite'" ]] && TIER="Lite (high-contrast)"
    echo "Extension UUID   : ${EXT_UUID}"
    echo "Master Enabled   : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enabled)"
    echo "Rendering Tier   : ${TIER}"
    echo "Preset           : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" preset)"
    echo "Appearance Mode  : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" appearance-mode)"
    echo "macOS 27 Clarity : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" glass-clarity)"
    echo "Pointer Light    : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" pointer-light)"
    echo "Desktop Widgets  : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enable-desktop-widgets)"
    echo "Refraction       : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" refraction-strength)"
    echo "Blur Radius      : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" blur-radius)"
    echo "Dispersion       : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" chromatic-dispersion)"
    ;;
  -h|--help)
    cat <<EOF
Usage: $(basename "$0") <command>
Commands:
  on | off | toggle               Toggle Liquid Glass live
  ultra | dynamic                 Ultra tier: full GLSL lens refraction + dispersion + pointer light
  standard | eco                  Standard tier: low-power glass for battery saving
  lite                            Lite tier: solid high-contrast fallback
  clarity <0.0..1.0>              Set macOS 27 Clear <-> Frosted master slider
  widgets <on|off|toggle>         Toggle macOS 27 desktop Liquid Glass widgets
  preset <name>                   Apply preset (tahoe-dark|tahoe-light|clear-crystal|subtle-frost)
  prefs                           Open native GTK4/Libadwaita settings UI
  status                          Show active rendering tier & Liquid Glass parameters
EOF
    ;;
  *)
    ag_err "Unknown command: ${CMD}"; exit 1 ;;
esac
