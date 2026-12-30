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
mkdir -p "${SB}/home/.config/gtk-4.0" "${SB}/home/.config/gtk-3.0"
if [[ "${MODE}" == "light" ]]; then
  cp -a "${B}/assets/gtk4/light/." "${SB}/home/.config/gtk-4.0/"
else
  cp -a "${B}/assets/gtk4/dark/." "${SB}/home/.config/gtk-4.0/"
fi

# Helper GTK4 Wayland test windows (1px high-contrast IDE text backdrop + translucent Settings split-sidebar window)
cat > "${SB}/test-windows.mjs" <<'EOF_HELPER'
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import GLib from 'gi://GLib';

Adw.init();
const loop = GLib.MainLoop.new(null, false);

// 1. High-contrast dark IDE backdrop filled with sharp white text & colorful calibration stripes
const bgWin = new Gtk.Window({
    title: 'IDE-Backdrop-Contrast-Test',
    default_width: 1080,
    default_height: 760,
});
const bgCss = new Gtk.CssProvider();
bgCss.load_from_string(`
  .ide-bg { background-color: #090b10; color: #f8fafc; font-family: monospace; font-size: 13pt; padding: 14px; }
  .stripe-blue { background: linear-gradient(90deg, #0A84FF, #5E5CE6, #FF375F, #30D158); min-height: 22px; border-radius: 6px; margin: 6px 0; }
`);
Gtk.StyleContext.add_provider_for_display(bgWin.get_display(), bgCss, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

const bgBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4, hexpand: true, vexpand: true });
bgBox.add_css_class('ide-bg');
for (let i = 0; i < 24; i++) {
    if (i % 5 === 2) {
        const bar = new Gtk.Box();
        bar.add_css_class('stripe-blue');
        bgBox.append(bar);
    }
    const lbl = new Gtk.Label({
        label: `[Line ${String(i + 1).padStart(2, '0')}] AGlassDesk 3.0 Liquid Glass 折射与高斯磨砂对比背景文本 · Settings / Files / Terminal Glass Test`,
        xalign: 0,
    });
    bgBox.append(lbl);
}
bgWin.set_child(bgBox);
bgWin.present();

// 2. Translucent GTK4 / Libadwaita Settings split-sidebar window (org.gnome.Settings simulation)
const app = new Adw.Application({ application_id: 'org.gnome.Settings' });
app.connect('activate', () => {
    const win = new Adw.ApplicationWindow({
        application: app,
        title: '设置 · Settings-Glass',
        default_width: 980,
        default_height: 640,
    });

    const split = new Adw.NavigationSplitView({
        min_sidebar_width: 240,
        max_sidebar_width: 260,
    });

    const sideToolbar = new Adw.ToolbarView();
    sideToolbar.add_top_bar(new Adw.HeaderBar({
        show_end_title_buttons: false,
        title_widget: new Gtk.Label({ label: '设置', css_classes: ['title'] }),
    }));
    const list = new Gtk.ListBox({ css_classes: ['navigation-sidebar'] });
    for (const item of ['Wi-Fi', '网络', '蓝牙', '外观与壁纸', '通知', '搜索', '多任务', '鼠标与触摸板', '键盘', '系统']) {
        const row = new Gtk.ListBoxRow();
        const box = new Gtk.Box({ spacing: 10, margin_top: 8, margin_bottom: 8, margin_start: 12, margin_end: 12 });
        box.append(new Gtk.Label({ label: item, xalign: 0 }));
        row.set_child(box);
        list.append(row);
    }
    sideToolbar.set_content(list);
    split.set_sidebar(new Adw.NavigationPage({ title: '设置', child: sideToolbar }));

    const contentToolbar = new Adw.ToolbarView();
    contentToolbar.add_top_bar(new Adw.HeaderBar({
        title_widget: new Gtk.Label({ label: 'Wi-Fi', css_classes: ['title'] }),
    }));
    const page = new Adw.PreferencesPage();
    const grp = new Adw.PreferencesGroup({ title: '可见网络', description: '右侧内容区保持清晰实色底，左侧边栏呈现真实液态玻璃折射与柔焦光效' });
    grp.add(new Adw.SwitchRow({ title: 'Wi-Fi', active: true }));
    grp.add(new Adw.ActionRow({ title: 'sdu_net 1', subtitle: '已连接 · 5 GHz' }));
    grp.add(new Adw.ActionRow({ title: 'ZTE-SDUUAV_Lab-5G-wifi5', subtitle: '信号极佳' }));
    page.add(grp);
    contentToolbar.set_content(page);
    split.set_content(new Adw.NavigationPage({ title: 'Wi-Fi', child: contentToolbar }));

    win.set_content(split);
    win.present();
});
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 450, () => {
    app.run([]);
    return GLib.SOURCE_REMOVE;
});
loop.run();
EOF_HELPER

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
    AG_ONLY_GENIE="${AG_ONLY_GENIE:-0}" \
    AGLASSDESK_TEST_WINDOWS_MJS="${SB}/test-windows.mjs" \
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
    for i in \$(seq 1 110); do
      grep -q 'AGlassDesk-debug: done' '${OUT}/shell.log' 2>/dev/null && break
      sleep 0.5
    done
    kill -TERM \$PID 2>/dev/null || true
    wait \$PID 2>/dev/null || true
  " >/dev/null 2>&1 || true

grep -iE "aglass" "${OUT}/shell.log" | head -n 30 || true
ls -la "${OUT}"/*.png 2>/dev/null || echo "NO SCREENSHOTS PRODUCED"
