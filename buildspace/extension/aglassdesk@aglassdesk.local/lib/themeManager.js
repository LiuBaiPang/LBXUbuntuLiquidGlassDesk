import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Loads the MacTahoe GNOME Shell theme (Dark or Light) and overlays AGlassDesk's
 * translucent CSS rules directly via St.ThemeContext — no external `user-theme`
 * extension or root privileges required.
 */
export class ThemeManager {
    constructor(extensionDir, settings, onAppearanceChanged) {
        this._extensionDir = extensionDir;
        this._settings = settings;
        this._onAppearanceChanged = onAppearanceChanged;

        this._interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        this._originalThemeStylesheet = null;
        this._loadedOverlayFile = null;
        this._managedThemeActive = false;

        this._colorSchemeId = this._interfaceSettings.connect(
            'changed::color-scheme',
            () => this._handleAppearanceChange()
        );
    }

    isDarkMode() {
        const mode = this._settings.get_string('appearance-mode');
        if (mode === 'dark')
            return true;
        if (mode === 'light')
            return false;

        // 'auto' follows GNOME color-scheme
        const scheme = this._interfaceSettings.get_string('color-scheme');
        return scheme !== 'prefer-light';
    }

    _handleAppearanceChange() {
        this.apply();
        this._onAppearanceChanged?.(this.isDarkMode());
    }

    _findThemeCss(themeName) {
        if (!themeName)
            return null;

        const candidates = [
            GLib.build_filenamev([GLib.get_home_dir(), '.themes', themeName, 'gnome-shell', 'gnome-shell.css']),
            GLib.build_filenamev([GLib.get_user_data_dir(), 'themes', themeName, 'gnome-shell', 'gnome-shell.css']),
            ...GLib.get_system_data_dirs().map(dir =>
                GLib.build_filenamev([dir, 'themes', themeName, 'gnome-shell', 'gnome-shell.css'])
            ),
        ];

        for (const path of candidates) {
            const file = Gio.File.new_for_path(path);
            if (file.query_exists(null))
                return path;
        }
        return null;
    }

    _unloadOverlay(theme) {
        if (!theme || !this._loadedOverlayFile)
            return;
        try {
            theme.unload_stylesheet(this._loadedOverlayFile);
        } catch {
            // Safe ignore if theme was already swapped
        }
        this._loadedOverlayFile = null;
    }

    apply() {
        const enabled = this._settings.get_boolean('enabled');
        const manageTheme = this._settings.get_boolean('manage-shell-theme');
        const context = St.ThemeContext.get_for_stage(global.stage);

        if (!enabled) {
            this.restore();
            return;
        }

        const isDark = this.isDarkMode();

        if (manageTheme) {
            const themeName = isDark
                ? this._settings.get_string('dark-shell-theme')
                : this._settings.get_string('light-shell-theme');
            const cssPath = this._findThemeCss(themeName);

            if (cssPath) {
                if (!this._managedThemeActive) {
                    this._originalThemeStylesheet = Main.getThemeStylesheet();
                    this._managedThemeActive = true;
                }
                if (Main.getThemeStylesheet() !== cssPath) {
                    Main.setThemeStylesheet(cssPath);
                    Main.loadTheme();
                }
            }
        } else if (this._managedThemeActive) {
            this._restoreBaseTheme();
        }

        // Load AGlassDesk translucent overlay stylesheet on top of the active theme
        const currentTheme = context.get_theme();
        this._unloadOverlay(currentTheme);

        const overlayName = isDark ? 'aglass-dark.css' : 'aglass-light.css';
        const overlayPath = GLib.build_filenamev([this._extensionDir, 'styles', overlayName]);
        const overlayFile = Gio.File.new_for_path(overlayPath);
        if (overlayFile.query_exists(null) && currentTheme) {
            try {
                currentTheme.load_stylesheet(overlayFile);
                this._loadedOverlayFile = overlayFile;
            } catch (err) {
                console.error(`AGlassDesk: failed to load overlay stylesheet ${overlayPath}: ${err}`);
            }
        }
    }

    _restoreBaseTheme() {
        if (!this._managedThemeActive)
            return;
        this._managedThemeActive = false;
        try {
            Main.setThemeStylesheet(this._originalThemeStylesheet);
            Main.loadTheme();
        } catch (err) {
            console.error(`AGlassDesk: failed to restore base shell theme: ${err}`);
        }
        this._originalThemeStylesheet = null;
    }

    restore() {
        const context = St.ThemeContext.get_for_stage(global.stage);
        this._unloadOverlay(context?.get_theme());
        this._restoreBaseTheme();
    }

    destroy() {
        if (this._colorSchemeId) {
            this._interfaceSettings.disconnect(this._colorSchemeId);
            this._colorSchemeId = 0;
        }
        this.restore();
        this._interfaceSettings = null;
    }
}
