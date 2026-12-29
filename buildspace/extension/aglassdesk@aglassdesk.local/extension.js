import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { runDebugShots } from './lib/debugShots.js';
import { SurfaceManager } from './lib/surfaceManager.js';
import { ThemeManager } from './lib/themeManager.js';

const STRUCTURAL_KEYS = new Set([
    'enabled',
    'enable-panel',
    'enable-dock',
    'enable-quick-settings',
    'enable-date-menu',
    'enable-menus',
    'enable-osd',
    'enable-overview',
    'enable-desktop-widgets',
]);

const THEME_KEYS = new Set([
    'enabled',
    'appearance-mode',
    'manage-shell-theme',
    'dark-shell-theme',
    'light-shell-theme',
]);

export default class AGlassDeskExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._extensionDir = this.path;

        this._themeManager = new ThemeManager(
            this._extensionDir,
            this._settings,
            () => this._surfaceManager?.updateAllParams()
        );

        this._surfaceManager = new SurfaceManager(
            this._extensionDir,
            this._settings,
            () => this._themeManager.isDarkMode()
        );

        this._settingsChangedId = this._settings.connect('changed', (_settings, key) => {
            if (THEME_KEYS.has(key))
                this._themeManager.apply();

            if (STRUCTURAL_KEYS.has(key)) {
                this._surfaceManager.syncAll();
                this._surfaceManager.updateAllParams();
            } else {
                this._surfaceManager.updateAllParams();
            }
        });

        this._themeManager.apply();
        this._surfaceManager.syncAll();
        this._surfaceManager.updateAllParams();

        console.log('AGlassDesk: enabled (GNOME Shell 46 Liquid Glass 2.0 active)');
        runDebugShots().catch(e => console.error(`AGlassDesk-debug: ${e}`));
    }

    disable() {
        if (this._settings && this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        this._surfaceManager?.destroy();
        this._surfaceManager = null;

        this._themeManager?.destroy();
        this._themeManager = null;

        this._settings = null;
        this._extensionDir = null;
    }
}
