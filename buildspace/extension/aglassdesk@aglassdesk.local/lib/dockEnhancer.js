import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DASH_TO_DOCK_SCHEMA = 'org.gnome.shell.extensions.dash-to-dock';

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
 * AGlassDesk v1.3.2 — macOS Dock Tri-Enhancer for Ubuntu 24.04 (GNOME Shell 46):
 *   1. Fixed-Height Mountain Peak (定高底座山峰波浪) raised-cosine fish-eye hover magnification:
 *      - Transforms ONLY the inner button (`item.child`, or `dash._separator`) — NEVER touching
 *        `DashItemContainer`'s own `scale_x / scale_y / opacity` transitions! This guarantees
 *        `DashItemContainer.show(animate)` and `animateOutAndDestroy()` always finish cleanly with
 *        zero `opacity=0` zombie blank slots when pinning, unpinning, dragging, or closing apps.
 *      - Unclips ubuntu-dock hierarchy WITHOUT any upward/sideways padding overhang (0px intrusion
 *        into application windows), locks the Dock capsule & strut height to its exact resting height
 *        (Δheight === 0px on hover so maximized windows never bounce), aligns the rightmost Show Apps
 *        icon on the exact same horizontal baseline and spacing as all Dock icons, and passes 100% of
 *        clicks above the Dock glass rim straight through to application windows.
 *   2. Maximized / Bottom-Touching Window Dark Ambient Vertical Gradient Backdrop:
 *      Smoothly fades in a full-width dark obsidian vertical gradient behind the Dock whenever
 *      any visible window on the active workspace is maximized, fullscreen, or bottom-docked.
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
        this._origReactive = new WeakMap();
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
        this._scaleFactorId = 0;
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

        const themeCtx = global.stage ? St.ThemeContext.get_for_stage(global.stage) : null;
        if (themeCtx && !this._scaleFactorId) {
            this._scaleFactorId = themeCtx.connect('notify::scale-factor', () => {
                this._scheduleDockSizeSync();
            });
        }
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

        if (this._scaleFactorId && global.stage) {
            try {
                St.ThemeContext.get_for_stage(global.stage)?.disconnect(this._scaleFactorId);
            } catch {
                // Ignore
            }
            this._scaleFactorId = 0;
        }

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
            // Keep ubuntu-dock's outer non-reactive centering container wide enough (94% of monitor)
            // so Mountain Peak horizontal capsule widening never hits dash._maxWidth.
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
    // 2. Dock Discovery, Zero-Overhang Unclipping & Fixed-Height Size Engine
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
            dash._showAppsIcon,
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
        // (`container._box.set_clip`) on every layout pass. Expand that visual Cogl clip
        // without changing any actor's allocation or reactive bounds (0px intrusion into windows!).
        let hasCustomSetClip = false;
        if (container._box) {
            const protoSetClip = Clutter.Actor.prototype.set_clip;
            const self = this;
            container._box.set_clip = function (xOff, yOff, width, height) {
                if (self._enabled && self._settings?.get_boolean('dock-magnification'))
                    return protoSetClip.call(this, xOff - 320, yOff - 190, width + 640, height + 240);
                return protoSetClip.call(this, xOff, yOff, width, height);
            };
            container._box.remove_clip();
            hasCustomSetClip = true;
        }

        // Unbind St.Viewport adjustments on `dash._boxContainer` so `st_viewport_paint()`
        // does not push a scissor clip over magnified icons rising above the capsule rim —
        // zero `UNCLIP_TOP` / `UNCLIP_SIDE` padding needed, keeping native `St.BoxLayout` intact!
        let savedHAdj = null;
        let savedVAdj = null;
        const boxContainerSignals = [];
        if (dash._isHorizontal && dash._boxContainer) {
            savedHAdj = dash._boxContainer.hadjustment ?? null;
            savedVAdj = dash._boxContainer.vadjustment ?? null;
            let clearingAdj = false;
            const clearViewportClip = () => {
                if (clearingAdj || !this._enabled || !dash._boxContainer)
                    return;
                clearingAdj = true;
                try {
                    if (dash._boxContainer.hadjustment !== null)
                        dash._boxContainer.hadjustment = null;
                    if (dash._boxContainer.vadjustment !== null)
                        dash._boxContainer.vadjustment = null;
                } catch {
                    // Ignore
                } finally {
                    clearingAdj = false;
                }
            };
            clearViewportClip();
            boxContainerSignals.push(
                dash._boxContainer.connect('notify::hadjustment', clearViewportClip),
                dash._boxContainer.connect('notify::vadjustment', clearViewportClip)
            );
        }

        const fadeEffect = dash._scrollView?.get_effect?.('fade') ?? null;
        const savedFadeEnabled = fadeEffect ? fadeEffect.enabled : false;
        if (fadeEffect)
            fadeEffect.enabled = false;

        const savedBgAlign = dash._background.x_align;
        dash._background.x_align = Clutter.ActorAlign.FILL;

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
            savedHAdj,
            savedVAdj,
            boxContainerSignals,
            hasCustomSetClip,
            fadeEffect,
            savedFadeEnabled,
            savedBgAlign,
            sizerBox,
            widthConstraint,
            bgPadH: 10,
            lastExtraW: 0,
            lastTargetBgW: -1,
            hoverCleared: true,
            pickSuppressed: false,
            origInitIconSize: dash._initializeIconSize,
            effectiveSize: baseSize,
            lockedRowH: -1,
            lockedDashH: -1,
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
            this._setDockPickSuppressed(entry, false);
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
            for (const id of entry.boxContainerSignals) {
                try {
                    dash._boxContainer?.disconnect(id);
                } catch {
                    // Ignore
                }
            }
            try {
                if (dash._boxContainer) {
                    if (entry.savedHAdj)
                        dash._boxContainer.hadjustment = entry.savedHAdj;
                    if (entry.savedVAdj)
                        dash._boxContainer.vadjustment = entry.savedVAdj;
                }
                if (entry.hasCustomSetClip && container._box) {
                    delete container._box.set_clip;
                    container._slider?.queue_relayout?.();
                }
                for (const act of [dash._box, dash._boxContainer, dash._scrollView, dash._dashContainer, dash._background, dash]) {
                    if (act)
                        act.set_height(-1);
                }
                if (dash._dashContainer)
                    dash._dashContainer.style = null;
                if (dash._box)
                    dash._box.style = null;
                if (dash._boxContainer)
                    dash._boxContainer.style = null;
                if (dash._scrollView)
                    dash._scrollView.style = null;
                if (dash._background) {
                    dash._background.set_width(-1);
                    dash._background.min_width = -1;
                    dash._background.style = null;
                    dash._background.x_align = entry.savedBgAlign;
                }
                for (const child of dash._box?.get_children?.() ?? []) {
                    child.style = null;
                    if (child.child) {
                        child.child.style = null;
                        const ovIcon = child.icon ?? child.child.icon ?? child.child.child;
                        if (ovIcon)
                            ovIcon.style = null;
                    }
                }
                if (dash._showAppsIcon) {
                    dash._showAppsIcon.style = null;
                    if (dash._showAppsIcon.child)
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

    /**
     * Returns the inner visual target to scale/translate for Mountain Peak hover:
     *   - For `DashItemContainer` / `ShowAppsIcon`: ALWAYS `actor.child` (`St.Button`), NEVER
     *     `actor` itself! `DashItemContainer` owns `actor.scale_x / scale_y / opacity` for
     *     GNOME Shell's `show(animate)` and `animateOutAndDestroy()` transitions; calling
     *     `actor.set_scale(...)` on `DashItemContainer` stops its `scale-x` transition with
     *     `isFinished = false`, preventing `onComplete: () => this.destroy()` from running and
     *     leaving `opacity = 0` zombie gaps!
     *   - For `dash._separator`: `actor` itself (`St.Widget`, no `DashItemContainer` wrapper).
     */
    _getHoverVisualActor(actor, isSeparator = false) {
        if (!actor)
            return null;
        if (isSeparator)
            return actor;
        return actor.child ?? actor;
    }

    _resetVisualTransform(actor, isSeparator = false) {
        const target = this._getHoverVisualActor(actor, isSeparator);
        if (!target)
            return;
        target.set_scale(1.0, 1.0);
        target.translation_x = 0;
        target.translation_y = 0;
        target.set_pivot_point(0.0, 0.0);
    }

    _scheduleDockSizeSync() {
        if (this._sizeSyncId || !this._enabled)
            return;
        this._sizeSyncId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 35, () => {
            this._sizeSyncId = 0;
            if (!this._enabled)
                return GLib.SOURCE_REMOVE;
            // Defer Dock size/strut recalculations during startup or while Overview is visible/transitioning
            // so we never measure un-mapped/overview-styled icons or trigger a `workareas-changed` jump!
            if (Main.layoutManager?._startingUp ||
                Main.overview?.visible ||
                Main.overview?.animationInProgress) {
                this._sizeSyncId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 140, () => {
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

        if (dash._boxContainer) {
            if (dash._boxContainer.hadjustment !== null)
                dash._boxContainer.hadjustment = null;
            if (dash._boxContainer.vadjustment !== null)
                dash._boxContainer.vadjustment = null;
        }

        // Self-healing cleanup: destroy any previously orphaned animatingOut zombie container
        // whose transitions have already completely stopped at opacity 0.
        for (const child of [...dash._box.get_children()]) {
            if (child.animatingOut &&
                child.opacity === 0 &&
                !child.get_transition?.('scale-x') &&
                !child.get_transition?.('opacity')) {
                try {
                    child.destroy();
                } catch {
                    // Ignore
                }
            }
        }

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
            const outerOverhead = 24 + (hasSeparator ? 12 : 0);
            const availSlotsWidth = Math.max(160, maxDockWidth - outerOverhead);
            const perSlotBudget = availSlotsWidth / totalIcons;
            // Each slot width = S + 2 * iconPad + 4 + 2 * tileMargin + 2 * itemMargin ~= 1.15 * S + 11
            const fitSize = Math.floor((perSlotBudget - 11.0) / 1.15);
            effectiveSize = clamp(fitSize, 22, baseSize);
        }

        const compress = clamp(effectiveSize / Math.max(1, baseSize), 0.35, 1.0);
        entry.effectiveSize = effectiveSize;
        dash._availableIconSizes = [effectiveSize];

        // Reset ONLY inner button hover transforms (NEVER touch DashItemContainer's own scale!)
        for (const item of appItems)
            this._resetVisualTransform(item, false);
        if (dash._separator)
            this._resetVisualTransform(dash._separator, true);
        if (dash._showAppsIcon)
            this._resetVisualTransform(dash._showAppsIcon, false);

        for (const act of [dash._box, dash._boxContainer, dash._scrollView, dash._dashContainer, dash._background, dash]) {
            if (act)
                act.set_height(-1);
        }
        if (dash._background)
            dash._background.set_width(-1);
        entry.lastExtraW = 0;
        entry.lastTargetBgW = -1;

        // Proportional capsule & symmetric tile paddings:
        // Zero `.dash-background` margin-bottom (`margin: 0px; padding: 0px;`) so `dash._background`
        // and `dash._dashContainer` share the EXACT same `[0, rowH]` vertical box across all themes
        // (including MacTahoe-Dark which otherwise sets `margin-bottom: 9px` and squishes the capsule!).
        const bgPadH = Math.max(6, Math.round((4.0 + effectiveSize * 0.125) * (0.76 + 0.24 * compress)));
        const iconPad = Math.max(2, Math.round((1.4 + effectiveSize * 0.055) * (0.70 + 0.30 * compress)));
        const tileTopPad = Math.max(5, Math.round((3.4 + effectiveSize * 0.088) * (0.75 + 0.25 * compress)));
        const tileBottomPad = tileTopPad + 2;
        const itemMarginH = compress < 0.84 ? 1 : 2;
        const tileMarginH = compress < 0.88 ? 0.5 : 1.5;
        const iconRadius = Math.max(8, Math.round(effectiveSize * 0.28));

        entry.bgPadH = bgPadH;
        if (dash._dashContainer)
            dash._dashContainer.style = `padding: 0 ${bgPadH}px; margin: 0px;`;
        if (dash._boxContainer)
            dash._boxContainer.style = 'padding: 0px; margin: 0px;';
        if (dash._box)
            dash._box.style = 'padding: 0px; margin: 0px;';
        this._syncBackgroundStyle(entry);

        // Apply 100% identical outer margin, top/bottom padding, inner icon padding, and unclipping
        // to EVERY app icon AND the rightmost Show Apps icon so Show Apps sits cleanly spaced and dead-level!
        const styleTile = item => {
            if (!item)
                return;
            item.clip_to_allocation = false;
            item.style = `margin: 0 ${itemMarginH}px; padding: 0px;`;
            item.y_align = Clutter.ActorAlign.CENTER;
            const btn = item.child;
            if (!btn)
                return;
            btn.clip_to_allocation = false;
            btn.style = `margin: 0 ${tileMarginH}px; padding: ${tileTopPad}px 2px ${tileBottomPad}px 2px;`;
            const ovIcon = item.icon ?? btn.icon ?? btn.child;
            if (ovIcon && ovIcon.has_style_class_name?.('overview-icon')) {
                ovIcon.y_align = Clutter.ActorAlign.CENTER;
                ovIcon.style = `padding: ${iconPad}px; border-radius: ${iconRadius}px;`;
            }
            btn.ensure_style?.();
            ovIcon?.ensure_style?.();
            item.ensure_style?.();
        };

        for (const item of appItems)
            styleTile(item);
        if (dash._showAppsIcon)
            styleTile(dash._showAppsIcon);

        const sizeChanged = dash.iconSize !== effectiveSize;
        dash.iconSize = effectiveSize;
        for (const item of appItems) {
            try {
                if (sizeChanged || item.child._delegate.icon.iconSize !== effectiveSize)
                    item.child._delegate.icon.setIconSize(effectiveSize);
            } catch {
                // Ignore
            }
        }
        try {
            if (dash._showAppsIcon?.icon &&
                (sizeChanged || dash._showAppsIcon.icon.iconSize !== effectiveSize)) {
                dash._showAppsIcon.icon.setIconSize(effectiveSize);
            }
        } catch {
            // Ignore
        }
        if (dash._separator)
            dash._separator.height = effectiveSize;

        if (sizeChanged) {
            try {
                dash.emit('icon-size-changed');
            } catch {
                // Ignore
            }
        }

        // Flush St styles and measure pure resting row height directly from the inner `St.Button`s
        // (`btn.get_preferred_height(-1)` is 100% invariant even if a newly opened `DashItemContainer`
        // is mid-way through its 200ms `scale_y: 0 -> 1` zoom-in animation!), then lock fixed heights!
        for (const act of [dash._box, dash._boxContainer, dash._scrollView, dash._dashContainer, dash._background, dash])
            act?.ensure_style?.();

        if (dash.get_stage()) {
            const scaleFactor = Math.max(
                1,
                St.ThemeContext.get_for_stage(global.stage)?.scale_factor ?? 1
            );
            const minExpectedRowH = Math.round(
                (effectiveSize + 2 * iconPad + tileTopPad + tileBottomPad) * scaleFactor
            );
            let maxBtnH = minExpectedRowH;
            for (const item of appItems) {
                if (item.child) {
                    const [, bh] = item.child.get_preferred_height(-1);
                    if (bh > maxBtnH)
                        maxBtnH = bh;
                }
            }
            if (dash._showAppsIcon?.child) {
                const [, sbh] = dash._showAppsIcon.child.get_preferred_height(-1);
                if (sbh > maxBtnH)
                    maxBtnH = sbh;
            }
            const [, natBoxH] = dash._box.get_preferred_height(-1);
            const [, natDcH] = dash._dashContainer
                ? dash._dashContainer.get_preferred_height(-1)
                : [0, natBoxH];
            const rowH = Math.round(Math.max(maxBtnH, natBoxH, natDcH));
            if (rowH > 0) {
                dash._box.set_height(rowH);
                if (dash._boxContainer)
                    dash._boxContainer.set_height(rowH);
                if (dash._scrollView)
                    dash._scrollView.set_height(rowH);
                if (dash._dashContainer)
                    dash._dashContainer.set_height(rowH);
                dash._background?.set_height(rowH);
                dash.set_height(rowH);
                entry.lockedRowH = rowH;
                entry.lockedDashH = rowH;
            }
        } else {
            this._scheduleDockSizeSync();
        }

        dash._box.queue_relayout();
        dash.queue_relayout();

        // Adapt Dock Liquid Glass corner radius so short compressed Docks stay a true capsule
        const userDockRadius = this._settings.get_double('dock-corner-radius');
        const estCapsuleHeight = entry.lockedDashH > 0
            ? entry.lockedDashH
            : (effectiveSize + 2 * iconPad + tileTopPad + tileBottomPad);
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

        // Re-apply active hover wave if the user was hovering while an app opened/closed
        if (entry.env > 0.001) {
            const items = this._collectOrderedRow(entry);
            const hx = Number.isFinite(this._smoothX) && this._smoothX > -5000
                ? this._smoothX
                : this._pointerX;
            this._applyWaveToItems(entry, items, hx, entry.env);
        }
    }

    _syncBackgroundStyle(entry) {
        const bg = entry.dash?._background;
        if (!bg)
            return;
        bg.style = 'margin: 0px; padding: 0px;';
    }

    /**
     * Reads live hardware pointer coordinates directly from the Clutter/Wayland seat.
     * Essential on Mutter 46 Wayland where flicking rapidly across an inter-icon gap onto a
     * client surface (`MetaSurfaceActorWayland`) routes subsequent motion directly to `wl_pointer`
     * without emitting `Clutter.EventType.MOTION` on `global.stage`.
     */
    _refreshLivePointer() {
        if (this._simulatedHover)
            return false;
        if (typeof global.get_pointer === 'function') {
            const [gx, gy] = global.get_pointer();
            if (Number.isFinite(gx) && Number.isFinite(gy)) {
                this._pointerX = gx;
                this._pointerY = gy;
                this._pointerInsideStage = true;
                if (!Number.isFinite(this._smoothX) || this._smoothX < -5000)
                    this._smoothX = gx;
                return true;
            }
        }
        return false;
    }

    /**
     * Cancels pending ubuntu-dock tooltip/scroll timers and hides any lingering app-name tooltip
     * pill or button `:hover` pseudo-class immediately when the cursor exits the Dock bounds.
     */
    _clearDockHoverArtifacts(entry) {
        const dash = entry?.dash;
        if (!dash)
            return;
        if (dash._showLabelTimeoutId) {
            GLib.source_remove(dash._showLabelTimeoutId);
            dash._showLabelTimeoutId = 0;
        }
        if (dash._ensureActorVisibilityTimeoutId) {
            GLib.source_remove(dash._ensureActorVisibilityTimeoutId);
            dash._ensureActorVisibilityTimeoutId = 0;
        }
        for (const child of dash._box?.get_children?.() ?? []) {
            try {
                child.hideLabel?.();
                if (child.child?.hover) {
                    if (typeof child.child.set_hover === 'function')
                        child.child.set_hover(false);
                    child.child.sync_hover?.();
                }
            } catch {
                // Ignore
            }
        }
        try {
            dash._showAppsIcon?.hideLabel?.();
            if (dash._showAppsIcon?.child?.hover) {
                if (typeof dash._showAppsIcon.child.set_hover === 'function')
                    dash._showAppsIcon.child.set_hover(false);
                dash._showAppsIcon.child.sync_hover?.();
            }
        } catch {
            // Ignore
        }
    }

    /**
     * When an icon was magnified and the pointer moves UPWARD above the Dock capsule's top edge `bgY`
     * into an application window (e.g. Antigravity's chat input box or bottom toolbar), temporarily
     * mark the scaled Dock icon buttons non-reactive during their ~120ms shrink-back animation so
     * Clutter's picker immediately selects the application window underneath on the very first pixel!
     */
    _setDockPickSuppressed(entry, suppress) {
        if (!entry || entry.pickSuppressed === suppress)
            return;
        const { dash } = entry;
        if (!dash)
            return;
        entry.pickSuppressed = suppress;

        const toggleActor = act => {
            if (!act)
                return;
            if (suppress) {
                if (!this._origReactive.has(act))
                    this._origReactive.set(act, Boolean(act.reactive));
                act.reactive = false;
            } else if (this._origReactive.has(act)) {
                act.reactive = this._origReactive.get(act);
            }
        };

        for (const item of dash._box?.get_children?.() ?? []) {
            toggleActor(item);
            toggleActor(item.child);
        }
        toggleActor(dash._showAppsIcon);
        toggleActor(dash._showAppsIcon?.child);
    }

    _syncAllPickPassThrough() {
        for (const entry of this._dockEntries.values()) {
            if (this._simulatedHover || entry.env <= 0.001 || !this._pointerInsideStage) {
                if (entry.pickSuppressed)
                    this._setDockPickSuppressed(entry, false);
                continue;
            }
            const bg = entry.dash?._background;
            if (!bg || !bg.mapped)
                continue;
            const [, bgY] = bg.get_transformed_position();
            const aboveCapsule = Number.isFinite(bgY) && this._pointerY < bgY - 1.0;
            this._setDockPickSuppressed(entry, aboveCapsule);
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
                etype === Clutter.EventType.ENTER ||
                etype === Clutter.EventType.BUTTON_RELEASE ||
                etype === Clutter.EventType.SCROLL) {
                const [mx, my] = event.get_coords();
                this._pointerX = mx;
                this._pointerY = my;
                this._pointerInsideStage = true;
                if (!Number.isFinite(this._smoothX) || this._smoothX < -5000)
                    this._smoothX = mx;
                this._syncAllPickPassThrough();
                this._updateTargetsAndEnsureTick();
            } else if (etype === Clutter.EventType.LEAVE) {
                if (event.get_related?.() === null) {
                    this._pointerInsideStage = false;
                    for (const entry of this._dockEntries.values()) {
                        entry.targetEnv = 0.0;
                        this._clearDockHoverArtifacts(entry);
                    }
                    this._ensureTick();
                } else {
                    const [mx, my] = event.get_coords();
                    if (Number.isFinite(mx) && Number.isFinite(my)) {
                        this._pointerX = mx;
                        this._pointerY = my;
                        this._pointerInsideStage = true;
                    } else {
                        this._refreshLivePointer();
                    }
                    this._syncAllPickPassThrough();
                    this._updateTargetsAndEnsureTick();
                }
            } else if (etype === Clutter.EventType.BUTTON_PRESS ||
                       etype === Clutter.EventType.TOUCH_BEGIN) {
                const [mx, my] = event.get_coords();
                this._pointerX = mx;
                this._pointerY = my;
                this._pointerInsideStage = true;
                for (const entry of this._dockEntries.values()) {
                    if (entry.env <= 0.001)
                        continue;
                    const bg = entry.dash?._background;
                    if (!bg || !bg.mapped)
                        continue;
                    const [, bgY] = bg.get_transformed_position();
                    if (Number.isFinite(bgY) && my < bgY - 1.0) {
                        this._setDockPickSuppressed(entry, true);
                        this._clearDockHoverArtifacts(entry);
                        entry.env = 0.0;
                        entry.targetEnv = 0.0;
                        this._resetMagnification(entry);
                    }
                }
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
            const visual = this._getHoverVisualActor(actor, isSeparator);
            const [tx, ty] = actor.get_transformed_position();
            const [tw, th] = actor.get_transformed_size();
            if (!Number.isFinite(tx) || !Number.isFinite(ty) || tw <= 0 || th <= 0)
                continue;

            // `actor` (`DashItemContainer`) is NEVER translated or hover-scaled by us, so its
            // transformed box IS the exact resting slot center & base slot width! (For separator,
            // subtract its own `translation_x`.)
            const ownShiftX = isSeparator ? (actor.translation_x || 0) : 0;
            const restCenterX = (tx + 0.5 * tw) - ownShiftX;
            const baseW = actor.width > 0 ? actor.width : tw;
            const baseH = actor.height > 0 ? actor.height : th;

            items.push({
                actor,
                visual,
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
        const padH = entry.bgPadH || 10;
        const rowLeft = firstItem.restCenterX - firstItem.baseW * 0.55 - padH;
        const rowRight = lastItem.restCenterX + lastItem.baseW * 0.55 + padH;

        // Strictly bound the active trigger box to the resting Dock capsule `[rowLeft, rowRight] x [bgY, bgY + bgH]`
        // with tight anti-jitter feathers so exiting upward (including between two icons!), downward,
        // or sideways immediately drives targetEnv -> 0.0.
        const activeTop = bgY;
        const activeBottom = bgY + bgH + 2.0;

        const featherX = 12.0;
        const featherTop = 3.0;
        const featherBottom = 4.0;

        const outX = Math.max(0.0, rowLeft - this._pointerX, this._pointerX - rowRight);
        if (outX >= featherX)
            return 0.0;

        let envY = 1.0;
        if (this._pointerY < activeTop) {
            const above = activeTop - this._pointerY;
            if (above >= featherTop)
                return 0.0;
            envY = 1.0 - above / featherTop;
        } else if (this._pointerY > activeBottom) {
            const below = this._pointerY - activeBottom;
            if (below >= featherBottom)
                return 0.0;
            envY = 1.0 - below / featherBottom;
        }

        const envX = 1.0 - outX / featherX;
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
            let keepGoing = false;
            try {
                keepGoing = this._stepAnimation();
            } catch (e) {
                console.warn(`AGlassDesk DockEnhancer tick error: ${e}`);
                keepGoing = false;
            }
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

        this._refreshLivePointer();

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
            const prevTarget = entry.targetEnv;
            entry.targetEnv = this._computeTargetEnvelope(entry, items);

            if (entry.targetEnv === 0.0 && (prevTarget > 0.0 || entry.env > 0.001) && !entry.hoverCleared) {
                entry.hoverCleared = true;
                this._clearDockHoverArtifacts(entry);
            } else if (entry.targetEnv > 0.0) {
                entry.hoverCleared = false;
            }

            if (entry.targetEnv === 0.0 && entry.env < 0.003) {
                if (entry.env !== 0.0 || entry.lastExtraW !== 0 || entry.lastTargetBgW !== -1) {
                    entry.env = 0.0;
                    this._resetMagnification(entry);
                }
                continue;
            }

            const xSettled = Math.abs(this._pointerX - this._smoothX) < 0.35;
            const envSettled = Math.abs(entry.targetEnv - entry.env) < 0.003;

            if (!xSettled || !envSettled) {
                const diff = entry.targetEnv - entry.env;
                const rate = diff >= 0 ? 0.34 : 0.30;
                entry.env += diff * rate;

                if (entry.targetEnv === 0.0 && entry.env < 0.003) {
                    entry.env = 0.0;
                    this._resetMagnification(entry);
                    continue;
                }

                this._applyWaveToItems(entry, items, this._smoothX, entry.env);
            }

            // Keep lightweight `global.get_pointer()` check alive whenever `entry.env > 0`
            // (0 GPU/relayout work while stationary; guarantees immediate shrink-back even when
            // Wayland routes rapid exit motion directly to a client surface without stage MOTION).
            anyActive = true;
        }

        this._syncAllPickPassThrough();
        return anyActive;
    }

    _applyWaveToItems(entry, items, cursorX, env) {
        if (items.length === 0)
            return;

        if (entry.dash._boxContainer) {
            if (entry.dash._boxContainer.hadjustment !== null)
                entry.dash._boxContainer.hadjustment = null;
            if (entry.dash._boxContainer.vadjustment !== null)
                entry.dash._boxContainer.vadjustment = null;
        }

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

        const dcW = entry.dash._dashContainer?.width ?? 0;
        if (entry.dash._maxWidth > 0 && dcW > 0 && totalExtraW > 0.001) {
            const maxAllowedExtra = Math.max(0.0, entry.dash._maxWidth - dcW);
            if (totalExtraW > maxAllowedExtra) {
                const fitFactor = maxAllowedExtra / totalExtraW;
                for (let i = 0; i < extraWidths.length; i++)
                    extraWidths[i] *= fitFactor;
                totalExtraW = maxAllowedExtra;
            }
        }

        let cumBefore = 0.0;
        for (let i = 0; i < items.length; i++) {
            const { actor, visual, isSeparator } = items[i];
            const target = visual ?? this._getHoverVisualActor(actor, isSeparator);
            const s = scales[i];
            const extraW = extraWidths[i];
            const shiftX = (cumBefore + 0.5 * extraW) - 0.5 * totalExtraW;
            cumBefore += extraW;

            if (!target)
                continue;

            target.set_pivot_point(0.5, 0.88);
            target.set_scale(s, s);
            target.translation_x = shiftX;
            target.translation_y = 0;

            // Keep hovered app tooltip centered and floating cleanly above the magnified peak
            const lbl = actor.label;
            if (lbl && lbl.visible && lbl.get_stage()) {
                const [ix, iy] = target.get_transformed_position();
                const [iw] = target.get_transformed_size();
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

        // Widen ONLY horizontal capsule width explicitly on `dash._background` (height stays 100% locked!).
        // `Clutter.BindConstraint.offset` on `sizerBox` only modifies post-layout child allocation without
        // increasing `dash._background`'s preferred width in `DockDash`'s `Clutter.BinLayout`.
        const roundedExtra = Math.round(totalExtraW);
        const targetBgW = (roundedExtra > 0 && dcW > 0) ? Math.round(dcW + roundedExtra) : -1;
        if (entry.lastExtraW !== roundedExtra || entry.lastTargetBgW !== targetBgW) {
            entry.lastExtraW = roundedExtra;
            entry.lastTargetBgW = targetBgW;
            if (entry.widthConstraint)
                entry.widthConstraint.offset = roundedExtra;
            if (entry.dash._background)
                entry.dash._background.set_width(targetBgW);
            this._syncBackgroundStyle(entry);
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

        this._setDockPickSuppressed(entry, false);
        this._clearDockHoverArtifacts(entry);

        for (const child of dash._box?.get_children?.() ?? [])
            this._resetVisualTransform(child, child === dash._separator);
        if (dash._showAppsIcon)
            this._resetVisualTransform(dash._showAppsIcon, false);

        if (entry.lastExtraW !== 0 ||
            entry.lastTargetBgW !== -1 ||
            (entry.widthConstraint && entry.widthConstraint.offset !== 0)) {
            entry.lastExtraW = 0;
            entry.lastTargetBgW = -1;
            if (entry.widthConstraint)
                entry.widthConstraint.offset = 0;
            if (dash._background)
                dash._background.set_width(-1);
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

        const idx = clamp(Math.round((iconItems.length - 1) * preferredRatio), 0, iconItems.length - 1);
        const target = iconItems[idx];

        this._stopTick();
        this._simulatedHover = true;
        this._setDockPickSuppressed(entry, false);
        this._pointerInsideStage = true;
        this._pointerX = target.restCenterX;
        this._smoothX = target.restCenterX;
        entry.env = 1.0;
        entry.targetEnv = 1.0;

        this._applyWaveToItems(entry, items, target.restCenterX, 1.0);

        // Show tooltip above the hovered peak icon just like real cursor hover!
        try {
            for (const it of iconItems) {
                if (it !== target)
                    it.actor.hideLabel?.();
            }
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
        if (Main.overview?.visible || Main.overview?.animationInProgress)
            return;

        // Place strictly above wallpaper (_backgroundGroup), desktop widgets, and DING desktop
        // icons window (which on Wayland uses Meta.WindowType.NORMAL with '@!' title), yet
        // strictly BELOW all normal application Meta.WindowActors!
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
            if (mw && isDingOrDesktopWindow(mw)) {
                anchorAbove = child;
                continue;
            }
            // Stop before the lowest normal window
            break;
        }

        // Only restack if our immediate lower sibling actually changed (avoids queueing spurious
        // global.window_group relayouts/redraws on every focus or Overview restack!)
        if (anchorAbove &&
            anchorAbove.get_parent() === global.window_group &&
            this._backdropGroup.get_previous_sibling() !== anchorAbove) {
            global.window_group.set_child_above_sibling(this._backdropGroup, anchorAbove);
        }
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
