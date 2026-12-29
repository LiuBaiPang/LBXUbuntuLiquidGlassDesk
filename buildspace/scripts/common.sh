#!/usr/bin/env bash
# Shared constants and helpers for AGlassDesk scripts

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILDSPACE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ASSETS_DIR="${BUILDSPACE_DIR}/assets"
EXT_UUID="aglassdesk@aglassdesk.local"
EXT_SRC_DIR="${BUILDSPACE_DIR}/extension/${EXT_UUID}"
EXT_SCHEMA_ID="org.gnome.shell.extensions.aglassdesk"

USER_THEMES_DIR="${HOME}/.themes"
USER_ICONS_DIR="${HOME}/.local/share/icons"
USER_BG_DIR="${HOME}/.local/share/backgrounds/aglassdesk"
USER_BG_PROPS_DIR="${HOME}/.local/share/gnome-background-properties"
USER_APPS_DIR="${HOME}/.local/share/applications"
USER_EXT_DIR="${HOME}/.local/share/gnome-shell/extensions/${EXT_UUID}"
USER_GTK4_DIR="${HOME}/.config/gtk-4.0"
USER_GTK3_DIR="${HOME}/.config/gtk-3.0"
BACKUP_ROOT="${HOME}/.local/share/aglassdesk/backups"
MAC_WALLPAPER_DIR="/media/lbx/系统/Users/wo121/Pictures/MACwallpaper"

ag_info()  { printf '\033[1;34m[AGlassDesk]\033[0m %s\n' "$*"; }
ag_ok()    { printf '\033[1;32m[   OK    ]\033[0m %s\n' "$*"; }
ag_warn()  { printf '\033[1;33m[  WARN   ]\033[0m %s\n' "$*"; }
ag_err()   { printf '\033[1;31m[  ERROR  ]\033[0m %s\n' "$*" >&2; }

ag_ext_gsettings() {
  local schema_dir="${USER_EXT_DIR}/schemas"
  if [[ ! -f "${schema_dir}/gschemas.compiled" ]]; then
    schema_dir="${EXT_SRC_DIR}/schemas"
  fi
  gsettings --schemadir "${schema_dir}" "$@"
}

ag_has_schema() {
  gsettings list-schemas 2>/dev/null | grep -qx "$1"
}
