#!/usr/bin/env bash
# Restore original Ubuntu 24.04 desktop configuration from AGlassDesk backup.

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

BACKUP_DIR=""
PURGE="false"
FACTORY="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --from)
      BACKUP_DIR="$2"; shift 2 ;;
    --purge)
      PURGE="true"; shift ;;
    --factory)
      FACTORY="true"; shift ;;
    -h|--help)
      cat <<EOF
Usage: $(basename "$0") [OPTIONS]
  --from DIR   Restore from a specific backup directory (default: latest backup)
  --factory    Reset to stock Ubuntu 24.04 Yaru-dark defaults if no backup exists
  --purge      Also remove installed MacTahoe themes/icons/extension from user home
EOF
      exit 0 ;;
    *)
      ag_err "Unknown option: $1"; exit 1 ;;
  esac
done

# 1. Disable AGlassDesk extension first
if gnome-extensions info "${EXT_UUID}" >/dev/null 2>&1; then
  gnome-extensions disable "${EXT_UUID}" || true
fi

if [[ "${FACTORY}" == "true" ]]; then
  ag_info "Resetting desktop settings to stock Ubuntu 24.04 Yaru-dark defaults ..."
  gsettings set org.gnome.desktop.interface gtk-theme 'Yaru-dark'
  gsettings set org.gnome.desktop.interface icon-theme 'Yaru-dark'
  gsettings set org.gnome.desktop.interface cursor-theme 'Yaru'
  gsettings set org.gnome.desktop.interface color-scheme 'prefer-dark'
  gsettings set org.gnome.desktop.wm.preferences button-layout ':minimize,maximize,close'
  if ag_has_schema org.gnome.shell.extensions.dash-to-dock; then
    gsettings reset-recursively org.gnome.shell.extensions.dash-to-dock
  fi
  rm -rf "${USER_GTK4_DIR}/assets" "${USER_GTK4_DIR}/windows-assets" \
         "${USER_GTK4_DIR}/gtk.css" "${USER_GTK4_DIR}/gtk-dark.css" \
         "${USER_GTK4_DIR}/aglass-window.css" \
         "${USER_GTK3_DIR}/aglass-window.css"
else
  if [[ -z "${BACKUP_DIR}" ]]; then
    BACKUP_DIR="${BACKUP_ROOT}/latest"
  fi
  if [[ ! -d "${BACKUP_DIR}" ]]; then
    ag_err "Backup directory not found: ${BACKUP_DIR}. Pass --from DIR or --factory."
    exit 1
  fi

  ag_info "Restoring desktop configuration from ${BACKUP_DIR} ..."
  [[ -f "${BACKUP_DIR}/dconf-interface.ini" ]]    && dconf load /org/gnome/desktop/interface/       < "${BACKUP_DIR}/dconf-interface.ini"
  [[ -f "${BACKUP_DIR}/dconf-wm.ini" ]]           && dconf load /org/gnome/desktop/wm/preferences/  < "${BACKUP_DIR}/dconf-wm.ini"
  [[ -f "${BACKUP_DIR}/dconf-background.ini" ]]   && dconf load /org/gnome/desktop/background/      < "${BACKUP_DIR}/dconf-background.ini"
  [[ -f "${BACKUP_DIR}/dconf-dash-to-dock.ini" ]] && dconf load /org/gnome/shell/extensions/dash-to-dock/ < "${BACKUP_DIR}/dconf-dash-to-dock.ini"
  [[ -f "${BACKUP_DIR}/dconf-shell.ini" ]]        && dconf load /org/gnome/shell/                   < "${BACKUP_DIR}/dconf-shell.ini"
  if [[ -s "${BACKUP_DIR}/dconf-terminal-profiles.ini" ]]; then
    dconf load /org/gnome/terminal/legacy/profiles:/ < "${BACKUP_DIR}/dconf-terminal-profiles.ini"
  elif ag_has_schema org.gnome.Terminal.ProfilesList; then
    DEF_PROF="$(gsettings get org.gnome.Terminal.ProfilesList default 2>/dev/null | tr -d "'" || true)"
    if [[ -n "${DEF_PROF}" ]]; then
      gsettings set "org.gnome.Terminal.Legacy.Profile:/org/gnome/terminal/legacy/profiles:/:${DEF_PROF}/" use-transparent-background false || true
    fi
  fi

  # Restore gtk-4.0 & gtk-3.0 state
  rm -rf "${USER_GTK4_DIR}"
  if [[ -d "${BACKUP_DIR}/gtk-4.0" ]]; then
    mkdir -p "${USER_GTK4_DIR}"
    cp -a "${BACKUP_DIR}/gtk-4.0/." "${USER_GTK4_DIR}/"
  fi
  rm -f "${USER_GTK3_DIR}/aglass-window.css"
  if [[ -f "${USER_GTK3_DIR}/gtk.css" ]]; then
    sed -i '/AGlassDesk 3.0 Dynamic Window Glass Hook/d;/aglass-window\.css/d' "${USER_GTK3_DIR}/gtk.css" || true
  fi
  if [[ -d "${BACKUP_DIR}/gtk-3.0" ]]; then
    rm -rf "${USER_GTK3_DIR}"
    mkdir -p "${USER_GTK3_DIR}"
    cp -a "${BACKUP_DIR}/gtk-3.0/." "${USER_GTK3_DIR}/"
  fi
  rm -f "${USER_APPS_DIR}/aglassdesk-settings.desktop" \
        "${USER_BG_PROPS_DIR}/aglassdesk-mac-wallpapers.xml"
fi

if [[ "${PURGE}" == "true" ]]; then
  ag_info "Purging installed MacTahoe assets and AGlassDesk extension from user home ..."
  rm -rf "${USER_EXT_DIR}"
  rm -rf "${USER_BG_DIR}"
  rm -f "${USER_APPS_DIR}/aglassdesk-settings.desktop" \
        "${USER_BG_PROPS_DIR}/aglassdesk-mac-wallpapers.xml"
  for t in MacTahoe-Dark MacTahoe-Dark-hdpi MacTahoe-Dark-xhdpi MacTahoe-Light MacTahoe-Light-hdpi MacTahoe-Light-xhdpi; do
    rm -rf "${USER_THEMES_DIR:?}/${t}"
  done
  for ic in MacTahoe MacTahoe-dark MacTahoe-light MacTahoe-cursors MacTahoe-cursors-dark; do
    rm -rf "${USER_ICONS_DIR:?}/${ic}"
  done
fi

ag_ok "Desktop restored successfully."
