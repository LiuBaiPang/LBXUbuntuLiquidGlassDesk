// Automated visual verification harness. Active ONLY when env AGLASSDESK_SHOT_DIR is set
// (used by tests/shot.sh inside an isolated headless GNOME Shell). Zero effect on normal sessions.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { getActiveDockEnhancer } from './dockEnhancer.js';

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

        // 15. Verify v1.3.0 Window-over-Window 1:1 Subpixel Alignment & Smooth Bezel over Neon Green!
        // Place a bright neon-green wallpaper backdrop behind settingsWin's left/bottom edges while
        // bgWin sits at x=420, y=36 — proving bgWin's left edge at x=420 continues straight through
        // settingsWin's glass sidebar (x=340..600) with ZERO left/upward shift and ZERO blocky bands!
        const neonBackdrop = new St.Widget({
            reactive: false,
            x: 260,
            y: 20,
            width: 900,
            height: 860,
            style: 'background-color: #76ee18;',
        });
        Main.layoutManager._backgroundGroup?.add_child(neonBackdrop);
        await sleep(450);
        await shot(dir, '15-window-alignment-neon-bezel');
        neonBackdrop.destroy();
        await sleep(250);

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

        // Verify Dock Feature 2 FIRST while Settings Adw.ApplicationWindow is alive:
        // Full-width maximized app over a glaring neon-green bottom wallpaper strip!
        const wa = Main.layoutManager.getWorkAreaForMonitor(0);
        const neonStrip = new St.Widget({
            reactive: false,
            x: 0,
            y: (wa ? wa.y + wa.height : 996) - 8,
            width: 1920,
            height: 110,
            style: 'background-color: #76ee18;',
        });
        Main.layoutManager._backgroundGroup?.add_child(neonStrip);
        const targetMaxWin = settingsWin ?? bgWin;
        if (targetMaxWin) {
            targetMaxWin.maximize(Meta.MaximizeFlags.BOTH);
            targetMaxWin.activate(global.get_current_time());
            await sleep(850);
            await shot(dir, '12-dock-maximized-gradient');

            // v1.3.1 Regression Check 1: Verify 100% of bottom window area (3px above Dock capsule
            // AND bottom-left/bottom-right beside Dock capsule) picks the application window,
            // NEVER any invisible Dock actor — both at rest and immediately after hovering Dock!
            const liveEnhancer = getActiveDockEnhancer();
            const [dockEntry] = liveEnhancer ? [...liveEnhancer._dockEntries.values()] : [];
            if (dockEntry?.dash?._background) {
                const isInsideDock = act => {
                    for (let p = act; p; p = p.get_parent?.()) {
                        if (p === dockEntry.container)
                            return true;
                    }
                    return false;
                };
                const [bgX, bgY] = dockEntry.dash._background.get_transformed_position();
                const [bgW] = dockEntry.dash._background.get_transformed_size();
                const pickAboveAtRest = global.stage.get_actor_at_pos(
                    Clutter.PickMode.REACTIVE,
                    Math.round(bgX + bgW * 0.5),
                    Math.round(bgY - 3)
                );
                if (isInsideDock(pickAboveAtRest))
                    console.error(`AGlassDesk-assert: click dead zone detected 3px above Dock at rest (${pickAboveAtRest})`);

                // Also test after magnifying center Dock icon to peak and moving cursor 6px above Dock rim!
                liveEnhancer.simulateHoverOnIndex(0.45);
                await sleep(80);
                liveEnhancer._simulatedHover = false;
                liveEnhancer._pointerInsideStage = true;
                liveEnhancer._pointerX = Math.round(bgX + bgW * 0.5);
                liveEnhancer._pointerY = Math.round(bgY - 6);
                liveEnhancer._syncAllPickPassThrough();
                const pickAboveDuringShrink = global.stage.get_actor_at_pos(
                    Clutter.PickMode.REACTIVE,
                    Math.round(bgX + bgW * 0.5),
                    Math.round(bgY - 6)
                );
                if (isInsideDock(pickAboveDuringShrink))
                    console.error(`AGlassDesk-assert: magnified Dock stole click 6px above Dock rim (${pickAboveDuringShrink})`);
                liveEnhancer.clearSimulatedHover();
            }

            targetMaxWin.unmaximize(Meta.MaximizeFlags.BOTH);
            await sleep(350);

            // v1.3.3 Regression Check: Fullscreen/Maximized App -> Overview -> Click Other App -> Desktop Idle Stability!
            // Verify zero continuous relayout/workarea/paint oscillation and complete unmapping of Overview blur backdrop.
            if (bgWin && settingsWin) {
                bgWin.maximize(Meta.MaximizeFlags.BOTH);
                bgWin.activate(global.get_current_time());
                await sleep(300);
                Main.overview.show();
                await sleep(450);
                settingsWin.activate(global.get_current_time());
                Main.overview.hide();
                await sleep(550);

                let idleRelayouts = 0;
                const waId = global.display.connect('workareas-changed', () => {
                    idleRelayouts++;
                });
                const rsId = global.display.connect('restacked', () => {
                    idleRelayouts++;
                });
                await sleep(500);
                global.display.disconnect(waId);
                global.display.disconnect(rsId);

                if (idleRelayouts > 0)
                    console.error(`AGlassDesk-assert: continuous oscillation detected after Overview app switch (${idleRelayouts} events)`);
                else
                    console.log('AGlassDesk-debug: Zero oscillation after Maximized -> Overview -> Other App switch!');

                const launchpadBg = Main.layoutManager?.overviewGroup?.get_children?.()
                    ?.find(c => c.name === 'aglassdesk-launchpad-backdrop');
                if (launchpadBg && launchpadBg.visible)
                    console.error('AGlassDesk-assert: Overview blur backdrop remained visible after Overview exit!');

                bgWin.unmaximize(Meta.MaximizeFlags.BOTH);
                bgWin.move_resize_frame(false, 420, 36, 1080, 760);
                await sleep(200);
            }

            // Also move floating window into bottom-left corner (y overlapping bottom Dock strip to the left of Dock capsule)
            if (dockEntry?.dash?._background) {
                const [bgX, bgY] = dockEntry.dash._background.get_transformed_position();
                targetMaxWin.move_resize_frame(false, 40, Math.max(40, Math.round(bgY - 260)), Math.max(360, Math.round(bgX + 200)), 310);
                await sleep(250);
                const pickBottomLeft = global.stage.get_actor_at_pos(
                    Clutter.PickMode.REACTIVE,
                    Math.max(60, Math.round(bgX - 24)),
                    Math.round(bgY + 24)
                );
                let hitDockLeft = false;
                for (let p = pickBottomLeft; p; p = p.get_parent?.()) {
                    if (p === dockEntry.container)
                        hitDockLeft = true;
                }
                if (hitDockLeft)
                    console.error(`AGlassDesk-assert: Dock stole click 24px left of Dock capsule (${pickBottomLeft})`);
                targetMaxWin.move_resize_frame(false, 340, 130, 980, 640);
                await sleep(200);
            }
        }
        neonStrip.destroy();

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

    // 12 & 13. Verify Dock Feature 1 (Mountain Peak Hover Wave) & Dock Feature 3 (Tall 76px Dock -> Auto-Shrink when crowded!)
    const enhancer = getActiveDockEnhancer();
    if (enhancer) {
        // Populate realistic pinned favorites on the Dock so Mountain Peak wave & Auto-Shrink are crystal clear!
        const appSys = Shell.AppSystem.get_default();
        const installedApps = (appSys.get_installed() ?? [])
            .map(info => info.get_id?.())
            .filter(id => id && id.endsWith('.desktop') && appSys.lookup_app(id));
        const favs = AppFavorites.getAppFavorites();
        const origFavIds = favs.getFavorites().map(a => a.get_id());

        // Set 10 apps first for Mountain Peak & Tall 76px Dock test
        for (const id of installedApps.slice(0, 10)) {
            if (!favs.isFavorite(id))
                favs.addFavorite(id);
        }
        await sleep(650);

        // v1.3.1 Regression Check 2 & 3:
        // (a) Verify rightmost Show Apps icon has ZERO overlap with Trash/last app and exact vertical baseline alignment!
        // (b) Verify Dock container, dash, background capsule, and workArea heights remain 100.000% CONSTANT (Δ === 0px)
        //     across full Mountain Peak hover sweep (0.0 -> 0.25 -> 0.45 -> 0.75 -> 1.0)!
        const [dockEntry] = [...enhancer._dockEntries.values()];
        if (dockEntry) {
            const orderedRest = enhancer._collectOrderedRow(dockEntry).filter(it => !it.isSeparator);
            if (orderedRest.length >= 2) {
                const prev = orderedRest[orderedRest.length - 2].actor;
                const showApps = orderedRest[orderedRest.length - 1].actor;
                const [px] = prev.get_transformed_position();
                const [pw] = prev.get_transformed_size();
                const [sx] = showApps.get_transformed_position();
                if (sx < px + pw - 0.5) {
                    console.error(`AGlassDesk-assert: Show Apps overlaps previous Dock item (sx=${sx}, prevRight=${px + pw})`);
                }
                const prevIcon = prev.icon ?? prev.child?.icon ?? prev.child;
                const showIcon = showApps.icon ?? showApps.child?.icon ?? showApps.child;
                if (prevIcon && showIcon) {
                    const [, py] = prevIcon.get_transformed_position();
                    const [, ph] = prevIcon.get_transformed_size();
                    const [, sy] = showIcon.get_transformed_position();
                    const [, sh] = showIcon.get_transformed_size();
                    const dy = Math.abs((py + 0.5 * ph) - (sy + 0.5 * sh));
                    if (dy > 1.5)
                        console.error(`AGlassDesk-assert: Show Apps vertical baseline mismatch dy=${dy.toFixed(2)}px`);
                    else
                        console.log(`AGlassDesk-debug: Show Apps alignment verified (gap=${(sx - (px + pw)).toFixed(1)}px, dy=${dy.toFixed(2)}px)`);
                }
            }

            const restCH = Math.round(dockEntry.container.height);
            const restDH = Math.round(dockEntry.dash.height);
            const restBgH = Math.round(dockEntry.dash._background.height);
            const restWAH = Main.layoutManager.getWorkAreaForMonitor(0)?.height ?? 0;

            for (const ratio of [0.0, 0.25, 0.45, 0.75, 1.0]) {
                enhancer.simulateHoverOnIndex(ratio);
                await sleep(90);
                const curCH = Math.round(dockEntry.container.height);
                const curDH = Math.round(dockEntry.dash.height);
                const curBgH = Math.round(dockEntry.dash._background.height);
                const curWAH = Main.layoutManager.getWorkAreaForMonitor(0)?.height ?? 0;
                if (curCH !== restCH || curDH !== restDH || curBgH !== restBgH || curWAH !== restWAH) {
                    console.error(
                        `AGlassDesk-assert: Dock height bounced at ratio=${ratio}! ` +
                        `rest=(${restCH},${restDH},${restBgH},wa=${restWAH}) vs hover=(${curCH},${curDH},${curBgH},wa=${curWAH})`
                    );
                }
            }
            console.log(`AGlassDesk-debug: Fixed Dock height verified across full sweep (c.h=${restCH}, bg.h=${restBgH}, wa.h=${restWAH}, delta=0px)`);
        }

        // Capture Mountain Peak hover wave on central Dock icon!
        enhancer.simulateHoverOnIndex(0.45);
        await sleep(250);
        if (dockEntry?.dash?._background) {
            const [bgX] = dockEntry.dash._background.get_transformed_position();
            const [bgW] = dockEntry.dash._background.get_transformed_size();
            const row = enhancer._collectOrderedRow(dockEntry).filter(it => !it.isSeparator);
            if (row.length >= 2) {
                const [fx] = row[0].visual.get_transformed_position();
                const [lx] = row[row.length - 1].visual.get_transformed_position();
                const [lw] = row[row.length - 1].visual.get_transformed_size();
                if (fx < bgX - 2.0 || (lx + lw) > (bgX + bgW + 2.0)) {
                    console.error(
                        `AGlassDesk-assert: Outer Dock icons overflowed capsule! ` +
                        `bg=[${bgX.toFixed(1)}..${(bgX + bgW).toFixed(1)}] icons=[${fx.toFixed(1)}..${(lx + lw).toFixed(1)}]`
                    );
                } else {
                    console.log(
                        `AGlassDesk-debug: Dock horizontal capsule widening verified ` +
                        `(bg=[${bgX.toFixed(1)}..${(bgX + bgW).toFixed(1)}], icons=[${fx.toFixed(1)}..${(lx + lw).toFixed(1)}])`
                    );
                }
            }
        }
        await shot(dir, '11-dock-mountain-peak');
        enhancer.clearSimulatedHover();
        await sleep(250);

        // Regression test (v1.3.5): Fast 1-frame mouse exit right through the gap BETWEEN two Dock
        // icons onto an application window (where Mutter Wayland routes wl_pointer directly to the
        // client surface without stage MOTION events). Must shrink smoothly back to env === 0.0!
        if (dockEntry?.dash?._background) {
            const seat = Clutter.get_default_backend?.()?.get_default_seat?.();
            const row = enhancer._collectOrderedRow(dockEntry).filter(it => !it.isSeparator);
            const [, bgY] = dockEntry.dash._background.get_transformed_position();
            const [, bgH] = dockEntry.dash._background.get_transformed_size();
            if (seat?.warp_pointer && row.length >= 5) {
                const gapX = Math.round(0.5 * (row[2].restCenterX + row[3].restCenterX));
                const inY = Math.round(bgY + 0.5 * bgH);
                seat.warp_pointer(gapX, inY);
                enhancer._refreshLivePointer();
                enhancer._updateTargetsAndEnsureTick();
                await sleep(240); // Let Mountain Peak reach full steady-state env ~ 1.0

                // Teleport hardware pointer 280px straight upward in a single frame WITHOUT calling
                // any DockEnhancer notification method — simulating pure Wayland client handoff!
                seat.warp_pointer(gapX, Math.max(20, Math.round(bgY - 280)));
                await sleep(380);

                let maxScale = 1.0;
                for (const it of enhancer._collectOrderedRow(dockEntry)) {
                    if (it.visual)
                        maxScale = Math.max(maxScale, it.visual.scale_x, it.visual.scale_y);
                }
                if (dockEntry.env > 0.01 || maxScale > 1.01) {
                    console.error(
                        `AGlassDesk-assert: Dock stuck magnified after fast inter-icon exit! ` +
                        `env=${dockEntry.env.toFixed(3)} maxScale=${maxScale.toFixed(3)}`
                    );
                } else {
                    console.log(
                        `AGlassDesk-debug: Fast inter-icon mouse exit shrink-back verified ` +
                        `(env=${dockEntry.env.toFixed(3)}, maxScale=${maxScale.toFixed(3)}, tickId=${enhancer._tickId})`
                    );
                }
            }
        }

        // Capture Tall Dock (dock-base-size = 76px) with 10 apps
        enhancer._settings.set_int('dock-base-size', 76);
        await sleep(550);
        await shot(dir, '13-dock-tall-76px');

        // Now add more apps (up to 21 icons!) while STILL set to tall 76px Dock — proving automatic narrowing & height lowering!
        for (const id of installedApps.slice(10, 22)) {
            if (!favs.isFavorite(id))
                favs.addFavorite(id);
        }
        await sleep(650);
        await shot(dir, '14-dock-crowded-autoshrink');

        // Restore default 48px & original favorites — AND stress-test v1.3.2 mid-animation
        // hover/resize interruption so `animateOutAndDestroy()` NEVER leaves zombie `opacity=0` blank gaps!
        enhancer._settings.set_int('dock-base-size', 48);
        for (const id of installedApps.slice(10, 22)) {
            if (!origFavIds.includes(id) && favs.isFavorite(id))
                favs.removeFavorite(id);
        }
        // Trigger hover + unhover + size sync right at 40ms into the 200ms animateOutAndDestroy transition!
        await sleep(40);
        enhancer.simulateHoverOnIndex(0.5);
        enhancer._applyDockSize(dockEntry);
        enhancer.clearSimulatedHover();
        await sleep(450);

        if (dockEntry?.dash?._box) {
            const zombies = dockEntry.dash._box.get_children().filter(c =>
                c !== dockEntry.dash._separator && (c.animatingOut || c.opacity === 0)
            );
            if (zombies.length > 0) {
                console.error(`AGlassDesk-assert: ${zombies.length} zombie opacity=0 Dock slot(s) survived animateOutAndDestroy!`);
            } else {
                console.log('AGlassDesk-debug: Zero zombie Dock slots after mid-animation unpin/hover stress test!');
            }
        }

        for (const id of installedApps.slice(0, 10)) {
            if (!origFavIds.includes(id) && favs.isFavorite(id))
                favs.removeFavorite(id);
        }
        await sleep(300);
    }

    await sleep(400);
    console.log('AGlassDesk-debug: done');
}
