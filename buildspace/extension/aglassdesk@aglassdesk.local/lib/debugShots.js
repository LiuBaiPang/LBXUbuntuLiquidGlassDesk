// Automated visual verification harness. Active ONLY when env AGLASSDESK_SHOT_DIR is set
// (used by tests/shot.sh inside an isolated headless GNOME Shell). Zero effect on normal sessions.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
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

export async function runDebugShots() {
    const dir = GLib.getenv('AGLASSDESK_SHOT_DIR');
    if (!dir)
        return;

    await sleep(4500);
    await shot(dir, '01-desktop');

    // Control Center (Quick Settings)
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
    await sleep(1600);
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
    await sleep(1800);
    await shot(dir, '06-appgrid');

    Main.overview.hide();
    await sleep(800);
    console.log('AGlassDesk-debug: done');
}
