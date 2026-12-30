import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Uncullable offscreen clone pool for Liquid Glass backdrop capture (v1.3.3).
 *
 * CRITICAL INVARIANT: `collectWindowBackdropClones()` runs inside `vfunc_paint_node()` during
 * Clutter's Stage paint pass, so it MUST NEVER mutate the Stage scene graph (`add_child`,
 * `set_size`, `set_position`) mid-paint — mutating actors inside `Main.uiGroup` during paint
 * marks `relayout_pending` on the Stage and can trigger continuous 120Hz relayout/paint jitter!
 * All clone creation and size synchronization happen strictly OUTSIDE paint via
 * `syncWindowClonePool()` / idle callbacks.
 */
const SilentClone = GObject.registerClass(
class AGlassDeskSilentClone extends Clutter.Clone {});

let _poolContainer = null;
let _fullClone = null;
let _wallpaperClone = null;
let _windowClones = new Map(); // Meta.WindowActor -> { clone, sizeId, destroyId }
let _sizeIds = [];
let _deferredSyncId = 0;
let _users = 0;

function _syncStageSize() {
    const w = global.stage.width;
    const h = global.stage.height;
    if (_fullClone && (_fullClone.width !== w || _fullClone.height !== h))
        _fullClone.set_size(w, h);
    if (_wallpaperClone && (_wallpaperClone.width !== w || _wallpaperClone.height !== h))
        _wallpaperClone.set_size(w, h);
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

    syncWindowClonePool();
}

function _ensureWindowCloneOutsidePaint(winActor) {
    if (!_poolContainer || !winActor)
        return null;
    if (typeof winActor.is_destroyed === 'function' && winActor.is_destroyed())
        return null;

    let entry = _windowClones.get(winActor);
    if (!entry) {
        const clone = new SilentClone({
            source: winActor,
            reactive: false,
            x: 0,
            y: 0,
            width: Math.max(1, winActor.width),
            height: Math.max(1, winActor.height),
        });
        _poolContainer.add_child(clone);

        const sizeId = winActor.connect('notify::size', () => {
            if (!clone || (typeof winActor.is_destroyed === 'function' && winActor.is_destroyed()))
                return;
            const nw = Math.max(1, winActor.width);
            const nh = Math.max(1, winActor.height);
            if (clone.width !== nw || clone.height !== nh)
                clone.set_size(nw, nh);
        });

        const destroyId = winActor.connect('destroy', () => {
            const dead = _windowClones.get(winActor);
            _windowClones.delete(winActor);
            if (dead?.sizeId) {
                try {
                    winActor.disconnect(dead.sizeId);
                } catch {
                    // Ignore
                }
            }
            try {
                clone.destroy();
            } catch {
                // Already disposed
            }
        });
        entry = { clone, sizeId, destroyId };
        _windowClones.set(winActor, entry);
    } else {
        const nw = Math.max(1, winActor.width);
        const nh = Math.max(1, winActor.height);
        if (entry.clone.width !== nw || entry.clone.height !== nh)
            entry.clone.set_size(nw, nh);
    }
    return entry.clone;
}

export function syncWindowClonePool() {
    if (!_poolContainer)
        return;
    for (const winActor of global.get_window_actors?.() ?? [])
        _ensureWindowCloneOutsidePaint(winActor);
}

function _scheduleDeferredCloneSync() {
    if (_deferredSyncId || !_poolContainer)
        return;
    _deferredSyncId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        _deferredSyncId = 0;
        syncWindowClonePool();
        global.stage?.queue_redraw?.();
        return GLib.SOURCE_REMOVE;
    });
}

export function acquireBackdropClone() {
    _users++;
    _ensurePool();
    return _fullClone;
}

/**
 * Pure read-only PaintNode collector for everything visually behind `hostWindowActor`
 * within `region = { x1, y1, x2, y2 }` in bottom-to-top Z-order.
 * NEVER mutates Clutter actors during `vfunc_paint_node`!
 */
export function collectWindowBackdropClones(hostWindowActor, region) {
    if (!_poolContainer)
        return [];

    const sources = [];
    if (_wallpaperClone)
        sources.push({ actor: _wallpaperClone, transform: null });

    let needsDeferredSync = false;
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

        // Only capture real Meta.WindowActors (or existing synced clones); skip non-window backdrops
        const entry = _windowClones.get(child);
        if (!entry) {
            if (metaWin)
                needsDeferredSync = true;
            continue;
        }

        sources.push({
            actor: entry.clone,
            transform: child.get_transform(),
        });
    }

    if (needsDeferredSync)
        _scheduleDeferredCloneSync();

    return sources;
}

export function releaseBackdropClone() {
    _users = Math.max(0, _users - 1);
    if (_users > 0 || !_poolContainer)
        return;

    if (_deferredSyncId) {
        GLib.source_remove(_deferredSyncId);
        _deferredSyncId = 0;
    }

    for (const id of _sizeIds)
        global.stage.disconnect(id);
    _sizeIds = [];

    for (const [winActor, { clone, sizeId, destroyId }] of _windowClones.entries()) {
        for (const id of [sizeId, destroyId]) {
            if (!id)
                continue;
            try {
                winActor.disconnect(id);
            } catch {
                // Ignore
            }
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
