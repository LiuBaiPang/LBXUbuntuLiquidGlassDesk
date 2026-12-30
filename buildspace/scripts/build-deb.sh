#!/usr/bin/env bash
# Build Ubuntu 24.04 LTS (GNOME Shell 46) one-click Debian installer (.deb)
# and standalone GNOME Shell extension zip into ../buildspace-release/

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

PROJECT_ROOT="$(cd "${BUILDSPACE_DIR}/.." && pwd)"
RELEASE_ROOT="${PROJECT_ROOT}/buildspace-release"
VERSION_FILE="${BUILDSPACE_DIR}/VERSION"

if [[ ! -f "${VERSION_FILE}" ]]; then
  ag_err "Missing VERSION file at ${VERSION_FILE}"
  exit 1
fi

VERSION="$(tr -d '[:space:]' < "${VERSION_FILE}")"
if [[ -z "${VERSION}" ]]; then
  ag_err "VERSION file is empty"
  exit 1
fi

OUT_DIR="${RELEASE_ROOT}/output/AGlassDesk_v${VERSION}"
DEB_NAME="aglassdesk_${VERSION}_all.deb"
ZIP_NAME="${EXT_UUID}.shell-extension.zip"

ag_info "Building AGlassDesk v${VERSION} release artifacts for Ubuntu 24.04 LTS ..."

# Ensure compiled GSettings schema and built theme/icon/cursor assets exist
if [[ ! -d "${ASSETS_DIR}/themes/MacTahoe-Dark" || ! -d "${ASSETS_DIR}/icons/MacTahoe-dark" ]]; then
  ag_info "Assets not yet built; running build-assets.sh first ..."
  "${SCRIPT_DIR}/build-assets.sh"
fi
glib-compile-schemas "${EXT_SRC_DIR}/schemas"

STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aglassdesk-deb.XXXXXX")"
trap 'rm -rf "${STAGE_DIR}"' EXIT

PKG_ROOT="${STAGE_DIR}/aglassdesk_${VERSION}_all"
mkdir -p \
  "${PKG_ROOT}/DEBIAN" \
  "${PKG_ROOT}/usr/bin" \
  "${PKG_ROOT}/usr/share/themes" \
  "${PKG_ROOT}/usr/share/icons" \
  "${PKG_ROOT}/usr/share/backgrounds/aglassdesk/mac-wallpapers" \
  "${PKG_ROOT}/usr/share/gnome-background-properties" \
  "${PKG_ROOT}/usr/share/aglassdesk/gtk4" \
  "${PKG_ROOT}/usr/share/gnome-shell/extensions/${EXT_UUID}" \
  "${PKG_ROOT}/usr/share/glib-2.0/schemas" \
  "${PKG_ROOT}/usr/share/applications" \
  "${PKG_ROOT}/usr/share/doc/aglassdesk" \
  "${PKG_ROOT}/etc/xdg/autostart"

# 1. Copy MacTahoe Dark & Light themes (+ HiDPI variants)
ag_info "Staging MacTahoe Dark/Light GTK & GNOME Shell themes ..."
for t in MacTahoe-Dark MacTahoe-Dark-hdpi MacTahoe-Dark-xhdpi MacTahoe-Light MacTahoe-Light-hdpi MacTahoe-Light-xhdpi; do
  if [[ -d "${ASSETS_DIR}/themes/${t}" ]]; then
    cp -a "${ASSETS_DIR}/themes/${t}" "${PKG_ROOT}/usr/share/themes/${t}"
  fi
done

# 2. Copy MacTahoe icons & cursors
ag_info "Staging MacTahoe icons and cursors ..."
for ic in MacTahoe MacTahoe-dark MacTahoe-light; do
  if [[ -d "${ASSETS_DIR}/icons/${ic}" ]]; then
    cp -a "${ASSETS_DIR}/icons/${ic}" "${PKG_ROOT}/usr/share/icons/${ic}"
  fi
done
for cur in MacTahoe-cursors MacTahoe-cursors-dark; do
  if [[ -d "${ASSETS_DIR}/cursors/${cur}" ]]; then
    cp -a "${ASSETS_DIR}/cursors/${cur}" "${PKG_ROOT}/usr/share/icons/${cur}"
  fi
done

# 3. Copy GTK4 Dark/Light assets template
ag_info "Staging GTK4/Libadwaita theme bundles ..."
cp -a "${ASSETS_DIR}/gtk4/dark" "${PKG_ROOT}/usr/share/aglassdesk/gtk4/dark"
cp -a "${ASSETS_DIR}/gtk4/light" "${PKG_ROOT}/usr/share/aglassdesk/gtk4/light"

# 4. Copy default Tahoe Day/Night + official Apple macOS 4K wallpaper collection
ag_info "Staging Apple macOS 4K wallpaper collection ..."
cp -f "${ASSETS_DIR}/wallpapers/MacTahoe-day.jpeg" "${PKG_ROOT}/usr/share/backgrounds/aglassdesk/MacTahoe-day.jpeg"
cp -f "${ASSETS_DIR}/wallpapers/MacTahoe-night.jpeg" "${PKG_ROOT}/usr/share/backgrounds/aglassdesk/MacTahoe-night.jpeg"

if [[ -d "${MAC_WALLPAPER_DIR}" ]]; then
  find "${MAC_WALLPAPER_DIR}" -maxdepth 1 -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' \) \
    -exec cp -f {} "${PKG_ROOT}/usr/share/backgrounds/aglassdesk/mac-wallpapers/" \;
fi
# Ensure at least Tahoe Day/Night exist inside mac-wallpapers fallback gallery
if [[ -z "$(ls -A "${PKG_ROOT}/usr/share/backgrounds/aglassdesk/mac-wallpapers" 2>/dev/null)" ]]; then
  cp -f "${ASSETS_DIR}/wallpapers/MacTahoe-day.jpeg" "${PKG_ROOT}/usr/share/backgrounds/aglassdesk/mac-wallpapers/01-macOS-Tahoe-Day.jpeg"
  cp -f "${ASSETS_DIR}/wallpapers/MacTahoe-night.jpeg" "${PKG_ROOT}/usr/share/backgrounds/aglassdesk/mac-wallpapers/02-macOS-Tahoe-Night.jpeg"
fi

python3 - "${PKG_ROOT}/usr/share/backgrounds/aglassdesk/mac-wallpapers" \
          "${PKG_ROOT}/usr/share/gnome-background-properties/aglassdesk-wallpapers.xml" <<'PY'
import html, os, re, sys
wp_src_dir, xml_out = sys.argv[1], sys.argv[2]
install_dir = '/usr/share/backgrounds/aglassdesk/mac-wallpapers'
files = sorted(
    f for f in os.listdir(wp_src_dir)
    if re.search(r'\.(jpe?g|png|webp)$', f, re.I)
)
lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE wallpapers SYSTEM "gnome-wp-list.dtd">',
    '<wallpapers>',
]
for fn in files:
    target_path = f'{install_dir}/{fn}'
    title = re.sub(r'^\d+-', '', os.path.splitext(fn)[0]).replace('-', ' ')
    lines.extend([
        '  <wallpaper deleted="false">',
        f'    <name>{html.escape(title)}</name>',
        f'    <filename>{html.escape(target_path)}</filename>',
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

# 5. Copy GNOME Shell 46 Liquid Glass extension & system GSettings schema
ag_info "Staging GNOME Shell 46 extension ${EXT_UUID} ..."
cp -a "${EXT_SRC_DIR}/." "${PKG_ROOT}/usr/share/gnome-shell/extensions/${EXT_UUID}/"
cp -f "${EXT_SRC_DIR}/schemas/${EXT_SCHEMA_ID}.gschema.xml" \
      "${PKG_ROOT}/usr/share/glib-2.0/schemas/${EXT_SCHEMA_ID}.gschema.xml"

if [[ -f "${PROJECT_ROOT}/README.md" ]]; then
  cp -f "${PROJECT_ROOT}/README.md" "${PKG_ROOT}/usr/share/doc/aglassdesk/README.md"
fi

# 6. Desktop Application Launcher & First-Login Autostart Entry
cat > "${PKG_ROOT}/usr/share/applications/aglassdesk-settings.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=液态玻璃与光效设置
Name[en_US]=Liquid Glass & Light Settings
Comment=调节 macOS 27 窗口与桌面透明度、Dock 山峰缩放、苹果官方壁纸与神奇灯窗口动画
Exec=/usr/bin/aglassdesk prefs
Icon=applications-graphics
Terminal=false
Categories=Settings;DesktopSettings;GTK;GNOME;
Keywords=设置;透明度;光效;液态玻璃;Dock;壁纸;动画;macOS;Liquid;Glass;
StartupNotify=true
EOF

cat > "${PKG_ROOT}/etc/xdg/autostart/aglassdesk-init.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=AGlassDesk First-Login Desktop Initializer
Comment=Automatically activates AGlassDesk Liquid Glass theme and GNOME 46 extension on login
Exec=/usr/bin/aglassdesk auto-init
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
OnlyShowIn=GNOME;ubuntu;
EOF

# 7. Generate /usr/bin/aglassdesk unified CLI
ag_info "Generating /usr/bin/aglassdesk CLI ..."
cat > "${PKG_ROOT}/usr/bin/aglassdesk" <<'EOF_CLI'
#!/usr/bin/env bash
# AGlassDesk CLI — Ubuntu 24.04 LTS (GNOME Shell 46) macOS 27 Liquid Glass Controller

set -euo pipefail

AG_VERSION="__AG_VERSION__"
EXT_UUID="aglassdesk@aglassdesk.local"
EXT_SCHEMA_ID="org.gnome.shell.extensions.aglassdesk"
SYS_EXT_DIR="/usr/share/gnome-shell/extensions/${EXT_UUID}"
SYS_GTK4_DIR="/usr/share/aglassdesk/gtk4"
SYS_BG_DIR="/usr/share/backgrounds/aglassdesk"

USER_EXT_DIR="${HOME}/.local/share/gnome-shell/extensions/${EXT_UUID}"
USER_GTK4_DIR="${HOME}/.config/gtk-4.0"
USER_GTK3_DIR="${HOME}/.config/gtk-3.0"
USER_CFG_DIR="${HOME}/.config/aglassdesk"
BACKUP_ROOT="${HOME}/.local/share/aglassdesk/backups"

ag_info()  { printf '\033[1;34m[AGlassDesk]\033[0m %s\n' "$*"; }
ag_ok()    { printf '\033[1;32m[   OK    ]\033[0m %s\n' "$*"; }
ag_warn()  { printf '\033[1;33m[  WARN   ]\033[0m %s\n' "$*"; }
ag_err()   { printf '\033[1;31m[  ERROR  ]\033[0m %s\n' "$*" >&2; }

ag_has_schema() {
  gsettings list-schemas 2>/dev/null | grep -qx "$1"
}

ag_ext_gsettings() {
  if ag_has_schema "${EXT_SCHEMA_ID}"; then
    gsettings "$@"
  elif [[ -f "${USER_EXT_DIR}/schemas/gschemas.compiled" ]]; then
    gsettings --schemadir "${USER_EXT_DIR}/schemas" "$@"
  else
    gsettings --schemadir "${SYS_EXT_DIR}/schemas" "$@"
  fi
}

do_backup() {
  local ts dest
  ts="$(date +%Y%m%d-%H%M%S)"
  dest="${BACKUP_ROOT}/${ts}"
  mkdir -p "${dest}"
  ag_info "Backing up original GNOME desktop configuration to ${dest} ..."

  if command -v dconf >/dev/null 2>&1; then
    dconf dump /org/gnome/desktop/interface/       > "${dest}/dconf-interface.ini" 2>/dev/null || true
    dconf dump /org/gnome/desktop/wm/preferences/  > "${dest}/dconf-wm.ini" 2>/dev/null || true
    dconf dump /org/gnome/desktop/background/      > "${dest}/dconf-background.ini" 2>/dev/null || true
    dconf dump /org/gnome/shell/                   > "${dest}/dconf-shell.ini" 2>/dev/null || true
    dconf dump /org/gnome/shell/extensions/dash-to-dock/ > "${dest}/dconf-dash-to-dock.ini" 2>/dev/null || true
    dconf dump /org/gnome/terminal/legacy/profiles:/ > "${dest}/dconf-terminal-profiles.ini" 2>/dev/null || true
  fi

  if [[ -d "${USER_GTK4_DIR}" ]]; then
    mkdir -p "${dest}/gtk-4.0"
    cp -a "${USER_GTK4_DIR}/." "${dest}/gtk-4.0/"
  fi
  if [[ -d "${USER_GTK3_DIR}" ]]; then
    mkdir -p "${dest}/gtk-3.0"
    cp -a "${USER_GTK3_DIR}/." "${dest}/gtk-3.0/"
  fi

  ln -sfn "${dest}" "${BACKUP_ROOT}/latest"
  ag_ok "Backup saved: ${dest}"
}

do_switch_mode() {
  local target="${1:-toggle}"
  local skip_wp="${2:-false}"

  if [[ "${target}" == "toggle" ]]; then
    local cur
    cur="$(gsettings get org.gnome.desktop.interface color-scheme 2>/dev/null || echo "'prefer-dark'")"
    if [[ "${cur}" == "'prefer-light'" ]]; then
      target="dark"
    else
      target="light"
    fi
  fi

  if [[ "${target}" != "dark" && "${target}" != "light" ]]; then
    ag_err "Invalid mode '${target}'; expected dark, light, or toggle."
    exit 1
  fi

  local color_scheme gtk_theme icon_theme cursor_theme gtk4_src preset
  local clarity refraction bezel blur dispersion fresnel specular edge_glow tint_opacity inner_shadow
  if [[ "${target}" == "dark" ]]; then
    color_scheme="prefer-dark"
    gtk_theme="MacTahoe-Dark"
    icon_theme="MacTahoe-dark"
    cursor_theme="MacTahoe-cursors-dark"
    gtk4_src="${SYS_GTK4_DIR}/dark"
    preset="tahoe-dark"
    clarity="0.62"; refraction="0.72"; bezel="20.0"; blur="12.0"; dispersion="0.28"
    fresnel="0.65"; specular="0.55"; edge_glow="0.34"; tint_opacity="0.30"; inner_shadow="0.22"
  else
    color_scheme="prefer-light"
    gtk_theme="MacTahoe-Light"
    icon_theme="MacTahoe-light"
    cursor_theme="MacTahoe-cursors"
    gtk4_src="${SYS_GTK4_DIR}/light"
    preset="tahoe-light"
    clarity="0.64"; refraction="0.70"; bezel="20.0"; blur="13.0"; dispersion="0.26"
    fresnel="0.72"; specular="0.60"; edge_glow="0.28"; tint_opacity="0.34"; inner_shadow="0.14"
  fi

  mkdir -p "${USER_GTK4_DIR}" "${USER_GTK3_DIR}"
  rm -rf "${USER_GTK4_DIR}/assets" "${USER_GTK4_DIR}/windows-assets" \
         "${USER_GTK4_DIR}/gtk.css" "${USER_GTK4_DIR}/gtk-dark.css" \
         "${USER_GTK4_DIR}/aglass-window.css"
  cp -a "${gtk4_src}/." "${USER_GTK4_DIR}/"

  local sidebar_opacity dark_hex light_hex is_dark_bool sync_mod
  sidebar_opacity="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" window-sidebar-opacity 2>/dev/null || echo "0.24")"
  dark_hex="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" dark-tint-color 2>/dev/null | tr -d "'" || echo "#161618")"
  light_hex="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" light-tint-color 2>/dev/null | tr -d "'" || echo "#f7f7f9")"
  is_dark_bool="$([[ "${target}" == "dark" ]] && echo "true" || echo "false")"
  sync_mod="${SYS_EXT_DIR}/lib/gtkGlassSync.js"
  [[ -f "${USER_EXT_DIR}/lib/gtkGlassSync.js" ]] && sync_mod="${USER_EXT_DIR}/lib/gtkGlassSync.js"

  python3 - "${sync_mod}" "${is_dark_bool}" "${sidebar_opacity}" "${dark_hex}" "${light_hex}" <<'PY' || true
import os, subprocess, sys, tempfile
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

  gsettings set org.gnome.desktop.interface color-scheme "${color_scheme}"
  gsettings set org.gnome.desktop.interface gtk-theme "${gtk_theme}"
  gsettings set org.gnome.desktop.interface icon-theme "${icon_theme}"
  gsettings set org.gnome.desktop.interface cursor-theme "${cursor_theme}"

  if [[ "${skip_wp}" == "false" && -f "${SYS_BG_DIR}/MacTahoe-night.jpeg" && -f "${SYS_BG_DIR}/MacTahoe-day.jpeg" ]]; then
    if [[ "${target}" == "dark" ]]; then
      gsettings set org.gnome.desktop.background picture-uri "file://${SYS_BG_DIR}/MacTahoe-night.jpeg"
      gsettings set org.gnome.desktop.background picture-uri-dark "file://${SYS_BG_DIR}/MacTahoe-night.jpeg"
    else
      gsettings set org.gnome.desktop.background picture-uri "file://${SYS_BG_DIR}/MacTahoe-day.jpeg"
      gsettings set org.gnome.desktop.background picture-uri-dark "file://${SYS_BG_DIR}/MacTahoe-night.jpeg"
    fi
    gsettings set org.gnome.desktop.background picture-options 'zoom' || true
  fi

  ag_ext_gsettings set "${EXT_SCHEMA_ID}" preset "${preset}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" appearance-mode "${target}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" glass-clarity "${clarity}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" refraction-strength "${refraction}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" bezel-width "${bezel}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" blur-radius "${blur}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" chromatic-dispersion "${dispersion}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" fresnel-gloss "${fresnel}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" specular-strength "${specular}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" edge-glow "${edge_glow}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" tint-opacity "${tint_opacity}"
  ag_ext_gsettings set "${EXT_SCHEMA_ID}" inner-shadow "${inner_shadow}"

  ag_ok "Appearance set to '${target}' (${gtk_theme} / ${preset})."
}

enable_extension_uuid() {
  gsettings set org.gnome.shell disable-user-extensions false >/dev/null 2>&1 || true
  if gnome-extensions info "${EXT_UUID}" >/dev/null 2>&1; then
    gnome-extensions enable "${EXT_UUID}" >/dev/null 2>&1 || true
  fi
  python3 - "${EXT_UUID}" <<'PY' || true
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
}

do_apply() {
  local mode="dark"
  local skip_backup="false"
  local skip_wp="false"

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --mode) mode="$2"; shift 2 ;;
      --no-backup) skip_backup="true"; shift ;;
      --skip-wallpaper) skip_wp="true"; shift ;;
      *) ag_err "Unknown apply option: $1"; exit 1 ;;
    esac
  done

  mkdir -p "${USER_CFG_DIR}"
  rm -f "${USER_CFG_DIR}/disabled-by-user"

  if [[ "${skip_backup}" == "false" && ! -e "${BACKUP_ROOT}/latest" ]]; then
    do_backup
  fi

  # If the user previously installed a manual local copy in ~/.local/share/gnome-shell/extensions,
  # sync it with the packaged system extension so an older copy never shadows /usr/share.
  if [[ -d "${USER_EXT_DIR}" && -d "${SYS_EXT_DIR}" ]]; then
    rm -rf "${USER_EXT_DIR}"
    cp -a "${SYS_EXT_DIR}" "${USER_EXT_DIR}"
    glib-compile-schemas "${USER_EXT_DIR}/schemas" >/dev/null 2>&1 || true
  fi

  gsettings set org.gnome.desktop.wm.preferences button-layout ':minimize,maximize,close' || true

  if ag_has_schema org.gnome.shell.extensions.dash-to-dock; then
    gsettings set org.gnome.shell.extensions.dash-to-dock dock-position 'BOTTOM' || true
    gsettings set org.gnome.shell.extensions.dash-to-dock extend-height false || true
    gsettings set org.gnome.shell.extensions.dash-to-dock dock-fixed true || true
    gsettings set org.gnome.shell.extensions.dash-to-dock autohide false || true
    gsettings set org.gnome.shell.extensions.dash-to-dock intellihide false || true
    gsettings set org.gnome.shell.extensions.dash-to-dock transparency-mode 'FIXED' || true
    gsettings set org.gnome.shell.extensions.dash-to-dock background-opacity 0.0 || true
    gsettings set org.gnome.shell.extensions.dash-to-dock dash-max-icon-size 48 || true
    gsettings set org.gnome.shell.extensions.dash-to-dock icon-size-fixed false || true
    gsettings set org.gnome.shell.extensions.dash-to-dock running-indicator-style 'DOTS' || true
    gsettings set org.gnome.shell.extensions.dash-to-dock show-apps-at-top false || true
    gsettings set org.gnome.shell.extensions.dash-to-dock custom-theme-shrink false || true
  fi

  # Pin Liquid Glass Settings app icon to Dock favorites
  python3 - <<'PY' || true
import ast, subprocess
raw = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', 'favorite-apps'], text=True).strip()
if raw.startswith('@as '):
    raw = raw[4:]
lst = ast.literal_eval(raw) if raw else []
app = 'aglassdesk-settings.desktop'
if app not in lst:
    if 'org.gnome.Settings.desktop' in lst:
        lst.insert(lst.index('org.gnome.Settings.desktop') + 1, app)
    else:
        lst.append(app)
    formatted = '[' + ', '.join(f"'{x}'" for x in lst) + ']'
    subprocess.check_call(['gsettings', 'set', 'org.gnome.shell', 'favorite-apps', formatted])
PY

  do_switch_mode "${mode}" "${skip_wp}"
  enable_extension_uuid
  date -Iseconds > "${USER_CFG_DIR}/initialized-${AG_VERSION}"
  ag_ok "AGlassDesk v${AG_VERSION} applied! (Log out & log back in once on Wayland if newly installed.)"
}

do_auto_init() {
  mkdir -p "${USER_CFG_DIR}"
  if [[ -f "${USER_CFG_DIR}/disabled-by-user" ]]; then
    exit 0
  fi
  if [[ -f "${USER_CFG_DIR}/initialized-${AG_VERSION}" ]]; then
    enable_extension_uuid
    exit 0
  fi

  if [[ -e "${BACKUP_ROOT}/latest" ]]; then
    local cur_mode
    cur_mode="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" appearance-mode 2>/dev/null | tr -d "'" || echo "dark")"
    [[ "${cur_mode}" != "light" ]] && cur_mode="dark"
    do_apply --mode "${cur_mode}" --no-backup --skip-wallpaper
  else
    do_apply --mode dark
  fi
}

do_restore() {
  local factory="false"
  local auto_fallback="false"
  local backup_dir="${BACKUP_ROOT}/latest"

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --from) backup_dir="$2"; shift 2 ;;
      --factory) factory="true"; shift ;;
      --auto-fallback) auto_fallback="true"; shift ;;
      *) ag_err "Unknown restore option: $1"; exit 1 ;;
    esac
  done

  mkdir -p "${USER_CFG_DIR}"
  date -Iseconds > "${USER_CFG_DIR}/disabled-by-user"

  if gnome-extensions info "${EXT_UUID}" >/dev/null 2>&1; then
    gnome-extensions disable "${EXT_UUID}" >/dev/null 2>&1 || true
  fi
  python3 - "${EXT_UUID}" <<'PY' || true
import ast, subprocess, sys
uuid = sys.argv[1]
raw = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'], text=True).strip()
if raw.startswith('@as '):
    raw = raw[4:]
lst = [x for x in (ast.literal_eval(raw) if raw else []) if x != uuid]
formatted = '[' + ', '.join(f"'{x}'" for x in lst) + ']'
subprocess.check_call(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', formatted])
PY

  if [[ "${factory}" == "false" && ! -d "${backup_dir}" ]]; then
    if [[ "${auto_fallback}" == "true" ]]; then
      factory="true"
    else
      ag_err "No backup found at ${backup_dir}. Pass --factory to reset to Ubuntu 24.04 defaults."
      exit 1
    fi
  fi

  if [[ "${factory}" == "true" ]]; then
    ag_info "Resetting desktop settings to stock Ubuntu 24.04 Yaru-dark defaults ..."
    gsettings set org.gnome.desktop.interface gtk-theme 'Yaru-dark' || true
    gsettings set org.gnome.desktop.interface icon-theme 'Yaru-dark' || true
    gsettings set org.gnome.desktop.interface cursor-theme 'Yaru' || true
    gsettings set org.gnome.desktop.interface color-scheme 'prefer-dark' || true
    gsettings set org.gnome.desktop.wm.preferences button-layout ':minimize,maximize,close' || true
    if ag_has_schema org.gnome.shell.extensions.dash-to-dock; then
      gsettings reset-recursively org.gnome.shell.extensions.dash-to-dock || true
    fi
    rm -rf "${USER_GTK4_DIR}/assets" "${USER_GTK4_DIR}/windows-assets" \
           "${USER_GTK4_DIR}/gtk.css" "${USER_GTK4_DIR}/gtk-dark.css" \
           "${USER_GTK4_DIR}/aglass-window.css" \
           "${USER_GTK3_DIR}/aglass-window.css"
  else
    ag_info "Restoring desktop configuration from ${backup_dir} ..."
    if command -v dconf >/dev/null 2>&1; then
      [[ -f "${backup_dir}/dconf-interface.ini" ]]    && dconf load /org/gnome/desktop/interface/ < "${backup_dir}/dconf-interface.ini" || true
      [[ -f "${backup_dir}/dconf-wm.ini" ]]           && dconf load /org/gnome/desktop/wm/preferences/ < "${backup_dir}/dconf-wm.ini" || true
      [[ -f "${backup_dir}/dconf-background.ini" ]]   && dconf load /org/gnome/desktop/background/ < "${backup_dir}/dconf-background.ini" || true
      [[ -f "${backup_dir}/dconf-dash-to-dock.ini" ]] && dconf load /org/gnome/shell/extensions/dash-to-dock/ < "${backup_dir}/dconf-dash-to-dock.ini" || true
      [[ -f "${backup_dir}/dconf-shell.ini" ]]        && dconf load /org/gnome/shell/ < "${backup_dir}/dconf-shell.ini" || true
      [[ -s "${backup_dir}/dconf-terminal-profiles.ini" ]] && dconf load /org/gnome/terminal/legacy/profiles:/ < "${backup_dir}/dconf-terminal-profiles.ini" || true
    fi
    rm -rf "${USER_GTK4_DIR}"
    if [[ -d "${backup_dir}/gtk-4.0" ]]; then
      mkdir -p "${USER_GTK4_DIR}"
      cp -a "${backup_dir}/gtk-4.0/." "${USER_GTK4_DIR}/"
    fi
    rm -f "${USER_GTK3_DIR}/aglass-window.css"
    if [[ -f "${USER_GTK3_DIR}/gtk.css" ]]; then
      sed -i '/AGlassDesk 3.0 Dynamic Window Glass Hook/d;/aglass-window\.css/d' "${USER_GTK3_DIR}/gtk.css" || true
    fi
    if [[ -d "${backup_dir}/gtk-3.0" ]]; then
      rm -rf "${USER_GTK3_DIR}"
      mkdir -p "${USER_GTK3_DIR}"
      cp -a "${backup_dir}/gtk-3.0/." "${USER_GTK3_DIR}/"
    fi
  fi

  ag_ok "Ubuntu 24.04 desktop restored."
}

CMD="${1:-help}"
shift || true

case "${CMD}" in
  apply)
    do_apply "$@" ;;
  auto-init)
    do_auto_init ;;
  switch-mode)
    MODE_ARG="${1:-toggle}"
    SKIP_WP_ARG="false"
    [[ "${2:-}" == "--skip-wallpaper" ]] && SKIP_WP_ARG="true"
    do_switch_mode "${MODE_ARG}" "${SKIP_WP_ARG}" ;;
  prefs)
    exec gnome-extensions prefs "${EXT_UUID}" ;;
  on|enable)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" enabled true
    ag_ok "Liquid Glass enabled." ;;
  off|disable)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" enabled false
    ag_ok "Liquid Glass paused." ;;
  toggle)
    CUR="$(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enabled)"
    [[ "${CUR}" == "true" ]] && ag_ext_gsettings set "${EXT_SCHEMA_ID}" enabled false \
                             || ag_ext_gsettings set "${EXT_SCHEMA_ID}" enabled true
    ag_ok "Liquid Glass enabled: $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enabled)" ;;
  ultra|dynamic)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" backdrop-mode 'dynamic'
    ag_ok "Rendering tier set to Ultra (dynamic)." ;;
  standard|eco)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" backdrop-mode 'eco'
    ag_ok "Rendering tier set to Standard (eco)." ;;
  lite)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" backdrop-mode 'lite'
    ag_ok "Rendering tier set to Lite." ;;
  clarity)
    ag_ext_gsettings set "${EXT_SCHEMA_ID}" glass-clarity "${1:-0.62}"
    ag_ok "macOS 27 clarity set to ${1:-0.62}." ;;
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
    ag_ok "Desktop widgets: $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enable-desktop-widgets)" ;;
  restore)
    do_restore "$@" ;;
  status|version|--version|-v)
    echo "AGlassDesk Version : ${AG_VERSION}"
    echo "Extension UUID     : ${EXT_UUID}"
    echo "Master Enabled     : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" enabled 2>/dev/null || echo unknown)"
    echo "Appearance Mode    : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" appearance-mode 2>/dev/null || echo unknown)"
    echo "Preset             : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" preset 2>/dev/null || echo unknown)"
    echo "Glass Clarity      : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" glass-clarity 2>/dev/null || echo unknown)"
    echo "Dark Tint Color    : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" dark-tint-color 2>/dev/null || echo unknown)"
    echo "Light Tint Color   : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" light-tint-color 2>/dev/null || echo unknown)"
    echo "Dock Magnification : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" dock-magnification 2>/dev/null || echo unknown)"
    echo "Dock Base Height   : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" dock-base-size 2>/dev/null || echo unknown)"
    echo "Dock Auto Shrink   : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" dock-auto-shrink 2>/dev/null || echo unknown)"
    echo "Dock Max Backdrop  : $(ag_ext_gsettings get "${EXT_SCHEMA_ID}" dock-maximized-backdrop 2>/dev/null || echo unknown)"
    ;;
  -h|--help|help|*)
    cat <<EOF
AGlassDesk v${AG_VERSION} — macOS 27 Liquid Glass Desktop for Ubuntu 24.04 LTS

Usage: aglassdesk <command> [options]

Commands:
  apply [--mode dark|light] [--skip-wallpaper]   Apply full macOS 27 Liquid Glass desktop
  switch-mode [dark|light|toggle]                Switch Dark Crystal <-> Light Quartz mode
  prefs                                          Open 5-tab GTK4 Liquid Glass & Dock Settings
  on | off | toggle                              Enable or pause Liquid Glass shaders
  ultra | standard | lite                        Select GPU rendering tier
  clarity <0.0..1.0>                             Adjust master glass clarity slider
  widgets [on|off|toggle]                        Toggle left 5-card system status widgets
  status                                         Print active version & GSettings state
  restore [--factory]                            Restore original Ubuntu 24.04 desktop
EOF
    ;;
esac
EOF_CLI

sed -i "s/__AG_VERSION__/${VERSION}/g" "${PKG_ROOT}/usr/bin/aglassdesk"
chmod 0755 "${PKG_ROOT}/usr/bin/aglassdesk"

# 8. Debian package metadata & maintainer scripts
INSTALLED_KB="$(du -sk "${PKG_ROOT}" | awk '{print $1}')"

cat > "${PKG_ROOT}/DEBIAN/control" <<EOF
Package: aglassdesk
Version: ${VERSION}
Section: gnome
Priority: optional
Architecture: all
Installed-Size: ${INSTALLED_KB}
Depends: gnome-shell (>= 46), gnome-shell (<< 47), libglib2.0-bin, dconf-cli, dconf-gsettings-backend | gsettings-backend, gjs, python3
Recommends: gnome-shell-extension-ubuntu-dock | gnome-shell-extension-dashtodock, gnome-tweaks
Maintainer: LBX <https://github.com/LiuBaiPang/LBXUbuntuLiquidGlassDesk>
Homepage: https://github.com/LiuBaiPang/LBXUbuntuLiquidGlassDesk
Description: macOS 27 Golden Gate x LBX Liquid Glass Desktop for Ubuntu 24.04
 Complete one-click macOS 27 Liquid Glass transformation suite for Ubuntu 24.04
 LTS (GNOME Shell 46 / Wayland). Includes real-time 289-point dual-pass GLSL
 Gaussian blur & circular-arc lens refraction across panels, menus, app windows,
 Control Center, notifications, and IBus candidate popups; macOS Mountain Peak
 Dock hover magnification, maximized-window dark ambient Dock gradient, and
 dynamic Dock height auto-compression; 5-card Bento system status widgets;
 GLSL Genie window animations; MacTahoe Dark/Light themes, icons, cursors,
 and 14 official Apple 4K macOS wallpapers.
EOF

cat > "${PKG_ROOT}/DEBIAN/conffiles" <<EOF
/etc/xdg/autostart/aglassdesk-init.desktop
EOF

cat > "${PKG_ROOT}/DEBIAN/postinst" <<'EOF'
#!/usr/bin/env bash
set -e

if [[ "${1:-}" == "configure" ]]; then
  if command -v glib-compile-schemas >/dev/null 2>&1; then
    glib-compile-schemas /usr/share/glib-2.0/schemas >/dev/null 2>&1 || true
    glib-compile-schemas /usr/share/gnome-shell/extensions/aglassdesk@aglassdesk.local/schemas >/dev/null 2>&1 || true
  fi
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    for ic in MacTahoe MacTahoe-dark MacTahoe-light; do
      if [[ -d "/usr/share/icons/${ic}" ]]; then
        gtk-update-icon-cache -f -t "/usr/share/icons/${ic}" >/dev/null 2>&1 || true
      fi
    done
  fi

  # Auto-initialize active desktop user sessions immediately (works for both
  # `sudo apt install ./aglassdesk_*.deb` and Ubuntu App Center GUI installs!)
  if command -v runuser >/dev/null 2>&1 && [[ -x /usr/bin/aglassdesk ]]; then
    for bus_sock in /run/user/*/bus; do
      [[ -S "${bus_sock}" ]] || continue
      uid="$(basename "$(dirname "${bus_sock}")")"
      [[ "${uid}" =~ ^[0-9]+$ ]] && (( uid >= 1000 )) || continue
      uname="$(getent passwd "${uid}" | cut -d: -f1 || true)"
      uhome="$(getent passwd "${uid}" | cut -d: -f6 || true)"
      [[ -n "${uname}" && -d "${uhome}" ]] || continue
      runuser -u "${uname}" -- env \
        HOME="${uhome}" \
        USER="${uname}" \
        LOGNAME="${uname}" \
        XDG_RUNTIME_DIR="/run/user/${uid}" \
        DBUS_SESSION_BUS_ADDRESS="unix:path=${bus_sock}" \
        /usr/bin/aglassdesk auto-init >/dev/null 2>&1 || true
    done
  fi
fi

exit 0
EOF

cat > "${PKG_ROOT}/DEBIAN/prerm" <<'EOF'
#!/usr/bin/env bash
set -e

# Only restore desktop settings on full package removal, NOT during upgrades!
if [[ "${1:-}" == "remove" ]]; then
  if command -v runuser >/dev/null 2>&1 && [[ -x /usr/bin/aglassdesk ]]; then
    for bus_sock in /run/user/*/bus; do
      [[ -S "${bus_sock}" ]] || continue
      uid="$(basename "$(dirname "${bus_sock}")")"
      [[ "${uid}" =~ ^[0-9]+$ ]] && (( uid >= 1000 )) || continue
      uname="$(getent passwd "${uid}" | cut -d: -f1 || true)"
      uhome="$(getent passwd "${uid}" | cut -d: -f6 || true)"
      [[ -n "${uname}" && -d "${uhome}" ]] || continue
      runuser -u "${uname}" -- env \
        HOME="${uhome}" \
        USER="${uname}" \
        LOGNAME="${uname}" \
        XDG_RUNTIME_DIR="/run/user/${uid}" \
        DBUS_SESSION_BUS_ADDRESS="unix:path=${bus_sock}" \
        /usr/bin/aglassdesk restore --auto-fallback >/dev/null 2>&1 || true
    done
  fi
fi

exit 0
EOF

cat > "${PKG_ROOT}/DEBIAN/postrm" <<'EOF'
#!/usr/bin/env bash
set -e

if command -v glib-compile-schemas >/dev/null 2>&1 && [[ -d /usr/share/glib-2.0/schemas ]]; then
  glib-compile-schemas /usr/share/glib-2.0/schemas >/dev/null 2>&1 || true
fi
if command -v update-desktop-database >/dev/null 2>&1 && [[ -d /usr/share/applications ]]; then
  update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
fi

exit 0
EOF

# Normalize permissions before building root-owned .deb
find "${PKG_ROOT}" -type d -exec chmod 0755 {} +
find "${PKG_ROOT}" -type f -exec chmod 0644 {} +
chmod 0755 \
  "${PKG_ROOT}/usr/bin/aglassdesk" \
  "${PKG_ROOT}/DEBIAN/postinst" \
  "${PKG_ROOT}/DEBIAN/prerm" \
  "${PKG_ROOT}/DEBIAN/postrm"

mkdir -p "${OUT_DIR}"

# 9. Build .deb package with xz compression & root:root ownership
ag_info "Packing ${OUT_DIR}/${DEB_NAME} ..."
dpkg-deb --build --root-owner-group -Zxz "${PKG_ROOT}" "${OUT_DIR}/${DEB_NAME}"

# 10. Pack standalone GNOME Shell extension zip
ag_info "Packing ${OUT_DIR}/${ZIP_NAME} ..."
python3 - "${EXT_SRC_DIR}" "${OUT_DIR}/${ZIP_NAME}" <<'PY'
import os, sys, zipfile
src_dir, out_zip = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for root, dirs, files in os.walk(src_dir):
        dirs.sort()
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, src_dir)
            zf.write(full, rel)
PY

# 11. Generate SHA256SUMS inside output/AGlassDesk_v<VERSION>/ and top-level convenience copy
(
  cd "${OUT_DIR}"
  sha256sum "${DEB_NAME}" "${ZIP_NAME}" > SHA256SUMS
)

cp -f "${OUT_DIR}/${DEB_NAME}" "${RELEASE_ROOT}/${DEB_NAME}"
(
  cd "${RELEASE_ROOT}"
  sha256sum "${DEB_NAME}" > SHA256SUMS
)

ag_ok "Release packages built successfully:"
ls -lh "${OUT_DIR}/${DEB_NAME}" "${OUT_DIR}/${ZIP_NAME}" "${OUT_DIR}/SHA256SUMS" "${RELEASE_ROOT}/${DEB_NAME}"
