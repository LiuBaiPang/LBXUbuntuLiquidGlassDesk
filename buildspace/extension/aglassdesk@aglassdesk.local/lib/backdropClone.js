import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Uncullable offscreen clone pool for Liquid Glass backdrop capture.
 *
 * 1. For GNOME Shell chrome (Panel, Dock, Control Center, Menus, Banners, Widgets):
 *    `_fullClone` clones `global.window_group` (wallpaper + all windows; `window_group` is at
 *    stage (0, 0) and pushes `ClutterTransformNode` for each child window automatically).
 * 2. For Application Window underlays (Settings sidebar, Files sidebar, Terminal header, Prefs):
 *    `collectWindowBackdropClones(hostWindowActor, region)` returns `{ actor, transform }` pairs
 *    for the wallpaper and all windows strictly BELOW `hostWindowActor` in Z-order.
 *    IMPORTANT (v1.3.0 fix): `Clutter.ActorNode(clone)` invokes `clutter_actor_continue_paint`,
 *    which does NOT apply `clone.x / clone.y`. Passing `winActor.get_transform()` for wrapping in
 *    `Clutter.TransformNode.new(transform)` ensures 1:1 subpixel stage alignment on single-monitor,
 *    multi-monitor, and fractional Wayland scaling!
 */
const SilentClone = GObject.registerClass(
class AGlassDeskSilentClone extends Clutter.Clone {});

let _poolContainer = null;
let _fullClone = null;
let _wallpaperClone = null;
let _windowClones = new Map(); // Meta.WindowActor -> { clone, destroyId }
let _sizeIds = [];
let _users = 0;

function _syncStageSize() {
    const w = global.stage.width;
    const h = global.stage.height;
    _fullClone?.set_size(w, h);
    _wallpaperClone?.set_size(w, h);
}

function _ensurePool() {
    if (_poolContainer)
        return;

    _poolContainer = new Clutter.Actor({
        name: 'aglassdesk-clone-pool',
        reactive: false,
        opacity: 0,
        x: 0,
        y: 0,
    });
    Main.uiGroup.insert_child_at_index(_poolContainer, 0);

    _fullClone = new SilentClone({
        source: global.window_group,
        reactive: false,
        x: 0,
        y: 0,
    });
    _poolContainer.add_child(_fullClone);

    if (Main.layoutManager?._backgroundGroup) {
        _wallpaperClone = new SilentClone({
            source: Main.layoutManager._backgroundGroup,
            reactive: false,
            x: 0,
            y: 0,
        });
        _poolContainer.add_child(_wallpaperClone);
    }

    _syncStageSize();
    _sizeIds = [
        global.stage.connect('notify::width', _syncStageSize),
        global.stage.connect('notify::height', _syncStageSize),
    ];
}

function _getOrCreateWindowClone(winActor) {
    let entry = _windowClones.get(winActor);
    if (!entry) {
        const clone = new SilentClone({
            source: winActor,
            reactive: false,
            x: 0,
            y: 0,
        });
        _poolContainer.add_child(clone);
        const destroyId = winActor.connect('destroy', () => {
            _windowClones.delete(winActor);
            try {
                clone.destroy();
            } catch {
                // Already disposed
            }
        });
        entry = { clone, destroyId };
        _windowClones.set(winActor, entry);
    }
    // Keep clone at local (0, 0) matching source dimensions; world placement is applied
    // explicitly via Clutter.TransformNode.new(winActor.get_transform()) during capture!
    entry.clone.set_position(0, 0);
    entry.clone.set_size(winActor.width, winActor.height);
    return entry.clone;
}

export function acquireBackdropClone() {
    _users++;
    _ensurePool();
    return _fullClone;
}

/**
 * Collect uncullable `{ actor, transform }` capture nodes for everything visually behind
 * `hostWindowActor` within `region = { x1, y1, x2, y2 }` in bottom-to-top Z-order.
 */
export function collectWindowBackdropClones(hostWindowActor, region) {
    _ensurePool();
    const sources = [];
    if (_wallpaperClone)
        sources.push({ actor: _wallpaperClone, transform: null });

    const children = global.window_group?.get_children() ?? [];
    for (const child of children) {
        if (child === hostWindowActor)
            break; // Stop strictly before this window (and anything above it)
        if (child === Main.layoutManager?._backgroundGroup)
            continue;
        if (!child.visible || child.opacity === 0)
            continue;
        if (typeof child.is_destroyed === 'function' && child.is_destroyed())
            continue;

        // World-space bounding box overlap test
        const [tx, ty] = child.get_transformed_position();
        const [tw, th] = child.get_transformed_size();
        const wx1 = Number.isFinite(tx) ? tx : child.x;
        const wy1 = Number.isFinite(ty) ? ty : child.y;
        const wx2 = wx1 + (Number.isFinite(tw) && tw > 0 ? tw : child.width);
        const wy2 = wy1 + (Number.isFinite(th) && th > 0 ? th : child.height);
        if (wx2 <= region.x1 || wx1 >= region.x2 || wy2 <= region.y1 || wy1 >= region.y2)
            continue;

        const metaWin = child.meta_window;
        if (metaWin && metaWin.is_hidden?.())
            continue;

        sources.push({
            actor: _getOrCreateWindowClone(child),
            transform: child.get_transform(),
        });
    }
    return sources;
}

export function releaseBackdropClone() {
    _users = Math.max(0, _users - 1);
    if (_users > 0 || !_poolContainer)
        return;

    for (const id of _sizeIds)
        global.stage.disconnect(id);
    _sizeIds = [];

    for (const [winActor, { clone, destroyId }] of _windowClones.entries()) {
        try {
            winActor.disconnect(destroyId);
        } catch {
            // Ignore
        }
        try {
            clone.destroy();
        } catch {
            // Ignore
        }
    }
    _windowClones.clear();

    _poolContainer.destroy();
    _poolContainer = null;
    _fullClone = null;
    _wallpaperClone = null;
}
