import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { GlassSurface } from './glassSurface.js';

/**
 * Discovers GNOME Shell 46 UI surfaces (Top Panel, Ubuntu Dock / Dash-to-Dock,
 * Quick Settings, Calendar/Notifications, OSD, Overview) and manages their
 * Liquid Glass lifecycles cleanly without disrupting St.BoxLayout geometry.
 */
export class SurfaceManager {
    constructor(extensionDir, settings, isDarkFn) {
        this._extensionDir = extensionDir;
        this._settings = settings;
        this._isDarkFn = isDarkFn;

        this._surfaces = new Map();
        this._dockSurfaces = new Map();
        this._osdSurfaces = new Map();
        this._overviewEffect = null;
        this._overviewTarget = null;
        this._uiGroupAddedId = 0;
        this._uiGroupRemovedId = 0;
        this._dockScanTimeoutId = 0;
    }

    _currentParams() {
        return {
            refraction: this._settings.get_double('refraction-strength'),
            bezelWidth: this._settings.get_double('bezel-width'),
            blurRadius: this._settings.get_double('blur-radius'),
            dispersion: this._settings.get_double('chromatic-dispersion'),
            fresnel: this._settings.get_double('fresnel-gloss'),
            specular: this._settings.get_double('specular-strength'),
            edgeGlow: this._settings.get_double('edge-glow'),
            tintOpacity: this._settings.get_double('tint-opacity'),
            innerShadow: this._settings.get_double('inner-shadow'),
            isDark: this._isDarkFn(),
            opacity: 1.0,
        };
    }

    _backdropMode() {
        return this._settings.get_string('backdrop-mode');
    }

    syncAll() {
        const enabled = this._settings.get_boolean('enabled');
        if (!enabled) {
            this.disableAll();
            return;
        }

        this._syncPanel();
        this._syncDocks();
        this._syncQuickSettings();
        this._syncDateMenu();
        this._syncOsd();
        this._syncOverview();
        this._watchUiGroup();
    }

    updateAllParams() {
        const params = this._currentParams();
        const mode = this._backdropMode();

        for (const surface of this._surfaces.values()) {
            surface.setBackdropMode(mode);
            surface.updateParams(params);
        }
        for (const surface of this._dockSurfaces.values()) {
            surface.setBackdropMode(mode);
            surface.updateParams(params);
        }
        for (const surface of this._osdSurfaces.values()) {
            surface.setBackdropMode(mode);
            surface.updateParams(params);
        }

        this._updateShapes();
        this._updateOverviewEffect();
    }

    _updateShapes() {
        const panelFloating = this._settings.get_boolean('panel-floating');
        const panelRadius = panelFloating ? this._settings.get_double('panel-corner-radius') : 0.0;
        const dockRadius = this._settings.get_double('dock-corner-radius');
        const popupRadius = this._settings.get_double('popup-corner-radius');

        if (Main.panel) {
            if (panelFloating && this._settings.get_boolean('enable-panel'))
                Main.panel.add_style_class_name('aglass-panel-floating');
            else
                Main.panel.remove_style_class_name('aglass-panel-floating');
        }

        this._surfaces.get('panel')?.setShape({
            cornerRadius: panelRadius,
            cornersTop: panelFloating,
            cornersBottom: panelFloating,
        });

        for (const dockSurface of this._dockSurfaces.values()) {
            dockSurface.setShape({
                cornerRadius: dockRadius,
                cornersTop: true,
                cornersBottom: true,
            });
        }

        for (const key of ['quickSettings', 'dateMenu']) {
            this._surfaces.get(key)?.setShape({
                cornerRadius: popupRadius,
                cornersTop: true,
                cornersBottom: true,
            });
        }

        for (const osdSurface of this._osdSurfaces.values()) {
            osdSurface.setShape({
                cornerRadius: popupRadius,
                cornersTop: true,
                cornersBottom: true,
            });
        }
    }

    _syncPanel() {
        const want = this._settings.get_boolean('enable-panel');
        const existing = this._surfaces.get('panel');
        if (!want) {
            existing?.destroy();
            this._surfaces.delete('panel');
            Main.panel?.remove_style_class_name('aglass-panel-floating');
            return;
        }
        if (existing || !Main.panel)
            return;

        const floating = this._settings.get_boolean('panel-floating');
        if (floating)
            Main.panel.add_style_class_name('aglass-panel-floating');

        const surface = new GlassSurface(this._extensionDir, {
            name: 'panel',
            actor: Main.panel,
            styleTarget: Main.panel,
            styleClass: 'aglass-panel',
            paintActorContent: true,
            backdropMode: this._backdropMode(),
            cornerRadius: floating ? this._settings.get_double('panel-corner-radius') : 0.0,
            cornersTop: floating,
            cornersBottom: floating,
            params: this._currentParams(),
        });
        this._surfaces.set('panel', surface);
    }

    _findDockBackgroundActors() {
        const found = new Set();

        if (Main.uiGroup) {
            for (const child of Main.uiGroup.get_children()) {
                if (child.name === 'dashtodockContainer' ||
                    child.has_style_class_name?.('dashtodock')) {
                    const bg = child.dash?._background ?? child._dash?._background;
                    if (bg)
                        found.add(bg);
                }
            }
        }

        const overviewDashBg = Main.overview?.dash?._background;
        if (overviewDashBg)
            found.add(overviewDashBg);

        return found;
    }

    _syncDocks() {
        const want = this._settings.get_boolean('enable-dock');
        if (!want) {
            for (const s of this._dockSurfaces.values())
                s.destroy();
            this._dockSurfaces.clear();
            return;
        }

        const actors = this._findDockBackgroundActors();

        for (const [actor, surface] of this._dockSurfaces.entries()) {
            if (!actors.has(actor)) {
                surface.destroy();
                this._dockSurfaces.delete(actor);
            }
        }

        const dockRadius = this._settings.get_double('dock-corner-radius');
        const params = this._currentParams();
        const mode = this._backdropMode();

        for (const bgActor of actors) {
            if (this._dockSurfaces.has(bgActor))
                continue;
            const surface = new GlassSurface(this._extensionDir, {
                name: 'dock',
                actor: bgActor,
                styleTarget: bgActor,
                styleClass: 'aglass-dock-bg',
                paintActorContent: false,
                backdropMode: mode,
                cornerRadius: dockRadius,
                cornersTop: true,
                cornersBottom: true,
                params,
            });
            this._dockSurfaces.set(bgActor, surface);
        }
    }

    _syncPopoverSurface(key, settingKey, indicator) {
        const want = this._settings.get_boolean(settingKey);
        const existing = this._surfaces.get(key);
        if (!want) {
            existing?.destroy();
            this._surfaces.delete(key);
            return;
        }
        if (existing)
            return;

        const menu = indicator?.menu;
        const box = menu?.box;
        if (!box)
            return;

        const popupRadius = this._settings.get_double('popup-corner-radius');
        const surface = new GlassSurface(this._extensionDir, {
            name: key,
            actor: box,
            styleTarget: box,
            styleClass: 'aglass-popup-surface',
            extraStyleTarget: menu.actor,
            extraStyleClass: 'aglass-boxpointer',
            paintActorContent: true,
            backdropMode: this._backdropMode(),
            cornerRadius: popupRadius,
            cornersTop: true,
            cornersBottom: true,
            params: this._currentParams(),
        });
        this._surfaces.set(key, surface);
    }

    _syncQuickSettings() {
        this._syncPopoverSurface(
            'quickSettings',
            'enable-quick-settings',
            Main.panel?.statusArea?.quickSettings
        );
    }

    _syncDateMenu() {
        this._syncPopoverSurface(
            'dateMenu',
            'enable-date-menu',
            Main.panel?.statusArea?.dateMenu
        );
    }

    _syncOsd() {
        const want = this._settings.get_boolean('enable-osd');
        if (!want) {
            for (const s of this._osdSurfaces.values())
                s.destroy();
            this._osdSurfaces.clear();
            return;
        }

        const osdWindows = Main.osdWindowManager?._osdWindows ?? [];
        const popupRadius = this._settings.get_double('popup-corner-radius');
        const params = this._currentParams();
        const mode = this._backdropMode();

        for (const osd of osdWindows) {
            const box = osd?._hbox ?? osd?._box;
            if (!box || this._osdSurfaces.has(box))
                continue;
            const surface = new GlassSurface(this._extensionDir, {
                name: 'osd',
                actor: box,
                styleTarget: box,
                styleClass: 'aglass-osd-surface',
                paintActorContent: true,
                backdropMode: mode,
                cornerRadius: popupRadius,
                cornersTop: true,
                cornersBottom: true,
                params,
            });
            this._osdSurfaces.set(box, surface);
        }
    }

    _syncOverview() {
        const want = this._settings.get_boolean('enable-overview');
        if (!want) {
            this._removeOverviewEffect();
            return;
        }

        const target = Main.layoutManager?.overviewGroup;
        if (!target || this._overviewEffect)
            return;

        const scale = Math.max(
            1.0,
            St.ThemeContext.get_for_stage(global.stage)?.scale_factor ?? 1.0
        );
        const radius = Math.max(8, Math.round(this._settings.get_double('blur-radius') * 1.6 * scale));
        const isDark = this._isDarkFn();

        this._overviewEffect = new Shell.BlurEffect({
            name: 'aglassdesk-overview-blur',
            mode: Shell.BlurMode.BACKGROUND,
            radius,
            brightness: isDark ? 0.78 : 0.94,
        });
        target.add_effect(this._overviewEffect);
        this._overviewTarget = target;
    }

    _updateOverviewEffect() {
        if (!this._overviewEffect)
            return;
        const scale = Math.max(
            1.0,
            St.ThemeContext.get_for_stage(global.stage)?.scale_factor ?? 1.0
        );
        const radius = Math.max(8, Math.round(this._settings.get_double('blur-radius') * 1.6 * scale));
        const isDark = this._isDarkFn();
        this._overviewEffect.radius = radius;
        this._overviewEffect.brightness = isDark ? 0.78 : 0.94;
    }

    _removeOverviewEffect() {
        if (this._overviewEffect && this._overviewTarget) {
            try {
                this._overviewTarget.remove_effect(this._overviewEffect);
            } catch {
                // Ignore if already disposed
            }
        }
        this._overviewEffect = null;
        this._overviewTarget = null;
    }

    _watchUiGroup() {
        if (this._uiGroupAddedId || !Main.uiGroup)
            return;

        const scheduleRescan = () => {
            if (this._dockScanTimeoutId)
                return;
            this._dockScanTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 200, () => {
                this._dockScanTimeoutId = 0;
                if (this._settings.get_boolean('enabled')) {
                    this._syncDocks();
                    this._syncOsd();
                }
                return GLib.SOURCE_REMOVE;
            });
        };

        this._uiGroupAddedId = Main.uiGroup.connect('child-added', (_parent, actor) => {
            if (actor?.name === 'dashtodockContainer' ||
                actor?.has_style_class_name?.('osd-window')) {
                scheduleRescan();
            }
        });
        this._uiGroupRemovedId = Main.uiGroup.connect('child-removed', () => {
            scheduleRescan();
        });
    }

    _unwatchUiGroup() {
        if (this._dockScanTimeoutId) {
            GLib.source_remove(this._dockScanTimeoutId);
            this._dockScanTimeoutId = 0;
        }
        if (Main.uiGroup) {
            if (this._uiGroupAddedId) {
                Main.uiGroup.disconnect(this._uiGroupAddedId);
                this._uiGroupAddedId = 0;
            }
            if (this._uiGroupRemovedId) {
                Main.uiGroup.disconnect(this._uiGroupRemovedId);
                this._uiGroupRemovedId = 0;
            }
        }
    }

    disableAll() {
        this._unwatchUiGroup();

        for (const s of this._surfaces.values())
            s.destroy();
        this._surfaces.clear();

        for (const s of this._dockSurfaces.values())
            s.destroy();
        this._dockSurfaces.clear();

        for (const s of this._osdSurfaces.values())
            s.destroy();
        this._osdSurfaces.clear();

        this._removeOverviewEffect();

        Main.panel?.remove_style_class_name('aglass-panel-floating');
    }

    destroy() {
        this.disableAll();
    }
}
