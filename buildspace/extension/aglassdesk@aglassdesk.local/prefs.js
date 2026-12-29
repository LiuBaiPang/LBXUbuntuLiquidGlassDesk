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
        window.set_default_size(660, 760);
        window.set_title('AGlassDesk 2.0 · macOS 27 液态玻璃设置');

        // Page 1: macOS 27 Master Controls & Optical Shader
        const mainPage = new Adw.PreferencesPage({
            title: 'macOS 27 液态玻璃',
            icon_name: 'applications-graphics-symbolic',
        });
        window.add(mainPage);

        const generalGroup = new Adw.PreferencesGroup({
            title: 'macOS 27 外观总控 (Golden Gate × LBX Liquid Glass)',
            description: '所有滑块与开关实时生效，无需重新登录。',
        });
        mainPage.add(generalGroup);

        addSwitchRow(
            generalGroup,
            settings,
            'enabled',
            '启用液态玻璃引擎',
            '一键开启或暂时关闭全部 GLSL 光学透镜着色器与覆层样式'
        );

        // macOS 27 signature Clear <-> Frosted master slider
        addSliderRow(
            generalGroup,
            settings,
            'glass-clarity',
            '玻璃通透度 / 磨砂感 (macOS 27)',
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
            '指针跟随局部反光 (LBX 触点高光)',
            '鼠标掠过 Dock、控制中心、菜单与小组件时产生随动径向镜面高光'
        );

        // Preset selector
        const presetKeys = Object.keys(PRESETS);
        const presetLabels = presetKeys.map(k => PRESETS[k].label);
        const presetModel = Gtk.StringList.new(presetLabels);
        const presetRow = new Adw.ComboRow({
            title: '光学材质预设',
            subtitle: '一键套用 macOS 27 / LBX 校准过的参数组合',
            model: presetModel,
        });
        const currentPreset = settings.get_string('preset');
        presetRow.set_selected(Math.max(0, presetKeys.indexOf(currentPreset)));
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
        generalGroup.add(presetRow);

        // Appearance mode
        const appearanceValues = ['auto', 'dark', 'light'];
        const appearanceRow = new Adw.ComboRow({
            title: '玻璃明暗主题',
            subtitle: '自动跟随系统明暗，或固定深色暗夜水晶 / 浅色冰透石英',
            model: Gtk.StringList.new([
                '跟随系统明暗 (Auto)',
                '深色暗夜水晶 (Dark)',
                '浅色冰透石英 (Light)',
            ]),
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

        // 3-Tier Rendering Quality (Ultra / Standard / Lite)
        const modeValues = ['dynamic', 'eco', 'lite'];
        const modeRow = new Adw.ComboRow({
            title: '渲染质量档位 (Ultra / Standard / Lite)',
            subtitle: '系统开启“高对比度”时也会自动无损切换为 Lite 档位',
            model: Gtk.StringList.new([
                'Ultra · 全光学透镜折射 + 色散 + 随动高光',
                'Standard · 省电轻量化玻璃 (适合电池续航)',
                'Lite · 高对比实色磨砂降级档',
            ]),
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
            '无需额外安装 User Themes 扩展，自动加载深/浅色顶栏与控制中心样式'
        );

        // Fine-Grained Optical Sliders Group
        const opticsGroup = new Adw.PreferencesGroup({
            title: '高级光学透镜参数 (GLSL Shader)',
            description: '微调圆弧折射边宽、Vogel 黄金角柔焦、光谱色散与镜面高光。',
        });
        mainPage.add(opticsGroup);

        addSliderRow(opticsGroup, settings, 'refraction-strength', '透镜折射强度', '边缘圆弧曲率对背景图案的光线弯曲量', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'bezel-width', '折射斜边宽度 (px)', '控件外圈弧面透镜折射带宽度（中心保持平坦不扭曲文字）', 4.0, 64.0, 1.0, 0);
        addSliderRow(opticsGroup, settings, 'blur-radius', '柔焦磨砂半径 (px)', '12 点黄金角螺旋采样柔化半径', 0.0, 36.0, 1.0, 0);
        addSliderRow(opticsGroup, settings, 'chromatic-dispersion', 'RGB 光谱微色散', '弯曲边角处的红蓝三通道微分离度', 0.0, 1.0, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'fresnel-gloss', '127° 玻璃光泽与内亮边', '玻璃本体斜向光泽与 1px 镜面内描边强度', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'specular-strength', '定向角部高光', '左上主光源与对角高光辉度', 0.0, 1.5, 0.05, 2);
        addSliderRow(opticsGroup, settings, 'edge-glow', '边缘彩光溢散', '提取下方鲜艳色彩点亮玻璃斜边', 0.0, 1.0, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'tint-opacity', '基础着色浓度', '深色蓝宝石灰 / 浅色石英白底色浓度', 0.0, 0.85, 0.02, 2);
        addSliderRow(opticsGroup, settings, 'inner-shadow', '背光边内阴影', '对角内侧微暗边与立体厚度感', 0.0, 1.0, 0.02, 2);

        // Page 2: Surfaces, Widgets & Geometry
        const surfacePage = new Adw.PreferencesPage({
            title: '组件覆盖与桌面小组件',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(surfacePage);

        const targetGroup = new Adw.PreferencesGroup({
            title: '全桌面液态玻璃覆盖范围',
            description: '支持按区域独立开关光学玻璃材质。',
        });
        surfacePage.add(targetGroup);

        addSwitchRow(targetGroup, settings, 'enable-desktop-widgets', 'macOS 27 桌面液态玻璃小组件', '在壁纸左侧显示实时折射的时钟日期与系统性能玻璃卡片');
        addSwitchRow(targetGroup, settings, 'enable-panel', '顶部苹果菜单栏', '为顶部状态栏启用通透柔焦玻璃');
        addSwitchRow(targetGroup, settings, 'enable-dock', '底部悬浮胶囊 Dock', '为底部常驻 Dock 启用高折射液态玻璃胶囊');
        addSwitchRow(targetGroup, settings, 'enable-quick-settings', '快捷控制中心 (Control Center)', '为右上角控制中心与苹果蓝滑块面板启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-date-menu', '日历与通知中心', '为顶部时钟下拉卡片启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-menus', '全局下拉菜单 / 右键菜单 / 模态对话框 / 应用文件夹', '为顶栏菜单、Dock 右键菜单、关机弹窗与文件夹弹窗启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-osd', '音量亮度 OSD / 通知横幅 / Alt+Tab 切换器', '为所有系统浮层提示启用液态玻璃');
        addSwitchRow(targetGroup, settings, 'enable-overview', 'Launchpad 应用网格与概览背景模糊', '打开活动概览与应用网格时呈现苹果 Launchpad 全屏彩透模糊');

        const shapeGroup = new Adw.PreferencesGroup({
            title: '形态与圆角曲率',
            description: '统一遵循 macOS 27 圆角规范。',
        });
        surfacePage.add(shapeGroup);

        addSwitchRow(shapeGroup, settings, 'panel-floating', '顶部菜单栏悬浮胶囊形态', '开启后顶部栏四周留白并呈圆角胶囊；关闭则经典贴顶铺满');
        addSliderRow(shapeGroup, settings, 'panel-corner-radius', '顶栏圆角半径 (px)', '仅在开启顶栏悬浮胶囊时生效', 0.0, 24.0, 1.0, 0);
        addSliderRow(shapeGroup, settings, 'dock-corner-radius', 'Dock 胶囊圆角 (px)', '底部 Dock 玻璃圆角曲率', 4.0, 40.0, 1.0, 0);
        addSliderRow(shapeGroup, settings, 'popup-corner-radius', '控制中心与弹窗圆角 (px)', '控制中心、日历、模态框圆角半径', 4.0, 38.0, 1.0, 0);
    }
}
