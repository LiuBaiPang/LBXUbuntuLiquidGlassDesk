import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { GlassSurface } from './glassSurface.js';

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const WIDGET_OVERRIDES = Object.freeze({
    refraction: 0.78,
    bezelWidth: 20.0,
    dispersion: 0.30,
    blurRadius: 14.0,
    fresnel: 0.74,
    specular: 0.62,
});

const CARD_WIDTH = 248;
const BAR_FULL_W = 208;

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

function formatBytesRate(bytesPerSec) {
    if (!Number.isFinite(bytesPerSec) || bytesPerSec < 1024)
        return `${Math.max(0, Math.round(bytesPerSec || 0))} B/s`;
    const kb = bytesPerSec / 1024;
    if (kb < 1000)
        return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB/s`;
    const mb = kb / 1024;
    if (mb < 1000)
        return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB/s`;
    return `${(mb / 1024).toFixed(2)} GB/s`;
}

function formatBytesTotal(bytes) {
    if (!Number.isFinite(bytes) || bytes < 1024 * 1024)
        return `${Math.max(0, Math.round((bytes || 0) / 1024))} KB`;
    const mb = bytes / (1024 * 1024);
    if (mb < 1024)
        return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
    const gb = mb / 1024;
    if (gb < 1024)
        return `${gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)} GB`;
    return `${(gb / 1024).toFixed(2)} TB`;
}

function formatStorageSize(bytes) {
    const gb = bytes / (1024 ** 3);
    if (gb >= 1000)
        return `${(gb / 1024).toFixed(1)} TB`;
    if (gb >= 100)
        return `${gb.toFixed(0)} GB`;
    return `${gb.toFixed(1)} GB`;
}

function formatUptimeZh(sec) {
    const mins = Math.max(1, Math.floor(sec / 60));
    const days = Math.floor(mins / 1440);
    const hours = Math.floor((mins % 1440) / 60);
    const remMins = mins % 60;
    if (days > 0)
        return `已运行 ${days}天 ${hours}小时`;
    if (hours > 0)
        return `已运行 ${hours}小时 ${remMins}分`;
    return `已运行 ${remMins}分钟`;
}

/**
 * macOS 27 Golden Gate Left-Side System Status Liquid Glass Bento Suite (AGlassDesk 3.1).
 *
 * 5 real-time hardware telemetry Liquid Glass widgets placed in Main.layoutManager._backgroundGroup:
 *   1. Clock, Date & System Uptime (`widget-clock`)
 *   2. Compute & Power: CPU Load + GHz, Memory GiB, Battery/AC Wattage (`widget-compute`)
 *   3. Disk & Partition Storage: Ubuntu Root `/` + mounted user drives (`widget-storage`)
 *   4. Thermals & System Load 2x2 Bento Matrix: CPU °C, NVMe °C, Wi-Fi/Board °C, Load/Tasks (`widget-thermal`)
 *   5. Real-Time Network I/O: Live Download/Upload speed tiles + session traffic (`widget-network`)
 */
export class DesktopWidgetsManager {
    constructor(extensionDir, settings, getParamsFn, getModeFn) {
        this._extensionDir = extensionDir;
        this._settings = settings;
        this._getParamsFn = getParamsFn;
        this._getModeFn = getModeFn;

        this._container = null;
        this._surfaces = [];
        this._timerId = 0;
        this._monitorsChangedId = 0;

        this._prevCpu = null;
        this._prevNet = null;
        this._thermalSensors = null;
        this._storageTargets = null;
        this._tickCount = 0;

        this._refs = {};
    }

    get surfaces() {
        return this._surfaces;
    }

    enable() {
        // Rebuild cleanly if layout or individual card visibility changed
        if (this._container) {
            this.disable();
        }

        const bgGroup = Main.layoutManager?._backgroundGroup;
        if (!bgGroup)
            return;

        const showClock = this._settings.get_boolean('show-widget-clock');
        const showCompute = this._settings.get_boolean('show-widget-compute');
        const showStorage = this._settings.get_boolean('show-widget-storage');
        const showThermal = this._settings.get_boolean('show-widget-thermal');
        const showNetwork = this._settings.get_boolean('show-widget-network');
        const layoutMode = this._settings.get_string('widget-layout');

        const cardsCol1 = [];
        const cardsCol2 = [];
        const allNamedCards = [];
        this._refs = {};

        if (showClock) {
            const card = this._buildClockCard();
            cardsCol1.push(card);
            allNamedCards.push(['widget-clock', card]);
        }
        if (showCompute) {
            const card = this._buildComputeCard();
            cardsCol1.push(card);
            allNamedCards.push(['widget-compute', card]);
        }
        if (showStorage) {
            const card = this._buildStorageCard();
            cardsCol1.push(card);
            allNamedCards.push(['widget-storage', card]);
        }
        if (showThermal) {
            const card = this._buildThermalCard();
            (layoutMode === 'column' ? cardsCol1 : cardsCol2).push(card);
            allNamedCards.push(['widget-thermal', card]);
        }
        if (showNetwork) {
            const card = this._buildNetworkCard();
            (layoutMode === 'column' ? cardsCol1 : cardsCol2).push(card);
            allNamedCards.push(['widget-network', card]);
        }

        if (allNamedCards.length === 0)
            return;

        // If column 1 happened to be empty in bento mode, promote column 2 into column 1
        if (cardsCol1.length === 0 && cardsCol2.length > 0) {
            cardsCol1.push(...cardsCol2.splice(0));
        }

        this._container = new St.BoxLayout({
            name: 'aglassdesk-desktop-widgets',
            vertical: false,
            reactive: false,
            style: 'spacing: 14px;',
        });

        const col1Box = new St.BoxLayout({
            vertical: true,
            reactive: false,
            style: 'spacing: 12px;',
        });
        for (const c of cardsCol1)
            col1Box.add_child(c);
        this._container.add_child(col1Box);

        if (cardsCol2.length > 0) {
            const col2Box = new St.BoxLayout({
                vertical: true,
                reactive: false,
                style: 'spacing: 12px;',
            });
            for (const c of cardsCol2)
                col2Box.add_child(c);
            this._container.add_child(col2Box);
        }

        bgGroup.add_child(this._container);

        this._positionOnPrimaryMonitor();
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            this._positionOnPrimaryMonitor();
        });

        const params = this._getParamsFn();
        const mode = this._getModeFn();
        for (const [name, card] of allNamedCards) {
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

        this._discoverSensors();
        this._tickCount = 0;
        this._refreshMetrics();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, 2, () => {
            this._tickCount++;
            this._refreshMetrics();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _makeMetricRow(parent, titleText, fillClass = 'aglass-widget-bar-fill') {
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
            style_class: fillClass,
            width: 24,
        });
        track.add_child(fill);

        parent.add_child(header);
        parent.add_child(track);
        return { header, track, lbl, val, fill };
    }

    _buildClockCard() {
        const card = new St.BoxLayout({
            style_class: 'aglass-widget-card',
            vertical: true,
            reactive: false,
            width: CARD_WIDTH,
        });
        const clockLabel = new St.Label({ style_class: 'aglass-widget-clock', text: '--:--' });
        const dateLabel = new St.Label({ style_class: 'aglass-widget-date', text: '' });
        const subLabel = new St.Label({ style_class: 'aglass-widget-sub', text: '' });
        card.add_child(clockLabel);
        card.add_child(dateLabel);
        card.add_child(subLabel);

        this._refs.clock = { clockLabel, dateLabel, subLabel };
        return card;
    }

    _buildComputeCard() {
        const card = new St.BoxLayout({
            style_class: 'aglass-widget-card',
            vertical: true,
            reactive: false,
            width: CARD_WIDTH,
        });
        card.add_child(new St.Label({
            style_class: 'aglass-widget-title',
            text: '核心算力 · COMPUTE & POWER',
        }));

        const cpu = this._makeMetricRow(card, '处理器负载');
        const mem = this._makeMetricRow(card, '运行内存');
        const pwr = this._makeMetricRow(card, '电源与电池', 'aglass-widget-bar-fill-green');

        this._refs.compute = { cpu, mem, pwr };
        return card;
    }

    _buildStorageCard() {
        const card = new St.BoxLayout({
            style_class: 'aglass-widget-card',
            vertical: true,
            reactive: false,
            width: CARD_WIDTH,
        });
        card.add_child(new St.Label({
            style_class: 'aglass-widget-title',
            text: '存储空间 · DISK STORAGE',
        }));

        const rows = [
            this._makeMetricRow(card, 'Ubuntu 系统盘'),
            this._makeMetricRow(card, '挂载分区 1', 'aglass-widget-bar-fill-cyan'),
            this._makeMetricRow(card, '挂载分区 2', 'aglass-widget-bar-fill-amber'),
        ];
        this._refs.storage = { rows };
        return card;
    }

    _buildThermalCard() {
        const card = new St.BoxLayout({
            style_class: 'aglass-widget-card',
            vertical: true,
            reactive: false,
            width: CARD_WIDTH,
        });
        card.add_child(new St.Label({
            style_class: 'aglass-widget-title',
            text: '温控与负载 · THERMALS',
        }));

        const makeSubtile = title => {
            const tile = new St.BoxLayout({
                style_class: 'aglass-widget-subtile',
                vertical: true,
                x_expand: true,
            });
            const kLbl = new St.Label({
                style_class: 'aglass-widget-subtile-key',
                text: title,
            });
            const vLbl = new St.Label({
                style_class: 'aglass-widget-subtile-val',
                text: '--',
            });
            const noteLbl = new St.Label({
                style_class: 'aglass-widget-subtile-note',
                text: '',
            });
            tile.add_child(kLbl);
            tile.add_child(vLbl);
            tile.add_child(noteLbl);
            return { tile, kLbl, vLbl, noteLbl };
        };

        const row1 = new St.BoxLayout({ x_expand: true, style: 'spacing: 8px; margin-bottom: 8px;' });
        const cpuT = makeSubtile('CPU 核心');
        const nvmeT = makeSubtile('NVMe 固态');
        row1.add_child(cpuT.tile);
        row1.add_child(nvmeT.tile);

        const row2 = new St.BoxLayout({ x_expand: true, style: 'spacing: 8px;' });
        const boardT = makeSubtile('无线 / 主板');
        const loadT = makeSubtile('系统负载');
        row2.add_child(boardT.tile);
        row2.add_child(loadT.tile);

        card.add_child(row1);
        card.add_child(row2);

        this._refs.thermal = { cpuT, nvmeT, boardT, loadT };
        return card;
    }

    _buildNetworkCard() {
        const card = new St.BoxLayout({
            style_class: 'aglass-widget-card',
            vertical: true,
            reactive: false,
            width: CARD_WIDTH,
        });

        const titleRow = new St.BoxLayout({ x_expand: true });
        const titleLbl = new St.Label({
            style_class: 'aglass-widget-title',
            text: '实时网络',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        const ifaceBadge = new St.Label({
            style_class: 'aglass-widget-badge',
            text: '在线',
            x_align: Clutter.ActorAlign.END,
        });
        titleRow.add_child(titleLbl);
        titleRow.add_child(ifaceBadge);
        card.add_child(titleRow);

        const speedRow = new St.BoxLayout({ x_expand: true, style: 'spacing: 8px; margin-bottom: 8px;' });
        const makeSpeedTile = (arrowTitle, valClass) => {
            const box = new St.BoxLayout({
                style_class: 'aglass-widget-subtile',
                vertical: true,
                x_expand: true,
            });
            const k = new St.Label({ style_class: 'aglass-widget-subtile-key', text: arrowTitle });
            const v = new St.Label({ style_class: `aglass-widget-speed-val ${valClass}`, text: '0 B/s' });
            box.add_child(k);
            box.add_child(v);
            return { box, v };
        };

        const downTile = makeSpeedTile('↓ 下行速率', 'aglass-speed-down');
        const upTile = makeSpeedTile('↑ 上行速率', 'aglass-speed-up');
        speedRow.add_child(downTile.box);
        speedRow.add_child(upTile.box);
        card.add_child(speedRow);

        const track = new St.Widget({
            style_class: 'aglass-widget-bar-track',
            x_expand: true,
        });
        const fill = new St.Widget({
            style_class: 'aglass-widget-bar-fill-cyan',
            width: 14,
        });
        track.add_child(fill);
        card.add_child(track);

        const totalLbl = new St.Label({
            style_class: 'aglass-widget-sub',
            text: '累计流量：↓ --  ·  ↑ --',
        });
        card.add_child(totalLbl);

        this._refs.network = { ifaceBadge, downVal: downTile.v, upVal: upTile.v, fill, totalLbl };
        return card;
    }

    _positionOnPrimaryMonitor() {
        if (!this._container)
            return;
        const mon = Main.layoutManager?.primaryMonitor;
        const x = (mon?.x ?? 0) + 24;
        const y = (mon?.y ?? 0) + 50;
        this._container.set_position(x, y);
    }

    _discoverSensors() {
        const sensors = { cpuPath: null, nvmePath: null, wifiPath: null, boardPath: null };

        // Scan /sys/class/hwmon for coretemp, nvme, iwlwifi, acpitz
        try {
            const hwDir = Gio.File.new_for_path('/sys/class/hwmon');
            const en = hwDir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            let info;
            while ((info = en.next_file(null)) !== null) {
                const base = `/sys/class/hwmon/${info.get_name()}`;
                const name = (readTextFile(`${base}/name`) ?? '').trim().toLowerCase();
                const t1 = `${base}/temp1_input`;
                if (!GLib.file_test(t1, GLib.FileTest.EXISTS))
                    continue;
                if ((name.includes('coretemp') || name.includes('k10temp') || name.includes('zenpower')) && !sensors.cpuPath)
                    sensors.cpuPath = t1;
                else if (name.includes('nvme') && !sensors.nvmePath)
                    sensors.nvmePath = t1;
                else if (name.includes('iwlwifi') && !sensors.wifiPath)
                    sensors.wifiPath = t1;
                else if (name.includes('acpitz') && !sensors.boardPath)
                    sensors.boardPath = t1;
            }
            en.close(null);
        } catch {
            // Ignore
        }

        // Fallback to /sys/class/thermal/thermal_zone*
        try {
            const thDir = Gio.File.new_for_path('/sys/class/thermal');
            const en = thDir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            let info;
            while ((info = en.next_file(null)) !== null) {
                const n = info.get_name();
                if (!n.startsWith('thermal_zone'))
                    continue;
                const base = `/sys/class/thermal/${n}`;
                const tType = (readTextFile(`${base}/type`) ?? '').trim().toLowerCase();
                const tPath = `${base}/temp`;
                if (!GLib.file_test(tPath, GLib.FileTest.EXISTS))
                    continue;
                if ((tType.includes('x86_pkg') || tType.includes('tcpu')) && !sensors.cpuPath)
                    sensors.cpuPath = tPath;
                else if (tType.includes('iwlwifi') && !sensors.wifiPath)
                    sensors.wifiPath = tPath;
                else if ((tType.includes('acpitz') || tType.includes('sen1')) && !sensors.boardPath)
                    sensors.boardPath = tPath;
            }
            en.close(null);
        } catch {
            // Ignore
        }

        this._thermalSensors = sensors;
        this._discoverStorageTargets();
    }

    _discoverStorageTargets() {
        const targets = [{ label: 'Ubuntu 系统盘 (/)', path: '/' }];
        const userName = GLib.get_user_name();
        const mediaRoot = `/media/${userName}`;
        if (GLib.file_test(mediaRoot, GLib.FileTest.IS_DIR)) {
            try {
                const dir = Gio.File.new_for_path(mediaRoot);
                const en = dir.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
                const mounts = [];
                let info;
                while ((info = en.next_file(null)) !== null) {
                    const name = info.get_name();
                    const full = `${mediaRoot}/${name}`;
                    if (GLib.file_test(full, GLib.FileTest.IS_DIR))
                        mounts.push({ label: `${name} 磁盘`, path: full });
                }
                en.close(null);
                mounts.sort((a, b) => a.label.localeCompare(b.label));
                for (const m of mounts.slice(0, 2))
                    targets.push(m);
            } catch {
                // Ignore
            }
        }
        this._storageTargets = targets;
    }

    _readTempC(path) {
        if (!path)
            return null;
        const raw = readTextFile(path);
        if (raw === null)
            return null;
        const val = parseInt(raw.trim(), 10);
        if (!Number.isFinite(val) || val <= 0)
            return null;
        return val > 1000 ? Math.round(val / 1000) : val;
    }

    _readCpuPercentAndFreq() {
        let pct = 8;
        const stat = readTextFile('/proc/stat');
        if (stat) {
            const firstLine = stat.split('\n')[0] ?? '';
            const nums = firstLine.trim().split(/\s+/).slice(1).map(Number);
            if (nums.length >= 4) {
                const idle = nums[3] + (nums[4] ?? 0);
                const total = nums.reduce((a, b) => a + b, 0);
                if (this._prevCpu) {
                    const dTotal = total - this._prevCpu.total;
                    const dIdle = idle - this._prevCpu.idle;
                    if (dTotal > 0)
                        pct = Math.round(((dTotal - dIdle) / dTotal) * 100);
                }
                this._prevCpu = { total, idle };
            }
        }

        // Sample average scaling_cur_freq across first 4 cores for lightweight GHz readout
        let freqSumKhz = 0;
        let freqCount = 0;
        for (const cpuIdx of [0, 2, 4, 6]) {
            const fRaw = readTextFile(`/sys/devices/system/cpu/cpu${cpuIdx}/cpufreq/scaling_cur_freq`);
            if (fRaw !== null) {
                const khz = parseInt(fRaw.trim(), 10);
                if (khz > 100000) {
                    freqSumKhz += khz;
                    freqCount++;
                }
            }
        }
        const ghzStr = freqCount > 0 ? ` · ${(freqSumKhz / freqCount / 1e6).toFixed(1)} GHz` : '';
        return { pct: Math.max(1, Math.min(100, pct)), ghzStr };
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
        return { pct, text: `${usedGb} / ${totGb} GB (${pct}%)` };
    }

    _readPowerStats() {
        for (const bat of ['BAT0', 'BAT1']) {
            const base = `/sys/class/power_supply/${bat}`;
            const cap = readTextFile(`${base}/capacity`);
            if (cap !== null) {
                const pct = Math.max(1, Math.min(100, parseInt(cap.trim(), 10) || 100));
                const status = (readTextFile(`${base}/status`) ?? '').trim();
                const pwrRaw = readTextFile(`${base}/power_now`);
                let wattStr = '';
                if (pwrRaw !== null) {
                    const uw = parseInt(pwrRaw.trim(), 10);
                    if (uw > 500000)
                        wattStr = ` · ${(uw / 1e6).toFixed(1)}W`;
                }
                const tag = status === 'Charging' ? '充电中' : (status === 'Discharging' ? '放电' : '满电');
                return { label: `电池电量 (${tag})`, pct, text: `${pct}%${wattStr}` };
            }
        }
        return { label: '电源状态', pct: 100, text: '交流直供 · 100%' };
    }

    _readNetworkStats() {
        const devTxt = readTextFile('/proc/net/dev');
        const nowUs = GLib.get_monotonic_time();
        if (!devTxt)
            return { iface: '离线', rxRate: 0, txRate: 0, rxTotal: 0, txTotal: 0 };

        let chosenIface = null;
        let rxTotal = 0;
        let txTotal = 0;

        for (const line of devTxt.split('\n').slice(2)) {
            const colon = line.indexOf(':');
            if (colon < 0)
                continue;
            const iface = line.slice(0, colon).trim();
            const lower = iface.toLowerCase();
            // Skip loopback and virtual tunnel/container interfaces so physical traffic isn't double-counted
            if (lower === 'lo' ||
                lower.startsWith('tun') ||
                lower.startsWith('tap') ||
                lower.startsWith('mihomo') ||
                lower.startsWith('clash') ||
                lower.startsWith('docker') ||
                lower.startsWith('veth') ||
                lower.startsWith('br-') ||
                lower.startsWith('virbr')) {
                continue;
            }
            const cols = line.slice(colon + 1).trim().split(/\s+/).map(Number);
            if (cols.length < 10)
                continue;
            const rx = cols[0] || 0;
            const tx = cols[8] || 0;
            if (rx + tx > 0) {
                if (!chosenIface)
                    chosenIface = iface;
                rxTotal += rx;
                txTotal += tx;
            }
        }

        let rxRate = 0;
        let txRate = 0;
        if (this._prevNet && nowUs > this._prevNet.timeUs) {
            const dtSec = (nowUs - this._prevNet.timeUs) / 1e6;
            if (dtSec > 0.1) {
                rxRate = Math.max(0, (rxTotal - this._prevNet.rxTotal) / dtSec);
                txRate = Math.max(0, (txTotal - this._prevNet.txTotal) / dtSec);
            }
        }
        this._prevNet = { timeUs: nowUs, rxTotal, txTotal };

        const label = chosenIface
            ? (chosenIface.startsWith('wl') ? `Wi-Fi · ${chosenIface}` : `以太网 · ${chosenIface}`)
            : '离线';
        return { iface: label, rxRate, txRate, rxTotal, txTotal };
    }

    _refreshStorageRows() {
        const st = this._refs.storage;
        if (!st || !this._storageTargets)
            return;

        for (let i = 0; i < st.rows.length; i++) {
            const row = st.rows[i];
            const target = this._storageTargets[i];
            if (!target) {
                row.header.hide();
                row.track.hide();
                continue;
            }
            try {
                const info = Gio.File.new_for_path(target.path).query_filesystem_info(
                    'filesystem::size,filesystem::free',
                    null
                );
                const size = info.get_attribute_uint64('filesystem::size');
                const free = info.get_attribute_uint64('filesystem::free');
                if (size > 0) {
                    const used = Math.max(0, size - free);
                    const pct = Math.max(1, Math.min(100, Math.round((used / size) * 100)));
                    row.header.show();
                    row.track.show();
                    row.lbl.text = target.label;
                    row.val.text = `${formatStorageSize(used)} / ${formatStorageSize(size)}`;
                    row.fill.width = Math.max(10, Math.round((BAR_FULL_W * pct) / 100));
                    row.fill.style_class = pct >= 88
                        ? 'aglass-widget-bar-fill-amber'
                        : (pct >= 72 ? 'aglass-widget-bar-fill-cyan' : 'aglass-widget-bar-fill');
                    continue;
                }
            } catch {
                // Mount temporarily unavailable
            }
            row.header.hide();
            row.track.hide();
        }
    }

    _refreshMetrics() {
        if (!this._container)
            return;

        // 1. Clock & Uptime
        if (this._refs.clock) {
            const now = new Date();
            const hh = String(now.getHours()).padStart(2, '0');
            const mm = String(now.getMinutes()).padStart(2, '0');
            this._refs.clock.clockLabel.text = `${hh}:${mm}`;
            this._refs.clock.dateLabel.text = `${now.getMonth() + 1}月${now.getDate()}日  ${WEEKDAYS_ZH[now.getDay()]}`;

            const upRaw = readTextFile('/proc/uptime');
            const upSec = upRaw ? parseFloat(upRaw.trim().split(/\s+/)[0]) || 60 : 60;
            const mode = this._getModeFn();
            const tier = mode === 'lite' ? 'Lite' : (mode === 'eco' ? 'Standard' : 'Ultra 折射');
            this._refs.clock.subLabel.text = `${formatUptimeZh(upSec)} · ${tier}`;
        }

        // 2. Compute & Power
        if (this._refs.compute) {
            const { cpu, mem, pwr } = this._refs.compute;
            const cpuStats = this._readCpuPercentAndFreq();
            cpu.val.text = `${cpuStats.pct}%${cpuStats.ghzStr}`;
            cpu.fill.width = Math.max(10, Math.round((BAR_FULL_W * cpuStats.pct) / 100));

            const memStats = this._readMemStats();
            mem.val.text = memStats.text;
            mem.fill.width = Math.max(10, Math.round((BAR_FULL_W * memStats.pct) / 100));

            const pwrStats = this._readPowerStats();
            pwr.lbl.text = pwrStats.label;
            pwr.val.text = pwrStats.text;
            pwr.fill.width = Math.max(12, Math.round((BAR_FULL_W * pwrStats.pct) / 100));
        }

        // 3. Storage (refresh on start and every ~16s)
        if (this._refs.storage && (this._tickCount % 8 === 0)) {
            this._refreshStorageRows();
        }

        // 4. Thermals & System Load
        if (this._refs.thermal && this._thermalSensors) {
            const { cpuT, nvmeT, boardT, loadT } = this._refs.thermal;
            const s = this._thermalSensors;

            const tCpu = this._readTempC(s.cpuPath);
            cpuT.vLbl.text = tCpu !== null ? `${tCpu}°C` : '--°C';
            cpuT.noteLbl.text = tCpu !== null && tCpu >= 78 ? '高负载发热' : '散热良好';

            const tNvme = this._readTempC(s.nvmePath);
            nvmeT.vLbl.text = tNvme !== null ? `${tNvme}°C` : '--°C';
            nvmeT.noteLbl.text = 'PCIe 固态健康';

            const tWifi = this._readTempC(s.wifiPath ?? s.boardPath);
            boardT.vLbl.text = tWifi !== null ? `${tWifi}°C` : '--°C';
            boardT.noteLbl.text = s.wifiPath ? 'Wi-Fi 模块' : '主板环温';

            const loadRaw = readTextFile('/proc/loadavg');
            if (loadRaw) {
                const parts = loadRaw.trim().split(/\s+/);
                const l1 = parts[0] ?? '0.00';
                const procs = (parts[3] ?? '').split('/')[1] ?? '--';
                loadT.vLbl.text = l1;
                loadT.noteLbl.text = `${procs} 系统进程`;
            }
        }

        // 5. Real-Time Network Throughput
        if (this._refs.network) {
            const net = this._readNetworkStats();
            const nRef = this._refs.network;
            nRef.ifaceBadge.text = net.iface;
            nRef.downVal.text = formatBytesRate(net.rxRate);
            nRef.upVal.text = formatBytesRate(net.txRate);
            nRef.totalLbl.text = `累计流量：↓ ${formatBytesTotal(net.rxTotal)}  ·  ↑ ${formatBytesTotal(net.txTotal)}`;

            // Smooth log10 bar (1 KB/s -> ~15%, 1 MB/s -> ~65%, 25 MB/s -> 100%)
            const combined = net.rxRate + net.txRate;
            const logPct = combined < 256
                ? 6
                : Math.min(100, Math.max(8, Math.round((Math.log10(combined / 256) / 5.3) * 100)));
            nRef.fill.width = Math.max(12, Math.round((BAR_FULL_W * logPct) / 100));
        }
    }

    updateParams(params, mode) {
        for (const s of this._surfaces) {
            s.setBackdropMode(mode);
            s.updateParams(params);
        }
        if (this._refs.clock)
            this._refreshMetrics();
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
        this._refs = {};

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
