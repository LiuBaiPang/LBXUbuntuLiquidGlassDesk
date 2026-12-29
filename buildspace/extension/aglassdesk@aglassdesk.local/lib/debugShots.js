// Automated visual verification harness. Active ONLY when env AGLASSDESK_SHOT_DIR is set
// (used by tests/shot.sh inside an isolated headless GNOME Shell). Zero effect on normal sessions.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

Gio._promisify(Shell.Screenshot.prototype, 'screenshot');

const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    r();
    return GLib.SOURCE_REMOVE;
}));

async function shot(dir, name) {
    const file = Gio.File.new_for_path(GLib.build_filenamev([dir, `${name}.png`]));
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
    try {
        await new Shell.Screenshot().screenshot(false, stream);
    } catch (e) {
        console.error(`AGlassDesk-debug: screenshot ${name} failed: ${e}`);
    }
    stream.close(null);
    console.log(`AGlassDesk-debug: saved ${name}`);
}

function spawnWaylandHelper(scriptPath) {
    if (!scriptPath || !GLib.file_test(scriptPath, GLib.FileTest.EXISTS))
        return null;
    try {
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.NONE,
        });
        launcher.setenv('WAYLAND_DISPLAY', 'wayland-0', true);
        launcher.setenv('GDK_BACKEND', 'wayland', true);
        return launcher.spawnv(['gjs', '-m', scriptPath]);
    } catch (e) {
        console.error(`AGlassDesk-debug: spawnWaylandHelper failed: ${e}`);
        return null;
    }
}

export async function runDebugShots() {
    const dir = GLib.getenv('AGLASSDESK_SHOT_DIR');
    if (!dir)
        return;

    const onlyGenie = GLib.getenv('AG_ONLY_GENIE') === '1';
    if (!onlyGenie) {
        await sleep(4200);
        await shot(dir, '01-desktop');

        // Control Center (Quick Settings — includes new macOS 27 Glass Clarity QuickSlider!)
        const qs = Main.panel.statusArea.quickSettings;
        qs.menu.open(false);
        await sleep(1100);
        await shot(dir, '02-quicksettings');
        qs.menu.close(false);
        await sleep(500);

        // Calendar & Notifications (DateMenu)
        const dm = Main.panel.statusArea.dateMenu;
        dm.menu.open(false);
        await sleep(1100);
        await shot(dir, '03-datemenu');
        dm.menu.close(false);
        await sleep(500);

        // Generic Popup Menu (verifies universal popup-menu Liquid Glass coverage)
        const testMenu = new PopupMenu.PopupMenu(Main.panel, 0.5, Main.panel.mapped ? 0 : 0);
        testMenu.addMenuItem(new PopupMenu.PopupMenuItem('新建文件夹 (New Folder)'));
        testMenu.addMenuItem(new PopupMenu.PopupMenuItem('显示简介 (Get Info)'));
        testMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const activeItem = new PopupMenu.PopupMenuItem('更换壁纸与液态玻璃设置...');
        activeItem.active = true;
        testMenu.addMenuItem(activeItem);
        testMenu.addMenuItem(new PopupMenu.PopupMenuItem('整理桌面图标 (Clean Up)'));
        Main.uiGroup.add_child(testMenu.actor);
        testMenu.open(false);
        await sleep(900);
        await shot(dir, '04-popupmenu');
        testMenu.close(false);
        testMenu.destroy();
        await sleep(400);

        // Mission Control Overview
        Main.overview.show();
        await sleep(1500);
        await shot(dir, '05-overview');

        // macOS Launchpad App Grid
        try {
            if (Main.overview?.dash?.showAppsButton)
                Main.overview.dash.showAppsButton.checked = true;
            else
                Main.overview.showApps();
        } catch {
            // Fallback
        }
        await sleep(1700);
        await shot(dir, '06-appgrid');

        Main.overview.hide();
        await sleep(900);
    } else {
        await sleep(1500);
    }

    // 7 & 8. Spawn live GTK4 test windows (high-contrast white-on-black IDE text backdrop
    //        + translucent Settings split-sidebar window) to verify:
    //        - 07-notification: Horizontal Chinese Notification Banner + 289-tap Gaussian blur over crisp white text
    //        - 08-window-glass: Settings left sidebar Liquid Glass refraction + docked `✨ 液态玻璃 · 透明度与光效` button
    //        - 09-genie-mid:    macOS Genie / Magic Lamp window minimize & close animations (0 errors)
    const helperScript = GLib.getenv('AGLASSDESK_TEST_WINDOWS_MJS');
    const helperProc = spawnWaylandHelper(helperScript);
    if (helperProc) {
        await sleep(2200);

        // Position background text window & foreground Settings window deterministically
        let bgWin = null;
        let settingsWin = null;
        for (const wa of global.get_window_actors()) {
            const mw = wa.meta_window;
            const title = mw?.get_title?.() ?? '';
            if (title.includes('IDE-Backdrop'))
                bgWin = mw;
            else if (title.includes('设置') || title.includes('Settings-Glass'))
                settingsWin = mw;
        }

        if (bgWin) {
            bgWin.move_resize_frame(false, 420, 36, 1080, 760);
        }
        if (settingsWin) {
            settingsWin.move_resize_frame(false, 340, 130, 980, 640);
            settingsWin.activate(global.get_current_time());
        }
        await sleep(900);

        // Capture 08-window-glass FIRST while Settings is cleanly focused!
        await shot(dir, '08-window-glass');

        // 10. Simulate live Chinese Input Method (IBus) candidate popup right over high-contrast IDE text!
        const imeBp = new BoxPointer.BoxPointer(St.Side.TOP);
        imeBp.style_class = 'candidate-popup-boxpointer';
        const imeContent = new St.BoxLayout({
            style_class: 'candidate-popup-content',
            vertical: true,
        });
        const preedit = new St.Label({
            style_class: 'candidate-popup-text',
            text: 'xian z |',
        });
        imeContent.add_child(preedit);
        const candRow = new St.BoxLayout({ vertical: false });
        const cands = [
            ['1', '现在', true],
            ['2', '县在', false],
            ['3', '显在', false],
            ['4', '限在', false],
            ['5', '献在', false],
        ];
        for (const [idxTxt, wordTxt, sel] of cands) {
            const cBox = new St.BoxLayout({ style_class: 'candidate-box' });
            if (sel)
                cBox.add_style_pseudo_class('selected');
            cBox.add_child(new St.Label({ style_class: 'candidate-index', text: idxTxt }));
            cBox.add_child(new St.Label({ style_class: 'candidate-label', text: wordTxt }));
            candRow.add_child(cBox);
        }
        imeContent.add_child(candRow);
        imeBp.bin.set_child(imeContent);
        Main.uiGroup.add_child(imeBp);
        imeBp.set_position(560, 72);
        imeBp.show();
        await sleep(500);
        await shot(dir, '10-ime-candidate');
        imeBp.destroy();
        await sleep(200);

        // Trigger live Notification Banner right over the white-on-black text backdrop
        Main.notify(
            '“设置”已准备就绪',
            '液态玻璃光学折射、289 点双通道高斯柔焦与 macOS 神奇灯窗口动画已全部激活。'
        );
        await sleep(950);
        await shot(dir, '07-notification');
        await sleep(600);

        // Exercise macOS Genie minimize -> unminimize -> Genie close animations live!
        // Note: headless virtual-monitor inhibits St animations by default; uninhibit in test harness
        // so we can visually capture the live 20x20 Genie S-curve funnel deformation mid-flight!
        try {
            const stSettings = St.Settings.get();
            for (let k = 0; k < 4 && !stSettings.enable_animations; k++)
                stSettings.uninhibit_animations?.();
        } catch {
            // Ignore
        }

        if (settingsWin) {
            settingsWin.minimize();
            await sleep(115);
            await shot(dir, '09-genie-minimize');
            await sleep(450);
            settingsWin.unminimize();
            await sleep(600);
            settingsWin.delete(global.get_current_time());
            await sleep(550);
        }

        try {
            helperProc.force_exit();
        } catch {
            // Ignore
        }
        await sleep(550);
    } else {
        // Fallback notification shot even without helper script
        Main.notify(
            '“设置”已准备就绪',
            '液态玻璃光学折射与双通道高斯柔焦已激活。'
        );
        await sleep(950);
        await shot(dir, '07-notification');
    }

    await sleep(400);
    console.log('AGlassDesk-debug: done');
}
