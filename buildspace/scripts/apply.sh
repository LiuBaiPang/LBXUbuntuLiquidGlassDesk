#!/usr/bin/env bash
# Deploy and apply AGlassDesk (MacTahoe Dark+Light + GNOME 46 Liquid Glass extension)
# User preferences baked in:
#   - Both Dark & Light variants installed; default = Dark Liquid Glass
#   - Window buttons kept on top-right (:minimize,maximize,close)
#   - Bottom floating Dock always visible (not auto-hidden)
#   - Automatic pre-apply backup for 1-command rollback via restore.sh

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

MODE="dark"
DRY_RUN="false"
SKIP_BACKUP="false"
SKIP_WALLPAPER="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      MODE="$2"; shift 2 ;;
    --dry-run)
      DRY_RUN="true"; shift ;;
    --no-backup)
      SKIP_BACKUP="true"; shift ;;
    --skip-wallpaper)
      SKIP_WALLPAPER="true"; shift ;;
    -h|--help)
      cat <<EOF
Usage: $(basename "$0") [OPTIONS]
  --mode <dark|light>   Initial appearance mode (default: dark)
  --dry-run             Print planned actions without touching user desktop
  --no-backup           Skip automatic pre-apply backup
  --skip-wallpaper      Keep your existing desktop wallpaper
EOF
      exit 0 ;;
    *)
      ag_err "Unknown option: $1"; exit 1 ;;
  esac
done

if [[ "${MODE}" != "dark" && "${MODE}" != "light" ]]; then
  ag_err "Invalid --mode '${MODE}'; expected 'dark' or 'light'."
  exit 1
fi

# Verify built assets exist
for req in \
  "${ASSETS_DIR}/themes/MacTahoe-Dark/gnome-shell/gnome-shell.css" \
  "${ASSETS_DIR}/themes/MacTahoe-Light/gnome-shell/gnome-shell.css" \
  "${ASSETS_DIR}/icons/MacTahoe-dark/index.theme" \
  "${ASSETS_DIR}/icons/MacTahoe-light/index.theme" \
  "${ASSETS_DIR}/cursors/MacTahoe-cursors-dark/index.theme" \
  "${ASSETS_DIR}/gtk4/dark/gtk.css" \
  "${ASSETS_DIR}/gtk4/light/gtk.css" \
  "${EXT_SRC_DIR}/extension.js" \
  "${EXT_SRC_DIR}/schemas/gschemas.compiled"; do
  if [[ ! -e "${req}" ]]; then
    ag_err "Missing required build artifact: ${req}"
    exit 1
  fi
done

run_step() {
  if [[ "${DRY_RUN}" == "true" ]]; then
    printf '  [dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

if [[ "${DRY_RUN}" == "true" ]]; then
  ag_info "DRY-RUN mode enabled — no files or desktop settings will be changed."
fi

# 1. Automatic backup
if [[ "${SKIP_BACKUP}" == "false" ]]; then
  if [[ "${DRY_RUN}" == "true" ]]; then
    printf '  [dry-run] %s/backup.sh\n' "${SCRIPT_DIR}"
  else
    "${SCRIPT_DIR}/backup.sh"
  fi
fi

# 2. Install themes (both Dark & Light + HiDPI)
ag_info "Installing MacTahoe Dark & Light themes into ${USER_THEMES_DIR} ..."
run_step mkdir -p "${USER_THEMES_DIR}"
for t in MacTahoe-Dark MacTahoe-Dark-hdpi MacTahoe-Dark-xhdpi MacTahoe-Light MacTahoe-Light-hdpi MacTahoe-Light-xhdpi; do
  if [[ -d "${ASSETS_DIR}/themes/${t}" ]]; then
    run_step rm -rf "${USER_THEMES_DIR:?}/${t}"
    run_step cp -a "${ASSETS_DIR}/themes/${t}" "${USER_THEMES_DIR}/${t}"
  fi
done

# 3. Install icons & cursors
ag_info "Installing MacTahoe icons and cursors into ${USER_ICONS_DIR} ..."
run_step mkdir -p "${USER_ICONS_DIR}"
for ic in MacTahoe MacTahoe-dark MacTahoe-light; do
  if [[ -d "${ASSETS_DIR}/icons/${ic}" ]]; then
    run_step rm -rf "${USER_ICONS_DIR:?}/${ic}"
    run_step cp -a "${ASSETS_DIR}/icons/${ic}" "${USER_ICONS_DIR}/${ic}"
  fi
done
for cur in MacTahoe-cursors MacTahoe-cursors-dark; do
  if [[ -d "${ASSETS_DIR}/cursors/${cur}" ]]; then
    run_step rm -rf "${USER_ICONS_DIR:?}/${cur}"
    run_step cp -a "${ASSETS_DIR}/cursors/${cur}" "${USER_ICONS_DIR}/${cur}"
  fi
done

# 4. Install wallpapers & register official Apple macOS wallpaper collection in GNOME Settings
ag_info "Installing MacTahoe day/night wallpapers into ${USER_BG_DIR} ..."
run_step mkdir -p "${USER_BG_DIR}"
run_step cp -f "${ASSETS_DIR}/wallpapers/MacTahoe-day.jpeg" "${USER_BG_DIR}/MacTahoe-day.jpeg"
run_step cp -f "${ASSETS_DIR}/wallpapers/MacTahoe-night.jpeg" "${USER_BG_DIR}/MacTahoe-night.jpeg"

if [[ "${DRY_RUN}" == "false" && -d "${MAC_WALLPAPER_DIR}" ]]; then
  ag_info "Registering Apple macOS 4K wallpapers from ${MAC_WALLPAPER_DIR} into GNOME Appearance Settings ..."
  mkdir -p "${USER_BG_PROPS_DIR}"
  python3 - "${MAC_WALLPAPER_DIR}" "${USER_BG_PROPS_DIR}/aglassdesk-mac-wallpapers.xml" <<'PY'
import glob, html, os, re, sys
wp_dir, xml_out = sys.argv[1], sys.argv[2]
files = sorted(
    f for f in os.listdir(wp_dir)
    if re.search(r'\.(jpe?g|png|webp)$', f, re.I)
)
lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE wallpapers SYSTEM "gnome-wp-list.dtd">',
    '<wallpapers>',
]
for fn in files:
    full = os.path.join(wp_dir, fn)
    title = re.sub(r'^\d+-', '', os.path.splitext(fn)[0]).replace('-', ' ')
    esc_title = html.escape(title)
    esc_path = html.escape(full)
    lines.extend([
        '  <wallpaper deleted="false">',
        f'    <name>{esc_title}</name>',
        f'    <filename>{esc_path}</filename>',
        '    <options>zoom</options>',
        '    <shade_type>solid</shade_type>',
        '    <pcolor>#0e1628</pcolor>',
        '    <scolor>#0e1628</scolor>',
        '  </wallpaper>',
    ])
lines.append('</wallpapers>\n')
with open(xml_out, 'w', encoding='utf-8') as f:
    f.write('\n'.join(lines))
PY
fi

# 5. Install GNOME Shell 46 Liquid Glass extension + Desktop Settings App Launcher
ag_info "Installing GNOME 46 extension ${EXT_UUID} into ${USER_EXT_DIR} ..."
run_step mkdir -p "$(dirname "${USER_EXT_DIR}")" "${USER_APPS_DIR}"
run_step rm -rf "${USER_EXT_DIR}"
run_step cp -a "${EXT_SRC_DIR}" "${USER_EXT_DIR}"
run_step glib-compile-schemas "${USER_EXT_DIR}/schemas"

if [[ "${DRY_RUN}" == "false" ]]; then
  FIRST_LAUNCHER_INSTALL="false"
  if [[ ! -f "${USER_APPS_DIR}/aglassdesk-settings.desktop" ]]; then
    FIRST_LAUNCHER_INSTALL="true"
  fi
  cat > "${USER_APPS_DIR}/aglassdesk-settings.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=液态玻璃与光效设置
Name[en_US]=Liquid Glass & Light Settings
Comment=调节 macOS 27 窗口与桌面透明度、透镜折射光效、苹果官方壁纸与神奇灯窗口动画
Exec=gnome-extensions prefs ${EXT_UUID}
Icon=applications-graphics
Terminal=false
Categories=Settings;DesktopSettings;GTK;GNOME;
Keywords=设置;透明度;光效;液态玻璃;壁纸;动画;macOS;Liquid;Glass;
StartupNotify=true
EOF
  # Pin Settings launcher to Dock favorite-apps ONLY on initial install (respect user unpinning!)
  if [[ "${FIRST_LAUNCHER_INSTALL}" == "true" ]]; then
    python3 - <<'PY' || true
import ast, subprocess
raw = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', 'favorite-apps'], text=True).strip()
if raw.startswith('@as '):
    raw = raw[4:]
lst = ast.literal_eval(raw) if raw else []
app = 'aglassdesk-settings.desktop'
if app not in lst:
    if 'org.gnome.Settings.desktop' in lst:
        idx = lst.index('org.gnome.Settings.desktop') + 1
        lst.insert(idx, app)
    else:
        lst.append(app)
    formatted = '[' + ', '.join(f"'{x}'" for x in lst) + ']'
    subprocess.check_call(['gsettings', 'set', 'org.gnome.shell', 'favorite-apps', formatted])
PY
  fi
fi

# 6. Apply layout preferences: right-side window buttons + permanent bottom floating Dock
ag_info "Configuring window buttons (top-right) and bottom floating Dock (always visible) ..."
run_step gsettings set org.gnome.desktop.wm.preferences button-layout ':minimize,maximize,close'

if ag_has_schema org.gnome.shell.extensions.dash-to-dock; then
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock dock-position 'BOTTOM'
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock extend-height false
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock dock-fixed true
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock autohide false
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock intellihide false
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock transparency-mode 'FIXED'
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock background-opacity 0.0
  CUR_DOCK_BASE="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" dock-base-size 2>/dev/null || echo "48")"
  if [[ ! "${CUR_DOCK_BASE}" =~ ^[0-9]+$ ]]; then
    CUR_DOCK_BASE=48
  fi
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock dash-max-icon-size "${CUR_DOCK_BASE}"
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock icon-size-fixed false
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock running-indicator-style 'DOTS'
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock show-apps-at-top false
  run_step gsettings set org.gnome.shell.extensions.dash-to-dock custom-theme-shrink false
else
  ag_warn "dash-to-dock/ubuntu-dock schema not found; skipping dock layout keys."
fi

# 7. Apply dark or light appearance (GTK3, GTK4/libadwaita, icons, cursors, wallpaper, extension preset)
ag_info "Applying '${MODE}' appearance mode ..."
if [[ "${DRY_RUN}" == "true" ]]; then
  printf '  [dry-run] %s/switch-mode.sh %s %s\n' "${SCRIPT_DIR}" "${MODE}" "$([[ "${SKIP_WALLPAPER}" == "true" ]] && echo '--skip-wallpaper')"
else
  if [[ "${SKIP_WALLPAPER}" == "true" ]]; then
    "${SCRIPT_DIR}/switch-mode.sh" "${MODE}" --skip-wallpaper
  else
    "${SCRIPT_DIR}/switch-mode.sh" "${MODE}"
  fi
fi

# 8. Enable the Liquid Glass extension
ag_info "Enabling GNOME Shell extension ${EXT_UUID} ..."
if [[ "${DRY_RUN}" == "true" ]]; then
  printf '  [dry-run] gnome-extensions enable %s\n' "${EXT_UUID}"
else
  # Ensure GNOME Shell allows user extensions and add UUID to enabled-extensions
  gsettings set org.gnome.shell disable-user-extensions false || true
  if gnome-extensions info "${EXT_UUID}" >/dev/null 2>&1; then
    gnome-extensions enable "${EXT_UUID}" || true
  else
    # On Wayland, newly copied extensions are recognized after next login;
    # pre-register in enabled-extensions so it activates automatically on login.
    python3 - "${EXT_UUID}" <<'PY'
import ast, subprocess, sys
uuid = sys.argv[1]
raw = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'], text=True).strip()
if raw.startswith('@as '):
    raw = raw[4:]
lst = ast.literal_eval(raw) if raw else []
if uuid not in lst:
    lst.append(uuid)
    formatted = '[' + ', '.join(f"'{x}'" for x in lst) + ']'
    subprocess.check_call(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', formatted])
PY
    ag_warn "Wayland 注意：首次安装新扩展需注销并重新登录一次，登录后液态玻璃效果将自动激活。"
  fi
fi

ag_ok "AGlassDesk applied successfully (mode: ${MODE})."
echo "  - 切换深浅色：${SCRIPT_DIR}/switch-mode.sh toggle"
echo "  - 调参面板  ：${SCRIPT_DIR}/toggle-glass.sh prefs"
echo "  - 一键还原  ：${SCRIPT_DIR}/restore.sh"
