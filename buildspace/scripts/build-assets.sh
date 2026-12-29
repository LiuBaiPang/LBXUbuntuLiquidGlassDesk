#!/usr/bin/env bash
# Reproducible zero-sudo builder for MacTahoe Dark/Light themes (GNOME 46, --blur, --right),
# GTK4/libadwaita assets, icons, cursors, wallpapers, and compiled extension GSettings schema.

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

VENDOR_DIR="${BUILDSPACE_DIR}/vendor"
TOOLS_DIR="${BUILDSPACE_DIR}/.tools"
SANDBOX="${BUILDSPACE_DIR}/.sandbox_home"

cleanup_sandbox() {
  rm -rf "${SANDBOX}"
}
trap cleanup_sandbox EXIT

mkdir -p "${VENDOR_DIR}" "${TOOLS_DIR}/deb" "${TOOLS_DIR}/root" \
         "${ASSETS_DIR}"/{themes,icons,cursors,wallpapers,gtk4/dark,gtk4/light}

# 1. Clone upstream MacTahoe theme & icon repos if not present
if [[ ! -d "${VENDOR_DIR}/MacTahoe-gtk-theme/.git" ]]; then
  ag_info "Cloning vinceliuice/MacTahoe-gtk-theme ..."
  git clone --depth=1 https://github.com/vinceliuice/MacTahoe-gtk-theme.git "${VENDOR_DIR}/MacTahoe-gtk-theme"
fi
if [[ ! -d "${VENDOR_DIR}/MacTahoe-icon-theme/.git" ]]; then
  ag_info "Cloning vinceliuice/MacTahoe-icon-theme ..."
  git clone --depth=1 https://github.com/vinceliuice/MacTahoe-icon-theme.git "${VENDOR_DIR}/MacTahoe-icon-theme"
fi

# 2. Ensure sassc, glib-compile-resources, xmllint are available (download locally into .tools if missing)
if ! command -v sassc >/dev/null 2>&1 || ! command -v glib-compile-resources >/dev/null 2>&1 || ! command -v xmllint >/dev/null 2>&1; then
  if [[ ! -x "${TOOLS_DIR}/root/usr/bin/sassc" ]]; then
    ag_info "Downloading local build tools (sassc, libsass1, libglib2.0-dev-bin, libxml2-utils) into .tools (zero sudo)..."
    (
      cd "${TOOLS_DIR}/deb"
      apt-get download sassc libsass1 libglib2.0-dev-bin libxml2-utils
      for deb in *.deb; do
        dpkg-deb -x "${deb}" "${TOOLS_DIR}/root"
      done
    )
  fi
  export PATH="${TOOLS_DIR}/root/usr/bin:${PATH}"
  export LD_LIBRARY_PATH="${TOOLS_DIR}/root/usr/lib/x86_64-linux-gnu:${LD_LIBRARY_PATH:-}"
fi

# 3. Build MacTahoe Dark & Light themes inside sandboxed HOME
rm -rf "${SANDBOX}"
mkdir -p "${SANDBOX}/.config/gtk-4.0" "${SANDBOX}/.local/share" "${SANDBOX}/.local/bin"

ag_info "Building MacTahoe-Dark & MacTahoe-Light (GNOME 46, --blur, --right) ..."
(
  cd "${VENDOR_DIR}/MacTahoe-gtk-theme"
  HOME="${SANDBOX}" XDG_CONFIG_HOME="${SANDBOX}/.config" XDG_DATA_HOME="${SANDBOX}/.local/share" \
    ./install.sh -d "${ASSETS_DIR}/themes" -n MacTahoe -c dark -c light -o normal -b --right --shell -i apple -p default
)

ag_info "Preparing GTK4 / libadwaita Dark & Light overlays ..."
rm -rf "${ASSETS_DIR}/gtk4/dark" "${ASSETS_DIR}/gtk4/light"
mkdir -p "${ASSETS_DIR}/gtk4/dark" "${ASSETS_DIR}/gtk4/light"
cp -a "${ASSETS_DIR}/themes/MacTahoe-Dark/gtk-4.0/." "${ASSETS_DIR}/gtk4/dark/"
cp -a "${ASSETS_DIR}/themes/MacTahoe-Light/gtk-4.0/." "${ASSETS_DIR}/gtk4/light/"

# 4. Build MacTahoe icons
ag_info "Building MacTahoe icons (Dark & Light) ..."
(
  cd "${VENDOR_DIR}/MacTahoe-icon-theme"
  HOME="${SANDBOX}" XDG_CONFIG_HOME="${SANDBOX}/.config" XDG_DATA_HOME="${SANDBOX}/.local/share" \
    ./install.sh -d "${ASSETS_DIR}/icons" -n MacTahoe -t default
)

# 5. Copy cursors & wallpapers
ag_info "Copying cursors and day/night wallpapers ..."
rm -rf "${ASSETS_DIR}/cursors/MacTahoe-cursors" "${ASSETS_DIR}/cursors/MacTahoe-cursors-dark"
cp -a "${VENDOR_DIR}/MacTahoe-icon-theme/cursors/dist" "${ASSETS_DIR}/cursors/MacTahoe-cursors"
cp -a "${VENDOR_DIR}/MacTahoe-icon-theme/cursors/dist-dark" "${ASSETS_DIR}/cursors/MacTahoe-cursors-dark"
cp -f "${VENDOR_DIR}/MacTahoe-gtk-theme/wallpaper/MacTahoe-day.jpeg" "${ASSETS_DIR}/wallpapers/MacTahoe-day.jpeg"
cp -f "${VENDOR_DIR}/MacTahoe-gtk-theme/wallpaper/MacTahoe-night.jpeg" "${ASSETS_DIR}/wallpapers/MacTahoe-night.jpeg"

# 6. Compile GNOME extension GSettings schema
ag_info "Compiling AGlassDesk GSettings schema ..."
glib-compile-schemas --strict "${EXT_SRC_DIR}/schemas"

ag_ok "All AGlassDesk assets built successfully into ${ASSETS_DIR}."
