import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { getGenieSnippet, PipelineUniforms } from './shaderUtils.js';

function clamp01(x) {
    return x < 0.0 ? 0.0 : (x > 1.0 ? 1.0 : x);
}

/**
 * Native Clutter-14 / Cogl-14 per-pixel GLSL macOS Genie (Magic Lamp) Effect.
 * Uses vfunc_paint_node (Clutter.LayerNode -> Cogl.Offscreen -> Clutter.PipelineNode)
 * because legacy Clutter.DeformEffect paint_target() is inactive on Meta.WindowActor in GNOME 46.
 */
const GenieShaderEffect = GObject.registerClass({
    GTypeName: 'AGlassDeskGenieShaderEffect',
    Properties: {
        'progress': GObject.ParamSpec.double(
            'progress',
            'progress',
            'Genie suction progress (0.0 = full window, 1.0 = inside Dock icon)',
            GObject.ParamFlags.READWRITE,
            0.0,
            1.0,
            0.0
        ),
    },
}, class GenieShaderEffect extends Clutter.Effect {
    _init(extensionDir, targetLocalRect, isDark = true) {
        super._init();
        this._extensionDir = extensionDir;
        this._target = targetLocalRect; // { left, right, y } in actor-local logical coordinates
        this._isDark = isDark;
        this._progress = 0.0;

        this._identity = new Graphene.Matrix();
        this._identity.init_identity();
        this._paintColor = new Cogl.Color();
        this._paintColor.init_from_4f(1.0, 1.0, 1.0, 1.0);

        this._gpu = null;
        this._errorLogged = false;
    }

    get progress() {
        return this._progress;
    }

    set progress(p) {
        const clamped = clamp01(p);
        if (Math.abs(this._progress - clamped) < 0.0005)
            return;
        this._progress = clamped;
        this.queue_repaint();
        global.stage?.queue_redraw();
        this.notify('progress');
    }

    vfunc_modify_paint_volume(_volume) {
        // Returning false tells Clutter not to clip this actor to its un-deformed bounding box
        // while the Genie funnel extends down to the bottom Dock icon.
        return false;
    }

    _ensureGpu(context, texW, texH) {
        if (this._gpu &&
            this._gpu.context === context &&
            texW <= this._gpu.width &&
            texH <= this._gpu.height) {
            return this._gpu;
        }

        const allocW = Math.min(8192, Math.max(texW, Math.ceil(texW * 1.1)));
        const allocH = Math.min(8192, Math.max(texH, Math.ceil(texH * 1.1)));

        const texture = Cogl.Texture2D.new_with_size(context, allocW, allocH);
        texture.set_components(Cogl.TextureComponents.RGBA);
        texture.allocate();

        const framebuffer = Cogl.Offscreen.new_with_texture(texture);
        framebuffer.allocate();
        framebuffer.clear4f(Cogl.BufferBit.COLOR, 0, 0, 0, 0);
        framebuffer.set_modelview_matrix(this._identity);

        const noopPipeline = Cogl.Pipeline.new(context);
        const geniePipeline = Cogl.Pipeline.new(context);
        geniePipeline.set_layer_texture(0, texture);
        geniePipeline.set_layer_filters(0, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
        geniePipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
        geniePipeline.add_snippet(getGenieSnippet(this._extensionDir));

        this._gpu = {
            context,
            texture,
            framebuffer,
            width: allocW,
            height: allocH,
            noopPipeline,
            geniePipeline,
            uniforms: new PipelineUniforms(geniePipeline),
        };
        return this._gpu;
    }

    vfunc_paint_node(node, paintContext) {
        const actor = this.get_actor();
        if (!actor || actor.is_in_clone_paint())
            return;

        const aw = actor.width;
        const ah = actor.height;
        const fb = paintContext.get_framebuffer();
        if (aw <= 2 || ah <= 2 || !fb) {
            node.add_child(new Clutter.ActorNode(actor, -1));
            return;
        }

        try {
            const scale = Math.max(1.0, actor.get_resource_scale?.() ?? 1.0);
            const usedW = Math.max(4, Math.ceil(aw * scale));
            const usedH = Math.max(4, Math.ceil(ah * scale));
            const gpu = this._ensureGpu(fb.get_context(), usedW, usedH);

            // 1. Capture live Meta.WindowActor surface into offscreen texture
            gpu.framebuffer.set_viewport(0, 0, usedW, usedH);
            gpu.framebuffer.orthographic(0, 0, aw, ah, -1, 1);

            const capLayer = Clutter.LayerNode.new_to_framebuffer(
                gpu.framebuffer,
                gpu.noopPipeline
            );
            capLayer.set_name('AGlassDesk Genie capture');
            capLayer.add_child(new Clutter.ActorNode(actor, -1));
            node.add_child(capLayer);

            // 2. Compute union quad covering both window [0..aw, 0..ah] and Dock icon target
            const pad = 4.0;
            const qX1 = Math.min(0.0, this._target.left) - pad;
            const qY1 = Math.min(0.0, this._target.y) - pad;
            const qX2 = Math.max(aw, this._target.right) + pad;
            const qY2 = Math.max(ah, this._target.y) + pad;
            const qW = Math.max(2.0, qX2 - qX1);
            const qH = Math.max(2.0, qY2 - qY1);

            const p = this._progress;
            const alpha = p > 0.84 ? (1.0 - clamp01((p - 0.84) / 0.16)) : 1.0;

            const u = gpu.uniforms;
            u.setFloat('u_quad_x', qX1);
            u.setFloat('u_quad_y', qY1);
            u.setFloat('u_quad_w', qW);
            u.setFloat('u_quad_h', qH);

            const metaWin = actor.meta_window;
            const frame = metaWin?.get_frame_rect?.();
            const buffer = metaWin?.get_buffer_rect?.();
            const fx1 = (frame && buffer) ? (frame.x - buffer.x) : 0.0;
            const fy1 = (frame && buffer) ? (frame.y - buffer.y) : 0.0;
            const fx2 = (frame && buffer) ? (fx1 + frame.width) : aw;
            const fy2 = (frame && buffer) ? (fy1 + frame.height) : ah;

            u.setFloat('u_win_w', aw);
            u.setFloat('u_win_h', ah);
            u.setFloat('u_uv_max_x', usedW / gpu.width);
            u.setFloat('u_uv_max_y', usedH / gpu.height);

            u.setFloat('u_frame_x1', fx1);
            u.setFloat('u_frame_y1', fy1);
            u.setFloat('u_frame_x2', fx2);
            u.setFloat('u_frame_y2', fy2);
            u.setFloat('u_is_dark', this._isDark ? 1.0 : 0.0);

            u.setFloat('u_target_left', this._target.left);
            u.setFloat('u_target_right', this._target.right);
            u.setFloat('u_target_y', this._target.y);
            u.setFloat('u_progress', p);
            u.setFloat('u_alpha', alpha);

            this._paintColor.init_from_4f(1.0, 1.0, 1.0, 1.0);
            gpu.geniePipeline.set_color(this._paintColor);

            const pipeNode = Clutter.PipelineNode.new(gpu.geniePipeline);
            pipeNode.set_name('AGlassDesk Genie funnel');
            pipeNode.add_texture_rectangle(
                new Clutter.ActorBox({ x1: qX1, y1: qY1, x2: qX2, y2: qY2 }),
                0, 0, 1, 1
            );
            node.add_child(pipeNode);
        } catch (err) {
            if (!this._errorLogged) {
                this._errorLogged = true;
                console.error(`AGlassDesk: GenieShaderEffect error: ${err}`);
            }
            node.add_child(new Clutter.ActorNode(actor, -1));
        }
    }

    vfunc_set_actor(actor) {
        if (!actor)
            this._gpu = null;
        super.vfunc_set_actor(actor);
    }
});

/**
 * Replaces GNOME 46's abrupt 100ms window fade with authentic macOS window animations:
 *  - Window Open (`map`): Silky macOS spring pop-in (EASE_OUT_BACK)
 *  - Window Close (`destroy`): Selectable between macOS Genie S-curve suction into Dock
 *                              (`macos-genie`) or macOS Aqua smooth elastic dissolve (`macos-spring`)
 *  - Window Minimize & Unminimize: Real per-pixel GLSL macOS Genie funnel into/out of Dock icon
 */
export class WindowAnimationsManager {
    constructor(extensionDir, settings, isDarkFn = () => true, onWindowAnimatingFn = null) {
        this._extensionDir = extensionDir;
        this._settings = settings;
        this._isDarkFn = isDarkFn;
        this._onWindowAnimatingFn = onWindowAnimatingFn;

        this._enabled = false;
        this._wmSignals = [];
        this._closingId = 0;

        this._mapping = new Set();
        this._destroying = new Set();
        this._minimizing = new Set();
        this._unminimizing = new Set();
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        const shellwm = global.window_manager;
        if (!shellwm)
            return;

        this._wmSignals.push(
            shellwm.connect('map', (wm, actor) => {
                this._onMap(wm, actor).catch(e => console.error(`AGlassDesk map anim error: ${e}`));
            }),
            shellwm.connect('destroy', (wm, actor) => this._onDestroy(wm, actor)),
            shellwm.connect('minimize', (wm, actor) => this._onMinimize(wm, actor)),
            shellwm.connect('unminimize', (wm, actor) => this._onUnminimize(wm, actor)),
            shellwm.connect('kill-window-effects', (wm, actor) => this._killActorEffects(wm, actor))
        );

        if (global.display)
            this._closingId = global.display.connect('closing', () => this.disable());
    }

    _isActive() {
        return this._enabled && this._settings.get_boolean('enable-window-animations');
    }

    _durationMs() {
        return Math.max(120, Math.min(600, this._settings.get_int('animation-duration')));
    }

    _resolveDockTargetLocal(actor, baseX, baseY) {
        const metaWin = actor.meta_window;
        let iconX, iconY, iconW, iconH;
        const [ok, geom] = metaWin?.get_icon_geometry?.() ?? [false, null];

        if (ok && geom && geom.width > 4 && geom.height > 4) {
            iconX = geom.x;
            iconY = geom.y;
            iconW = geom.width;
            iconH = geom.height;
        } else {
            const monIdx = metaWin?.get_monitor?.() ?? Main.layoutManager.primaryIndex ?? 0;
            const mon = Main.layoutManager.monitors?.[monIdx] ?? Main.layoutManager.primaryMonitor ?? {
                x: 0,
                y: 0,
                width: global.stage.width,
                height: global.stage.height,
            };
            iconW = 46;
            iconH = 46;
            iconX = mon.x + Math.round((mon.width - iconW) * 0.5);
            iconY = mon.y + mon.height - 56;
        }

        return {
            left: iconX - baseX,
            right: (iconX + iconW) - baseX,
            y: (iconY + iconH * 0.55) - baseY,
        };
    }

    _stopGenieEffect(actor) {
        try {
            actor.remove_transition?.('@effects.aglassdesk-genie.progress');
            const eff = actor.get_effect?.('aglassdesk-genie');
            if (eff)
                actor.remove_effect(eff);
        } catch {
            // Already disposed
        }
    }

    _runGenieTransition(actor, targetLocal, duration, forward, onDone) {
        this._stopGenieEffect(actor);

        const genie = new GenieShaderEffect(this._extensionDir, targetLocal, this._isDarkFn());
        genie.progress = forward ? 0.0 : 1.0;
        actor.add_effect_with_name('aglassdesk-genie', genie);
        actor.opacity = 255;

        let finished = false;
        const finishOnce = () => {
            if (finished)
                return;
            finished = true;
            onDone();
        };

        actor.ease_property('@effects.aglassdesk-genie.progress', forward ? 1.0 : 0.0, {
            duration,
            mode: forward
                ? Clutter.AnimationMode.EASE_IN_OUT_CUBIC
                : Clutter.AnimationMode.EASE_OUT_CUBIC,
            onStopped: finishOnce,
        });
    }

    async _onMap(shellwm, actor) {
        if (!this._isActive() || !Main.wm?._mapping?.has(actor))
            return;

        if (typeof Main.wm._waitForOverviewToHide === 'function')
            await Main.wm._waitForOverviewToHide();
        await Promise.resolve();

        if (!this._isActive() || !Main.wm?._mapping?.has(actor))
            return;

        Main.wm._mapping.delete(actor);
        actor.remove_all_transitions();

        this._mapping.add(actor);
        this._onWindowAnimatingFn?.(actor, true);

        const isDialog = actor.meta_window?.get_window_type?.() !== Meta.WindowType.NORMAL;
        const dur = Math.round(this._durationMs() * (isDialog ? 0.78 : 0.88));

        actor.set_pivot_point(0.5, isDialog ? 0.25 : 0.52);
        actor.set_scale(0.86, 0.86);
        actor.translation_x = 0;
        actor.translation_y = isDialog ? -12 : 14;
        actor.opacity = 0;
        actor.show();

        actor.ease({
            opacity: 255,
            scale_x: 1.0,
            scale_y: 1.0,
            translation_y: 0,
            duration: dur,
            mode: Clutter.AnimationMode.EASE_OUT_BACK,
            onStopped: () => this._finishMap(shellwm, actor),
        });
    }

    _finishMap(shellwm, actor) {
        if (!this._mapping.delete(actor))
            return;
        this._stopGenieEffect(actor);
        try {
            actor.remove_all_transitions();
            actor.opacity = 255;
            actor.set_pivot_point(0, 0);
            actor.set_scale(1.0, 1.0);
            actor.translation_x = 0;
            actor.translation_y = 0;
        } catch {
            // Actor disposed
        }
        this._onWindowAnimatingFn?.(actor, false);
        shellwm.completed_map(actor);
    }

    _onDestroy(shellwm, actor) {
        if (!this._isActive() || !Main.wm?._destroying?.has(actor))
            return;

        Main.wm._destroying.delete(actor);
        actor.remove_all_transitions();

        this._destroying.add(actor);
        this._onWindowAnimatingFn?.(actor, true);

        const metaWin = actor.meta_window;
        const isNormal = metaWin?.get_window_type?.() === Meta.WindowType.NORMAL;
        const isMonitorSized = metaWin?.is_monitor_sized?.() ?? false;
        const style = this._settings.get_string('close-animation-style');
        const dur = this._durationMs();

        if (style === 'macos-genie' && isNormal && !isMonitorSized) {
            actor.set_pivot_point(0, 0);
            actor.set_scale(1.0, 1.0);
            const targetLocal = this._resolveDockTargetLocal(actor, actor.x, actor.y);
            console.log(`AGlassDesk: Genie close started (${dur}ms)`);
            this._runGenieTransition(actor, targetLocal, dur, true, () => {
                this._finishDestroy(shellwm, actor);
            });
            return;
        }

        actor.set_pivot_point(0.5, 0.54);
        actor.ease({
            opacity: 0,
            scale_x: 0.80,
            scale_y: 0.78,
            translation_y: 18,
            duration: Math.round(dur * 0.90),
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onStopped: () => this._finishDestroy(shellwm, actor),
        });
    }

    _finishDestroy(shellwm, actor) {
        if (!this._destroying.delete(actor))
            return;
        this._stopGenieEffect(actor);
        try {
            actor.remove_all_transitions();
            const parent = actor.get_meta_window?.()?.get_transient_for?.();
            parent?.disconnectObject?.(actor);
        } catch {
            // Ignore
        }
        this._onWindowAnimatingFn?.(actor, false);
        shellwm.completed_destroy(actor);
    }

    _onMinimize(shellwm, actor) {
        if (!this._isActive() ||
            !this._settings.get_boolean('enable-magic-lamp') ||
            !Main.wm?._minimizing?.has(actor)) {
            return;
        }

        if (actor.meta_window?.is_monitor_sized?.())
            return;

        Main.wm._minimizing.delete(actor);
        actor.remove_all_transitions();

        this._minimizing.add(actor);
        this._onWindowAnimatingFn?.(actor, true);

        actor.set_pivot_point(0, 0);
        actor.set_scale(1.0, 1.0);
        const targetLocal = this._resolveDockTargetLocal(actor, actor.x, actor.y);
        const dur = Math.min(620, Math.round(this._durationMs() * 1.12));
        console.log(`AGlassDesk: Genie minimize started (${dur}ms -> dock [${Math.round(targetLocal.left)}..${Math.round(targetLocal.right)}, ${Math.round(targetLocal.y)}])`);

        this._runGenieTransition(actor, targetLocal, dur, true, () => {
            this._finishMinimize(shellwm, actor);
        });
    }

    _finishMinimize(shellwm, actor) {
        if (!this._minimizing.delete(actor))
            return;
        this._stopGenieEffect(actor);
        try {
            actor.remove_all_transitions();
            actor.set_scale(1.0, 1.0);
            actor.set_opacity(255);
            actor.set_pivot_point(0, 0);
        } catch {
            // Ignore
        }
        this._onWindowAnimatingFn?.(actor, false);
        shellwm.completed_minimize(actor);
    }

    _onUnminimize(shellwm, actor) {
        if (!this._isActive() ||
            !this._settings.get_boolean('enable-magic-lamp') ||
            !Main.wm?._unminimizing?.has(actor)) {
            return;
        }

        if (actor.meta_window?.is_monitor_sized?.())
            return;

        Main.wm._unminimizing.delete(actor);
        actor.remove_all_transitions();

        this._unminimizing.add(actor);
        this._onWindowAnimatingFn?.(actor, true);

        const rect = actor.meta_window.get_buffer_rect();
        actor.set_position(rect.x, rect.y);
        actor.set_scale(1.0, 1.0);
        actor.set_pivot_point(0, 0);
        actor.show();

        const targetLocal = this._resolveDockTargetLocal(actor, rect.x, rect.y);
        const dur = Math.min(620, Math.round(this._durationMs() * 1.12));

        this._runGenieTransition(actor, targetLocal, dur, false, () => {
            this._finishUnminimize(shellwm, actor);
        });
    }

    _finishUnminimize(shellwm, actor) {
        if (!this._unminimizing.delete(actor))
            return;
        this._stopGenieEffect(actor);
        try {
            actor.remove_all_transitions();
            actor.set_scale(1.0, 1.0);
            actor.set_opacity(255);
            actor.set_pivot_point(0, 0);
        } catch {
            // Ignore
        }
        this._onWindowAnimatingFn?.(actor, false);
        shellwm.completed_unminimize(actor);
    }

    _killActorEffects(shellwm, actor) {
        this._finishMap(shellwm, actor);
        this._finishDestroy(shellwm, actor);
        this._finishMinimize(shellwm, actor);
        this._finishUnminimize(shellwm, actor);
    }

    disable() {
        this._enabled = false;

        if (this._closingId && global.display) {
            try {
                global.display.disconnect(this._closingId);
            } catch {
                // Ignore
            }
            this._closingId = 0;
        }

        const shellwm = global.window_manager;
        if (shellwm) {
            for (const id of this._wmSignals) {
                try {
                    shellwm.disconnect(id);
                } catch {
                    // Ignore
                }
            }
            this._wmSignals = [];

            for (const actor of [...this._mapping])
                this._finishMap(shellwm, actor);
            for (const actor of [...this._destroying])
                this._finishDestroy(shellwm, actor);
            for (const actor of [...this._minimizing])
                this._finishMinimize(shellwm, actor);
            for (const actor of [...this._unminimizing])
                this._finishUnminimize(shellwm, actor);
        }
    }
}
