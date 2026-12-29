#!/usr/bin/env bash
# Backup current GNOME desktop appearance, Dock, WM, and GTK4 config.
# Read-only with respect to desktop settings; writes snapshot under ~/.local/share/aglassdesk/backups/

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

DEST_DIR=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dest)
      DEST_DIR="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: $(basename "$0") [--dest BACKUP_DIR]"
      exit 0 ;;
    *)
      ag_err "Unknown option: $1"; exit 1 ;;
  esac
done

TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
if [[ -z "${DEST_DIR}" ]]; then
  DEST_DIR="${BACKUP_ROOT}/${TIMESTAMP}"
fi

mkdir -p "${DEST_DIR}"

ag_info "Backing up current GNOME desktop configuration to ${DEST_DIR} ..."

dconf dump /org/gnome/desktop/interface/       > "${DEST_DIR}/dconf-interface.ini" || true
dconf dump /org/gnome/desktop/wm/preferences/  > "${DEST_DIR}/dconf-wm.ini" || true
dconf dump /org/gnome/desktop/background/      > "${DEST_DIR}/dconf-background.ini" || true
dconf dump /org/gnome/shell/                   > "${DEST_DIR}/dconf-shell.ini" || true
dconf dump /org/gnome/shell/extensions/dash-to-dock/ > "${DEST_DIR}/dconf-dash-to-dock.ini" || true
dconf dump /org/gnome/terminal/legacy/profiles:/ > "${DEST_DIR}/dconf-terminal-profiles.ini" || true

if [[ -d "${USER_GTK4_DIR}" ]]; then
  mkdir -p "${DEST_DIR}/gtk-4.0"
  cp -a "${USER_GTK4_DIR}/." "${DEST_DIR}/gtk-4.0/"
  echo "existed=true" > "${DEST_DIR}/gtk4-state.txt"
else
  echo "existed=false" > "${DEST_DIR}/gtk4-state.txt"
fi

if [[ -d "${USER_GTK3_DIR}" ]]; then
  mkdir -p "${DEST_DIR}/gtk-3.0"
  cp -a "${USER_GTK3_DIR}/." "${DEST_DIR}/gtk-3.0/"
  echo "existed=true" > "${DEST_DIR}/gtk3-state.txt"
else
  echo "existed=false" > "${DEST_DIR}/gtk3-state.txt"
fi

{
  echo "timestamp=${TIMESTAMP}"
  echo "gnome_shell=$(gnome-shell --version 2>/dev/null || echo unknown)"
  echo "session_type=${XDG_SESSION_TYPE:-unknown}"
  echo "enabled_extensions=$(gsettings get org.gnome.shell enabled-extensions 2>/dev/null || echo '[]')"
} > "${DEST_DIR}/metadata.txt"

if [[ "${DEST_DIR}" == "${BACKUP_ROOT}/${TIMESTAMP}" ]]; then
  ln -sfn "${DEST_DIR}" "${BACKUP_ROOT}/latest"
fi

ag_ok "Backup completed: ${DEST_DIR}"
