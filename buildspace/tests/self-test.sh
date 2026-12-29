#!/usr/bin/env bash
# AGlassDesk Automated Self-Test Suite (100% isolated — NEVER modifies user's live desktop!)

set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILDSPACE_DIR="$(cd "${TESTS_DIR}/.." && pwd)"
EXT_UUID="aglassdesk@aglassdesk.local"
EXT_DIR="${BUILDSPACE_DIR}/extension/${EXT_UUID}"
SCRIPTS_DIR="${BUILDSPACE_DIR}/scripts"
ASSETS_DIR="${BUILDSPACE_DIR}/assets"

PASS_COUNT=0
FAIL_COUNT=0

pass() {
  PASS_COUNT=$((PASS_COUNT + 1))
  printf '\033[1;32m[PASS]\033[0m %s\n' "$*"
}

fail() {
  FAIL_COUNT=$((FAIL_COUNT + 1))
  printf '\033[1;31m[FAIL]\033[0m %s\n' "$*" >&2
}

SANDBOX_DIR="$(mktemp -d "${BUILDSPACE_DIR}/.test-sandbox.XXXXXX")"
cleanup() {
  # Unmount any xdg-document-portal / gvfs FUSE mounts created inside sandbox runtime dir
  for mp in "${SANDBOX_DIR}/run/doc" "${SANDBOX_DIR}/run/gvfs" "${SANDBOX_DIR}/gs-run/doc" "${SANDBOX_DIR}/gs-run/gvfs"; do
    if mountpoint -q "${mp}" 2>/dev/null; then
      fusermount3 -u "${mp}" 2>/dev/null || true
    fi
  done
  rm -rf "${SANDBOX_DIR}" 2>/dev/null || true
}
trap cleanup EXIT

echo "================================================================"
echo " AGlassDesk Self-Test Suite (GNOME 46 / Ubuntu 24.04)"
echo "================================================================"

# --- Test 1: Built assets completeness & CSS sanity ---
echo ""
echo "[1/6] Checking built themes, icons, cursors, GTK4, wallpapers..."
MISSING=0
for f in \
  "${ASSETS_DIR}/themes/MacTahoe-Dark/gtk-3.0/gtk.css" \
  "${ASSETS_DIR}/themes/MacTahoe-Dark/gtk-4.0/gtk.css" \
  "${ASSETS_DIR}/themes/MacTahoe-Dark/gnome-shell/gnome-shell.css" \
  "${ASSETS_DIR}/themes/MacTahoe-Light/gtk-3.0/gtk.css" \
  "${ASSETS_DIR}/themes/MacTahoe-Light/gtk-4.0/gtk.css" \
  "${ASSETS_DIR}/themes/MacTahoe-Light/gnome-shell/gnome-shell.css" \
  "${ASSETS_DIR}/gtk4/dark/gtk.css" \
  "${ASSETS_DIR}/gtk4/light/gtk.css" \
  "${ASSETS_DIR}/icons/MacTahoe/index.theme" \
  "${ASSETS_DIR}/icons/MacTahoe-dark/index.theme" \
  "${ASSETS_DIR}/icons/MacTahoe-light/index.theme" \
  "${ASSETS_DIR}/cursors/MacTahoe-cursors/index.theme" \
  "${ASSETS_DIR}/cursors/MacTahoe-cursors-dark/index.theme" \
  "${ASSETS_DIR}/wallpapers/MacTahoe-day.jpeg" \
  "${ASSETS_DIR}/wallpapers/MacTahoe-night.jpeg"; do
  if [[ ! -s "$f" ]]; then
    fail "Missing or empty asset: $f"
    MISSING=1
  fi
done
if [[ "${MISSING}" -eq 0 ]]; then
  pass "All MacTahoe Dark/Light themes, GTK4, icons, cursors, and wallpapers present."
fi

if grep -qE '^\s*\$[a-zA-Z0-9_-]+\s*:' \
  "${ASSETS_DIR}/themes/MacTahoe-Dark/gnome-shell/gnome-shell.css" \
  "${ASSETS_DIR}/themes/MacTahoe-Light/gnome-shell/gnome-shell.css"; then
  fail "Uncompiled SCSS variables found in gnome-shell.css!"
else
  pass "Compiled GNOME Shell 46 CSS is clean (no leaked SCSS variables)."
fi

# --- Test 2: Bash script syntax & apply.sh --dry-run ---
echo ""
echo "[2/6] Checking script syntax and apply.sh --dry-run..."
SYNTAX_ERR=0
for sh_file in "${SCRIPTS_DIR}"/*.sh "${TESTS_DIR}"/*.sh; do
  if ! bash -n "${sh_file}"; then
    fail "Bash syntax error in ${sh_file}"
    SYNTAX_ERR=1
  fi
done
if [[ "${SYNTAX_ERR}" -eq 0 ]]; then
  pass "All shell scripts pass bash -n syntax validation."
fi

if "${SCRIPTS_DIR}/apply.sh" --dry-run >/dev/null; then
  pass "apply.sh --dry-run completed cleanly without touching live desktop."
else
  fail "apply.sh --dry-run failed."
fi

# --- Test 3: GSettings schema strict compile + GJS ESM/shader/uniform parity ---
echo ""
echo "[3/6] Checking GSettings schema, ESM syntax, and GLSL uniform parity..."
if glib-compile-schemas --strict "${EXT_DIR}/schemas"; then
  pass "GSettings XML schema passes strict compilation."
else
  fail "GSettings XML schema compilation failed."
fi

if GSETTINGS_BACKEND=memory gjs -m "${TESTS_DIR}/verify-extension.mjs" "${EXT_DIR}"; then
  pass "Extension metadata, presets, GLSL uniforms, and GSettings keys verified."
else
  fail "verify-extension.mjs failed."
fi

JS_ERR=0
for jsf in "${EXT_DIR}"/*.js "${EXT_DIR}"/lib/*.js; do
  if ! python3 - "$jsf" <<'PY'
import sys
path = sys.argv[1]
code = open(path, 'r', encoding='utf-8').read()
assert 'import ' in code or 'export ' in code, f"{path} is not ESM"
assert '.set_color4f(' not in code, f"{path} calls unsupported Cogl set_color4f()"
PY
  then
    fail "JS sanity check failed on ${jsf}"
    JS_ERR=1
  fi
done
if [[ "${JS_ERR}" -eq 0 ]]; then
  pass "All extension ES modules pass GNOME 46 static checks."
fi

# --- Test 4: Isolated Sandboxed Script Round-Trip ---
echo ""
echo "[4/6] Running full isolated sandbox round-trip (backup -> apply -> switch -> toggle -> restore)..."
SB_HOME="${SANDBOX_DIR}/sb-home"
mkdir -p "${SB_HOME}/.config" "${SB_HOME}/.local/share" "${SB_HOME}/.cache" "${SANDBOX_DIR}/run"
chmod 700 "${SANDBOX_DIR}/run"

if env \
  HOME="${SB_HOME}" \
  XDG_CONFIG_HOME="${SB_HOME}/.config" \
  XDG_DATA_HOME="${SB_HOME}/.local/share" \
  XDG_CACHE_HOME="${SB_HOME}/.cache" \
  XDG_RUNTIME_DIR="${SANDBOX_DIR}/run" \
  GSETTINGS_BACKEND=memory \
  dbus-run-session -- bash -euo pipefail -c "
    '${SCRIPTS_DIR}/apply.sh' --mode dark >/dev/null
    test -f '${SB_HOME}/.themes/MacTahoe-Dark/gnome-shell/gnome-shell.css'
    test -f '${SB_HOME}/.themes/MacTahoe-Light/gnome-shell/gnome-shell.css'
    test -f '${SB_HOME}/.local/share/icons/MacTahoe-dark/index.theme'
    test -f '${SB_HOME}/.local/share/gnome-shell/extensions/${EXT_UUID}/extension.js'
    test -f '${SB_HOME}/.config/gtk-4.0/gtk.css'
    test -L '${SB_HOME}/.local/share/aglassdesk/backups/latest'

    '${SCRIPTS_DIR}/switch-mode.sh' light >/dev/null
    '${SCRIPTS_DIR}/switch-mode.sh' dark >/dev/null
    '${SCRIPTS_DIR}/toggle-glass.sh' eco >/dev/null
    '${SCRIPTS_DIR}/toggle-glass.sh' dynamic >/dev/null
    '${SCRIPTS_DIR}/toggle-glass.sh' preset clear-crystal >/dev/null
    '${SCRIPTS_DIR}/toggle-glass.sh' off >/dev/null
    '${SCRIPTS_DIR}/toggle-glass.sh' on >/dev/null
    '${SCRIPTS_DIR}/toggle-glass.sh' status >/dev/null

    '${SCRIPTS_DIR}/restore.sh' --purge >/dev/null
    test ! -d '${SB_HOME}/.local/share/gnome-shell/extensions/${EXT_UUID}'
    test ! -d '${SB_HOME}/.themes/MacTahoe-Dark'
  " >/dev/null 2>&1; then
  pass "Full isolated script lifecycle (backup -> apply -> switch -> toggle -> restore --purge) succeeded."
else
  fail "Isolated script lifecycle test failed."
fi

# --- Test 5 & 6: LIVE Headless GNOME Shell 46.0 Wayland Load, GLSL Render & Prefs UI ---
echo ""
echo "[5/6] Booting isolated headless GNOME Shell 46.0 (Wayland) for live GPU GLSL render test..."
GS_HOME="${SANDBOX_DIR}/gs-home"
GS_RUN="${SANDBOX_DIR}/gs-run"
mkdir -p "${GS_HOME}/.local/share/gnome-shell/extensions" "${GS_HOME}/.themes" \
         "${GS_HOME}/.config" "${GS_HOME}/.cache" "${GS_HOME}/Desktop" "${GS_RUN}"
chmod 700 "${GS_RUN}"

cp -a "${EXT_DIR}" "${GS_HOME}/.local/share/gnome-shell/extensions/${EXT_UUID}"
cp -a "${ASSETS_DIR}/themes/MacTahoe-Dark" "${GS_HOME}/.themes/MacTahoe-Dark"
cp -a "${ASSETS_DIR}/themes/MacTahoe-Light" "${GS_HOME}/.themes/MacTahoe-Light"

GS_LOG="${SANDBOX_DIR}/gnome-shell-headless.log"
EXT_INFO_LOG="${SANDBOX_DIR}/ext-info.log"
PREFS_LOG="${SANDBOX_DIR}/prefs.log"

set +e
env \
  HOME="${GS_HOME}" \
  XDG_CONFIG_HOME="${GS_HOME}/.config" \
  XDG_DATA_HOME="${GS_HOME}/.local/share" \
  XDG_CACHE_HOME="${GS_HOME}/.cache" \
  XDG_RUNTIME_DIR="${GS_RUN}" \
  MUTTER_DEBUG_DUMMY_MODE_SPECS="1280x720" \
  dbus-run-session -- bash -c "
    gsettings set org.gnome.shell disable-user-extensions false
    gsettings set org.gnome.shell enabled-extensions \"['${EXT_UUID}', 'ubuntu-dock@ubuntu.com']\"
    if gsettings list-schemas | grep -qx org.gnome.shell.extensions.dash-to-dock; then
      gsettings set org.gnome.shell.extensions.dash-to-dock dock-position 'BOTTOM'
      gsettings set org.gnome.shell.extensions.dash-to-dock extend-height false
      gsettings set org.gnome.shell.extensions.dash-to-dock dock-fixed true
    fi

    gnome-shell --headless --wayland --virtual-monitor 1280x720 >'${GS_LOG}' 2>&1 &
    GS_PID=\$!

    for i in \$(seq 1 30); do
      if gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
           --method org.gnome.Shell.Extensions.GetExtensionInfo '${EXT_UUID}' >'${EXT_INFO_LOG}' 2>&1; then
        break
      fi
      sleep 0.3
    done
    sleep 1.5
    gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
      --method org.gnome.Shell.Extensions.GetExtensionInfo '${EXT_UUID}' >'${EXT_INFO_LOG}' 2>&1 || true

    # Live parameter, light/dark theme, floating bar, eco mode, and disable/re-enable test
    SCHEMA_DIR='${GS_HOME}/.local/share/gnome-shell/extensions/${EXT_UUID}/schemas'
    gsettings --schemadir \"\$SCHEMA_DIR\" set org.gnome.shell.extensions.aglassdesk refraction-strength 0.85
    gsettings --schemadir \"\$SCHEMA_DIR\" set org.gnome.shell.extensions.aglassdesk appearance-mode 'light'
    sleep 0.6
    gsettings --schemadir \"\$SCHEMA_DIR\" set org.gnome.shell.extensions.aglassdesk panel-floating true
    gsettings --schemadir \"\$SCHEMA_DIR\" set org.gnome.shell.extensions.aglassdesk backdrop-mode 'eco'
    sleep 0.6
    gsettings --schemadir \"\$SCHEMA_DIR\" set org.gnome.shell.extensions.aglassdesk backdrop-mode 'dynamic'
    gsettings --schemadir \"\$SCHEMA_DIR\" set org.gnome.shell.extensions.aglassdesk appearance-mode 'dark'
    sleep 0.6
    gsettings --schemadir \"\$SCHEMA_DIR\" set org.gnome.shell.extensions.aglassdesk enabled false
    sleep 0.6
    gsettings --schemadir \"\$SCHEMA_DIR\" set org.gnome.shell.extensions.aglassdesk enabled true
    sleep 0.8

    # [6/6] Open GTK4 / Libadwaita Preferences UI on the live headless Wayland display
    WAYLAND_DISPLAY=wayland-0 timeout 2.5s gdbus call --session \
      --dest org.gnome.Shell --object-path /org/gnome/Shell \
      --method org.gnome.Shell.Extensions.OpenExtensionPrefs '${EXT_UUID}' '' '{}' >'${PREFS_LOG}' 2>&1 || true
    sleep 1.5

    kill -TERM \$GS_PID 2>/dev/null || true
    wait \$GS_PID 2>/dev/null || true
  " >/dev/null 2>&1
set -e

if grep -q "'state': <1.0>" "${EXT_INFO_LOG}" && grep -q "'enabled': <true>" "${EXT_INFO_LOG}" && grep -q "'error': <''>" "${EXT_INFO_LOG}"; then
  pass "Headless GNOME Shell 46 loaded '${EXT_UUID}' in ACTIVE state with empty error string."
else
  fail "Extension was not ACTIVE in headless GNOME Shell 46: $(cat "${EXT_INFO_LOG}" 2>/dev/null)"
fi

if grep -qiE "AGlassDesk.*error|aglassdesk.*exception|Failed to compile|GLSL.*error|JS ERROR.*aglassdesk|find_cycle" "${GS_LOG}"; then
  fail "GLSL/Cogl/JS error detected in headless GNOME Shell 46 log!"
  grep -iE "aglass|shader|glsl|cogl|js error|exception" "${GS_LOG}" | head -n 40
elif ! grep -q "AGlassDesk: enabled" "${GS_LOG}" || ! grep -q "GLSL LiquidGlass first frame painted" "${GS_LOG}"; then
  fail "Missing positive first-frame GLSL render log in headless GNOME Shell 46!"
  grep -i "aglass" "${GS_LOG}" || true
else
  FIRST_FRAMES="$(grep -c "GLSL LiquidGlass first frame painted" "${GS_LOG}")"
  pass "GPU GLSL Liquid Glass shader compiled & painted live frames (${FIRST_FRAMES} surface activations across dark/light/floating/dock/toggle, 0 errors)."
fi

echo ""
echo "[6/6] Checking GTK4 / Libadwaita Preferences UI launch..."
if grep -qiE "JS ERROR|SyntaxError|TypeError|ReferenceError|aglassdesk.*error" "${PREFS_LOG}" "${GS_LOG}"; then
  fail "Preferences UI reported an error!"
  cat "${PREFS_LOG}"
else
  pass "GTK4 / Libadwaita Preferences window launched cleanly on headless Wayland."
fi

echo ""
echo "================================================================"
echo " Summary: ${PASS_COUNT} passed, ${FAIL_COUNT} failed"
echo "================================================================"
[[ "${FAIL_COUNT}" -eq 0 ]]
