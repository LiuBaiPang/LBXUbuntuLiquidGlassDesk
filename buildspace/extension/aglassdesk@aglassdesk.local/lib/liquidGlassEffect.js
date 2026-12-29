import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';

import { acquireBackdropClone, releaseBackdropClone } from './backdropClone.js';
import { DARK_TINT, LIGHT_TINT } from './constants.js';
import { getLiquidGlassSnippet, PipelineUniforms } from './shaderUtils.js';

const TEXTURE_HEADROOM = 1.25;
const MAX_TEXTURE = 8192;

/**
 * Real-time GNOME Shell 46 Liquid Glass Effect (Clutter-14 / Cogl-14).
 *
 * Uses an uncullable offscreen Clutter.LayerNode capture of `BackdropClone`
 * (wallpaper + application windows, excluding Shell chrome) followed by our
 * LBX Liquid Glass 1.0 + macOS 27 Golden Gate GLSL fragment pipeline.
 */
export const LiquidGlassEffect = GObject.registerClass({
    GTypeName: 'AGlassDeskLiquidGlassEffect',
}, class LiquidGlassEffect extends Clutter.Effect {
    _init(extensionDir, options = {}) {
        super._init();

        this._extensionDir = extensionDir;
        this._name = options.name ?? 'surface';
        this._paintActorContent = Boolean(options.paintActorContent ?? false);
        this._cornerRadius = options.cornerRadius ?? 24.0;
        this._cornersTop = options.cornersTop ?? true;
        this._cornersBottom = options.cornersBottom ?? true;

        this._params = {
            refraction: 0.72,
            bezelWidth: 20.0,
            blurRadius: 12.0,
            dispersion: 0.28,
            fresnel: 0.65,
            specular: 0.55,
            edgeGlow: 0.38,
            tintOpacity: 0.32,
            innerShadow: 0.22,
            isDark: true,
            opacity: 1.0,
            lite: false,
        };

        this._pointer = { x: 0.0, y: 0.0, active: 0.0 };

        this._paintColor = new Cogl.Color();
        this._paintColor.init_from_4f(1.0, 1.0, 1.0, 1.0);
        this._identity = new Graphene.Matrix();
        this._identity.init_identity();

        this._gpu = null;
        this._clone = null;
        this._errorLogged = false;
        this._loggedFirstPaint = false;
    }

    setShape({ cornerRadius, cornersTop, cornersBottom }) {
        let changed = false;
        if (cornerRadius !== undefined && this._cornerRadius !== cornerRadius) {
            this._cornerRadius = cornerRadius;
            changed = true;
        }
        if (cornersTop !== undefined && this._cornersTop !== Boolean(cornersTop)) {
            this._cornersTop = Boolean(cornersTop);
            changed = true;
        }
        if (cornersBottom !== undefined && this._cornersBottom !== Boolean(cornersBottom)) {
            this._cornersBottom = Boolean(cornersBottom);
            changed = true;
        }
        if (changed)
            this.queue_repaint();
    }

    setPointer(localX, localY, activeWeight) {
        const ax = Number.isFinite(localX) ? localX : 0.0;
        const ay = Number.isFinite(localY) ? localY : 0.0;
        const act = Math.max(0.0, Math.min(1.0, Number(activeWeight) || 0.0));
        if (Math.abs(this._pointer.x - ax) < 0.5 &&
            Math.abs(this._pointer.y - ay) < 0.5 &&
            Math.abs(this._pointer.active - act) < 0.02) {
            return;
        }
        this._pointer.x = ax;
        this._pointer.y = ay;
        this._pointer.active = act;
        this.queue_repaint();
    }

    updateParams(params) {
        let changed = false;
        for (const [key, val] of Object.entries(params)) {
            if (key in this._params && this._params[key] !== val) {
                this._params[key] = val;
                changed = true;
            }
        }
        if (changed)
            this.queue_repaint();
    }

    _ensureTarget(context, usedW, usedH) {
        const g = this._gpu;
        if (g && g.context === context && usedW <= g.texWidth && usedH <= g.texHeight)
            return g;

        const texWidth = Math.min(MAX_TEXTURE, Math.max(usedW, Math.ceil(usedW * TEXTURE_HEADROOM)));
        const texHeight = Math.min(MAX_TEXTURE, Math.max(usedH, Math.ceil(usedH * TEXTURE_HEADROOM)));

        const texture = Cogl.Texture2D.new_with_size(context, texWidth, texHeight);
        texture.set_components(Cogl.TextureComponents.RGBA);
        texture.allocate();

        const framebuffer = Cogl.Offscreen.new_with_texture(texture);
        framebuffer.allocate();
        framebuffer.clear4f(Cogl.BufferBit.COLOR, 0, 0, 0, 0);
        framebuffer.set_modelview_matrix(this._identity);

        const pipeline = Cogl.Pipeline.new(context);
        pipeline.set_layer_texture(0, texture);
        pipeline.set_layer_filters(0, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
        pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
        pipeline.add_snippet(getLiquidGlassSnippet(this._extensionDir));

        this._gpu = {
            context,
            texture,
            framebuffer,
            pipeline,
            uniforms: new PipelineUniforms(pipeline),
            texWidth,
            texHeight,
        };
        return this._gpu;
    }

    _applyUniforms(gpu, actor, scale, uv) {
        const u = gpu.uniforms;
        // Lite tier fallback: preserve clean card contour & contrast without optical sampling
        const p = this._params.lite
            ? {
                ...this._params,
                refraction: 0.0,
                dispersion: 0.0,
                fresnel: 0.18,
                specular: 0.0,
                edgeGlow: 0.0,
                innerShadow: 0.0,
                blurRadius: 0.0,
                tintOpacity: 0.92,
            }
            : this._params;

        const tint = p.isDark ? DARK_TINT : LIGHT_TINT;

        u.setFloat('u_width', actor.width * scale);
        u.setFloat('u_height', actor.height * scale);
        u.setFloat('u_scale', scale);

        u.setFloat('u_uv_origin_x', uv.originX);
        u.setFloat('u_uv_origin_y', uv.originY);
        u.setFloat('u_uv_size_x', uv.sizeX);
        u.setFloat('u_uv_size_y', uv.sizeY);
        u.setFloat('u_uv_min_x', uv.minX);
        u.setFloat('u_uv_min_y', uv.minY);
        u.setFloat('u_uv_max_x', uv.maxX);
        u.setFloat('u_uv_max_y', uv.maxY);

        u.setFloat('u_corner_radius', this._cornerRadius);
        u.setInt('u_corners_top', this._cornersTop ? 1 : 0);
        u.setInt('u_corners_bottom', this._cornersBottom ? 1 : 0);

        u.setFloat('u_refraction', p.refraction);
        u.setFloat('u_bezel_width', p.bezelWidth);
        u.setFloat('u_blur_radius', p.blurRadius);
        u.setFloat('u_dispersion', p.dispersion);
        u.setFloat('u_fresnel', p.fresnel);
        u.setFloat('u_specular', p.specular);
        u.setFloat('u_edge_glow', p.edgeGlow);
        u.setFloat('u_shadow', p.innerShadow);

        u.setFloat('u_tint_r', tint.r);
        u.setFloat('u_tint_g', tint.g);
        u.setFloat('u_tint_b', tint.b);
        u.setFloat('u_tint_opacity', p.tintOpacity);
        u.setFloat('u_is_dark', p.isDark ? 1.0 : 0.0);

        const paintOpacity = (actor.get_paint_opacity() / 255.0) * p.opacity;
        u.setFloat('u_opacity', paintOpacity);

        u.setFloat('u_pointer_x', this._pointer.x);
        u.setFloat('u_pointer_y', this._pointer.y);
        u.setFloat('u_pointer_active', p.lite ? 0.0 : this._pointer.active);

        this._paintColor.init_from_4f(1.0, 1.0, 1.0, paintOpacity);
        gpu.pipeline.set_color(this._paintColor);
    }

    vfunc_paint_node(node, paintContext) {
        const actor = this.get_actor();
        // Prevent recursive self-capture when an actor lives inside global.window_group (e.g. desktop widgets)
        if (!actor || actor.is_in_clone_paint())
            return;

        const paintContent = () => {
            if (this._paintActorContent && actor)
                node.add_child(new Clutter.ActorNode(actor, -1));
        };

        if (actor.width <= 0 || actor.height <= 0) {
            paintContent();
            return;
        }

        const fb = paintContext.get_framebuffer();
        if (!fb || !actor.get_stage()) {
            paintContent();
            return;
        }

        if (!this._clone)
            this._clone = acquireBackdropClone();
        const backdrop = this._clone;

        try {
            const scale = Math.max(1.0, actor.get_resource_scale?.() ?? 1.0);
            const [ax, ay] = actor.get_transformed_position();
            const aw = actor.width;
            const ah = actor.height;
            if (!Number.isFinite(ax) || !Number.isFinite(ay)) {
                paintContent();
                return;
            }

            const pad = this._params.lite
                ? 2
                : Math.ceil(this._params.blurRadius + this._params.bezelWidth * 0.85);
            const stageW = global.stage.width;
            const stageH = global.stage.height;
            const rx1 = Math.max(0, Math.floor(ax - pad));
            const ry1 = Math.max(0, Math.floor(ay - pad));
            const rx2 = Math.min(stageW, Math.ceil(ax + aw + pad));
            const ry2 = Math.min(stageH, Math.ceil(ay + ah + pad));
            const rw = rx2 - rx1;
            const rh = ry2 - ry1;
            if (rw <= 1 || rh <= 1) {
                paintContent();
                return;
            }

            const usedW = Math.max(2, Math.ceil(rw * scale));
            const usedH = Math.max(2, Math.ceil(rh * scale));
            const gpu = this._ensureTarget(fb.get_context(), usedW, usedH);

            if (!this._params.lite && backdrop) {
                gpu.framebuffer.set_viewport(0, 0, usedW, usedH);
                gpu.framebuffer.orthographic(rx1, ry1, rx1 + rw, ry1 + rh, -1, 1);

                const layer = Clutter.LayerNode.new_to_framebuffer(gpu.framebuffer, gpu.pipeline);
                layer.set_name('AGlassDesk backdrop');
                layer.add_child(new Clutter.ActorNode(backdrop, 255));
                node.add_child(layer);
            }

            const uv = {
                originX: ((ax - rx1) * scale) / gpu.texWidth,
                originY: ((ay - ry1) * scale) / gpu.texHeight,
                sizeX: (aw * scale) / gpu.texWidth,
                sizeY: (ah * scale) / gpu.texHeight,
                minX: 0.5 / gpu.texWidth,
                minY: 0.5 / gpu.texHeight,
                maxX: (usedW - 0.5) / gpu.texWidth,
                maxY: (usedH - 0.5) / gpu.texHeight,
            };
            this._applyUniforms(gpu, actor, scale, uv);

            const pipeNode = Clutter.PipelineNode.new(gpu.pipeline);
            pipeNode.set_name('AGlassDesk LiquidGlass');
            pipeNode.add_texture_rectangle(
                new Clutter.ActorBox({ x1: 0, y1: 0, x2: aw, y2: ah }),
                0, 0, 1, 1
            );
            node.add_child(pipeNode);

            if (!this._loggedFirstPaint) {
                this._loggedFirstPaint = true;
                console.log(`AGlassDesk: GLSL LiquidGlass first frame painted [${this._name}] (${usedW}x${usedH} backdrop)`);
            }
        } catch (err) {
            if (!this._errorLogged) {
                this._errorLogged = true;
                console.error(`AGlassDesk: LiquidGlassEffect paint error: ${err}\n${err.stack ?? ''}`);
            }
        }

        paintContent();
    }

    vfunc_set_actor(actor) {
        if (!actor) {
            this._gpu = null;
            if (this._clone) {
                this._clone = null;
                releaseBackdropClone();
            }
        }
        super.vfunc_set_actor(actor);
    }
});
