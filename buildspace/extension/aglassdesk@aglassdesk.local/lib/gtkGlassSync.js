import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const IMPORT_LINE = '@import url("aglass-window.css");';

function ensureImportInGtkCss(dirPath) {
    GLib.mkdir_with_parents(dirPath, 0o755);
    const gtkCssPath = GLib.build_filenamev([dirPath, 'gtk.css']);
    let existing = '';
    if (GLib.file_test(gtkCssPath, GLib.FileTest.EXISTS)) {
        const [ok, bytes] = GLib.file_get_contents(gtkCssPath);
        if (ok)
            existing = new TextDecoder().decode(bytes);
    }
    if (!existing.includes('aglass-window.css')) {
        const suffix = existing.endsWith('\n') || existing.length === 0 ? '' : '\n';
        const updated = `${existing}${suffix}\n/* AGlassDesk 3.0 Dynamic Window Glass Hook */\n${IMPORT_LINE}\n`;
        GLib.file_set_contents(gtkCssPath, updated);
    }
}

/**
 * Synchronizes GTK4 (Settings/Files sidebars), GTK3 (Terminal top headerbar & legacy sidebars),
 * and GNOME Terminal VTE profile transparency with the user's chosen AGlassDesk settings.
 * Pure Gio/GLib module — safe to invoke from prefs.js or CLI scripts.
 */
export function syncGtkWindowGlassCss({ isDark = true, sidebarOpacity = 0.24 } = {}) {
    const alpha = Math.max(0.06, Math.min(0.88, Number(sidebarOpacity) || 0.24));
    const alphaStr = alpha.toFixed(3);
    const headerAlphaStr = Math.max(0.06, Math.min(0.90, alpha + 0.02)).toFixed(3);

    const rgb = isDark ? '16, 24, 44' : '246, 249, 255';
    const contentBg = isDark ? '#242424' : '#ffffff';
    const borderRgba = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(16, 30, 58, 0.12)';
    const topHighlight = isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.68)';

    const configDir = GLib.get_user_config_dir();
    const gtk4Dir = GLib.build_filenamev([configDir, 'gtk-4.0']);
    const gtk3Dir = GLib.build_filenamev([configDir, 'gtk-3.0']);

    const gtk4Css = `/* AGlassDesk 3.0 — GTK4 / Libadwaita Translucent Sidebar over Compositor Liquid Glass */
@define-color sidebar_bg_color rgba(${rgb}, ${alphaStr});
@define-color sidebar_backdrop_color rgba(${rgb}, ${alphaStr});

window.background.csd {
  background-color: transparent;
}

navigation-split-view > .sidebar-pane,
overlay-split-view > .sidebar-pane,
.sidebar-pane,
.nautilus-window .sidebar-pane,
#NautilusFileChooser .sidebar-pane,
window.background.csd > contents > leaflet.unfolded > box:first-child,
window.background.csd > widget > leaflet.unfolded > box:first-child {
  background-color: rgba(${rgb}, ${alphaStr});
  background-image: none;
}

navigation-split-view > .sidebar-pane headerbar,
overlay-split-view > .sidebar-pane headerbar,
.sidebar-pane headerbar,
.sidebar-pane .navigation-sidebar,
.sidebar-pane placessidebar,
window.background.csd > contents > leaflet.unfolded > box > scrolledwindow > viewport > widget > stack > list.navigation-sidebar,
window.background.csd > widget > leaflet.unfolded > box > scrolledwindow > viewport > widget > stack > list.navigation-sidebar,
window.background.csd > contents > leaflet.unfolded > box > scrolledwindow > viewport > widget > stack > box > list.navigation-sidebar,
window.background.csd > widget > leaflet.unfolded > box > scrolledwindow > viewport > widget > stack > box > list.navigation-sidebar {
  background-color: transparent;
  background-image: none;
}

navigation-split-view > .content-pane,
overlay-split-view > .content-pane,
.nautilus-window .content-pane,
window.background.csd > contents > leaflet.unfolded > box > stack.background,
window.background.csd > widget > leaflet.unfolded > box > stack.background {
  background-color: ${contentBg};
}
`;

    const gtk3Css = `/* AGlassDesk 3.0 — GTK3 & GNOME Terminal Headerbar over Compositor Liquid Glass */
terminal-window.background,
.terminal-window.background,
terminal-window.background.csd,
.terminal-window.background.csd {
  background-color: transparent;
}

terminal-window headerbar,
.terminal-window headerbar,
terminal-window .titlebar,
.terminal-window .titlebar,
.terminal-window headerbar.titlebar,
.terminal-window headerbar.titlebar.default-decoration,
.terminal-window headerbar.titlebar.default-decoration:backdrop {
  background-color: rgba(${rgb}, ${headerAlphaStr});
  background-image: none;
  border-bottom: 1px solid ${borderRgba};
  box-shadow: inset 0 1px ${topHighlight};
}

placessidebar,
.sidebar {
  background-color: rgba(${rgb}, ${headerAlphaStr});
}
`;

    try {
        ensureImportInGtkCss(gtk4Dir);
        GLib.file_set_contents(GLib.build_filenamev([gtk4Dir, 'aglass-window.css']), gtk4Css);
    } catch (e) {
        console.warn(`AGlassDesk: GTK4 aglass-window.css sync warning: ${e}`);
    }

    try {
        ensureImportInGtkCss(gtk3Dir);
        GLib.file_set_contents(GLib.build_filenamev([gtk3Dir, 'aglass-window.css']), gtk3Css);
    } catch (e) {
        console.warn(`AGlassDesk: GTK3 aglass-window.css sync warning: ${e}`);
    }

    // Also keep GNOME Terminal's active profile ARGB-enabled so its Wayland window
    // allocates an alpha channel (allowing the top headerbar to show full Liquid Glass
    // while keeping terminal code text crisp at ~85% opacity).
    try {
        const schemaSource = Gio.SettingsSchemaSource.get_default();
        if (schemaSource?.lookup('org.gnome.Terminal.ProfilesList', true) &&
            schemaSource?.lookup('org.gnome.Terminal.Legacy.Profile', true)) {
            const listSettings = new Gio.Settings({ schema_id: 'org.gnome.Terminal.ProfilesList' });
            const defUuid = listSettings.get_string('default');
            if (defUuid) {
                const profPath = `/org/gnome/terminal/legacy/profiles:/:${defUuid}/`;
                const prof = new Gio.Settings({
                    schema_id: 'org.gnome.Terminal.Legacy.Profile',
                    path: profPath,
                });
                prof.set_boolean('use-transparent-background', true);
                const vteTransPercent = Math.max(6, Math.min(28, Math.round((1.0 - alpha) * 20)));
                prof.set_int('background-transparency-percent', vteTransPercent);
            }
        }
    } catch {
        // GNOME Terminal not installed or schema absent in minimal test container
    }
}
