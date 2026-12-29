import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { GlassSurface } from './glassSurface.js';

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const WIDGET_OVERRIDES = Object.freeze({
    refraction: 0.78,
    bezelWidth: 20.0,
    dispersion: 0.30,
    blurRadius: 13.0,
    fresnel: 0.72,
    specular: 0.60,
});

function readTextFile(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok)
            return null;
        return new TextDecoder('utf-8').decode(bytes);
    } catch {
        return null;
    }
}

/**
 * macOS 27 Golden Gate Desktop Liquid Glass Widgets.
 * Placed inside Main.layoutManager._backgroundGroup so normal windows naturally
 * float above them while each card refracts the live desktop wallpaper underneath.
 */
export class DesktopWidgetsManager {
    constructor(extensionDir, getParamsFn, getModeFn) {
        this._extensionDir = extensionDir;
        this._getParamsFn = getParamsFn;
        this._getModeFn = getModeFn;

        this._container = null;
        this._surfaces = [];
        this._timerId = 0;
        this._monitorsChangedId = 0;
        this._prevCpu = null;

        this._clockLabel = null;
        this._dateLabel = null;
        this._subLabel = null;
        this._cpuVal = null;
        this._cpuFill = null;
        this._memVal = null;
        this._memFill = null;
        this._pwrLabel = null;
        this._pwrVal = null;
        this._pwrFill = null;
    }

    get surfaces() {
        return this._surfaces;
    }

    enable() {
        if (this._container)
            return;
        const bgGroup = Main.layoutManager?._backgroundGroup;
        if (!bgGroup)
            return;

        this._container = new St.BoxLayout({
            name: 'aglassdesk-desktop-widgets',
            vertical: true,
            reactive: false,
            style: 'spacing: 14px;',
        });

        // Widget 1: Clock & Date Liquid Glass Card
        const clockCard = new St.BoxLayout({
            style_class: 'aglass-widget-card',
            vertical: true,
            reactive: false,
            width: 242,
        });
        this._clockLabel = new St.Label({ style_class: 'aglass-widget-clock', text: '--:--' });
        this._dateLabel = new St.Label({ style_class: 'aglass-widget-date', text: '' });
        this._subLabel = new St.Label({ style_class: 'aglass-widget-sub', text: '' });
        clockCard.add_child(this._clockLabel);
        clockCard.add_child(this._dateLabel);
        clockCard.add_child(this._subLabel);

        // Widget 2: MacBook System Monitor Liquid Glass Card
        const sysCard = new St.BoxLayout({
            style_class: 'aglass-widget-card',
            vertical: true,
            reactive: false,
            width: 242,
        });
        sysCard.add_child(new St.Label({
            style_class: 'aglass-widget-title',
            text: '系统状态 · LIQUID GLASS',
        }));

        const makeMetric = (titleText, green = false) => {
            const header = new St.BoxLayout({ x_expand: true });
            const lbl = new St.Label({
                style_class: 'aglass-widget-metric-label',
                text: titleText,
                x_expand: true,
                x_align: Clutter.ActorAlign.START,
            });
            const val = new St.Label({
                style_class: 'aglass-widget-metric-val',
                text: '--',
                x_align: Clutter.ActorAlign.END,
            });
            header.add_child(lbl);
            header.add_child(val);

            const track = new St.Widget({
                style_class: 'aglass-widget-bar-track',
                x_expand: true,
            });
            const fill = new St.Widget({
                style_class: green ? 'aglass-widget-bar-fill-green' : 'aglass-widget-bar-fill',
                width: 40,
            });
            track.add_child(fill);

            sysCard.add_child(header);
            sysCard.add_child(track);
            return { lbl, val, fill };
        };

        const cpu = makeMetric('处理器负载');
        this._cpuVal = cpu.val;
        this._cpuFill = cpu.fill;

        const mem = makeMetric('内存占用');
        this._memVal = mem.val;
        this._memFill = mem.fill;

        const pwr = makeMetric('电源与能效', true);
        this._pwrLabel = pwr.lbl;
        this._pwrVal = pwr.val;
        this._pwrFill = pwr.fill;

        this._container.add_child(clockCard);
        this._container.add_child(sysCard);
        bgGroup.add_child(this._container);

        this._positionOnPrimaryMonitor();
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            this._positionOnPrimaryMonitor();
        });

        const params = this._getParamsFn();
        const mode = this._getModeFn();
        for (const [name, card] of [['widget-clock', clockCard], ['widget-sys', sysCard]]) {
            this._surfaces.push(new GlassSurface(this._extensionDir, {
                name,
                actor: card,
                paintActorContent: true,
                backdropMode: mode,
                cornerRadius: 24.0,
                cornersTop: true,
                cornersBottom: true,
                params,
                overrides: WIDGET_OVERRIDES,
            }));
        }

        this._refreshMetrics();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, 5, () => {
            this._refreshMetrics();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _positionOnPrimaryMonitor() {
        if (!this._container)
            return;
        const mon = Main.layoutManager?.primaryMonitor;
        const x = (mon?.x ?? 0) + 28;
        const y = (mon?.y ?? 0) + 62;
        this._container.set_position(x, y);
    }

    _readCpuPercent() {
        const stat = readTextFile('/proc/stat');
        if (!stat)
            return 8;
        const firstLine = stat.split('\n')[0] ?? '';
        const nums = firstLine.trim().split(/\s+/).slice(1).map(Number);
        if (nums.length < 4)
            return 8;
        const idle = nums[3] + (nums[4] ?? 0);
        const total = nums.reduce((a, b) => a + b, 0);
        let pct = 10;
        if (this._prevCpu) {
            const dTotal = total - this._prevCpu.total;
            const dIdle = idle - this._prevCpu.idle;
            if (dTotal > 0)
                pct = Math.round(((dTotal - dIdle) / dTotal) * 100);
        }
        this._prevCpu = { total, idle };
        return Math.max(1, Math.min(100, pct));
    }

    _readMemStats() {
        const info = readTextFile('/proc/meminfo');
        if (!info)
            return { pct: 35, text: '35%' };
        let totalKb = 0;
        let availKb = 0;
        for (const line of info.split('\n')) {
            if (line.startsWith('MemTotal:'))
                totalKb = parseInt(line.replace(/\D+/g, ''), 10) || 0;
            else if (line.startsWith('MemAvailable:'))
                availKb = parseInt(line.replace(/\D+/g, ''), 10) || 0;
        }
        if (totalKb <= 0)
            return { pct: 35, text: '35%' };
        const usedKb = Math.max(0, totalKb - availKb);
        const pct = Math.max(2, Math.min(100, Math.round((usedKb / totalKb) * 100)));
        const usedGb = (usedKb / (1024 * 1024)).toFixed(1);
        const totGb = (totalKb / (1024 * 1024)).toFixed(0);
        return { pct, text: `${usedGb} / ${totGb} GB` };
    }

    _readPowerStats() {
        for (const bat of ['BAT0', 'BAT1']) {
            const cap = readTextFile(`/sys/class/power_supply/${bat}/capacity`);
            if (cap !== null) {
                const pct = Math.max(1, Math.min(100, parseInt(cap.trim(), 10) || 100));
                const status = (readTextFile(`/sys/class/power_supply/${bat}/status`) ?? '').trim();
                const tag = status === 'Charging' ? '充电中' : '电池';
                return { label: `电池电量 (${tag})`, pct, text: `${pct}%` };
            }
        }
        return { label: '交流电源', pct: 100, text: '已接通' };
    }

    _refreshMetrics() {
        if (!this._container)
            return;

        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        this._clockLabel.text = `${hh}:${mm}`;
        this._dateLabel.text = `${now.getMonth() + 1}月${now.getDate()}日  ${WEEKDAYS_ZH[now.getDay()]}`;

        const mode = this._getModeFn();
        const tierLabel = mode === 'lite' ? 'Lite 高对比' : (mode === 'eco' ? 'Standard 省电' : 'Ultra 实时折射');
        this._subLabel.text = `macOS 27 液态玻璃 · ${tierLabel}`;

        const barFullW = 202;
        const cpuPct = this._readCpuPercent();
        this._cpuVal.text = `${cpuPct}%`;
        this._cpuFill.width = Math.max(10, Math.round((barFullW * cpuPct) / 100));

        const mem = this._readMemStats();
        this._memVal.text = mem.text;
        this._memFill.width = Math.max(10, Math.round((barFullW * mem.pct) / 100));

        const pwr = this._readPowerStats();
        this._pwrLabel.text = pwr.label;
        this._pwrVal.text = pwr.text;
        this._pwrFill.width = Math.max(12, Math.round((barFullW * pwr.pct) / 100));
    }

    updateParams(params, mode) {
        for (const s of this._surfaces) {
            s.setBackdropMode(mode);
            s.updateParams(params);
        }
        if (this._subLabel) {
            const tierLabel = mode === 'lite' ? 'Lite 高对比' : (mode === 'eco' ? 'Standard 省电' : 'Ultra 实时折射');
            this._subLabel.text = `macOS 27 液态玻璃 · ${tierLabel}`;
        }
    }

    disable() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._monitorsChangedId && Main.layoutManager) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        for (const s of this._surfaces)
            s.destroy();
        this._surfaces = [];

        if (this._container) {
            try {
                this._container.destroy();
            } catch {
                // Already disposed
            }
            this._container = null;
        }
    }
}
