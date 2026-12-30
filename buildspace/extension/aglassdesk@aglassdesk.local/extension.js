import Meta from 'gi://Meta';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { runDebugShots } from './lib/debugShots.js';
import { syncGtkWindowGlassCss } from './lib/gtkGlassSync.js';
import { ImePositionFixer } from './lib/imePositionFixer.js';
import { SettingsIntegration } from './lib/settingsIntegration.js';
import { SurfaceManager } from './lib/surfaceManager.js';
import { ThemeManager } from './lib/themeManager.js';
import { WindowAnimationsManager } from './lib/windowAnimations.js';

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
    'widget-layout',
    'show-widget-clock',
    'show-widget-compute',
    'show-widget-storage',
    'show-widget-thermal',
    'show-widget-network',
    'enable-window-glass',
    'window-glass-mode',
    'enable-settings-overlay',
]);

const THEME_KEYS = new Set([
    'enabled',
    'appearance-mode',
    'manage-shell-theme',
    'dark-shell-theme',
    'light-shell-theme',
]);

const GTK_GLASS_KEYS = new Set([
    'appearance-mode',
    'window-sidebar-opacity',
    'dark-tint-color',
    'light-tint-color',
]);

export default class AGlassDeskExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._extensionDir = this.path;
        this._unredirectInhibited = false;

        // Keep Mutter 46 in unified Cogl compositing mode while Liquid Glass is active.
        // Prevents Intel `xe` / fractional-scaling (`scale-monitor-framebuffer`) direct-scanout &
        // fullscreen-unredirect oscillation (continuous screen shaking after switching away from
        // a fullscreen/maximized app via Multitasking Overview until re-focusing that app).
        this._syncUnredirectInhibit();

        this._themeManager = new ThemeManager(
            this._extensionDir,
            this._settings,
            () => {
                this._surfaceManager?.updateAllParams();
                this._syncGtkGlass();
            }
        );

        this._surfaceManager = new SurfaceManager(
            this._extensionDir,
            this._settings,
            () => this._themeManager.isDarkMode()
        );

        this._settingsIntegration = new SettingsIntegration(
            this.uuid,
            this._settings
        );

        this._windowAnimations = new WindowAnimationsManager(
            this._extensionDir,
            this._settings,
            () => this._themeManager.isDarkMode(),
            (actor, isAnimating) => this._surfaceManager?.windowGlassManager?.notifyAnimating(actor, isAnimating)
        );

        this._imeFixer = new ImePositionFixer();

        this._settingsChangedId = this._settings.connect('changed', (_settings, key) => {
            if (key === 'enabled')
                this._syncUnredirectInhibit();

            if (THEME_KEYS.has(key))
                this._themeManager.apply();

            if (GTK_GLASS_KEYS.has(key))
                this._syncGtkGlass();

            if (STRUCTURAL_KEYS.has(key)) {
                this._surfaceManager.syncAll();
                this._surfaceManager.updateAllParams();
                this._settingsIntegration.sync();
            } else {
                this._surfaceManager.updateAllParams();
            }
        });

        this._themeManager.apply();
        this._syncGtkGlass();
        this._surfaceManager.syncAll();
        this._surfaceManager.updateAllParams();
        this._settingsIntegration.enable();
        this._windowAnimations.enable();
        this._imeFixer.enable();

        console.log('AGlassDesk: enabled (GNOME Shell 46 Liquid Glass v1.3.5 active)');
        runDebugShots().catch(e => console.error(`AGlassDesk-debug: ${e}`));
    }

    _syncUnredirectInhibit() {
        if (!global.display)
            return;
        const wantInhibit = Boolean(this._settings?.get_boolean('enabled'));
        if (wantInhibit && !this._unredirectInhibited) {
            try {
                Meta.disable_unredirect_for_display(global.display);
                this._unredirectInhibited = true;
            } catch {
                // Ignore if unavailable
            }
        } else if (!wantInhibit && this._unredirectInhibited) {
            try {
                Meta.enable_unredirect_for_display(global.display);
            } catch {
                // Ignore
            }
            this._unredirectInhibited = false;
        }
    }

    _syncGtkGlass() {
        if (!this._settings || !this._themeManager)
            return;
        syncGtkWindowGlassCss({
            isDark: this._themeManager.isDarkMode(),
            sidebarOpacity: this._settings.get_double('window-sidebar-opacity'),
            darkTintHex: this._settings.get_string('dark-tint-color'),
            lightTintHex: this._settings.get_string('light-tint-color'),
        });
    }

    disable() {
        if (this._settings && this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        if (this._unredirectInhibited && global.display) {
            try {
                Meta.enable_unredirect_for_display(global.display);
            } catch {
                // Ignore
            }
            this._unredirectInhibited = false;
        }

        this._imeFixer?.disable();
        this._imeFixer = null;

        this._windowAnimations?.disable();
        this._windowAnimations = null;

        this._settingsIntegration?.disable();
        this._settingsIntegration = null;

        this._surfaceManager?.destroy();
        this._surfaceManager = null;

        this._themeManager?.destroy();
        this._themeManager = null;

        this._settings = null;
        this._extensionDir = null;
    }
}
