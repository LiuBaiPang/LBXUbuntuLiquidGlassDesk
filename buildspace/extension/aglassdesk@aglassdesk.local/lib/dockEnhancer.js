import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DASH_TO_DOCK_SCHEMA = 'org.gnome.shell.extensions.dash-to-dock';
const UNCLIP_TOP = 128;
const UNCLIP_SIDE = 190;

/**
 * BoxLayout subclass for `dash._dashContainer` that preserves exact native layout for both
 * `dash._scrollView` and `dash._showAppsIcon`, while expanding `dash._scrollView`'s Cogl
 * scissor box outward by (UNCLIP_SIDE, UNCLIP_TOP, UNCLIP_SIDE, 0) to match inner padding on
 * `dash._boxContainer` — completely eliminating top & left/right icon clipping!
 */
const UnclippedDashLayout = GObject.registerClass({
    GTypeName: 'AGlassDeskUnclippedDashLayout',
}, class UnclippedDashLayout extends Clutter.BoxLayout {
    _init(scrollView) {
        super._init({ orientation: Clutter.Orientation.HORIZONTAL });
        this._scrollView = scrollView;
    }

    vfunc_get_preferred_width(container, forHeight) {
        const [minW, natW] = super.vfunc_get_preferred_width(container, forHeight);
        const pad = UNCLIP_SIDE * 2;
        return [Math.max(0, minW - pad), Math.max(0, natW - pad)];
    }

    vfunc_get_preferred_height(container, forWidth) {
        const adjW = forWidth >= 0 ? forWidth + UNCLIP_SIDE * 2 : -1;
        const [minH, natH] = super.vfunc_get_preferred_height(container, adjW);
        return [Math.max(0, minH - UNCLIP_TOP), Math.max(0, natH - UNCLIP_TOP)];
    }

    vfunc_allocate(container, box) {
        const content = container instanceof St.Widget
            ? container.get_theme_node().get_content_box(box)
            : box;
        const children = container.get_children().filter(c => c.visible);
        const sv = this._scrollView;
        const others = children.filter(c => c !== sv);

        let otherWidths = 0;
        const sizes = new Map();
        for (const c of others) {
            const [, natW] = c.get_preferred_width(content.y2 - content.y1);
            sizes.set(c, natW);
            otherWidths += natW;
        }

        let cursorX = content.x1;
        const svAvailW = Math.max(0, (content.x2 - content.x1) - otherWidths);

        for (const c of children) {
            if (c === sv) {
                const svBox = new Clutter.ActorBox({
                    x1: cursorX - UNCLIP_SIDE,
                    y1: content.y1 - UNCLIP_TOP,
                    x2: cursorX + svAvailW + UNCLIP_SIDE,
                    y2: content.y2,
                });
                c.allocate(svBox);
                cursorX += svAvailW;
            } else {
                const w = sizes.get(c) ?? 0;
                const cBox = new Clutter.ActorBox({
                    x1: cursorX,
                    y1: content.y1,
                    x2: cursorX + w,
                    y2: content.y2,
                });
                c.allocate(cBox);
                cursorX += w;
            }
        }
    }
});

let _activeInstance = null;

export function getActiveDockEnhancer() {
    return _activeInstance;
}

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

function smoothstep01(t) {
    const x = clamp(t, 0.0, 1.0);
    return x * x * (3.0 - 2.0 * x);
}

function isDingOrDesktopWindow(metaWin) {
    if (!metaWin)
        return true;
    const wType = metaWin.get_window_type?.();
    if (wType !== Meta.WindowType.NORMAL && wType !== Meta.WindowType.DIALOG)
        return true;

    const title = metaWin.get_title?.() ?? '';
    const wmClass = metaWin.get_wm_class?.() ?? '';
    const appId = metaWin.get_gtk_application_id?.() ?? '';
    if (title.startsWith('@!') ||
        title.includes('Desktop Icons') ||
        wmClass.includes('ding') ||
        appId.includes('com.rastersoft.ding')) {
        return true;
    }
    if (metaWin.is_skip_taskbar?.() && title.endsWith(' '))
        return true;
    return false;
}

/**
 * AGlassDesk v1.2.0 — macOS Dock Tri-Enhancer for Ubuntu 24.04 (GNOME Shell 46):
 *   1. Mountain Peak (山峰波浪) raised-cosine fish-eye hover magnification:
 *      Unclips ubuntu-dock hierarchy, anchors icons at bottom-center (0.5, 0.88) so peaks rise
 *      upward above the Liquid Glass rim, parts left/right neighbors & separator symmetrically
 *      without overlap, lifts tooltip label above the peak, widens the Liquid Glass Dock capsule
 *      via sizerBox BindConstraint offset (preserving true circular SDF corners), and stops all
 *      timers at rest (0 idle CPU/GPU redraws).
 *   2. Maximized / Bottom-Touching Window Dark Ambient Vertical Gradient Backdrop:
 *      Smoothly fades in a full-width dark obsidian vertical gradient behind the Dock whenever
 *      any visible window on the active workspace is maximized, fullscreen, or bottom-docked,
 *      eliminating bright wallpaper glare beneath dark maximized apps.
 *   3. Free Dock Base Height (28px–84px) + Continuous Smart Auto-Compression:
 *      Allows arbitrary 1px-granularity Dock height adjustment and automatically compresses BOTH
 *      horizontal width and vertical Dock capsule height smoothly as open/pinned apps accumulate.
 */
export class DockEnhancer {
    constructor(settings, isDarkFn, getDockSurfaceFn) {
        this._settings = settings;
        this._isDarkFn = isDarkFn;
        this._getDockSurfaceFn = getDockSurfaceFn;

        this._enabled = false;
        this._dockEntries = new Map(); // dockContainer -> entry
        this._dtdSettings = null;
        this._dtdChangedId = 0;
        this._syncingDtd = false;

        // Pointer & Mountain Peak animation state
        this._pointerCaptureId = 0;
        this._overviewShowingId = 0;
        this._overviewHiddenId = 0;
        this._pointerX = -10000;
        this._pointerY = -10000;
        this._smoothX = -10000;
        this._pointerInsideStage = false;
        this._tickId = 0;
        this._simulatedHover = false;

        // Maximized window dark gradient backdrop state
        this._backdropGroup = null;
        this._monitorBackdrops = []; // { monitorIndex, actor, topBand, mainBand, visibleState }
        this._windowSignals = new Map(); // Meta.Window -> [ids]
        this._globalSignals = [];
        this._backdropCheckId = 0;
        this._sizeSyncId = 0;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;
        _activeInstance = this;

        this._initDashToDockSettings();
        this.syncDocks();
        this._initBackdropSystem();
        this._syncPointerListener();
    }

    disable() {
        if (!this._enabled)
            return;
        this._enabled = false;
        if (_activeInstance === this)
            _activeInstance = null;

        this._simulatedHover = false;
        this._stopTick();
        this._disconnectPointerListener();

        if (this._sizeSyncId) {
            GLib.source_remove(this._sizeSyncId);
            this._sizeSyncId = 0;
        }

        for (const container of [...this._dockEntries.keys()])
            this._detachDock(container);
        this._dockEntries.clear();

        this._teardownBackdropSystem();
        this._teardownDashToDockSettings();
    }

    updateSettings() {
        if (!this._enabled)
            return;

        this._syncDashToDockBaseline();
        this._syncPointerListener();

        if (!this._settings.get_boolean('dock-magnification')) {
            this._simulatedHover = false;
            for (const entry of this._dockEntries.values()) {
                entry.env = 0;
                entry.targetEnv = 0;
                this._resetMagnification(entry);
            }
        }

        this._scheduleDockSizeSync();
        this._rebuildMonitorBackdrops();
        this._scheduleBackdropCheck(true);
    }

    // =========================================================================
    // 1. Dash-to-Dock / Ubuntu-Dock Baseline Synchronization
    // =========================================================================

    _initDashToDockSettings() {
        try {
            const source = Gio.SettingsSchemaSource.get_default();
            const schema = source?.lookup(DASH_TO_DOCK_SCHEMA, true);
            if (!schema)
                return;
            this._dtdSettings = new Gio.Settings({ settings_schema: schema });
            this._syncDashToDockBaseline();

            // Two-way sync if user drags Ubuntu Settings -> Desktop -> Dock Icon Size
            this._dtdChangedId = this._dtdSettings.connect('changed::dash-max-icon-size', () => {
                if (this._syncingDtd || !this._dtdSettings)
                    return;
                const extSize = clamp(this._dtdSettings.get_int('dash-max-icon-size'), 28, 84);
                if (this._settings.get_int('dock-base-size') !== extSize)
                    this._settings.set_int('dock-base-size', extSize);
            });
        } catch {
            this._dtdSettings = null;
        }
    }

    _syncDashToDockBaseline() {
        if (!this._dtdSettings)
            return;
        this._syncingDtd = true;
        try {
            const baseSize = clamp(this._settings.get_int('dock-base-size'), 28, 84);
            if (this._dtdSettings.get_int('dash-max-icon-size') !== baseSize)
                this._dtdSettings.set_int('dash-max-icon-size', baseSize);
            if (this._dtdSettings.get_boolean('icon-size-fixed'))
                this._dtdSettings.set_boolean('icon-size-fixed', false);
            // Keep ubuntu-dock's outer container headroom at 94% of monitor width so
            // Mountain Peak hover expansion never clips against dash._maxWidth!
            if (Math.abs(this._dtdSettings.get_double('height-fraction') - 0.94) > 0.01)
                this._dtdSettings.set_double('height-fraction', 0.94);
        } catch {
            // Ignore read-only keys if locked
        } finally {
            this._syncingDtd = false;
        }
    }

    _teardownDashToDockSettings() {
        if (this._dtdSettings && this._dtdChangedId) {
            try {
                this._dtdSettings.disconnect(this._dtdChangedId);
            } catch {
                // Ignore
            }
        }
        this._dtdChangedId = 0;
        this._dtdSettings = null;
    }

    // =========================================================================
    // 2. Dock Discovery, Unclipping & Continuous Height + Auto-Shrink Engine
    // =========================================================================

    syncDocks() {
        if (!this._enabled)
            return;

        const found = new Set();
        for (const child of Main.uiGroup?.get_children() ?? []) {
            if (child.name === 'dashtodockContainer' ||
                child.has_style_class_name?.('dashtodock')) {
                const dash = child.dash ?? child._dash;
                if (dash && dash._box && dash._background)
                    found.add(child);
            }
        }

        for (const existing of [...this._dockEntries.keys()]) {
            if (!found.has(existing))
                this._detachDock(existing);
        }

        for (const container of found) {
            if (!this._dockEntries.has(container))
                this._attachDock(container);
        }

        this._scheduleDockSizeSync();
    }

    _attachDock(container) {
        const dash = container.dash ?? container._dash;
        if (!dash)
            return;

        const savedClips = [];
        const actorsToUnclip = [
            container,
            container._slider,
            container._box,
            dash,
            dash._dashContainer,
            dash._scrollView,
            dash._boxContainer,
            dash._box,
        ];
        for (const act of actorsToUnclip) {
            if (!act)
                continue;
            savedClips.push({ actor: act, clip: act.clip_to_allocation });
            act.clip_to_allocation = false;
        }

        const savedDashRedirect = dash.offscreen_redirect;
        dash.offscreen_redirect = Clutter.OffscreenRedirect.NONE;

        const savedScrollRedirect = dash._scrollView?.offscreen_redirect;
        if (dash._scrollView) {
            dash._scrollView.offscreen_redirect = Clutter.OffscreenRedirect.NONE;
            dash._scrollView.style = '-st-hfade-offset: 0px; -st-vfade-offset: 0px;';
        }

        // DashSlideContainer (ubuntu-dock/docking.js:158) calls `this.child.set_clip(...)`
        // (`container._box.set_clip`) on every layout pass (and `slide_x` stays 0 on bottom
        // Docks initialized at startup!). Always expand that clip rectangle upward & outward
        // while attached so magnified Mountain Peak icons and parted outer icons never clip!
        let hasCustomSetClip = false;
        if (container._box) {
            const protoSetClip = Clutter.Actor.prototype.set_clip;
            const self = this;
            container._box.set_clip = function (xOff, yOff, width, height) {
                if (self._enabled && self._settings?.get_boolean('dock-magnification'))
                    return protoSetClip.call(this, xOff - 280, yOff - 165, width + 560, height + 200);
                return protoSetClip.call(this, xOff, yOff, width, height);
            };
            container._box.remove_clip();
            hasCustomSetClip = true;
        }

        let savedDashLayout = null;
        if (dash._isHorizontal && dash._dashContainer && dash._scrollView && dash._box) {
            savedDashLayout = dash._dashContainer.layout_manager;
            // IMPORTANT: Put padding on `dash._box` (NOT `dash._boxContainer`!), because
            // `dash._boxContainer` is a direct child of `St.ScrollView` (an `St.Viewport` with
            // bound adjustments that clips to its OWN `content_box` inside `st_viewport_paint`!).
            // Keeping `dash._boxContainer` at 0 padding makes its `content_box` span the full
            // expanded `(-UNCLIP_SIDE, -UNCLIP_TOP, +UNCLIP_SIDE)` headroom!
            dash._boxContainer.style = 'padding: 0px;';
            dash._box.style = `padding-top: ${UNCLIP_TOP}px; padding-left: ${UNCLIP_SIDE}px; padding-right: ${UNCLIP_SIDE}px;`;
            dash._dashContainer.layout_manager = new UnclippedDashLayout(dash._scrollView);
        }

        const fadeEffect = dash._scrollView?.get_effect?.('fade') ?? null;
        const savedFadeEnabled = fadeEffect ? fadeEffect.enabled : false;
        if (fadeEffect)
            fadeEffect.enabled = false;

        const savedBgAlign = dash._background.x_align;
        dash._background.x_align = Clutter.ActorAlign.CENTER;

        let widthConstraint = null;
        const sizerBox = dash._background.get_first_child?.();
        if (sizerBox) {
            for (const c of sizerBox.get_constraints?.() ?? []) {
                if (c instanceof Clutter.BindConstraint &&
                    c.coordinate === Clutter.BindCoordinate.WIDTH) {
                    widthConstraint = c;
                    break;
                }
            }
        }

        const baseSize = clamp(this._settings.get_int('dock-base-size'), 28, 84);
        const entry = {
            container,
            dash,
            savedClips,
            savedDashRedirect,
            savedScrollRedirect,
            savedDashLayout,
            hasCustomSetClip,
            fadeEffect,
            savedFadeEnabled,
            savedBgAlign,
            sizerBox,
            widthConstraint,
            bgPadV: 6,
            bgPadH: 8,
            lastExtraW: 0,
            origInitIconSize: dash._initializeIconSize,
            effectiveSize: baseSize,
            env: 0.0,
            targetEnv: 0.0,
            boxSignals: [],
            destroyId: 0,
        };

        // Patch _initializeIconSize on this DockDash instance so 1px continuous sizes stick
        dash._initializeIconSize = maxSize => {
            const target = entry.effectiveSize || maxSize;
            dash._availableIconSizes = [target];
        };

        const onChildrenChanged = () => this._scheduleDockSizeSync();
        entry.boxSignals.push(
            dash._box.connect('child-added', onChildrenChanged),
            dash._box.connect('child-removed', onChildrenChanged)
        );

        entry.destroyId = container.connect('destroy', () => {
            this._dockEntries.delete(container);
        });

        this._dockEntries.set(container, entry);
        this._applyDockSize(entry);
    }

    _detachDock(container) {
        const entry = this._dockEntries.get(container);
        if (!entry)
            return;
        this._dockEntries.delete(container);

        try {
            this._resetMagnification(entry);
        } catch {
            // Actor may already be disposing
        }

        const { dash } = entry;
        if (dash) {
            if (entry.origInitIconSize)
                dash._initializeIconSize = entry.origInitIconSize;
            for (const id of entry.boxSignals) {
                try {
                    dash._box?.disconnect(id);
                } catch {
                    // Ignore
                }
            }
            try {
                if (entry.hasCustomSetClip && container._box) {
                    delete container._box.set_clip;
                    container._slider?.queue_relayout?.();
                }
                if (dash._dashContainer && entry.savedDashLayout)
                    dash._dashContainer.layout_manager = entry.savedDashLayout;
                if (dash._box)
                    dash._box.style = null;
                if (dash._boxContainer)
                    dash._boxContainer.style = null;
                if (dash._scrollView)
                    dash._scrollView.style = null;
                if (dash._background) {
                    dash._background.min_width = -1;
                    dash._background.style = null;
                    dash._background.x_align = entry.savedBgAlign;
                }
                for (const child of dash._box?.get_children?.() ?? []) {
                    if (child.child) {
                        child.child.style = null;
                        if (child.child.icon)
                            child.child.icon.style = null;
                    }
                }
                if (dash._showAppsIcon?.child) {
                    dash._showAppsIcon.child.style = null;
                    if (dash._showAppsIcon.icon)
                        dash._showAppsIcon.icon.style = null;
                }
            } catch {
                // Ignore
            }
        }

        if (entry.destroyId) {
            try {
                container.disconnect(entry.destroyId);
            } catch {
                // Ignore
            }
        }

        for (const { actor, clip } of entry.savedClips) {
            try {
                actor.clip_to_allocation = clip;
            } catch {
                // Ignore
            }
        }

        try {
            if (dash)
                dash.offscreen_redirect = entry.savedDashRedirect;
            if (dash?._scrollView && entry.savedScrollRedirect !== undefined)
                dash._scrollView.offscreen_redirect = entry.savedScrollRedirect;
            if (entry.fadeEffect)
                entry.fadeEffect.enabled = entry.savedFadeEnabled;
        } catch {
            // Ignore
        }
    }

    _scheduleDockSizeSync() {
        if (this._sizeSyncId || !this._enabled)
            return;
        this._sizeSyncId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 35, () => {
            this._sizeSyncId = 0;
            if (!this._enabled)
                return GLib.SOURCE_REMOVE;
            // Defer Dock size/strut recalculations if Overview is mid-transition so we never
            // trigger a `workareas-changed` jump right as Overview returns to the desktop!
            if (Main.overview?.animationInProgress) {
                this._sizeSyncId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
                    this._sizeSyncId = 0;
                    if (this._enabled)
                        this._scheduleDockSizeSync();
                    return GLib.SOURCE_REMOVE;
                });
                return GLib.SOURCE_REMOVE;
            }
            for (const entry of this._dockEntries.values())
                this._applyDockSize(entry);
            this._scheduleBackdropCheck(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    _applyDockSize(entry) {
        const { dash } = entry;
        if (!dash || !dash._isHorizontal || !dash._box)
            return;

        const monIdx = dash._monitorIndex ?? Main.layoutManager.primaryIndex ?? 0;
        const mon = Main.layoutManager.monitors?.[monIdx] ?? Main.layoutManager.primaryMonitor;
        const monWidth = mon?.width ?? 1920;

        const baseSize = clamp(this._settings.get_int('dock-base-size'), 28, 84);
        const autoShrink = this._settings.get_boolean('dock-auto-shrink');
        const maxRatio = clamp(this._settings.get_double('dock-max-width-ratio'), 0.48, 0.90);

        const appItems = dash._box.get_children().filter(actor =>
            actor.child && actor.child._delegate?.icon && !actor.animatingOut
        );
        const hasShowApps = Boolean(dash._showAppsIcon?.visible);
        const totalIcons = Math.max(1, appItems.length + (hasShowApps ? 1 : 0));
        const hasSeparator = Boolean(dash._separator?.visible);

        let effectiveSize = baseSize;
        if (autoShrink) {
            const maxDockWidth = monWidth * maxRatio;
            const outerOverhead = 20 + (hasSeparator ? 12 : 0);
            const availSlotsWidth = Math.max(160, maxDockWidth - outerOverhead);
            const perSlotBudget = availSlotsWidth / totalIcons;
            // Each slot width = S + 2 * iconPad + 2 * tileMargin ~= 1.15 * S + 5.5
            const fitSize = Math.floor((perSlotBudget - 5.5) / 1.15);
            effectiveSize = clamp(fitSize, 22, baseSize);
        }

        const compress = clamp(effectiveSize / Math.max(1, baseSize), 0.35, 1.0);
        entry.effectiveSize = effectiveSize;
        dash._availableIconSizes = [effectiveSize];

        // Scale vertical & horizontal capsule + tile paddings proportionally so when apps
        // increase on a tall Dock, BOTH horizontal width AND vertical Dock height drop cleanly!
        const bgPadV = Math.max(3, Math.round((3.5 + effectiveSize * 0.085) * (0.72 + 0.28 * compress)));
        const bgPadH = Math.max(5, Math.round((4.0 + effectiveSize * 0.10) * (0.78 + 0.22 * compress)));
        const iconPad = Math.max(2, Math.round((1.4 + effectiveSize * 0.055) * (0.70 + 0.30 * compress)));
        const tileBottomPad = Math.max(4, Math.round((3.5 + effectiveSize * 0.085) * (0.75 + 0.25 * compress)));
        const tileMarginH = compress < 0.88 ? 0.5 : 1.5;
        const iconRadius = Math.max(8, Math.round(effectiveSize * 0.28));

        entry.bgPadV = bgPadV;
        entry.bgPadH = bgPadH;
        this._syncBackgroundStyle(entry);

        const styleTile = item => {
            const btn = item?.child;
            if (!btn)
                return;
            btn.style = `margin: 0 ${tileMarginH}px; padding-bottom: ${tileBottomPad}px;`;
            const ovIcon = btn.icon?._iconBin?.get_parent?.() ?? btn.child;
            if (ovIcon && ovIcon.has_style_class_name?.('overview-icon'))
                ovIcon.style = `padding: ${iconPad}px; border-radius: ${iconRadius}px;`;
        };

        for (const item of appItems)
            styleTile(item);
        if (dash._showAppsIcon)
            styleTile(dash._showAppsIcon);

        if (dash.iconSize !== effectiveSize) {
            dash.iconSize = effectiveSize;
            for (const item of appItems) {
                try {
                    item.child._delegate.icon.setIconSize(effectiveSize);
                } catch {
                    // Ignore
                }
            }
            try {
                dash._showAppsIcon?.icon?.setIconSize(effectiveSize);
            } catch {
                // Ignore
            }
            if (dash._separator)
                dash._separator.height = effectiveSize;

            try {
                dash.emit('icon-size-changed');
            } catch {
                // Ignore
            }
        }

        // If _showAppsIcon is inside _boxContainer alongside padded _box, bottom-align it!
        if (dash._showAppsIcon) {
            if (dash._showAppsIcon.get_parent() === dash._boxContainer)
                dash._showAppsIcon.y_align = Clutter.ActorAlign.END;
            else
                dash._showAppsIcon.y_align = Clutter.ActorAlign.CENTER;
        }

        dash._box.queue_relayout();
        dash.queue_relayout();

        // Adapt Dock Liquid Glass corner radius so short compressed Docks stay a true capsule
        const userDockRadius = this._settings.get_double('dock-corner-radius');
        const estCapsuleHeight = effectiveSize + 2 * iconPad + tileBottomPad + 2 * bgPadV;
        const safeRadius = Math.min(userDockRadius, Math.max(12, Math.round(estCapsuleHeight * 0.46)));
        const surface = this._getDockSurfaceFn?.(dash._background);
        if (surface) {
            surface.setShape({
                cornerRadius: safeRadius,
                cornersTop: true,
                cornersBottom: true,
            });
            surface.queueRepaint();
        }
    }

    _syncBackgroundStyle(entry) {
        const bg = entry.dash?._background;
        if (!bg)
            return;
        const padRule = `padding: ${entry.bgPadV}px ${entry.bgPadH}px;`;
        if (entry.lastExtraW > 0) {
            const dcW = entry.dash._dashContainer?.width ?? 0;
            const minW = Math.max(0, Math.round(dcW + 2 * entry.bgPadH + entry.lastExtraW + 10));
            bg.style = `${padRule} min-width: ${minW}px;`;
        } else {
            bg.style = padRule;
        }
    }

    _syncPointerListener() {
        const want = this._enabled && this._settings.get_boolean('dock-magnification');
        if (!want) {
            this._disconnectPointerListener();
            return;
        }
        if (this._pointerCaptureId || !global.stage)
            return;

        this._pointerCaptureId = global.stage.connect('captured-event', (_stage, event) => {
            if (this._simulatedHover)
                return Clutter.EVENT_PROPAGATE;

            const etype = event.type();
            if (etype === Clutter.EventType.MOTION ||
                etype === Clutter.EventType.ENTER) {
                const [mx, my] = event.get_coords();
                this._pointerX = mx;
                this._pointerY = my;
                this._pointerInsideStage = true;
                if (!Number.isFinite(this._smoothX) || this._smoothX < -5000)
                    this._smoothX = mx;
                this._updateTargetsAndEnsureTick();
            } else if (etype === Clutter.EventType.LEAVE &&
                       event.get_related?.() === null) {
                this._pointerInsideStage = false;
                for (const entry of this._dockEntries.values())
                    entry.targetEnv = 0.0;
                this._ensureTick();
            }
            return Clutter.EVENT_PROPAGATE;
        });

        if (Main.overview && !this._overviewShowingId) {
            this._overviewShowingId = Main.overview.connect('showing', () => {
                for (const entry of this._dockEntries.values())
                    entry.targetEnv = 0.0;
                this._ensureTick();
            });
            this._overviewHiddenId = Main.overview.connect('hidden', () => {
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 140, () => {
                    if (this._enabled && !Main.overview?.visible)
                        this._updateTargetsAndEnsureTick();
                    return GLib.SOURCE_REMOVE;
                });
            });
        }
    }

    _disconnectPointerListener() {
        if (this._pointerCaptureId && global.stage) {
            global.stage.disconnect(this._pointerCaptureId);
            this._pointerCaptureId = 0;
        }
        if (Main.overview && this._overviewShowingId) {
            Main.overview.disconnect(this._overviewShowingId);
            this._overviewShowingId = 0;
        }
        if (Main.overview && this._overviewHiddenId) {
            Main.overview.disconnect(this._overviewHiddenId);
            this._overviewHiddenId = 0;
        }
    }

    _collectOrderedRow(entry) {
        const { dash } = entry;
        if (!dash || !dash._isHorizontal || !dash.mapped || !dash.visible)
            return [];

        const rawActors = [];
        for (const child of dash._box?.get_children?.() ?? []) {
            if (!child.visible || child.animatingOut)
                continue;
            if (child === dash._separator) {
                rawActors.push({ actor: child, isSeparator: true });
            } else if (child.child && child.child._delegate?.icon) {
                rawActors.push({ actor: child, isSeparator: false });
            }
        }
        if (dash._showAppsIcon?.visible && dash._showAppsIcon.get_stage())
            rawActors.push({ actor: dash._showAppsIcon, isSeparator: false });

        const items = [];
        for (const { actor, isSeparator } of rawActors) {
            const [tx, ty] = actor.get_transformed_position();
            const [tw, th] = actor.get_transformed_size();
            if (!Number.isFinite(tx) || !Number.isFinite(ty) || tw <= 0 || th <= 0)
                continue;

            // Exact resting center invariant to live scale_x, scale_y, and translation_x!
            const restCenterX = (tx + 0.5 * tw) - (actor.translation_x || 0);
            const sx = Math.max(0.1, actor.scale_x || 1.0);
            const sy = Math.max(0.1, actor.scale_y || 1.0);
            const baseW = actor.width > 0 ? actor.width : tw / sx;
            const baseH = actor.height > 0 ? actor.height : th / sy;

            items.push({
                actor,
                isSeparator,
                restCenterX,
                baseW,
                baseH,
            });
        }

        items.sort((a, b) => a.restCenterX - b.restCenterX);
        return items;
    }

    _computeTargetEnvelope(entry, items) {
        if (!this._pointerInsideStage ||
            !this._settings.get_boolean('dock-magnification') ||
            Main.overview?.visible ||
            items.length === 0) {
            return 0.0;
        }

        const bg = entry.dash._background;
        if (!bg || !bg.mapped || !bg.visible)
            return 0.0;

        const [bgX, bgY] = bg.get_transformed_position();
        const [bgW, bgH] = bg.get_transformed_size();
        if (!Number.isFinite(bgX) || bgW <= 0 || bgH <= 0)
            return 0.0;

        const firstItem = items[0];
        const lastItem = items[items.length - 1];
        const rowLeft = Math.min(bgX, firstItem.restCenterX - firstItem.baseW * 0.6);
        const rowRight = Math.max(bgX + bgW, lastItem.restCenterX + lastItem.baseW * 0.6);

        const strength = this._effectiveStrength(entry);
        const maxPeakRise = entry.effectiveSize * strength + 18;
        const activeTop = bgY - entry.env * maxPeakRise - 10;
        const activeBottom = bgY + bgH + 24;

        const featherX = 34.0;
        const featherTop = 26.0;

        const outX = Math.max(0.0, rowLeft - this._pointerX, this._pointerX - rowRight);
        const outY = Math.max(0.0, activeTop - this._pointerY, this._pointerY - activeBottom);
        if (outX >= featherX || outY >= featherTop)
            return 0.0;

        const envX = 1.0 - outX / featherX;
        const envY = 1.0 - outY / featherTop;
        return smoothstep01(envX * envY);
    }

    _effectiveStrength(entry) {
        const raw = clamp(this._settings.get_double('dock-magnification-strength'), 0.0, 1.20);
        // Cap magnified peak icon size around 128px even when user sets a 80px+ tall Dock
        const maxScale = Math.max(1.22, 128.0 / Math.max(28, entry.effectiveSize));
        return Math.min(raw, maxScale - 1.0);
    }

    _updateTargetsAndEnsureTick() {
        let needTick = false;
        for (const entry of this._dockEntries.values()) {
            const items = this._collectOrderedRow(entry);
            entry.targetEnv = this._computeTargetEnvelope(entry, items);
            if (entry.targetEnv > 0.001 || entry.env > 0.001)
                needTick = true;
        }
        if (needTick)
            this._ensureTick();
    }

    _ensureTick() {
        if (this._tickId || !this._enabled)
            return;
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            if (!this._enabled) {
                this._tickId = 0;
                return GLib.SOURCE_REMOVE;
            }
            const keepGoing = this._stepAnimation();
            if (!keepGoing) {
                this._tickId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTick() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    _stepAnimation() {
        if (this._simulatedHover)
            return false;

        // Smooth pointer X tracking eliminates high-DPI subpixel mouse jitter while staying ultra-responsive
        if (Number.isFinite(this._pointerX)) {
            const dx = this._pointerX - this._smoothX;
            this._smoothX = Math.abs(dx) > 240
                ? this._pointerX
                : this._smoothX + dx * 0.48;
        }

        let anyActive = false;
        for (const entry of this._dockEntries.values()) {
            const items = this._collectOrderedRow(entry);
            entry.targetEnv = this._computeTargetEnvelope(entry, items);

            const diff = entry.targetEnv - entry.env;
            const rate = diff >= 0 ? 0.34 : 0.24;
            entry.env += diff * rate;

            if (entry.targetEnv === 0.0 && entry.env < 0.003) {
                entry.env = 0.0;
                this._resetMagnification(entry);
                continue;
            }

            this._applyWaveToItems(entry, items, this._smoothX, entry.env);

            const xSettled = Math.abs(this._pointerX - this._smoothX) < 0.35;
            const envSettled = Math.abs(entry.targetEnv - entry.env) < 0.003;
            if (!xSettled || !envSettled)
                anyActive = true;
        }

        return anyActive;
    }

    _applyWaveToItems(entry, items, cursorX, env) {
        if (items.length === 0)
            return;

        const iconItems = items.filter(it => !it.isSeparator);
        let slotPitch = entry.effectiveSize + 14;
        if (iconItems.length >= 2) {
            const span = iconItems[iconItems.length - 1].restCenterX - iconItems[0].restCenterX;
            slotPitch = Math.max(24, span / (iconItems.length - 1));
        }

        const radiusSlots = clamp(this._settings.get_double('dock-magnification-radius'), 1.5, 4.8);
        const radiusPx = radiusSlots * slotPitch;
        const strength = this._effectiveStrength(entry);

        const scales = new Array(items.length);
        const extraWidths = new Array(items.length);
        let totalExtraW = 0.0;

        for (let i = 0; i < items.length; i++) {
            const it = items[i];
            if (it.isSeparator || env <= 0.001 || strength <= 0.001) {
                scales[i] = 1.0;
                extraWidths[i] = 0.0;
                continue;
            }
            const u = Math.abs(cursorX - it.restCenterX) / radiusPx;
            const w = u < 1.0 ? 0.5 * (1.0 + Math.cos(Math.PI * u)) : 0.0;
            const s = 1.0 + env * strength * w;
            const extraW = it.baseW * (s - 1.0) * 0.90;

            scales[i] = s;
            extraWidths[i] = extraW;
            totalExtraW += extraW;
        }

        let cumBefore = 0.0;
        for (let i = 0; i < items.length; i++) {
            const { actor } = items[i];
            const s = scales[i];
            const extraW = extraWidths[i];
            const shiftX = (cumBefore + 0.5 * extraW) - 0.5 * totalExtraW;
            cumBefore += extraW;

            actor.set_pivot_point(0.5, 0.88);
            actor.set_scale(s, s);
            actor.translation_x = shiftX;
            actor.translation_y = 0;

            // Keep hovered app tooltip centered and floating cleanly above the magnified peak
            const lbl = actor.label;
            if (lbl && lbl.visible && lbl.get_stage()) {
                const [ix, iy] = actor.get_transformed_position();
                const [iw] = actor.get_transformed_size();
                const lw = lbl.width;
                const lh = lbl.height;
                if (lw > 0 && lh > 0) {
                    lbl.x = Math.round(ix + 0.5 * (iw - lw));
                    lbl.y = Math.round(iy - lh - 8);
                }
            }
        }

        const fade = entry.dash._scrollView?.get_effect?.('fade');
        if (fade && fade.enabled)
            fade.enabled = false;

        const roundedExtra = Math.round(totalExtraW);
        if (entry.lastExtraW !== roundedExtra) {
            entry.lastExtraW = roundedExtra;
            this._syncBackgroundStyle(entry);
            if (entry.widthConstraint)
                entry.widthConstraint.offset = roundedExtra;
            entry.sizerBox?.queue_relayout?.();
            entry.dash._background?.queue_relayout?.();
            entry.dash?.queue_relayout?.();
        }

        this._getDockSurfaceFn?.(entry.dash._background)?.queueRepaint();
    }

    _resetMagnification(entry) {
        const { dash } = entry;
        if (!dash)
            return;

        const resetActor = actor => {
            if (!actor)
                return;
            actor.set_scale(1.0, 1.0);
            actor.translation_x = 0;
            actor.translation_y = 0;
            actor.set_pivot_point(0.0, 0.0);
        };

        for (const child of dash._box?.get_children?.() ?? [])
            resetActor(child);
        resetActor(dash._showAppsIcon);

        if (entry.lastExtraW !== 0 || entry.widthConstraint) {
            entry.lastExtraW = 0;
            if (entry.widthConstraint)
                entry.widthConstraint.offset = 0;
            this._syncBackgroundStyle(entry);
            entry.sizerBox?.queue_relayout?.();
            dash._background?.queue_relayout?.();
            dash?.queue_relayout?.();
        }

        this._getDockSurfaceFn?.(dash._background)?.queueRepaint();
    }

    /**
     * Deterministic hover simulator for headless GNOME Shell visual verification (debugShots.js).
     */
    simulateHoverOnIndex(preferredRatio = 0.42) {
        if (!this._enabled)
            return false;
        const [entry] = [...this._dockEntries.values()];
        if (!entry)
            return false;

        const items = this._collectOrderedRow(entry);
        const iconItems = items.filter(it => !it.isSeparator);
        if (iconItems.length === 0)
            return false;

        const idx = clamp(Math.floor(iconItems.length * preferredRatio), 0, iconItems.length - 1);
        const target = iconItems[idx];

        this._stopTick();
        this._simulatedHover = true;
        this._pointerInsideStage = true;
        this._pointerX = target.restCenterX;
        this._smoothX = target.restCenterX;
        entry.env = 1.0;
        entry.targetEnv = 1.0;

        this._applyWaveToItems(entry, items, target.restCenterX, 1.0);

        // Show tooltip above the hovered peak icon just like real cursor hover!
        try {
            target.actor.showLabel?.();
            this._applyWaveToItems(entry, items, target.restCenterX, 1.0);
        } catch {
            // Ignore
        }
        return true;
    }

    clearSimulatedHover() {
        this._simulatedHover = false;
        for (const entry of this._dockEntries.values()) {
            try {
                for (const it of this._collectOrderedRow(entry))
                    it.actor.hideLabel?.();
            } catch {
                // Ignore
            }
            entry.env = 0.0;
            entry.targetEnv = 0.0;
            this._resetMagnification(entry);
        }
    }

    // =========================================================================
    // 4. Maximized / Bottom-Touching Window Dark Vertical Gradient Backdrop
    // =========================================================================

    _initBackdropSystem() {
        if (!global.window_group || this._backdropGroup)
            return;

        this._backdropGroup = new Clutter.Actor({
            name: 'aglassdesk-dock-maximized-backdrop-group',
            reactive: false,
        });
        global.window_group.add_child(this._backdropGroup);
        this._syncBackdropStackOrder();
        this._rebuildMonitorBackdrops();

        for (const wa of global.get_window_actors()) {
            if (wa.meta_window)
                this._trackWindow(wa.meta_window);
        }

        const connectSig = (obj, sig, fn) => {
            if (!obj)
                return;
            this._globalSignals.push({ obj, id: obj.connect(sig, fn) });
        };

        connectSig(global.display, 'window-created', (_d, win) => {
            this._trackWindow(win);
            this._scheduleBackdropCheck(false);
        });
        connectSig(global.display, 'workareas-changed', () => {
            this._rebuildMonitorBackdrops();
            this._scheduleBackdropCheck(true);
        });
        connectSig(global.display, 'restacked', () => {
            this._syncBackdropStackOrder();
            this._scheduleBackdropCheck(false);
        });
        connectSig(global.workspace_manager, 'active-workspace-changed', () => {
            this._scheduleBackdropCheck(false);
        });
        connectSig(Main.layoutManager, 'monitors-changed', () => {
            this._rebuildMonitorBackdrops();
            this._scheduleDockSizeSync();
            this._scheduleBackdropCheck(true);
        });
        connectSig(global.display, 'closing', () => {
            this.disable();
        });

        this._scheduleBackdropCheck(true);
    }

    _teardownBackdropSystem() {
        if (this._backdropCheckId) {
            GLib.source_remove(this._backdropCheckId);
            this._backdropCheckId = 0;
        }

        for (const { obj, id } of this._globalSignals) {
            try {
                obj.disconnect(id);
            } catch {
                // Ignore
            }
        }
        this._globalSignals = [];

        for (const [win, ids] of this._windowSignals.entries()) {
            for (const id of ids) {
                try {
                    win.disconnect(id);
                } catch {
                    // Ignore
                }
            }
        }
        this._windowSignals.clear();

        this._monitorBackdrops = [];
        if (this._backdropGroup) {
            try {
                this._backdropGroup.destroy();
            } catch {
                // Ignore
            }
            this._backdropGroup = null;
        }
    }

    _syncBackdropStackOrder() {
        if (!this._backdropGroup || !global.window_group)
            return;

        // Place strictly above wallpaper (_backgroundGroup), desktop widgets, and DING desktop
        // icons window, yet strictly BELOW all normal application Meta.WindowActors!
        let anchorAbove = Main.layoutManager?._backgroundGroup ?? null;
        for (const child of global.window_group.get_children()) {
            if (child === this._backdropGroup)
                continue;
            if (child === Main.layoutManager?._backgroundGroup ||
                child.name === 'aglassdesk-desktop-widgets') {
                anchorAbove = child;
                continue;
            }
            const mw = child.meta_window;
            if (mw && isDingOrDesktopWindow(mw) &&
                mw.get_window_type?.() === Meta.WindowType.DESKTOP) {
                anchorAbove = child;
                continue;
            }
            // Stop before the lowest normal window (or its WindowGlass underlay)
            break;
        }

        if (anchorAbove && anchorAbove.get_parent() === global.window_group)
            global.window_group.set_child_above_sibling(this._backdropGroup, anchorAbove);
    }

    _trackWindow(win) {
        if (!win || this._windowSignals.has(win))
            return;

        const trigger = () => this._scheduleBackdropCheck(false);
        const ids = [
            win.connect('notify::maximized-horizontally', trigger),
            win.connect('notify::maximized-vertically', trigger),
            win.connect('notify::minimized', trigger),
            win.connect('notify::fullscreen', trigger),
            win.connect('size-changed', trigger),
            win.connect('position-changed', trigger),
            win.connect('workspace-changed', trigger),
            win.connect('unmanaged', () => {
                this._untrackWindow(win);
                this._scheduleBackdropCheck(false);
            }),
        ];
        this._windowSignals.set(win, ids);
    }

    _untrackWindow(win) {
        const ids = this._windowSignals.get(win);
        if (!ids)
            return;
        this._windowSignals.delete(win);
        for (const id of ids) {
            try {
                win.disconnect(id);
            } catch {
                // Ignore
            }
        }
    }

    _rebuildMonitorBackdrops() {
        if (!this._backdropGroup)
            return;

        const prevStates = new Map(
            this._monitorBackdrops.map(b => [b.monitorIndex, b.visibleState])
        );

        this._backdropGroup.destroy_all_children();
        this._monitorBackdrops = [];

        const monitors = Main.layoutManager?.monitors ?? [];
        const baseOp = clamp(this._settings.get_double('dock-backdrop-opacity'), 0.25, 1.0);
        const seamAlpha = (0.955 * baseOp).toFixed(3);
        const deepAlpha = (0.996 * baseOp).toFixed(3);
        const featherH = 22;

        for (let i = 0; i < monitors.length; i++) {
            const mon = monitors[i];
            const workArea = Main.layoutManager.getWorkAreaForMonitor(i);
            const workBottom = workArea ? (workArea.y + workArea.height) : (mon.y + mon.height - 82);
            const monBottom = mon.y + mon.height;
            const dockZoneH = Math.max(62, monBottom - workBottom);
            const totalH = dockZoneH + featherH;

            const actor = new St.BoxLayout({
                name: `aglassdesk-dock-backdrop-mon-${i}`,
                vertical: true,
                reactive: false,
                x: mon.x,
                y: monBottom - totalH,
                width: mon.width,
                height: totalH,
                opacity: prevStates.get(i) ? 255 : 0,
            });

            // Upper 22px feather tucked underneath maximized window bottom edge (zero seam, neutral obsidian!)
            const topBand = new St.Widget({
                reactive: false,
                width: mon.width,
                height: featherH,
                style: `background-gradient-direction: vertical; background-gradient-start: rgba(18, 18, 20, 0.0); background-gradient-end: rgba(18, 18, 20, ${seamAlpha});`,
            });

            // Main Dock backdrop vertical luminance gradient: neutral graphite under window -> pure obsidian at screen bottom
            const mainBand = new St.Widget({
                reactive: false,
                width: mon.width,
                height: dockZoneH,
                y_expand: true,
                style: `background-gradient-direction: vertical; background-gradient-start: rgba(18, 18, 20, ${seamAlpha}); background-gradient-end: rgba(4, 4, 5, ${deepAlpha}); box-shadow: inset 0 1px 0 0 rgba(255, 255, 255, 0.05);`,
            });

            actor.add_child(topBand);
            actor.add_child(mainBand);
            this._backdropGroup.add_child(actor);

            this._monitorBackdrops.push({
                monitorIndex: i,
                actor,
                topBand,
                mainBand,
                workBottom,
                monWidth: mon.width,
                visibleState: Boolean(prevStates.get(i)),
            });
        }
    }

    _scheduleBackdropCheck(immediate = false) {
        if (!this._enabled || !this._backdropGroup)
            return;
        if (immediate) {
            if (this._backdropCheckId) {
                GLib.source_remove(this._backdropCheckId);
                this._backdropCheckId = 0;
            }
            this._evaluateBackdrops(false);
            return;
        }
        if (this._backdropCheckId)
            return;
        this._backdropCheckId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => {
            this._backdropCheckId = 0;
            if (this._enabled)
                this._evaluateBackdrops(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    _shouldShowBackdropForMonitor(monEntry) {
        if (!this._settings.get_boolean('enabled') ||
            !this._settings.get_boolean('enable-dock') ||
            !this._settings.get_boolean('dock-maximized-backdrop')) {
            return false;
        }

        const ws = global.workspace_manager?.get_active_workspace?.();
        const windows = ws ? ws.list_windows() : [];

        for (const win of windows) {
            if (win.get_monitor?.() !== monEntry.monitorIndex)
                continue;
            if (win.minimized || win.is_hidden?.())
                continue;
            if (typeof win.showing_on_its_workspace === 'function' && !win.showing_on_its_workspace())
                continue;
            if (isDingOrDesktopWindow(win))
                continue;

            const maxFlags = win.get_maximized?.() ?? 0;
            if ((maxFlags & Meta.MaximizeFlags.VERTICAL) !== 0 || win.is_fullscreen?.())
                return true;

            const rect = win.get_frame_rect?.();
            if (rect &&
                rect.width >= monEntry.monWidth * 0.62 &&
                (rect.y + rect.height) >= monEntry.workBottom - 18) {
                return true;
            }
        }
        return false;
    }

    _evaluateBackdrops(animate = true) {
        this._syncBackdropStackOrder();

        for (const monEntry of this._monitorBackdrops) {
            const want = this._shouldShowBackdropForMonitor(monEntry);
            if (monEntry.visibleState === want &&
                ((want && monEntry.actor.opacity === 255) || (!want && monEntry.actor.opacity === 0))) {
                continue;
            }
            monEntry.visibleState = want;
            const targetOpacity = want ? 255 : 0;

            monEntry.actor.remove_all_transitions();
            if (!animate) {
                monEntry.actor.opacity = targetOpacity;
                this._queueAllDockRepaints();
            } else {
                monEntry.actor.ease({
                    opacity: targetOpacity,
                    duration: 210,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onUpdate: () => this._queueAllDockRepaints(),
                    onComplete: () => this._queueAllDockRepaints(),
                });
            }
        }
    }

    _queueAllDockRepaints() {
        for (const entry of this._dockEntries.values())
            this._getDockSurfaceFn?.(entry.dash._background)?.queueRepaint();
    }
}
