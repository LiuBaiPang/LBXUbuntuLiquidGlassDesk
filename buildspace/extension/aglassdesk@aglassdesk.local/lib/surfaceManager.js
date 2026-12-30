import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    DEFAULT_DARK_TINT_HEX,
    DEFAULT_LIGHT_TINT_HEX,
    parseHexColor,
} from './constants.js';
import { DesktopWidgetsManager } from './desktopWidgets.js';
import { DockEnhancer } from './dockEnhancer.js';
import { GlassSurface } from './glassSurface.js';
import { WindowGlassManager } from './windowGlassManager.js';

// macOS 27 menu bar: translucent soft glass without heavy edge bending
const MENUBAR_OVERRIDES = Object.freeze({
    refraction: 0.10,
    bezelWidth: 8.0,
    dispersion: 0.0,
    fresnel: 0.25,
    specular: 0.15,
    edgeGlow: 0.0,
    innerShadow: 0.0,
    blurRadius: 18.0,
    tintOpacity: 0.16,
});

// Control Center & Popovers: clear observable lens rim + luminous glass body
const CONTROL_CENTER_OVERRIDES = Object.freeze({
    bezelWidth: 20.0,
});

// Calendar & Notifications: slightly calmer center for long notification lists
const CALENDAR_OVERRIDES = Object.freeze({
    bezelWidth: 18.0,
});

// Input Method Candidate Popup: deep velvet frost + high-contrast reading backing over active editor text
const CANDIDATE_OVERRIDES = Object.freeze({
    bezelWidth: 14.0,
    blurRadius: 22.0,
    tintOpacity: 0.58,
    refraction: 0.72,
    fresnel: 0.80,
});

function findChildWithStyleClass(actor, className, maxDepth = 4) {
    if (!actor || maxDepth < 0)
        return null;
    if (actor.has_style_class_name?.(className))
        return actor;
    for (const child of actor.get_children?.() ?? []) {
        const hit = findChildWithStyleClass(child, className, maxDepth - 1);
        if (hit)
            return hit;
    }
    return null;
}

/**
 * Discovers and manages ALL GNOME Shell 46 glass surfaces:
 *  - Top Menu Bar, Bottom Floating Dock
 *  - Control Center (Quick Settings), Calendar & Notifications (DateMenu)
 *  - Universal Popup Menus (top-bar menus, Dock right-click, system/indicator menus)
 *  - Modal Dialogs, Notification Banners, OSD, Alt+Tab Switcher, Launchpad App Folders
 *  - Launchpad Overview blurred wallpaper backdrop
 *  - macOS 27 Desktop Liquid Glass Widgets + Pointer-following radial specular light
 */
export class SurfaceManager {
    constructor(extensionDir, settings, isDarkFn) {
        this._extensionDir = extensionDir;
        this._settings = settings;
        this._isDarkFn = isDarkFn;

        this._surfaces = new Map();
        this._dockSurfaces = new Map();
        this._osdSurfaces = new Map();
        this._dynamicSurfaces = new Map();

        this._overviewBgGroup = null;
        this._overviewBgManagers = [];
        this._overviewMonitorsId = 0;
        this._overviewStateAdj = null;
        this._overviewStateAdjId = 0;
        this._overviewHiddenId = 0;

        this._widgets = new DesktopWidgetsManager(
            extensionDir,
            settings,
            () => this._currentParams(),
            () => this._effectiveBackdropMode()
        );

        this._windowGlass = new WindowGlassManager(
            extensionDir,
            settings,
            () => this._currentParams(),
            () => this._effectiveBackdropMode()
        );

        this._dockEnhancer = new DockEnhancer(
            settings,
            () => this._isDarkFn(),
            bgActor => this._dockSurfaces.get(bgActor)
        );

        this._a11y = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.interface' });
        this._a11yId = this._a11y.connect('changed::high-contrast', () => this.updateAllParams());

        this._groupSignals = [];
        this._scanTimeoutId = 0;
        this._pointerCaptureId = 0;
    }

    _effectiveBackdropMode() {
        if (this._a11y?.get_boolean('high-contrast'))
            return 'lite';
        return this._settings.get_string('backdrop-mode');
    }

    _currentParams() {
        // macOS 27 clarity slider (0.0 = heavily frosted .. 1.0 = ultra-clear crystal; 0.62 = balanced default)
        const clarity = Math.max(0.0, Math.min(1.0, this._settings.get_double('glass-clarity')));
        const baseRefraction = this._settings.get_double('refraction-strength');
        const baseBlur = this._settings.get_double('blur-radius');
        const baseTint = this._settings.get_double('tint-opacity');

        // Interpolate around default 0.62 clarity so preset values remain exact at 0.62
        const clarityDelta = clarity - 0.62;
        const refraction = Math.max(0.0, Math.min(1.5, baseRefraction * (1.0 + clarityDelta * 0.55)));
        const blurRadius = Math.max(0.0, Math.min(36.0, baseBlur * (1.0 - clarityDelta * 0.45)));
        const tintOpacity = Math.max(0.05, Math.min(0.85, baseTint * (1.0 - clarityDelta * 0.72)));

        const isDark = this._isDarkFn();
        const tintHex = isDark
            ? this._settings.get_string('dark-tint-color')
            : this._settings.get_string('light-tint-color');
        const parsedTint = parseHexColor(
            tintHex,
            isDark ? DEFAULT_DARK_TINT_HEX : DEFAULT_LIGHT_TINT_HEX
        );

        return {
            refraction,
            bezelWidth: this._settings.get_double('bezel-width'),
            blurRadius,
            dispersion: this._settings.get_double('chromatic-dispersion'),
            fresnel: this._settings.get_double('fresnel-gloss'),
            specular: this._settings.get_double('specular-strength'),
            edgeGlow: this._settings.get_double('edge-glow'),
            tintOpacity,
            tintR: parsedTint.r,
            tintG: parsedTint.g,
            tintB: parsedTint.b,
            innerShadow: this._settings.get_double('inner-shadow'),
            isDark,
            opacity: 1.0,
            lite: this._effectiveBackdropMode() === 'lite',
        };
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
        this._syncDynamicSurfaces();
        this._syncOverview();
        this._syncDesktopWidgets();
        this._syncWindowGlass();
        this._watchDynamicGroups();
        this._syncPointerTracking();
    }

    get windowGlassManager() {
        return this._windowGlass;
    }

    updateAllParams() {
        const params = this._currentParams();
        const mode = this._effectiveBackdropMode();

        for (const map of [this._surfaces, this._dockSurfaces, this._osdSurfaces, this._dynamicSurfaces]) {
            for (const surface of map.values()) {
                surface.setBackdropMode(mode);
                surface.updateParams(params);
            }
        }

        this._widgets.updateParams(params, mode);
        this._windowGlass.updateParams(params, mode);
        this._updateShapes();
        this._dockEnhancer.updateSettings();
        this._updateOverviewEffect();
        this._syncPointerTracking();
    }

    _allInteractiveSurfaces() {
        return [
            ...this._surfaces.values(),
            ...this._dockSurfaces.values(),
            ...this._osdSurfaces.values(),
            ...this._dynamicSurfaces.values(),
            ...this._widgets.surfaces,
            ...this._windowGlass.surfaces,
        ];
    }

    _syncPointerTracking() {
        const want = this._settings.get_boolean('enabled') &&
            this._settings.get_boolean('pointer-light') &&
            this._effectiveBackdropMode() !== 'lite';

        if (!want) {
            if (this._pointerCaptureId && global.stage) {
                global.stage.disconnect(this._pointerCaptureId);
                this._pointerCaptureId = 0;
            }
            for (const s of this._allInteractiveSurfaces())
                s.updatePointerFromStage(0, 0, false);
            return;
        }

        if (this._pointerCaptureId || !global.stage)
            return;

        this._pointerCaptureId = global.stage.connect('captured-event', (_stage, event) => {
            if (event.type() === Clutter.EventType.MOTION) {
                const [mx, my] = event.get_coords();
                for (const s of this._allInteractiveSurfaces())
                    s.updatePointerFromStage(mx, my, true);
            }
            return Clutter.EVENT_PROPAGATE;
        });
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
            overrides: MENUBAR_OVERRIDES,
            styleTarget: Main.panel,
            styleClass: 'aglass-panel',
            paintActorContent: true,
            backdropMode: this._effectiveBackdropMode(),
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
            this._dockEnhancer.disable();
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
        const mode = this._effectiveBackdropMode();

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

        this._dockEnhancer.enable();
        this._dockEnhancer.syncDocks();
    }

    _syncPopoverSurface(key, settingKey, indicator, overrides) {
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
            overrides,
            styleTarget: box,
            styleClass: 'aglass-popup-surface',
            extraStyleTarget: menu.actor,
            extraStyleClass: 'aglass-boxpointer',
            paintActorContent: true,
            backdropMode: this._effectiveBackdropMode(),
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
            Main.panel?.statusArea?.quickSettings,
            CONTROL_CENTER_OVERRIDES
        );
    }

    _syncDateMenu() {
        this._syncPopoverSurface(
            'dateMenu',
            'enable-date-menu',
            Main.panel?.statusArea?.dateMenu,
            CALENDAR_OVERRIDES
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
        const mode = this._effectiveBackdropMode();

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

    /**
     * Universal glass attachment for ALL popup menus (top-bar dropdowns, Dock right-click,
     * indicator menus), modal dialogs, notification banners, switcher lists, and app folders.
     */
    _syncDynamicSurfaces() {
        const wantMenus = this._settings.get_boolean('enable-menus');
        const wantOsd = this._settings.get_boolean('enable-osd');

        if (!wantMenus && !wantOsd) {
            for (const s of this._dynamicSurfaces.values())
                s.destroy();
            this._dynamicSurfaces.clear();
            return;
        }

        const qsActor = Main.panel?.statusArea?.quickSettings?.menu?.actor;
        const dmActor = Main.panel?.statusArea?.dateMenu?.menu?.actor;
        const params = this._currentParams();
        const mode = this._effectiveBackdropMode();
        const popupRadius = this._settings.get_double('popup-corner-radius');

        const attachOnce = (target, name, styleClass, radius, extraTarget = null, extraClass = null, overrides = {}) => {
            if (!target || this._dynamicSurfaces.has(target))
                return;
            const surface = new GlassSurface(this._extensionDir, {
                name,
                actor: target,
                styleTarget: target,
                styleClass,
                extraStyleTarget: extraTarget,
                extraStyleClass: extraClass,
                paintActorContent: true,
                backdropMode: mode,
                cornerRadius: radius,
                cornersTop: true,
                cornersBottom: true,
                params,
                overrides,
                onDestroy: dead => this._dynamicSurfaces.delete(dead),
            });
            this._dynamicSurfaces.set(target, surface);
        };

        // 1. Scan Main.uiGroup for popup menus, IBus input method candidate popup, switcher popups, app folders, modals
        for (const child of Main.uiGroup?.get_children() ?? []) {
            if (child === qsActor || child === dmActor)
                continue;

            if ((wantMenus || wantOsd) && child.has_style_class_name?.('candidate-popup-boxpointer')) {
                const candidateContent = findChildWithStyleClass(child, 'candidate-popup-content', 4);
                if (candidateContent) {
                    attachOnce(
                        candidateContent,
                        'ime-candidate',
                        'aglass-candidate-surface',
                        16.0,
                        child,
                        'aglass-boxpointer',
                        CANDIDATE_OVERRIDES
                    );
                }
                continue;
            }

            if (wantMenus && child.has_style_class_name?.('popup-menu-boxpointer')) {
                const content = findChildWithStyleClass(child, 'popup-menu-content', 4);
                if (content)
                    attachOnce(content, 'popup-menu', 'aglass-menu-surface', 18.0, child, 'aglass-boxpointer');
                continue;
            }

            if (wantMenus) {
                const modal = findChildWithStyleClass(child, 'modal-dialog', 3);
                if (modal) {
                    attachOnce(modal, 'modal-dialog', 'aglass-modal-surface', popupRadius);
                    continue;
                }
                const folder = findChildWithStyleClass(child, 'app-folder-dialog', 4);
                if (folder) {
                    attachOnce(folder, 'app-folder', 'aglass-folder-surface', 28.0);
                    continue;
                }
            }

            if (wantOsd) {
                const switcher = findChildWithStyleClass(child, 'switcher-list', 3);
                if (switcher)
                    attachOnce(switcher, 'switcher', 'aglass-switcher-surface', 22.0);
            }
        }

        // 2. Scan modalDialogGroup (Power Off / Log Out / Authentication dialogs)
        if (wantMenus && Main.layoutManager?.modalDialogGroup) {
            for (const child of Main.layoutManager.modalDialogGroup.get_children()) {
                const modal = findChildWithStyleClass(child, 'modal-dialog', 4);
                if (modal)
                    attachOnce(modal, 'modal-dialog', 'aglass-modal-surface', popupRadius);
            }
        }

        // 3. Scan Notification Banners in Main.messageTray
        if (wantOsd && Main.messageTray?._bannerBin) {
            const banner = findChildWithStyleClass(Main.messageTray._bannerBin, 'notification-banner', 3);
            if (banner) {
                // Ensure St.Button child vbox fills the full 34em horizontal card width (prevents 1-char vertical wrap)
                banner.x_align = Clutter.ActorAlign.CENTER;
                const vbox = banner.get_child?.() ?? banner.child;
                if (vbox) {
                    vbox.x_expand = true;
                    vbox.x_align = Clutter.ActorAlign.FILL;
                }
                attachOnce(banner, 'notification-banner', 'aglass-banner-surface', 22.0);
            }
        }
    }

    _syncOverview() {
        const want = this._settings.get_boolean('enable-overview');
        if (!want) {
            this._removeOverviewEffect();
            return;
        }

        const target = Main.layoutManager?.overviewGroup;
        if (!target)
            return;

        if (!this._overviewBgGroup) {
            const initVisible = Boolean(Main.overview?.visible);
            this._overviewBgGroup = new Clutter.Actor({
                name: 'aglassdesk-launchpad-backdrop',
                reactive: false,
                visible: initVisible,
                opacity: initVisible ? 255 : 0,
            });
            target.insert_child_at_index(this._overviewBgGroup, 0);
            this._overviewMonitorsId = Main.layoutManager.connect('monitors-changed', () => {
                this._rebuildOverviewBackgrounds();
            });

            // Smoothly fade Launchpad blurred backdrop in/out along Overview stateAdjustment
            // and completely unmap (`visible = false`) at 0 so Shell.BlurEffect pays zero GPU
            // cost and causes zero compositor contention once back on the desktop!
            const stateAdj = Main.overview?._overview?.controls?._stateAdjustment ?? null;
            if (stateAdj) {
                this._overviewStateAdj = stateAdj;
                const syncOpacity = () => {
                    if (!this._overviewBgGroup)
                        return;
                    const t = Math.max(0.0, Math.min(1.0, stateAdj.value ?? 0.0));
                    const alpha = t < 0.004 ? 0 : Math.round(t * 255);
                    this._overviewBgGroup.opacity = alpha;
                    this._overviewBgGroup.visible = alpha > 0;
                };
                this._overviewStateAdjId = stateAdj.connect('notify::value', syncOpacity);
                syncOpacity();
            }

            if (Main.overview && !this._overviewHiddenId) {
                this._overviewHiddenId = Main.overview.connect('hidden', () => {
                    if (this._overviewBgGroup) {
                        this._overviewBgGroup.opacity = 0;
                        this._overviewBgGroup.visible = false;
                    }
                });
            }
        }

        this._rebuildOverviewBackgrounds();
    }

    _rebuildOverviewBackgrounds() {
        if (!this._overviewBgGroup)
            return;

        for (const mgr of this._overviewBgManagers) {
            try {
                mgr.destroy();
            } catch {
                // Ignore
            }
        }
        this._overviewBgManagers = [];
        this._overviewBgGroup.destroy_all_children();

        const scale = Math.max(
            1.0,
            St.ThemeContext.get_for_stage(global.stage)?.scale_factor ?? 1.0
        );
        const radius = Math.max(18, Math.round(this._settings.get_double('blur-radius') * 2.6 * scale));
        const isDark = this._isDarkFn();
        const monitors = Main.layoutManager?.monitors ?? [];

        for (let i = 0; i < monitors.length; i++) {
            const mon = monitors[i];
            const monActor = new St.Widget({
                x: mon.x,
                y: mon.y,
                width: mon.width,
                height: mon.height,
                clip_to_allocation: true,
                reactive: false,
            });
            this._overviewBgGroup.add_child(monActor);

            const bgMgr = new Background.BackgroundManager({
                container: monActor,
                monitorIndex: i,
                controlPosition: false,
                vignette: false,
            });
            this._overviewBgManagers.push(bgMgr);

            monActor.add_effect(new Shell.BlurEffect({
                name: 'aglassdesk-overview-blur',
                mode: Shell.BlurMode.ACTOR,
                radius,
                brightness: isDark ? 0.76 : 0.92,
            }));
        }
    }

    _updateOverviewEffect() {
        if (!this._overviewBgGroup)
            return;
        const scale = Math.max(
            1.0,
            St.ThemeContext.get_for_stage(global.stage)?.scale_factor ?? 1.0
        );
        const radius = Math.max(18, Math.round(this._settings.get_double('blur-radius') * 2.6 * scale));
        const isDark = this._isDarkFn();

        for (const monActor of this._overviewBgGroup.get_children()) {
            const eff = monActor.get_effect('aglassdesk-overview-blur');
            if (eff) {
                eff.radius = radius;
                eff.brightness = isDark ? 0.76 : 0.92;
            }
        }
    }

    _removeOverviewEffect() {
        if (this._overviewHiddenId && Main.overview) {
            try {
                Main.overview.disconnect(this._overviewHiddenId);
            } catch {
                // Ignore
            }
        }
        this._overviewHiddenId = 0;

        if (this._overviewStateAdj && this._overviewStateAdjId) {
            try {
                this._overviewStateAdj.disconnect(this._overviewStateAdjId);
            } catch {
                // Ignore
            }
        }
        this._overviewStateAdj = null;
        this._overviewStateAdjId = 0;

        if (this._overviewMonitorsId && Main.layoutManager) {
            Main.layoutManager.disconnect(this._overviewMonitorsId);
            this._overviewMonitorsId = 0;
        }
        for (const mgr of this._overviewBgManagers) {
            try {
                mgr.destroy();
            } catch {
                // Ignore
            }
        }
        this._overviewBgManagers = [];

        if (this._overviewBgGroup) {
            try {
                this._overviewBgGroup.destroy();
            } catch {
                // Ignore
            }
            this._overviewBgGroup = null;
        }
    }

    _syncDesktopWidgets() {
        if (this._settings.get_boolean('enable-desktop-widgets'))
            this._widgets.enable();
        else
            this._widgets.disable();
    }

    _syncWindowGlass() {
        if (this._settings.get_boolean('enable-window-glass'))
            this._windowGlass.enable();
        else
            this._windowGlass.disable();
    }

    _watchDynamicGroups() {
        if (this._groupSignals.length > 0)
            return;

        const scheduleRescan = () => {
            if (this._scanTimeoutId)
                return;
            this._scanTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
                this._scanTimeoutId = 0;
                if (this._settings.get_boolean('enabled')) {
                    this._syncDocks();
                    this._syncOsd();
                    this._syncDynamicSurfaces();
                }
                return GLib.SOURCE_REMOVE;
            });
        };

        for (const grp of [
            Main.uiGroup,
            Main.layoutManager?.modalDialogGroup,
            Main.messageTray?._bannerBin,
        ]) {
            if (!grp)
                continue;
            this._groupSignals.push({
                obj: grp,
                id: grp.connect('child-added', scheduleRescan),
            });
            this._groupSignals.push({
                obj: grp,
                id: grp.connect('child-removed', scheduleRescan),
            });
        }
    }

    _unwatchDynamicGroups() {
        if (this._scanTimeoutId) {
            GLib.source_remove(this._scanTimeoutId);
            this._scanTimeoutId = 0;
        }
        for (const { obj, id } of this._groupSignals) {
            try {
                obj.disconnect(id);
            } catch {
                // Already disposed
            }
        }
        this._groupSignals = [];
    }

    disableAll() {
        this._unwatchDynamicGroups();

        if (this._pointerCaptureId && global.stage) {
            global.stage.disconnect(this._pointerCaptureId);
            this._pointerCaptureId = 0;
        }

        for (const map of [this._surfaces, this._dockSurfaces, this._osdSurfaces, this._dynamicSurfaces]) {
            for (const s of map.values())
                s.destroy();
            map.clear();
        }

        this._dockEnhancer.disable();
        this._widgets.disable();
        this._windowGlass.disable();
        this._removeOverviewEffect();
        Main.panel?.remove_style_class_name('aglass-panel-floating');
    }

    destroy() {
        this.disableAll();
        if (this._a11yId && this._a11y) {
            this._a11y.disconnect(this._a11yId);
            this._a11yId = 0;
        }
        this._a11y = null;
    }
}
