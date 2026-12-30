import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as IBusManager from 'resource:///org/gnome/shell/misc/ibusManager.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

function isWeChatWindow(metaWin) {
    if (!metaWin)
        return false;
    const wmClass = (metaWin.get_wm_class?.() ?? '').toLowerCase();
    const wmInst = (metaWin.get_wm_class_instance?.() ?? '').toLowerCase();
    const appId = (metaWin.get_gtk_application_id?.() ?? '').toLowerCase();
    const title = (metaWin.get_title?.() ?? '').toLowerCase();
    return wmClass.includes('wechat') ||
        wmInst.includes('wechat') ||
        appId.includes('wechat') ||
        wmClass.includes('xwechat') ||
        title === '微信' ||
        title === 'wechat';
}

/**
 * Fixes Chinese Input Method (IBus) candidate popup positioning for Native Wayland Qt apps
 * that bypass `zwp_text_input_v3` and call D-Bus `SetCursorLocation` via `QIBusPlatformInputContext`
 * (specifically Tencent Linux WeChat 4.x `/opt/wechat/wechat`).
 *
 * Root cause on Ubuntu 24.04 GNOME Wayland (especially fractional scaling e.g. 1.75x):
 *   On Wayland, clients cannot read their top-level window (x, y), so `QWindow::mapToGlobal`
 *   starts at (0, 0) AND multiplies window-local cursor coords by Qt's devicePixelRatio (2x),
 *   sending `y_raw = localY * 2 >= 1030` — clamping the candidate bar to the very bottom of
 *   the screen!
 *
 * This module intercepts `CandidatePopup._setDummyCursorGeometry`, recovers the true logical
 * stage coordinates inside the focused WeChat window (tracking both horizontal typing movement
 * and top Search vs bottom Chat input boxes), and leaves all normal apps 100% untouched.
 */
export class ImePositionFixer {
    constructor() {
        this._enabled = false;
        this._popup = null;
        this._origSetDummy = null;
        this._stageCaptureId = 0;
        this._retryId = 0;
        this._lastClick = null; // { win, relX, relY, timeUs }
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        if (global.stage && !this._stageCaptureId) {
            this._stageCaptureId = global.stage.connect('captured-event', (_stage, event) => {
                const etype = event.type();
                if (etype !== Clutter.EventType.BUTTON_PRESS &&
                    etype !== Clutter.EventType.TOUCH_BEGIN) {
                    return Clutter.EVENT_PROPAGATE;
                }
                const [cx, cy] = event.get_coords();
                // Record click relative to whichever WeChat window contains (cx, cy)
                for (const wa of global.get_window_actors()) {
                    const mw = wa.meta_window;
                    if (!mw || mw.minimized || !isWeChatWindow(mw))
                        continue;
                    const frame = mw.get_frame_rect?.();
                    if (frame &&
                        cx >= frame.x && cx <= frame.x + frame.width &&
                        cy >= frame.y && cy <= frame.y + frame.height) {
                        this._lastClick = {
                            win: mw,
                            relX: cx - frame.x,
                            relY: cy - frame.y,
                            timeUs: GLib.get_monotonic_time(),
                        };
                    }
                }
                return Clutter.EVENT_PROPAGATE;
            });
        }

        if (!this._tryHookPopup()) {
            this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
                if (!this._enabled) {
                    this._retryId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                if (this._tryHookPopup()) {
                    this._retryId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _tryHookPopup() {
        let popup = null;
        try {
            popup = IBusManager.getIBusManager()?.['_candidatePopup'] ?? null;
        } catch {
            popup = null;
        }
        if (!popup || typeof popup._setDummyCursorGeometry !== 'function')
            return false;
        if (this._popup === popup && this._origSetDummy)
            return true;

        this._unhookPopup();
        this._popup = popup;
        this._origSetDummy = popup._setDummyCursorGeometry;

        const fixer = this;
        popup._setDummyCursorGeometry = function (x, y, w, h) {
            const [fx, fy, fw, fh] = fixer._resolveCursorGeometry(x, y, w, h);
            this._dummyCursor.set_position(Math.round(fx), Math.round(fy));
            this._dummyCursor.set_size(Math.round(fw), Math.round(fh));
            if (this.visible) {
                this.setPosition(this._dummyCursor, 0);
                // Re-open/re-align BoxPointer if it was previously flipped at screen bottom
                if (typeof this._updateFlip === 'function') {
                    try {
                        this.open(BoxPointer.PopupAnimation.NONE);
                    } catch {
                        // Ignore
                    }
                }
            }
        };
        return true;
    }

    _fallbackInWindow(focusWin, frame) {
        if (this._lastClick && this._lastClick.win === focusWin) {
            const rx = clamp(this._lastClick.relX, 24, Math.max(28, frame.width - 60));
            const ry = clamp(this._lastClick.relY - 10, 20, Math.max(24, frame.height - 32));
            return [frame.x + rx, frame.y + ry, 2, 24];
        }
        // Default WeChat chat input box position (right of 250px contact list, ~108px above window bottom)
        const defRelX = Math.min(Math.max(60, frame.width - 80), Math.max(270, Math.round(frame.width * 0.34)));
        const defRelY = Math.max(36, frame.height - 108);
        return [frame.x + defRelX, frame.y + defRelY, 2, 24];
    }

    _resolveCursorGeometry(rawX, rawY, rawW, rawH) {
        const focusWin = global.display?.focus_window;
        if (!focusWin || !isWeChatWindow(focusWin))
            return [rawX, rawY, rawW, rawH];

        const frame = focusWin.get_frame_rect?.();
        if (!frame || frame.width <= 32 || frame.height <= 32)
            return [rawX, rawY, rawW, rawH];

        const isWayland = focusWin.get_client_type?.() === Meta.WindowClientType.WAYLAND;

        // If X11/XWayland client already reported a clean point inside the window (not stuck at monitor bottom)
        if (!isWayland) {
            const monIdx = focusWin.get_monitor?.() ?? Main.layoutManager.primaryIndex ?? 0;
            const mon = Main.layoutManager.monitors?.[monIdx] ?? Main.layoutManager.primaryMonitor;
            const monBottom = mon ? (mon.y + mon.height) : global.stage.height;
            const stuckAtScreenBottom = rawY >= monBottom - 28 && (frame.y + frame.height) < monBottom - 36;
            const insideWindow = rawX >= frame.x - 4 && rawX <= frame.x + frame.width + 4 &&
                                 rawY >= frame.y - 4 && rawY <= frame.y + frame.height + 4;
            if ((rawX > 2 || rawY > 2) && insideWindow && !stuckAtScreenBottom)
                return [rawX, rawY, Math.max(2, rawW || 2), clamp(rawH || 22, 16, 36)];
            return this._fallbackInWindow(focusWin, frame);
        }

        // Native Wayland WeChat: QIBusPlatformInputContext sends window-local (localX * dpr, localY * dpr)
        if (!Number.isFinite(rawX) || !Number.isFinite(rawY) || (rawX <= 2 && rawY <= 2))
            return this._fallbackInWindow(focusWin, frame);

        const winActor = focusWin.get_compositor_private?.();
        const resScale = Math.max(1.0, winActor?.get_resource_scale?.() ?? 1.0);
        const bufScale = Math.max(1.0, Math.ceil(resScale - 0.01));
        const dprCandidates = [...new Set([bufScale, resScale, 1.0])];

        const hasClick = this._lastClick && this._lastClick.win === focusWin;
        let best = null;
        let bestScore = Infinity;

        for (const dpr of dprCandidates) {
            const lx = rawX / dpr;
            const ly = rawY / dpr;
            const lh = (rawH || 24) / dpr;

            // Must fit inside WeChat's logical frame dimensions (with slight tolerance)
            if (lx < -12 || lx > frame.width + 24 || ly < -12 || ly > frame.height + 24)
                continue;

            let score = 0;
            if (hasClick) {
                score += Math.abs(ly - this._lastClick.relY) * 2.0;
                score += Math.abs(lx - this._lastClick.relX) * 0.20;
            } else {
                // Without a click sample, favor realistic logical line height (~20px) and HiDPI scale
                if (rawH > 4)
                    score += Math.abs(lh - 20.0) * 4.0;
                if (resScale > 1.05 && dpr === 1.0)
                    score += 65.0;
            }

            if (score < bestScore) {
                bestScore = score;
                best = { lx, ly, dpr };
            }
        }

        if (!best)
            return this._fallbackInWindow(focusWin, frame);

        // Guard against bogus bottom-edge reports when the user actually clicked top Search bar
        if (hasClick && Math.abs(best.ly - this._lastClick.relY) > Math.max(180, frame.height * 0.45))
            return this._fallbackInWindow(focusWin, frame);

        const stageX = frame.x + clamp(best.lx, 16, Math.max(20, frame.width - 28));
        const stageY = frame.y + clamp(best.ly, 18, Math.max(22, frame.height - 22));
        const stageW = Math.max(2, Math.round((rawW || 2) / best.dpr));
        const stageH = clamp(Math.round((rawH || 24) / best.dpr), 18, 32);
        return [stageX, stageY, stageW, stageH];
    }

    _unhookPopup() {
        if (this._popup && this._origSetDummy) {
            try {
                this._popup._setDummyCursorGeometry = this._origSetDummy;
            } catch {
                // Ignore
            }
        }
        this._popup = null;
        this._origSetDummy = null;
    }

    disable() {
        this._enabled = false;
        if (this._retryId) {
            GLib.source_remove(this._retryId);
            this._retryId = 0;
        }
        if (this._stageCaptureId && global.stage) {
            try {
                global.stage.disconnect(this._stageCaptureId);
            } catch {
                // Ignore
            }
            this._stageCaptureId = 0;
        }
        this._unhookPopup();
        this._lastClick = null;
    }
}
