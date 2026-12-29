import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { PRESETS } from './lib/constants.js';

function addSwitchRow(group, settings, key, title, subtitle) {
    const row = new Adw.SwitchRow({ title, subtitle });
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
    return row;
}

function addSliderRow(group, settings, key, title, subtitle, min, max, step, digits = 2) {
    const adj = new Gtk.Adjustment({
        lower: min,
        upper: max,
        step_increment: step,
        page_increment: step * 5,
        value: settings.get_double(key),
    });

    const scale = new Gtk.Scale({
        orientation: Gtk.Orientation.HORIZONTAL,
        adjustment: adj,
        digits,
        draw_value: true,
        value_pos: Gtk.PositionType.RIGHT,
        hexpand: true,
        width_request: 220,
        valign: Gtk.Align.CENTER,
    });

    let updatingFromSetting = false;
    adj.connect('value-changed', () => {
        if (updatingFromSetting)
            return;
        settings.set_double(key, adj.get_value());
    });

    settings.connect(`changed::${key}`, () => {
        updatingFromSetting = true;
        adj.set_value(settings.get_double(key));
        updatingFromSetting = false;
    });

    const row = new Adw.ActionRow({ title, subtitle });
    row.add_suffix(scale);
    group.add(row);
    return row;
}

export default class AGlassDeskPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(640, 720);
        window.set_title('AGlassDesk 液态玻璃设置');

        // Page 1: Overview & Optical Controls
        const mainPage = new Adw.PreferencesPage({
            title: '液态玻璃',
            icon_name: 'applications-graphics-symbolic',
        });
        window.add(mainPage);

        const generalGroup = new Adw.PreferencesGroup({
            title: '总控与预设',
            description: '所有改动实时生效，无需注销即可预览效果。',
        });
        mainPage.add(generalGroup);

        addSwitchRow(
            generalGroup,
            settings,
            'enabled',
            '启用液态玻璃引擎',
            '一键开启或暂时关闭所有 GLSL 折射着色器与 Shell 玻璃覆层'
        );

        // Preset selector
        const presetKeys = Object.keys(PRESETS);
        const presetLabels = presetKeys.map(k => PRESETS[k].label);
        const presetModel = Gtk.StringList.new(presetLabels);
        const presetRow = new Adw.ComboRow({
            title: '光学预设方案',
            subtitle: '一键套用经典液态玻璃光学参数组合',
            model: presetModel,
        });
        const currentPreset = settings.get_string('preset');
        const initialPresetIdx = Math.max(0, presetKeys.indexOf(currentPreset));
        presetRow.set_selected(initialPresetIdx);
        presetRow.connect('notify::selected', () => {
            const idx = presetRow.get_selected();
            const key = presetKeys[idx];
            if (!key || !PRESETS[key])
                return;
            settings.set_string('preset', key);
            const preset = PRESETS[key];
            for (const [pKey, pVal] of Object.entries(preset)) {
                if (pKey === 'label')
                    continue;
                if (typeof pVal === 'string')
                    settings.set_string(pKey, pVal);
                else if (typeof pVal === 'number')
                    settings.set_double(pKey, pVal);
            }
        });
        generalGroup.add(presetRow);

        // Appearance mode
        const appearanceValues = ['auto', 'dark', 'light'];
        const appearanceModel = Gtk.StringList.new([
            '跟随系统明暗 (Auto)',
            '深色暗夜玻璃 (Dark)',
            '浅色冰透玻璃 (Light)',
        ]);
        const appearanceRow = new Adw.ComboRow({
            title: '玻璃明暗外观',
            subtitle: '自动同步系统深浅色，或单独固定玻璃色调',
            model: appearanceModel,
        });
        const syncAppearanceRow = () => {
            const idx = Math.max(0, appearanceValues.indexOf(settings.get_string('appearance-mode')));
            if (appearanceRow.get_selected() !== idx)
                appearanceRow.set_selected(idx);
        };
        syncAppearanceRow();
        appearanceRow.connect('notify::selected', () => {
            const val = appearanceValues[appearanceRow.get_selected()] ?? 'auto';
            if (settings.get_string('appearance-mode') !== val)
                settings.set_string('appearance-mode', val);
        });
        settings.connect('changed::appearance-mode', syncAppearanceRow);
        generalGroup.add(appearanceRow);

        // Backdrop mode
        const modeValues = ['dynamic', 'eco'];
        const modeModel = Gtk.StringList.new([
            '实时全屏捕获 (Dynamic · 折射窗口与壁纸)',
            '省电柔光模式 (Eco · 降低核显功耗)',
        ]);
        const modeRow = new Adw.ComboRow({
            title: '渲染性能模式',
            subtitle: '插电推荐实时捕获，电池续航优先可切换 Eco',
            model: modeModel,
        });
        modeRow.set_selected(Math.max(0, modeValues.indexOf(settings.get_string('backdrop-mode'))));
        modeRow.connect('notify::selected', () => {
            const val = modeValues[modeRow.get_selected()] ?? 'dynamic';
            settings.set_string('backdrop-mode', val);
        });
        generalGroup.add(modeRow);

        addSwitchRow(
            generalGroup,
            settings,
            'manage-shell-theme',
            '自动接管 MacTahoe Shell 主题',
            '无需额外安装 User Themes 扩展，自动加载深/浅色 MacTahoe 顶栏与弹窗样式'
        );

        // Optical Sliders Group
        const opticsGroup = new Adw.PreferencesGroup({
            title: '光学物理参数 (GLSL Shader)',
            description: '实时调节 Snell 折射、色散、柔焦与菲涅尔边缘高光。',
        });
        mainPage.add(opticsGroup);

        addSliderRow(opticsGroup, settings, 'refraction-strength', '折射强度 (Snell)', '控制边缘背景光线弯曲幅度', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'bezel-width', '透镜斜边宽度 (px)', '液态玻璃边缘曲面折射带宽度', 4.0, 64.0, 1.0, 0);
        addSliderRow(opticsGroup, settings, 'blur-radius', '柔焦磨砂半径 (px)', '背景高斯柔化程度，提高前景文字清晰度', 0.0, 36.0, 1.0, 0);
        addSliderRow(opticsGroup, settings, 'chromatic-dispersion', 'RGB 边缘色散', '玻璃边缘光谱红蓝微分离折射感', 0.0, 1.0, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'fresnel-gloss', '菲涅尔边缘高光', '玻璃轮廓四周的细锐反光描边', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'specular-strength', '定向镜面眩光', '左上角主光源与对角内反射高光', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'edge-glow', '边缘彩光溢散', '底部彩色内容在玻璃边缘形成的柔光折射', 0.0, 1.0, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'tint-opacity', '玻璃着色浓度', '平衡通透度与文字对比度', 0.0, 0.85, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'inner-shadow', '玻璃纵深阴影', '增加玻璃厚重感与层次', 0.0, 1.0, 0.02, 2);

        // Page 2: Surfaces & Geometry
        const surfacePage = new Adw.PreferencesPage({
            title: '应用区域与圆角',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(surfacePage);

        const targetGroup = new Adw.PreferencesGroup({
            title: '启用区域开关',
            description: '按组件单独开启或关闭液态玻璃材质。',
        });
        surfacePage.add(targetGroup);

        addSwitchRow(targetGroup, settings, 'enable-panel', '顶部状态栏 (Top Bar)', '为顶部苹果风格菜单栏启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-dock', '底部悬浮 Dock', '为常驻底部胶囊 Dock 启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-quick-settings', '快捷控制中心 (Quick Settings)', '为右上角控制中心弹窗启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-date-menu', '日历与通知中心', '为顶部时钟下拉卡片启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-osd', '音量/亮度 OSD 浮窗', '为系统提示浮窗启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-overview', '活动概览背景模糊', '进入多任务概览时平滑虚化背景');

        const shapeGroup = new Adw.PreferencesGroup({
            title: '形态与圆角半径',
            description: '微调顶栏悬浮形态与各玻璃卡片圆角。',
        });
        surfacePage.add(shapeGroup);

        addSwitchRow(shapeGroup, settings, 'panel-floating', '顶部状态栏悬浮胶囊样式', '开启后顶部栏四周留白并带圆角；关闭则贴顶铺满');
        addSliderRow(shapeGroup, settings, 'panel-corner-radius', '顶栏圆角半径 (px)', '仅在开启顶栏悬浮胶囊时生效', 0.0, 24.0, 1.0, 0);
        addSliderRow(shapeGroup, settings, 'dock-corner-radius', 'Dock 胶囊圆角 (px)', '底部 Dock 玻璃圆角曲率', 4.0, 40.0, 1.0, 0);
        addSliderRow(shapeGroup, settings, 'popup-corner-radius', '弹窗卡片圆角 (px)', '控制中心、日历、OSD 玻璃圆角', 4.0, 36.0, 1.0, 0);
    }
}
