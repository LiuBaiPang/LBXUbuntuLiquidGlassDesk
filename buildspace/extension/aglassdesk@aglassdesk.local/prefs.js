import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
    DEFAULT_DARK_TINT_HEX,
    DEFAULT_LIGHT_TINT_HEX,
    parseHexColor,
    PRESETS,
    TINT_SWATCHES,
} from './lib/constants.js';
import { syncGtkWindowGlassCss } from './lib/gtkGlassSync.js';

function rgbaToHex(rgba) {
    const r = Math.max(0, Math.min(255, Math.round(rgba.red * 255)));
    const g = Math.max(0, Math.min(255, Math.round(rgba.green * 255)));
    const b = Math.max(0, Math.min(255, Math.round(rgba.blue * 255)));
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function hexToGdkRgba(hexStr, fallbackHex) {
    const parsed = parseHexColor(hexStr, fallbackHex);
    const rgba = new Gdk.RGBA();
    rgba.red = parsed.r;
    rgba.green = parsed.g;
    rgba.blue = parsed.b;
    rgba.alpha = 1.0;
    return rgba;
}

function addColorPickerRow(group, settings, key, fallbackHex, title, subtitlePrefix) {
    const curHex = parseHexColor(settings.get_string(key), fallbackHex).hex;
    const row = new Adw.ActionRow({
        title,
        subtitle: `${subtitlePrefix} · 当前色值：${curHex.toUpperCase()}`,
    });

    let updating = false;
    let pickerBtn;

    if (typeof Gtk.ColorDialog === 'function' && typeof Gtk.ColorDialogButton === 'function') {
        const dialog = new Gtk.ColorDialog({ with_alpha: false });
        pickerBtn = new Gtk.ColorDialogButton({
            dialog,
            rgba: hexToGdkRgba(curHex, fallbackHex),
            valign: Gtk.Align.CENTER,
        });
        pickerBtn.connect('notify::rgba', () => {
            if (updating)
                return;
            const hex = rgbaToHex(pickerBtn.get_rgba());
            if (settings.get_string(key) !== hex)
                settings.set_string(key, hex);
        });
        settings.connect(`changed::${key}`, () => {
            updating = true;
            const nextHex = parseHexColor(settings.get_string(key), fallbackHex).hex;
            pickerBtn.set_rgba(hexToGdkRgba(nextHex, fallbackHex));
            row.set_subtitle(`${subtitlePrefix} · 当前色值：${nextHex.toUpperCase()}`);
            updating = false;
        });
    } else {
        pickerBtn = new Gtk.ColorButton({
            rgba: hexToGdkRgba(curHex, fallbackHex),
            use_alpha: false,
            valign: Gtk.Align.CENTER,
        });
        pickerBtn.connect('color-set', () => {
            if (updating)
                return;
            const hex = rgbaToHex(pickerBtn.get_rgba());
            if (settings.get_string(key) !== hex)
                settings.set_string(key, hex);
        });
        settings.connect(`changed::${key}`, () => {
            updating = true;
            const nextHex = parseHexColor(settings.get_string(key), fallbackHex).hex;
            pickerBtn.set_rgba(hexToGdkRgba(nextHex, fallbackHex));
            row.set_subtitle(`${subtitlePrefix} · 当前色值：${nextHex.toUpperCase()}`);
            updating = false;
        });
    }

    row.add_suffix(pickerBtn);
    group.add(row);
    return row;
}

function addSwitchRow(group, settings, key, title, subtitle) {
    const row = new Adw.SwitchRow({ title, subtitle });
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
    return row;
}

function addSliderRow(group, settings, key, title, subtitle, min, max, step, digits = 2, isInt = false) {
    const current = isInt ? settings.get_int(key) : settings.get_double(key);
    const adj = new Gtk.Adjustment({
        lower: min,
        upper: max,
        step_increment: step,
        page_increment: step * 5,
        value: current,
    });

    const scale = new Gtk.Scale({
        orientation: Gtk.Orientation.HORIZONTAL,
        adjustment: adj,
        digits: isInt ? 0 : digits,
        draw_value: true,
        value_pos: Gtk.PositionType.RIGHT,
        hexpand: true,
        width_request: 210,
        valign: Gtk.Align.CENTER,
    });

    let updatingFromSetting = false;
    adj.connect('value-changed', () => {
        if (updatingFromSetting)
            return;
        if (isInt)
            settings.set_int(key, Math.round(adj.get_value()));
        else
            settings.set_double(key, adj.get_value());
    });

    settings.connect(`changed::${key}`, () => {
        updatingFromSetting = true;
        adj.set_value(isInt ? settings.get_int(key) : settings.get_double(key));
        updatingFromSetting = false;
    });

    const row = new Adw.ActionRow({ title, subtitle });
    row.add_suffix(scale);
    group.add(row);
    return row;
}

function addComboRow(group, settings, key, title, subtitle, values, labels) {
    const row = new Adw.ComboRow({
        title,
        subtitle,
        model: Gtk.StringList.new(labels),
    });
    const sync = () => {
        const idx = Math.max(0, values.indexOf(settings.get_string(key)));
        if (row.get_selected() !== idx)
            row.set_selected(idx);
    };
    sync();
    row.connect('notify::selected', () => {
        const val = values[row.get_selected()] ?? values[0];
        if (settings.get_string(key) !== val)
            settings.set_string(key, val);
    });
    settings.connect(`changed::${key}`, sync);
    group.add(row);
    return row;
}

function prettifyWallpaperTitle(filename) {
    return filename
        .replace(/\.(jpe?g|png|webp)$/i, '')
        .replace(/^\d+-/, '')
        .replace(/-/g, ' ');
}

function listWallpaperFiles(dirPath) {
    const results = [];
    if (!dirPath || !GLib.file_test(dirPath, GLib.FileTest.IS_DIR))
        return results;

    try {
        const dir = Gio.File.new_for_path(dirPath);
        const enumerator = dir.enumerate_children(
            'standard::name,standard::type',
            Gio.FileQueryInfoFlags.NONE,
            null
        );
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            if (info.get_file_type() !== Gio.FileType.REGULAR)
                continue;
            const name = info.get_name();
            if (/\.(jpe?g|png|webp)$/i.test(name)) {
                results.push({
                    name,
                    path: GLib.build_filenamev([dirPath, name]),
                });
            }
        }
        enumerator.close(null);
    } catch (e) {
        console.warn(`AGlassDesk prefs: failed scanning ${dirPath}: ${e}`);
    }

    results.sort((a, b) => a.name.localeCompare(b.name));
    return results;
}

export default class AGlassDeskPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const desktopInterface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        const bgSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.background' });

        window.set_default_size(760, 860);
        window.set_title('AGlassDesk v1.3.0 · macOS 27 液态玻璃、自由底色、山峰 Dock 与动画设置');

        // =====================================================================
        // Page 1: 透明度与光效 (macOS 27 Liquid Glass & Application Window Glass)
        // =====================================================================
        const mainPage = new Adw.PreferencesPage({
            title: '透明度与光效',
            icon_name: 'applications-graphics-symbolic',
        });
        window.add(mainPage);

        const generalGroup = new Adw.PreferencesGroup({
            title: 'macOS 27 液态玻璃总控 (Golden Gate × LBX Liquid Glass)',
            description: '滑块与开关全部实时生效（控制中心右上角亦内置快捷通透度滑块）。',
        });
        mainPage.add(generalGroup);

        addSwitchRow(
            generalGroup,
            settings,
            'enabled',
            '启用液态玻璃光学引擎',
            '开启或关闭全桌面与窗口底层的双通道高斯模糊 + 圆弧透镜折射着色器'
        );

        addSliderRow(
            generalGroup,
            settings,
            'glass-clarity',
            '全局玻璃通透度 / 折射感',
            '向左更柔光磨砂（高对比阅读），向右更清透强折射（水晶透镜）',
            0.0,
            1.0,
            0.02,
            2
        );

        addSwitchRow(
            generalGroup,
            settings,
            'pointer-light',
            '指针跟随局部镜面反光 (LBX 触点高光)',
            '鼠标掠过设置侧栏、终端顶栏、Dock、控制中心与菜单时产生径向随动高光'
        );

        // Glass Base Tint Color Picker & Curated Swatches Group (v1.3.0)
        const triggerGtkSync = () => {
            const mode = settings.get_string('appearance-mode');
            const isDark = mode === 'dark' ||
                (mode === 'auto' && desktopInterface.get_string('color-scheme') !== 'prefer-light');
            syncGtkWindowGlassCss({
                isDark,
                sidebarOpacity: settings.get_double('window-sidebar-opacity'),
                darkTintHex: settings.get_string('dark-tint-color'),
                lightTintHex: settings.get_string('light-tint-color'),
            });
        };

        const tintGroup = new Adw.PreferencesGroup({
            title: '玻璃底色与色调定制 (Glass Base Tint · 零蓝偏自由调色)',
            description: '默认采用苹果原生曜石中性灰（无蓝偏）；可点击下方色板一键换色，或打开自由取色盘调成任意颜色，实时联动全桌面玻璃、设置/文件侧栏、终端顶栏与输入法候选框。',
        });
        mainPage.add(tintGroup);

        const swatchRow = new Adw.ActionRow({
            title: '一键精选玻璃底色色板',
            subtitle: '同时匹配深色模式与浅色模式的协调玻璃基底色',
        });
        const swatchWrap = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.NONE,
            max_children_per_line: 3,
            min_children_per_line: 2,
            column_spacing: 6,
            row_spacing: 6,
            valign: Gtk.Align.CENTER,
            margin_top: 6,
            margin_bottom: 6,
        });
        const swatchButtons = [];
        const refreshActiveSwatch = () => {
            const curD = parseHexColor(settings.get_string('dark-tint-color'), DEFAULT_DARK_TINT_HEX).hex;
            for (const { btn, sw } of swatchButtons) {
                if (curD === sw.dark.toLowerCase())
                    btn.add_css_class('suggested-action');
                else
                    btn.remove_css_class('suggested-action');
            }
        };
        for (const sw of TINT_SWATCHES) {
            const btn = new Gtk.Button({
                label: sw.label,
                valign: Gtk.Align.CENTER,
            });
            btn.connect('clicked', () => {
                settings.set_string('dark-tint-color', sw.dark);
                settings.set_string('light-tint-color', sw.light);
                refreshActiveSwatch();
                triggerGtkSync();
            });
            swatchWrap.append(btn);
            swatchButtons.push({ btn, sw });
        }
        refreshActiveSwatch();
        swatchRow.add_suffix(swatchWrap);
        tintGroup.add(swatchRow);

        addColorPickerRow(
            tintGroup,
            settings,
            'dark-tint-color',
            DEFAULT_DARK_TINT_HEX,
            '深色模式玻璃底色 (自由取色)',
            '点击右侧色块可选择任意自定义 RGB / Hex 玻璃底色'
        );

        addColorPickerRow(
            tintGroup,
            settings,
            'light-tint-color',
            DEFAULT_LIGHT_TINT_HEX,
            '浅色模式玻璃底色 (自由取色)',
            '浅色石英模式下的玻璃基底色'
        );

        addSliderRow(
            tintGroup,
            settings,
            'tint-opacity',
            '玻璃底色着色浓度',
            '向左更接近纯透明原色折射，向右更突显你所选的玻璃底色质感',
            0.0,
            0.85,
            0.02,
            2
        );

        settings.connect('changed::dark-tint-color', () => {
            refreshActiveSwatch();
            triggerGtkSync();
        });
        settings.connect('changed::light-tint-color', triggerGtkSync);

        // Application Window Liquid Glass Group
        const winGlassGroup = new Adw.PreferencesGroup({
            title: '应用窗口液态玻璃 (设置左侧 · 文件左侧 · 终端顶部)',
            description: '在半透明 GTK4/GTK3 侧边栏与终端标题栏底层实时渲染 289 点双通道高斯柔焦与边缘透镜折射。',
        });
        mainPage.add(winGlassGroup);

        addSwitchRow(
            winGlassGroup,
            settings,
            'enable-window-glass',
            '启用应用窗口底层液态玻璃折射与光效',
            '消除窗口半透明侧栏背后的生硬文字透出，叠加真实玻璃折射斜边与光泽'
        );

        addComboRow(
            winGlassGroup,
            settings,
            'window-glass-mode',
            '窗口玻璃覆盖范围',
            '智能模式自动覆盖设置、文件、终端及所有 GTK 软件并跳过全屏浏览器/IDE 以节省显卡功耗',
            ['smart', 'all'],
            [
                '智能识别 (设置 / 文件 / 终端 / 系统应用 · 推荐)',
                '全部普通窗口与对话框 (All Windows)',
            ]
        );

        addSliderRow(
            winGlassGroup,
            settings,
            'window-sidebar-opacity',
            '设置侧栏 / 文件侧栏 / 终端顶栏着色浓度',
            '向左更清透（凸显底层液态玻璃折射光效），向右更实色稳重（新开窗口或重绘即同步）',
            0.08,
            0.78,
            0.02,
            2
        );

        // Live sync GTK4/GTK3/Terminal CSS whenever window-sidebar-opacity changes in prefs
        settings.connect('changed::window-sidebar-opacity', triggerGtkSync);

        // Preset, Theme & Quality Tier Group
        const presetGroup = new Adw.PreferencesGroup({
            title: '光学材质预设与渲染档位',
        });
        mainPage.add(presetGroup);

        const presetKeys = Object.keys(PRESETS);
        const presetLabels = presetKeys.map(k => PRESETS[k].label);
        const presetRow = new Adw.ComboRow({
            title: '光学材质预设',
            subtitle: '一键套用 macOS 27 / LBX 校准参数组合',
            model: Gtk.StringList.new(presetLabels),
        });
        presetRow.set_selected(Math.max(0, presetKeys.indexOf(settings.get_string('preset'))));
        presetRow.connect('notify::selected', () => {
            const key = presetKeys[presetRow.get_selected()];
            if (!key || !PRESETS[key])
                return;
            settings.set_string('preset', key);
            for (const [pKey, pVal] of Object.entries(PRESETS[key])) {
                if (pKey === 'label')
                    continue;
                if (typeof pVal === 'string')
                    settings.set_string(pKey, pVal);
                else if (typeof pVal === 'number')
                    settings.set_double(pKey, pVal);
            }
        });
        presetGroup.add(presetRow);

        addComboRow(
            presetGroup,
            settings,
            'appearance-mode',
            '玻璃明暗主题',
            '自动跟随系统明暗，或固定深色暗夜水晶 / 浅色冰透石英',
            ['auto', 'dark', 'light'],
            [
                '跟随系统明暗 (Auto)',
                '深色暗夜水晶 (Dark Crystal)',
                '浅色冰透石英 (Light Quartz)',
            ]
        );

        addComboRow(
            presetGroup,
            settings,
            'backdrop-mode',
            '渲染质量档位 (Ultra / Standard / Lite)',
            '开启无障碍“高对比度”时自动无损降级为 Lite 档',
            ['dynamic', 'eco', 'lite'],
            [
                'Ultra · 全光学透镜折射 + 双通高斯 + 色散 + 随动高光',
                'Standard · 轻量化省电玻璃 (适合电池续航)',
                'Lite · 高对比实色磨砂降级档',
            ]
        );

        // Fine-Grained Optical Sliders Group
        const opticsGroup = new Adw.PreferencesGroup({
            title: '高级 GLSL 光学透镜参数',
            description: '精细调节圆弧折射斜边、双通道高斯磨砂半径、光谱色散与 127° 石英高光。',
        });
        mainPage.add(opticsGroup);

        addSliderRow(opticsGroup, settings, 'refraction-strength', '透镜折射强度', '圆弧边缘对背景图像与色块的光线弯曲程度', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'bezel-width', '折射斜边宽度 (px)', '玻璃外沿弧面透镜带宽度（中心平坦不扭曲正文）', 4.0, 64.0, 1.0, 0);
        addSliderRow(opticsGroup, settings, 'blur-radius', '双通道高斯磨砂半径 (px)', '289 等效采样点柔化半径，彻底消除细碎文字重影', 0.0, 36.0, 1.0, 0);
        addSliderRow(opticsGroup, settings, 'chromatic-dispersion', 'RGB 光谱微色散', '弯曲边角处的红蓝光谱微分离度', 0.0, 1.0, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'fresnel-gloss', '127° 玻璃光泽与镜面亮边', '玻璃斜向石英光泽与 1px 镜面内描边强度', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'specular-strength', '定向角部高光', '左上主光源角部辉度', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'edge-glow', '边缘彩光溢散', '提取下方高饱和色彩点亮玻璃斜边', 0.0, 1.0, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'tint-opacity', '基础玻璃底色浓度', '深色蓝宝石灰 / 浅色石英白底色占比', 0.0, 0.85, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'inner-shadow', '背光边立体内阴影', '右下对角微暗边与玻璃厚度感', 0.0, 1.0, 0.02, 2);

        // =====================================================================
        // Page 2: macOS Dock 栏 (山峰悬停放大 · 全屏暗色渐变 · 高度随意调节与自动窄化)
        // =====================================================================
        const dockPage = new Adw.PreferencesPage({
            title: 'macOS Dock 栏',
            icon_name: 'view-app-grid-symbolic',
        });
        window.add(dockPage);

        const dockMagGroup = new Adw.PreferencesGroup({
            title: 'macOS 山峰波浪悬停放大 (Mountain Peak Magnification)',
            description: '鼠标滑过 Dock 图标时呈余弦山峰曲线向上放大，左右邻近图标平滑退让不重叠，玻璃底座同步拓宽。',
        });
        dockPage.add(dockMagGroup);

        addSwitchRow(
            dockMagGroup,
            settings,
            'dock-magnification',
            '启用鼠标划过山峰波浪图标放大',
            '真实还原 macOS Dock 鱼眼波浪放大与标签悬浮抬升（静止时零重绘零功耗）'
        );

        addSliderRow(
            dockMagGroup,
            settings,
            'dock-magnification-strength',
            '山峰峰值放大倍率增益',
            '0.58 代表鼠标正下方图标放大至 1.58 倍，两侧邻近图标平滑过渡',
            0.0,
            1.20,
            0.02,
            2
        );

        addSliderRow(
            dockMagGroup,
            settings,
            'dock-magnification-radius',
            '山峰波浪覆盖半径 (图标格数)',
            '越大则联动起伏的左右相邻图标越多、山坡更舒缓',
            1.5,
            4.8,
            0.1,
            1
        );

        const dockSizeGroup = new Adw.PreferencesGroup({
            title: 'Dock 高度自由调节与多应用智能变窄降高',
            description: '支持 28px–84px 逐像素无级调节；当打开软件变多时，高 Dock 会自动收窄宽度并同步降低整体高度。',
        });
        dockPage.add(dockSizeGroup);

        addSliderRow(
            dockSizeGroup,
            settings,
            'dock-base-size',
            'Dock 栏基础高度 / 图标尺寸 (px)',
            '在软件较少时的基准 Dock 图标尺寸（向左精致紧凑，向右大气高挑）',
            28,
            84,
            1,
            0,
            true
        );

        addSwitchRow(
            dockSizeGroup,
            settings,
            'dock-auto-shrink',
            '软件变多时自动变窄并降低高 Dock 高度',
            '图标增多超过屏幕比例阈值后，自动连续缩小图标与上下胶囊内边距；关闭软件后自动回升'
        );

        addSliderRow(
            dockSizeGroup,
            settings,
            'dock-max-width-ratio',
            '自动压缩触发宽度阈值 (占屏幕宽度比例)',
            '默认 0.68（占屏宽 68% 时开始平滑收窄降高，两侧保留呼吸留白）',
            0.48,
            0.90,
            0.02,
            2
        );

        addSliderRow(
            dockSizeGroup,
            settings,
            'dock-corner-radius',
            'Dock 液态玻璃胶囊圆角 (px)',
            '自动随压缩后高度智能限幅，始终保持圆润胶囊弧度',
            4.0,
            40.0,
            1.0,
            0
        );

        const dockBackdropGroup = new Adw.PreferencesGroup({
            title: '软件最大化时 Dock 背后深色渐变过渡',
            description: '当任意窗口最大化或贴底时，自动在窗口底部与屏幕底边之间柔和浮现暗夜黑曜石垂直渐变，消除刺眼亮边。',
        });
        dockPage.add(dockBackdropGroup);

        addSwitchRow(
            dockBackdropGroup,
            settings,
            'dock-maximized-backdrop',
            '软件放大/最大化时启用 Dock 背后深色渐变',
            '窗口还原、最小化或关闭时自动在 210ms 内柔和淡出恢复完整壁纸'
        );

        addSliderRow(
            dockBackdropGroup,
            settings,
            'dock-backdrop-opacity',
            '底部深色渐变浓度',
            '向右更深邃沉浸（彻底遮蔽亮色壁纸底边），向左保留轻微壁纸环境色透出',
            0.25,
            1.0,
            0.02,
            2
        );

        // =====================================================================
        // Page 3: 苹果官方壁纸库 (优先自定义目录，自动回退系统内置 4K 壁纸库)
        // =====================================================================
        const wpPage = new Adw.PreferencesPage({
            title: '苹果官方壁纸',
            icon_name: 'preferences-desktop-wallpaper-symbolic',
        });
        window.add(wpPage);

        const candidateWpDirs = [
            settings.get_string('wallpaper-dir'),
            '/usr/share/backgrounds/aglassdesk/mac-wallpapers',
            `${GLib.get_user_data_dir()}/backgrounds/aglassdesk`,
            '/usr/share/backgrounds/aglassdesk',
        ].filter(Boolean);
        let wpDir = candidateWpDirs[0] || '/usr/share/backgrounds/aglassdesk/mac-wallpapers';
        let wpFiles = [];
        for (const candidateDir of candidateWpDirs) {
            const found = listWallpaperFiles(candidateDir);
            if (found.length > 0) {
                wpDir = candidateDir;
                wpFiles = found;
                break;
            }
        }

        const wpHeaderGroup = new Adw.PreferencesGroup({
            title: 'Apple 官方 macOS 4K 壁纸库',
            description: `壁纸目录：${wpDir}（同时已注册进系统「设置 -> 外观」供随时切换）`,
        });
        wpPage.add(wpHeaderGroup);

        const openDirRow = new Adw.ActionRow({
            title: '打开 MACwallpaper 壁纸文件夹',
            subtitle: wpDir,
        });
        const openDirBtn = new Gtk.Button({
            label: '在文件中打开',
            valign: Gtk.Align.CENTER,
        });
        openDirBtn.connect('clicked', () => {
            try {
                Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(wpDir).get_uri(), null);
            } catch (e) {
                console.warn(`AGlassDesk: open wallpaper folder failed: ${e}`);
            }
        });
        openDirRow.add_suffix(openDirBtn);
        wpHeaderGroup.add(openDirRow);

        const wpListGroup = new Adw.PreferencesGroup({
            title: '点击「设为壁纸」立即应用到桌面与 Launchpad 概览背景',
        });
        wpPage.add(wpListGroup);

        if (wpFiles.length === 0) {
            wpListGroup.add(new Adw.ActionRow({
                title: '未在指定目录检测到壁纸文件',
                subtitle: '请检查磁盘挂载路径是否已就绪。',
            }));
        } else {
            const buttons = [];
            const updateActiveLabels = () => {
                const curUri = bgSettings.get_string('picture-uri-dark') || bgSettings.get_string('picture-uri');
                for (const { btn, uri } of buttons) {
                    const active = curUri === uri;
                    btn.set_label(active ? '✓ 当前壁纸' : '设为壁纸');
                    if (active)
                        btn.add_css_class('suggested-action');
                    else
                        btn.remove_css_class('suggested-action');
                }
            };

            for (const wf of wpFiles) {
                const uri = Gio.File.new_for_path(wf.path).get_uri();
                const row = new Adw.ActionRow({
                    title: prettifyWallpaperTitle(wf.name),
                    subtitle: wf.name,
                });

                try {
                    const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(wf.path, 152, 88, true);
                    const texture = Gdk.Texture.new_for_pixbuf(pixbuf);
                    const pic = Gtk.Picture.new_for_paintable(texture);
                    pic.set_size_request(136, 78);
                    pic.set_content_fit(Gtk.ContentFit.COVER);
                    pic.set_margin_top(6);
                    pic.set_margin_bottom(6);
                    row.add_prefix(pic);
                } catch {
                    // Fallback icon if thumbnail decode fails
                }

                const applyBtn = new Gtk.Button({
                    label: '设为壁纸',
                    valign: Gtk.Align.CENTER,
                });
                applyBtn.connect('clicked', () => {
                    bgSettings.set_string('picture-uri', uri);
                    bgSettings.set_string('picture-uri-dark', uri);
                    bgSettings.set_string('picture-options', 'zoom');
                    updateActiveLabels();
                });
                row.add_suffix(applyBtn);
                wpListGroup.add(row);
                buttons.push({ btn: applyBtn, uri });
            }

            updateActiveLabels();
            bgSettings.connect('changed::picture-uri-dark', updateActiveLabels);
        }

        // =====================================================================
        // Page 3: macOS 窗口动画 (Open / Close / Magic Lamp Genie)
        // =====================================================================
        const animPage = new Adw.PreferencesPage({
            title: 'macOS 窗口动画',
            icon_name: 'preferences-system-windows-symbolic',
        });
        window.add(animPage);

        const animGroup = new Adw.PreferencesGroup({
            title: 'macOS 原生窗口开合与神奇灯 (Genie) 动画',
            description: '接管软件启动弹出、关闭消失与最小化吸入底部 Dock 图标的动态曲线。',
        });
        animPage.add(animGroup);

        addSwitchRow(
            animGroup,
            settings,
            'enable-window-animations',
            '启用 macOS 窗口动画引擎',
            '关闭后立即恢复 Ubuntu 默认窗口过渡'
        );

        addComboRow(
            animGroup,
            settings,
            'close-animation-style',
            '软件关闭动画风格',
            '选择点击右上角红色关闭按钮时的苹果窗口消失动画',
            ['macos-genie', 'macos-spring'],
            [
                'macOS 神奇灯曲面漏斗吸入 Dock (Genie · 经典苹果动效)',
                'macOS Aqua 灵动弹性收缩下沉渐隐 (Spring Scale)',
            ]
        );

        addSwitchRow(
            animGroup,
            settings,
            'enable-magic-lamp',
            '最小化 / 还原使用 macOS 神奇灯曲面变形 (Genie Effect)',
            '点击黄色最小化按钮时将窗口沿 S 形曲面实时吸入底部对应 Dock 图标'
        );

        addSliderRow(
            animGroup,
            settings,
            'animation-duration',
            '窗口动画时长 (毫秒)',
            '默认 290ms 兼顾丝滑跟手与清晰曲面轨迹',
            120,
            600,
            10,
            0,
            true
        );

        // =====================================================================
        // Page 4: 组件覆盖与圆角形态
        // =====================================================================
        const surfacePage = new Adw.PreferencesPage({
            title: '组件与圆角',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(surfacePage);

        const widgetSuiteGroup = new Adw.PreferencesGroup({
            title: 'macOS 27 左侧系统状态液态玻璃小组件墙',
            description: '全部读取本机真实传感器（CPU 负载/主频、内存、电池功率、核心/NVMe 温度、实时网速、磁盘容量），每 2 秒无感刷新。',
        });
        surfacePage.add(widgetSuiteGroup);

        addSwitchRow(widgetSuiteGroup, settings, 'enable-desktop-widgets', '启用桌面左侧液态玻璃小组件总开关', '在壁纸上显示实时折射系统监控组件（普通窗口自然覆盖其上）');
        addComboRow(
            widgetSuiteGroup,
            settings,
            'widget-layout',
            '桌面小组件排布方式',
            '双列 Bento 瀑布流可在 1080p 与高分屏左上角优雅容纳全部 5 张系统状态卡片',
            ['bento', 'column'],
            [
                'macOS 27 左上角双列 Bento 瀑布流 (推荐)',
                '单列贴左边缘垂直排布',
            ]
        );
        addSwitchRow(widgetSuiteGroup, settings, 'show-widget-clock', '① 时钟 · 日期 · 系统连续运行时长', '显示当前时间、星期、开机运行时长与当前光学折射档位');
        addSwitchRow(widgetSuiteGroup, settings, 'show-widget-compute', '② 核心算力 · 内存 · 电源能效', '显示 CPU 负载百分比与实时 GHz 主频、物理内存占用及电池/交流供电功率');
        addSwitchRow(widgetSuiteGroup, settings, 'show-widget-storage', '③ 磁盘与挂载分区容量监控', '显示 Ubuntu 系统盘与已挂载分区剩余空间及高占用预警色条');
        addSwitchRow(widgetSuiteGroup, settings, 'show-widget-thermal', '④ 硬件温控与系统负载 2×2 矩阵', '实时显示 CPU 封装温度、NVMe 固态温度、Wi-Fi/主板温度与平均负载/进程数');
        addSwitchRow(widgetSuiteGroup, settings, 'show-widget-network', '⑤ 实时网络上下行吞吐速率', '自动过滤代理虚拟网卡，精准显示物理 Wi-Fi/有线实时 ↓ 下行 / ↑ 上行网速与累计流量');

        const targetGroup = new Adw.PreferencesGroup({
            title: '桌面组件液态玻璃覆盖范围',
            description: '支持按区域独立开关光学玻璃材质与设置快捷入口。',
        });
        surfacePage.add(targetGroup);

        addSwitchRow(targetGroup, settings, 'enable-settings-overlay', '在系统「设置」与「控制中心」显示液态玻璃快捷入口', '在系统设置标题栏显示“✨ 液态玻璃·透明度与光效”按钮，并在右上角控制中心显示通透度滑块');
        addSwitchRow(targetGroup, settings, 'enable-panel', '顶部苹果菜单栏', '为顶部状态栏启用通透柔焦玻璃');
        addSwitchRow(targetGroup, settings, 'enable-dock', '底部悬浮胶囊 Dock', '为底部常驻 Dock 启用高折射液态玻璃胶囊');
        addSwitchRow(targetGroup, settings, 'enable-quick-settings', '快捷控制中心 (Control Center)', '为右上角控制中心与苹果蓝滑块面板启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-date-menu', '日历与通知中心', '为顶部时钟下拉卡片启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-menus', '全局下拉菜单 / 右键菜单 / 模态对话框 / 应用文件夹', '为顶栏菜单、Dock 右键菜单、关机弹窗与文件夹弹窗启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-osd', '音量亮度 OSD / 通知横幅 / Alt+Tab 切换器', '为所有系统浮层提示启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-overview', 'Launchpad 应用网格与概览背景模糊', '打开活动概览与应用网格时呈现苹果 Launchpad 全屏彩透模糊');
        addSwitchRow(targetGroup, settings, 'manage-shell-theme', '自动接管 MacTahoe Shell 主题', '自动加载深/浅色顶栏与控制中心样式');

        const shapeGroup = new Adw.PreferencesGroup({
            title: '形态与圆角曲率',
        });
        surfacePage.add(shapeGroup);

        addSwitchRow(shapeGroup, settings, 'panel-floating', '顶部菜单栏悬浮胶囊形态', '开启后顶部栏四周留白并呈圆角胶囊；关闭则经典贴顶铺满');
        addSliderRow(shapeGroup, settings, 'panel-corner-radius', '顶栏圆角半径 (px)', '仅在开启顶栏悬浮胶囊时生效', 0.0, 24.0, 1.0, 0);
        addSliderRow(shapeGroup, settings, 'dock-corner-radius', 'Dock 胶囊圆角 (px)', '底部 Dock 玻璃圆角曲率', 4.0, 40.0, 1.0, 0);
        addSliderRow(shapeGroup, settings, 'popup-corner-radius', '控制中心与弹窗圆角 (px)', '控制中心、日历、模态框圆角半径', 4.0, 38.0, 1.0, 0);
    }
}
