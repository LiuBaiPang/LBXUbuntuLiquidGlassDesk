import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import { PRESETS } from './constants.js';

const AGlassClaritySlider = GObject.registerClass(
class AGlassClaritySlider extends QuickSettings.QuickSlider {
    _init(settings, openPrefsFn) {
        super._init({
            iconName: 'applications-graphics-symbolic',
            iconReactive: true,
            iconLabel: '打开液态玻璃、透明度与光效设置',
        });

        this._settings = settings;
        this._openPrefsFn = openPrefsFn;
        this._syncing = false;

        this.menuEnabled = true;
        this.menu.setHeader(
            'applications-graphics-symbolic',
            'macOS 27 液态玻璃与光效',
            '实时调节透明度、折射光效、官方壁纸与窗口动画'
        );

        const openItem = new PopupMenu.PopupMenuItem('打开透明度、光效与壁纸设置中心...');
        openItem.connect('activate', () => {
            Main.panel?.statusArea?.quickSettings?.menu?.close(true);
            this._openPrefsFn();
        });
        this.menu.addMenuItem(openItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        for (const [presetKey, presetObj] of Object.entries(PRESETS)) {
            const item = new PopupMenu.PopupMenuItem(presetObj.label);
            item.connect('activate', () => this._applyPreset(presetKey));
            this.menu.addMenuItem(item);
        }

        this.connect('icon-clicked', () => {
            Main.panel?.statusArea?.quickSettings?.menu?.close(true);
            this._openPrefsFn();
        });

        this._syncFromSettings();
        this._sliderChangedId = this.slider.connect('notify::value', () => {
            if (this._syncing)
                return;
            const v = Math.max(0.0, Math.min(1.0, this.slider.value));
            if (Math.abs(this._settings.get_double('glass-clarity') - v) > 0.005)
                this._settings.set_double('glass-clarity', v);
        });

        this._settingChangedId = this._settings.connect('changed::glass-clarity', () => {
            this._syncFromSettings();
        });
    }

    _syncFromSettings() {
        this._syncing = true;
        this.slider.value = Math.max(0.0, Math.min(1.0, this._settings.get_double('glass-clarity')));
        this._syncing = false;
    }

    _applyPreset(key) {
        const preset = PRESETS[key];
        if (!preset)
            return;
        this._settings.set_string('preset', key);
        for (const [k, v] of Object.entries(preset)) {
            if (k === 'label')
                continue;
            if (typeof v === 'string')
                this._settings.set_string(k, v);
            else if (typeof v === 'number')
                this._settings.set_double(k, v);
        }
    }

    destroy() {
        if (this._settingChangedId && this._settings) {
            try {
                this._settings.disconnect(this._settingChangedId);
            } catch {
                // Ignore
            }
            this._settingChangedId = 0;
        }
        if (this._sliderChangedId && this.slider) {
            try {
                this.slider.disconnect(this._sliderChangedId);
            } catch {
                // Ignore
            }
            this._sliderChangedId = 0;
        }
        super.destroy();
    }
});

const AGlassQuickIndicator = GObject.registerClass(
class AGlassQuickIndicator extends QuickSettings.SystemIndicator {
    _init(settings, openPrefsFn) {
        super._init();
        this._sliderItem = new AGlassClaritySlider(settings, openPrefsFn);
        this.quickSettingsItems.push(this._sliderItem);
    }

    destroy() {
        for (const item of this.quickSettingsItems) {
            try {
                item.destroy();
            } catch {
                // Ignore
            }
        }
        this.quickSettingsItems = [];
        super.destroy();
    }
});

/**
 * Exposes Liquid Glass Transparency, Light Effects, Wallpapers & Animation Settings
 * directly inside:
 *   1. Top-right Control Center (Quick Settings) via a live macOS 27 Glass Clarity slider + menu
 *   2. Ubuntu Settings (`gnome-control-center`) window via a docked `✨ 液态玻璃与光效` header pill
 */
export class SettingsIntegration {
    constructor(uuid, settings) {
        this._uuid = uuid;
        this._settings = settings;

        this._enabled = false;
        this._qsIndicator = null;
        this._qsIdleId = 0;

        this._pill = null;
        this._trackedWin = null;
        this._trackedWinSignals = [];
        this._globalSignals = [];
    }

    openPreferences() {
        try {
            Main.extensionManager.openExtensionPrefs(this._uuid, '', {});
        } catch (err) {
            console.error(`AGlassDesk: openExtensionPrefs failed: ${err}`);
        }
    }

    enable() {
        if (this._enabled) {
            this.sync();
            return;
        }
        this._enabled = true;
        this.sync();
    }

    sync() {
        const want = this._enabled &&
            this._settings.get_boolean('enabled') &&
            this._settings.get_boolean('enable-settings-overlay');

        if (!want) {
            this._teardownUi();
            return;
        }

        this._ensureQuickSettingsSlider();
        this._ensureSettingsWindowPill();
    }

    _ensureQuickSettingsSlider() {
        if (this._qsIndicator || this._qsIdleId)
            return;

        const mount = () => {
            this._qsIdleId = 0;
            if (!this._enabled || this._qsIndicator)
                return GLib.SOURCE_REMOVE;
            const qs = Main.panel?.statusArea?.quickSettings;
            if (!qs || !qs._indicators) {
                this._qsIdleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, mount);
                return GLib.SOURCE_REMOVE;
            }
            this._qsIndicator = new AGlassQuickIndicator(
                this._settings,
                () => this.openPreferences()
            );
            qs.addExternalIndicator(this._qsIndicator, 2);
            return GLib.SOURCE_REMOVE;
        };

        this._qsIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, mount);
    }

    _ensureSettingsWindowPill() {
        if (this._pill)
            return;

        this._pill = new St.Button({
            name: 'aglassdesk-settings-pill',
            style_class: 'aglass-settings-pill',
            label: '✨ 液态玻璃 · 透明度与光效',
            reactive: true,
            can_focus: true,
            track_hover: true,
            visible: false,
        });
        this._pill.connect('clicked', () => this.openPreferences());
        Main.uiGroup.add_child(this._pill);

        const update = () => this._updatePillPlacement();

        if (global.display) {
            this._globalSignals.push({
                obj: global.display,
                id: global.display.connect('notify::focus-window', () => this._onFocusWindowChanged()),
            });
            this._globalSignals.push({
                obj: global.display,
                id: global.display.connect('restacked', update),
            });
        }

        if (Main.overview) {
            for (const sig of ['showing', 'shown', 'hiding', 'hidden']) {
                this._globalSignals.push({
                    obj: Main.overview,
                    id: Main.overview.connect(sig, update),
                });
            }
        }

        const qsMenu = Main.panel?.statusArea?.quickSettings?.menu;
        if (qsMenu) {
            this._globalSignals.push({
                obj: qsMenu,
                id: qsMenu.connect('open-state-changed', update),
            });
        }

        const dmMenu = Main.panel?.statusArea?.dateMenu?.menu;
        if (dmMenu) {
            this._globalSignals.push({
                obj: dmMenu,
                id: dmMenu.connect('open-state-changed', update),
            });
        }

        this._onFocusWindowChanged();
    }

    _isGnomeSettingsWindow(metaWin) {
        if (!metaWin)
            return false;
        const idStr = `${metaWin.get_wm_class?.() ?? ''} ${metaWin.get_wm_class_instance?.() ?? ''} ${metaWin.get_gtk_application_id?.() ?? ''}`.toLowerCase();
        return idStr.includes('gnome-control-center') || idStr.includes('org.gnome.settings');
    }

    _disconnectTrackedWindow() {
        if (this._trackedWin) {
            for (const id of this._trackedWinSignals) {
                try {
                    this._trackedWin.disconnect(id);
                } catch {
                    // Already unmanaged
                }
            }
        }
        this._trackedWin = null;
        this._trackedWinSignals = [];
    }

    _onFocusWindowChanged() {
        this._disconnectTrackedWindow();
        const focusWin = global.display?.focus_window ?? null;
        if (this._isGnomeSettingsWindow(focusWin)) {
            this._trackedWin = focusWin;
            const update = () => this._updatePillPlacement();
            this._trackedWinSignals.push(
                focusWin.connect('position-changed', update),
                focusWin.connect('size-changed', update),
                focusWin.connect('notify::minimized', update),
                focusWin.connect('notify::fullscreen', update),
                focusWin.connect('unmanaged', () => {
                    this._disconnectTrackedWindow();
                    this._updatePillPlacement();
                })
            );
        }
        this._updatePillPlacement();
    }

    _updatePillPlacement() {
        if (!this._pill)
            return;

        const win = this._trackedWin;
        const qsOpen = Main.panel?.statusArea?.quickSettings?.menu?.isOpen ?? false;
        const dmOpen = Main.panel?.statusArea?.dateMenu?.menu?.isOpen ?? false;

        if (!win ||
            win !== global.display?.focus_window ||
            win.minimized ||
            win.is_fullscreen?.() ||
            Main.overview?.visible ||
            qsOpen ||
            dmOpen) {
            this._pill.hide();
            return;
        }

        const frame = win.get_frame_rect();
        // Only dock inside the unfolded Settings headerbar when there is ample room
        if (frame.width < 680 || frame.height < 360) {
            this._pill.hide();
            return;
        }

        this._pill.set_position(frame.x + 264, frame.y + 8);
        this._pill.show();
    }

    _teardownUi() {
        if (this._qsIdleId) {
            GLib.source_remove(this._qsIdleId);
            this._qsIdleId = 0;
        }

        if (this._qsIndicator) {
            try {
                this._qsIndicator.destroy();
            } catch {
                // Ignore
            }
            this._qsIndicator = null;
        }

        this._disconnectTrackedWindow();

        for (const { obj, id } of this._globalSignals) {
            try {
                obj.disconnect(id);
            } catch {
                // Ignore
            }
        }
        this._globalSignals = [];

        if (this._pill) {
            try {
                this._pill.destroy();
            } catch {
                // Ignore
            }
            this._pill = null;
        }
    }

    disable() {
        this._enabled = false;
        this._teardownUi();
    }
}
