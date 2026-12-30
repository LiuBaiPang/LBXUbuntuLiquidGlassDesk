import Meta from 'gi://Meta';
import St from 'gi://St';

import { syncWindowClonePool } from './backdropClone.js';
import { GlassSurface } from './glassSurface.js';

// Known full-frame 100%-opaque non-GTK rendering engines skipped in 'smart' mode
// so maximized browsers, Electron IDEs, and video players pay zero background-blur GPU cost.
const OPAQUE_WM_CLASS_PATTERNS = [
    'google-chrome',
    'chromium',
    'firefox',
    'brave-browser',
    'microsoft-edge',
    'code',
    'antigravity',
    'cursor',
    'codium',
    'vlc',
    'mpv',
    'totem',
    'celluloid',
    'gimp',
    'blender',
    'inkscape',
    'obs',
    'steam',
];

const DESKTOP_SKIP_PATTERNS = [
    'ding',
    'desktop_icons',
    'gjs-desktop',
];

/**
 * Compositor-level Liquid Glass underlay for translucent GTK4 / Libadwaita / GTK3 / Terminal
 * application windows (Settings left sidebar, Files left sidebar, Terminal top headerbar, etc.).
 *
 * Inserts a non-reactive St.Widget underlay at index 0 of Meta.WindowActor (strictly below
 * Meta.SurfaceActor) and captures strictly lower Z-order windows + wallpaper via
 * `hostWindowActor` in LiquidGlassEffect. Opaque content panes inside the app window cover
 * the underlay naturally, while translucent sidebars and headerbars reveal genuine 2-pass
 * Gaussian frosted glass, circular-arc lens refraction, 127-deg sheen, and pointer spotlight.
 */
export class WindowGlassManager {
    constructor(extensionDir, settings, getParamsFn, getModeFn) {
        this._extensionDir = extensionDir;
        this._settings = settings;
        this._getParamsFn = getParamsFn;
        this._getModeFn = getModeFn;

        this._enabled = false;
        this._entries = new Map();       // Meta.WindowActor -> { metaWin, underlay, surface, winSignals, actorSignals }
        this._watchSignals = new Map();  // Meta.Window -> [signalIds] (movement tracking for lower windows)
        this._animatingActors = new Set();
        this._displaySignals = [];
    }

    get surfaces() {
        const list = [];
        for (const entry of this._entries.values()) {
            if (entry.surface && entry.underlay?.visible)
                list.push(entry.surface);
        }
        return list;
    }

    enable() {
        if (this._enabled) {
            this.resync();
            return;
        }
        this._enabled = true;

        const display = global.display;
        if (display) {
            this._displaySignals.push(
                display.connect('window-created', (_d, metaWin) => {
                    syncWindowClonePool();
                    this._onWindowCreated(metaWin);
                }),
                display.connect('restacked', () => {
                    syncWindowClonePool();
                    this._repaintAllVisible();
                }),
                display.connect('notify::focus-window', () => this._repaintAllVisible()),
                display.connect('closing', () => this.disable())
            );
        }

        syncWindowClonePool();
        for (const winActor of global.get_window_actors()) {
            if (winActor.meta_window)
                this._onWindowCreated(winActor.meta_window);
        }
    }

    resync() {
        if (!this._enabled)
            return;

        for (const [winActor, entry] of [...this._entries.entries()]) {
            if (!this._shouldAttach(entry.metaWin))
                this._detachWindowActor(winActor);
            else
                this._syncGeometry(winActor, entry);
        }

        for (const winActor of global.get_window_actors()) {
            const metaWin = winActor.meta_window;
            if (metaWin) {
                this._watchWindowMovement(metaWin);
                if (!this._entries.has(winActor) && this._shouldAttach(metaWin))
                    this._attachWindowActor(winActor, metaWin);
            }
        }

        this.updateParams(this._getParamsFn(), this._getModeFn());
    }

    _windowOpticalParams(baseParams) {
        const sidebarOpacity = this._settings.get_double('window-sidebar-opacity');
        // Balance compositor glass tint slightly inversely with GTK sidebar opacity so
        // sidebars never wash out even at very low GTK alpha
        const extraTint = Math.max(0.0, (0.28 - sidebarOpacity) * 0.35);
        return {
            ...baseParams,
            refraction: baseParams.refraction > 0.01
                ? Math.min(1.45, Math.max(baseParams.refraction * 1.12, 0.78))
                : 0.0,
            bezelWidth: Math.max(baseParams.bezelWidth, 24.0),
            blurRadius: baseParams.blurRadius > 0.1
                ? Math.min(36.0, Math.max(baseParams.blurRadius * 1.25, 15.0))
                : baseParams.blurRadius,
            fresnel: Math.max(baseParams.fresnel, 0.74),
            specular: Math.max(baseParams.specular, 0.62),
            edgeGlow: Math.max(baseParams.edgeGlow, 0.42),
            tintOpacity: Math.min(0.78, baseParams.tintOpacity + extraTint),
        };
    }

    updateParams(baseParams, backdropMode) {
        const tuned = this._windowOpticalParams(baseParams);
        for (const entry of this._entries.values()) {
            entry.surface.setBackdropMode(backdropMode);
            entry.surface.updateParams(tuned);
        }
    }

    /**
     * Called by WindowAnimationsManager before/after map, destroy, minimize, or unminimize
     * transitions so offscreen mesh deformations (Genie DeformEffect) run cleanly at full FPS.
     */
    notifyAnimating(winActor, isAnimating) {
        if (!winActor)
            return;
        if (isAnimating)
            this._animatingActors.add(winActor);
        else
            this._animatingActors.delete(winActor);

        const entry = this._entries.get(winActor);
        if (entry)
            this._syncGeometry(winActor, entry);
    }

    _shouldAttach(metaWin) {
        if (!metaWin || metaWin.is_override_redirect?.())
            return false;

        const rawWmClass = metaWin.get_wm_class?.() ?? '';
        const rawAppId = metaWin.get_gtk_application_id?.() ?? '';
        const title = metaWin.get_title?.() ?? '';

        // Wait until Wayland xdg_toplevel has announced its identity before attaching
        if (!rawWmClass && !rawAppId && !title)
            return false;

        // Ubuntu Desktop Icons NG (ding@rastersoft.com) uses 'Desktop Icons ...', '@!x,y;BDHF', or trailing-space flags
        if (title.includes('@!') || title.startsWith('Desktop Icons') || title.endsWith(' '))
            return false;

        const wType = metaWin.get_window_type();
        if (wType !== Meta.WindowType.NORMAL &&
            wType !== Meta.WindowType.DIALOG &&
            wType !== Meta.WindowType.MODAL_DIALOG) {
            return false;
        }

        if (metaWin.is_skip_taskbar?.()) {
            if (metaWin.is_on_all_workspaces?.())
                return false;
            const frame = metaWin.get_frame_rect?.();
            if (frame && frame.width >= global.stage.width * 0.9 && frame.height >= global.stage.height * 0.9)
                return false;
        }

        const wmClass = `${rawWmClass} ${metaWin.get_wm_class_instance?.() ?? ''} ${rawAppId}`.toLowerCase();
        for (const skip of DESKTOP_SKIP_PATTERNS) {
            if (wmClass.includes(skip))
                return false;
        }

        const mode = this._settings.get_string('window-glass-mode');
        if (mode === 'all')
            return true;

        for (const opaque of OPAQUE_WM_CLASS_PATTERNS) {
            if (wmClass.includes(opaque))
                return false;
        }
        return true;
    }

    _onWindowCreated(metaWin) {
        if (!this._enabled || !metaWin)
            return;

        this._watchWindowMovement(metaWin);

        const tryAttach = () => {
            if (!this._enabled)
                return;
            const winActor = metaWin.get_compositor_private?.();
            if (!winActor || this._entries.has(winActor))
                return;
            if (this._shouldAttach(metaWin))
                this._attachWindowActor(winActor, metaWin);
        };

        tryAttach();

        // Re-check when wm-class or title (e.g. DING '@!0,0;BDHF') arrives asynchronously after map
        const recheck = () => {
            const winActor = metaWin.get_compositor_private?.();
            if (!winActor)
                return;
            if (this._shouldAttach(metaWin)) {
                if (!this._entries.has(winActor))
                    this._attachWindowActor(winActor, metaWin);
            } else if (this._entries.has(winActor)) {
                this._detachWindowActor(winActor);
            }
        };
        const clsId = metaWin.connect('notify::wm-class', recheck);
        const appId = metaWin.connect('notify::gtk-application-id', recheck);
        const titleId = metaWin.connect('notify::title', recheck);
        const skipId = metaWin.connect('notify::skip-taskbar', recheck);
        const existing = this._watchSignals.get(metaWin) ?? [];
        existing.push(clsId, appId, titleId, skipId);
        this._watchSignals.set(metaWin, existing);
    }

    _watchWindowMovement(metaWin) {
        if (!metaWin || this._watchSignals.has(metaWin))
            return;

        const onMoved = () => {
            const movedActor = metaWin.get_compositor_private?.();
            this._repaintWindowsAbove(movedActor);
        };

        const ids = [
            metaWin.connect('position-changed', onMoved),
            metaWin.connect('size-changed', onMoved),
            metaWin.connect('unmanaged', () => {
                this._unwatchWindowMovement(metaWin);
                this._repaintAllVisible();
            }),
        ];
        this._watchSignals.set(metaWin, ids);
    }

    _unwatchWindowMovement(metaWin) {
        const ids = this._watchSignals.get(metaWin);
        if (!ids)
            return;
        this._watchSignals.delete(metaWin);
        for (const id of ids) {
            try {
                metaWin.disconnect(id);
            } catch {
                // Already unmanaged
            }
        }
    }

    _attachWindowActor(winActor, metaWin) {
        if (!winActor || this._entries.has(winActor))
            return;

        const underlay = new St.Widget({
            name: 'aglassdesk-window-underlay',
            reactive: false,
            can_focus: false,
        });
        winActor.insert_child_at_index(underlay, 0);

        const wmIdent = `${metaWin.get_wm_class?.() ?? ''} ${metaWin.get_gtk_application_id?.() ?? ''}`.toLowerCase();
        const hasRoundedBottom = !wmIdent.includes('gnome-terminal') &&
            (metaWin.is_client_decorated ? metaWin.is_client_decorated() : true);

        const surface = new GlassSurface(this._extensionDir, {
            name: `window:${metaWin.get_wm_class?.() ?? 'app'}`,
            actor: underlay,
            paintActorContent: false,
            hostWindowActor: winActor,
            backdropMode: this._getModeFn(),
            cornerRadius: 24.25,
            cornersTop: true,
            cornersBottom: hasRoundedBottom,
            params: this._windowOpticalParams(this._getParamsFn()),
        });

        const entry = {
            metaWin,
            underlay,
            surface,
            hasRoundedBottom,
            winSignals: [],
            actorSignals: [],
        };
        this._entries.set(winActor, entry);

        const sync = () => this._syncGeometry(winActor, entry);
        entry.winSignals.push(
            metaWin.connect('size-changed', sync),
            metaWin.connect('position-changed', sync),
            metaWin.connect('notify::maximized-horizontally', sync),
            metaWin.connect('notify::maximized-vertically', sync),
            metaWin.connect('notify::fullscreen', sync),
            metaWin.connect('notify::minimized', sync),
            metaWin.connect('unmanaged', () => this._detachWindowActor(winActor))
        );

        entry.actorSignals.push(
            winActor.connect('notify::size', sync),
            winActor.connect('notify::position', sync),
            winActor.connect('destroy', () => this._detachWindowActor(winActor))
        );

        sync();
    }

    _syncGeometry(winActor, entry) {
        if (!entry || !entry.underlay || !entry.metaWin)
            return;

        const { metaWin, underlay, surface } = entry;
        if (metaWin.minimized ||
            metaWin.is_fullscreen?.() ||
            this._animatingActors.has(winActor)) {
            underlay.hide();
            return;
        }

        const frame = metaWin.get_frame_rect();
        const buffer = metaWin.get_buffer_rect();
        if (frame.width <= 4 || frame.height <= 4) {
            underlay.hide();
            return;
        }

        const maxFlags = metaWin.get_maximized?.() ?? 0;
        const isMaximizedOrTiled = maxFlags !== 0 || Boolean(metaWin.get_tile_match?.());
        // Flush 0px inset + 24.25px cornerRadius aligns 1:1 inside MacTahoe / macOS 27's 24px
        // window.csd border-radius (eliminating both the protruding 13px glass corner ear and
        // any neon wallpaper slit inside the 1px dark window outline).
        const inset = 0;
        const cornerRadius = isMaximizedOrTiled ? 0.0 : 24.25;

        const lx = (frame.x - buffer.x) + inset;
        const ly = (frame.y - buffer.y) + inset;
        const lw = Math.max(2, frame.width - inset * 2);
        const lh = Math.max(2, frame.height - inset * 2);

        underlay.set_position(lx, ly);
        underlay.set_size(lw, lh);
        underlay.show();
        surface.setShape({
            cornerRadius,
            cornersTop: true,
            cornersBottom: entry.hasRoundedBottom !== false,
        });
        surface.queueRepaint();
    }

    _repaintWindowsAbove(lowerActor) {
        if (this._entries.size === 0)
            return;
        const stack = global.window_group?.get_children() ?? [];
        let seenLower = !lowerActor;
        for (const actor of stack) {
            if (actor === lowerActor) {
                seenLower = true;
                continue;
            }
            if (!seenLower)
                continue;
            const entry = this._entries.get(actor);
            if (entry && entry.underlay.visible)
                entry.surface.queueRepaint();
        }
    }

    _repaintAllVisible() {
        for (const entry of this._entries.values()) {
            if (entry.underlay?.visible)
                entry.surface.queueRepaint();
        }
    }

    _detachWindowActor(winActor) {
        const entry = this._entries.get(winActor);
        if (!entry)
            return;
        this._entries.delete(winActor);
        this._animatingActors.delete(winActor);

        for (const id of entry.winSignals) {
            try {
                entry.metaWin.disconnect(id);
            } catch {
                // Already unmanaged
            }
        }
        for (const id of entry.actorSignals) {
            try {
                winActor.disconnect(id);
            } catch {
                // Already disposed
            }
        }

        try {
            entry.surface.destroy();
        } catch {
            // Ignore
        }
        try {
            entry.underlay.destroy();
        } catch {
            // Ignore
        }
    }

    disable() {
        this._enabled = false;

        if (global.display) {
            for (const id of this._displaySignals) {
                try {
                    global.display.disconnect(id);
                } catch {
                    // Ignore
                }
            }
        }
        this._displaySignals = [];

        for (const metaWin of [...this._watchSignals.keys()])
            this._unwatchWindowMovement(metaWin);
        this._watchSignals.clear();

        for (const winActor of [...this._entries.keys()])
            this._detachWindowActor(winActor);
        this._entries.clear();
        this._animatingActors.clear();
    }
}
