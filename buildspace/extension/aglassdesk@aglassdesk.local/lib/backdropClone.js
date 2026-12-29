import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * A clone of `global.window_group` (wallpaper + windows) used ONLY as a paint source.
 *
 * Why a clone: Mutter's window group culls its children (and clips the wallpaper) to the
 * current redraw clip, so painting it directly into an offscreen layer during a partial
 * repaint yields a mostly-empty texture (black glass). Clone painting is never culled
 * (the Overview relies on that), so the backdrop is always rendered in full.
 *
 * It is mapped but fully transparent (opacity 0), so it never shows on screen itself.
 */
const BackdropClone = GObject.registerClass(
class AGlassDeskBackdropClone extends Clutter.Clone {});

let _clone = null;
let _sizeIds = [];
let _users = 0;

function _syncSize() {
    if (_clone)
        _clone.set_size(global.stage.width, global.stage.height);
}

export function acquireBackdropClone() {
    _users++;
    if (_clone)
        return _clone;

    _clone = new BackdropClone({
        source: global.window_group,
        reactive: false,
        opacity: 0,
        x: 0,
        y: 0,
    });
    _syncSize();
    Main.uiGroup.insert_child_at_index(_clone, 0);
    _sizeIds = [
        global.stage.connect('notify::width', _syncSize),
        global.stage.connect('notify::height', _syncSize),
    ];
    return _clone;
}

export function releaseBackdropClone() {
    _users = Math.max(0, _users - 1);
    if (_users > 0 || !_clone)
        return;
    for (const id of _sizeIds)
        global.stage.disconnect(id);
    _sizeIds = [];
    _clone.destroy();
    _clone = null;
}
