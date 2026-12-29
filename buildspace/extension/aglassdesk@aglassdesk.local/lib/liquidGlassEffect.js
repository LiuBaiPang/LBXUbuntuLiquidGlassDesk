import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';

import {
    acquireBackdropClone,
    collectWindowBackdropClones,
    releaseBackdropClone,
} from './backdropClone.js';
import { DARK_TINT, LIGHT_TINT } from './constants.js';
import {
    getGaussianBlurSnippet,
    getLiquidGlassSnippet,
    PipelineUniforms,
} from './shaderUtils.js';

const TEXTURE_HEADROOM = 1.25;
const MAX_TEXTURE = 8192;

function createOffscreenFbo(context, w, h, identityMatrix) {
    const texture = Cogl.Texture2D.new_with_size(context, w, h);
    texture.set_components(Cogl.TextureComponents.RGBA);
    texture.allocate();

    const framebuffer = Cogl.Offscreen.new_with_texture(texture);
    framebuffer.allocate();
    framebuffer.clear4f(Cogl.BufferBit.COLOR, 0, 0, 0, 0);
    framebuffer.set_modelview_matrix(identityMatrix);
    return { texture, framebuffer, width: w, height: h };
}

function makeSampledPipeline(context, texture, snippet) {
    const pipeline = Cogl.Pipeline.new(context);
    pipeline.set_layer_texture(0, texture);
    pipeline.set_layer_filters(0, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
    pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
    pipeline.add_snippet(snippet);
    return pipeline;
}

/**
 * Real-time GNOME Shell 46 Liquid Glass Effect (AGlassDesk 3.0).
 *
 * Acyclic 4-stage GPU pipeline:
 *   Stage 1 (captureFb): Renders uncullable backdrop (all windows+wallpaper for Shell chrome,
 *                        or strictly lower Z-order windows+wallpaper for Application Windows).
 *   Stage 2 (blurHFb, 0.5x): 9-tap hardware-bilinear Horizontal Gaussian pre-blur.
 *   Stage 3 (blurVFb, 0.5x): 9-tap hardware-bilinear Vertical Gaussian pre-blur
 *                            (289 effective 2D Gaussian taps — eliminates all text ghosting!).
 *   Stage 4 (screenFb): LBX Liquid Glass circular-arc lens refraction + 3-point RGB dispersion
 *                       + 127-deg quartz sheen + 1px specular rim + pointer spotlight.
 */
export const LiquidGlassEffect = GObject.registerClass({
    GTypeName: 'AGlassDeskLiquidGlassEffect',
}, class LiquidGlassEffect extends Clutter.Effect {
    _init(extensionDir, options = {}) {
        super._init();

        this._extensionDir = extensionDir;
        this._name = options.name ?? 'surface';
        this._paintActorContent = Boolean(options.paintActorContent ?? false);
        this._hostWindowActor = options.hostWindowActor ?? null;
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
        this._hasCloneRef = false;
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
        if (g && g.context === context && usedW <= g.cap.width && usedH <= g.cap.height)
            return g;

        const capW = Math.min(MAX_TEXTURE, Math.max(usedW, Math.ceil(usedW * TEXTURE_HEADROOM)));
        const capH = Math.min(MAX_TEXTURE, Math.max(usedH, Math.ceil(usedH * TEXTURE_HEADROOM)));
        const halfCapW = Math.max(4, Math.ceil(capW * 0.5));
        const halfCapH = Math.max(4, Math.ceil(capH * 0.5));
        const quarterCapW = Math.max(4, Math.ceil(capW * 0.25));
        const quarterCapH = Math.max(4, Math.ceil(capH * 0.25));

        const cap = createOffscreenFbo(context, capW, capH, this._identity);
        const blur1H = createOffscreenFbo(context, halfCapW, halfCapH, this._identity);
        const blur1V = createOffscreenFbo(context, halfCapW, halfCapH, this._identity);
        const blur2H = createOffscreenFbo(context, quarterCapW, quarterCapH, this._identity);
        const blur2V = createOffscreenFbo(context, quarterCapW, quarterCapH, this._identity);

        const noopPipeline = Cogl.Pipeline.new(context);
        const blurSnippet = getGaussianBlurSnippet(this._extensionDir);
        const glassSnippet = getLiquidGlassSnippet(this._extensionDir);

        const h1Pipeline = makeSampledPipeline(context, cap.texture, blurSnippet);
        const v1Pipeline = makeSampledPipeline(context, blur1H.texture, blurSnippet);
        const h2Pipeline = makeSampledPipeline(context, blur1V.texture, blurSnippet);
        const v2Pipeline = makeSampledPipeline(context, blur2H.texture, blurSnippet);

        const quarterGlassPipeline = makeSampledPipeline(context, blur2V.texture, glassSnippet);
        const halfGlassPipeline = makeSampledPipeline(context, blur1V.texture, glassSnippet);
        const sharpGlassPipeline = makeSampledPipeline(context, cap.texture, glassSnippet);

        this._gpu = {
            context,
            cap,
            blur1H,
            blur1V,
            blur2H,
            blur2V,
            noopPipeline,
            h1Pipeline,
            h1Uniforms: new PipelineUniforms(h1Pipeline),
            v1Pipeline,
            v1Uniforms: new PipelineUniforms(v1Pipeline),
            h2Pipeline,
            h2Uniforms: new PipelineUniforms(h2Pipeline),
            v2Pipeline,
            v2Uniforms: new PipelineUniforms(v2Pipeline),
            quarterGlassPipeline,
            quarterUniforms: new PipelineUniforms(quarterGlassPipeline),
            halfGlassPipeline,
            halfUniforms: new PipelineUniforms(halfGlassPipeline),
            sharpGlassPipeline,
            sharpUniforms: new PipelineUniforms(sharpGlassPipeline),
        };
        return this._gpu;
    }

    _applyGlassUniforms(pipeline, u, actor, scale, uv, residualSoftness) {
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
        u.setFloat('u_blur_radius', residualSoftness);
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
        pipeline.set_color(this._paintColor);
    }

    vfunc_paint_node(node, paintContext) {
        const actor = this.get_actor();
        // Guard against recursive capture when actor lives inside global.window_group
        // (such as Desktop Widgets OR Application Window underlays!)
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

        const fullClone = acquireBackdropClone();
        if (!this._hasCloneRef)
            this._hasCloneRef = true;
        else
            releaseBackdropClone(); // keep reference count = 1 per active effect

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
                : Math.ceil(this._params.blurRadius * 2.2 + this._params.bezelWidth * 1.1);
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

            const usedW = Math.max(4, Math.ceil(rw * scale));
            const usedH = Math.max(4, Math.ceil(rh * scale));
            const gpu = this._ensureTarget(fb.get_context(), usedW, usedH);

            const usePreBlur = !this._params.lite && this._params.blurRadius >= 0.75;

            if (!this._params.lite) {
                // Stage 1: Capture backdrop into gpu.cap
                gpu.cap.framebuffer.set_viewport(0, 0, usedW, usedH);
                gpu.cap.framebuffer.orthographic(rx1, ry1, rx1 + rw, ry1 + rh, -1, 1);

                const capLayer = Clutter.LayerNode.new_to_framebuffer(
                    gpu.cap.framebuffer,
                    gpu.noopPipeline
                );
                capLayer.set_name('AGlassDesk capture');

                if (this._hostWindowActor) {
                    const lowerSources = collectWindowBackdropClones(this._hostWindowActor, {
                        x1: rx1,
                        y1: ry1,
                        x2: rx2,
                        y2: ry2,
                    });
                    for (const src of lowerSources)
                        capLayer.add_child(new Clutter.ActorNode(src, 255));
                } else if (fullClone) {
                    capLayer.add_child(new Clutter.ActorNode(fullClone, 255));
                }
                node.add_child(capLayer);
            }

            let activeGlassPipeline;
            let activeGlassUniforms;
            let uv;

            if (usePreBlur) {
                // Stage 2: Nyquist-clean 9-tap Bilinear Separable Gaussian at 0.5x resolution
                const b1W = Math.max(2, Math.ceil(usedW * 0.5));
                const b1H = Math.max(2, Math.ceil(usedH * 0.5));
                const s1 = Math.min(1.85 * scale, Math.max(0.45, (this._params.blurRadius * scale) / 9.0));

                // Pass H1: cap.texture -> blur1H.framebuffer (0.5x)
                gpu.blur1H.framebuffer.set_viewport(0, 0, b1W, b1H);
                gpu.blur1H.framebuffer.orthographic(0, 0, b1W, b1H, -1, 1);
                gpu.h1Uniforms.setFloat('u_step_x', s1 / gpu.cap.width);
                gpu.h1Uniforms.setFloat('u_step_y', 0.0);
                gpu.h1Uniforms.setFloat('u_clamp_max_x', (usedW - 0.5) / gpu.cap.width);
                gpu.h1Uniforms.setFloat('u_clamp_max_y', (usedH - 0.5) / gpu.cap.height);

                const h1Layer = Clutter.LayerNode.new_to_framebuffer(
                    gpu.blur1H.framebuffer,
                    gpu.noopPipeline
                );
                h1Layer.set_name('AGlassDesk blur1H');
                const h1Pipe = Clutter.PipelineNode.new(gpu.h1Pipeline);
                h1Pipe.add_texture_rectangle(
                    new Clutter.ActorBox({ x1: 0, y1: 0, x2: b1W, y2: b1H }),
                    0, 0, usedW / gpu.cap.width, usedH / gpu.cap.height
                );
                h1Layer.add_child(h1Pipe);
                node.add_child(h1Layer);

                // Pass V1: blur1H.texture -> blur1V.framebuffer (0.5x)
                gpu.blur1V.framebuffer.set_viewport(0, 0, b1W, b1H);
                gpu.blur1V.framebuffer.orthographic(0, 0, b1W, b1H, -1, 1);
                gpu.v1Uniforms.setFloat('u_step_x', 0.0);
                gpu.v1Uniforms.setFloat('u_step_y', (s1 * 0.5) / gpu.blur1H.height);
                gpu.v1Uniforms.setFloat('u_clamp_max_x', (b1W - 0.5) / gpu.blur1H.width);
                gpu.v1Uniforms.setFloat('u_clamp_max_y', (b1H - 0.5) / gpu.blur1H.height);

                const v1Layer = Clutter.LayerNode.new_to_framebuffer(
                    gpu.blur1V.framebuffer,
                    gpu.noopPipeline
                );
                v1Layer.set_name('AGlassDesk blur1V');
                const v1Pipe = Clutter.PipelineNode.new(gpu.v1Pipeline);
                v1Pipe.add_texture_rectangle(
                    new Clutter.ActorBox({ x1: 0, y1: 0, x2: b1W, y2: b1H }),
                    0, 0, b1W / gpu.blur1H.width, b1H / gpu.blur1H.height
                );
                v1Layer.add_child(v1Pipe);
                node.add_child(v1Layer);

                const useDeepFrost = this._params.blurRadius >= 4.0;
                if (useDeepFrost) {
                    // Stage 3: Creamy macOS 27 Velvet Gaussian at 0.25x resolution
                    // Completely melts high-contrast white-on-black text blocks into smooth ambient light!
                    const b2W = Math.max(2, Math.ceil(usedW * 0.25));
                    const b2H = Math.max(2, Math.ceil(usedH * 0.25));
                    const s2 = Math.max(0.45, ((this._params.blurRadius - 2.5) * scale) / 4.2);

                    // Pass H2: blur1V.texture -> blur2H.framebuffer (0.25x)
                    gpu.blur2H.framebuffer.set_viewport(0, 0, b2W, b2H);
                    gpu.blur2H.framebuffer.orthographic(0, 0, b2W, b2H, -1, 1);
                    gpu.h2Uniforms.setFloat('u_step_x', (s2 * 0.5) / gpu.blur1V.width);
                    gpu.h2Uniforms.setFloat('u_step_y', 0.0);
                    gpu.h2Uniforms.setFloat('u_clamp_max_x', (b1W - 0.5) / gpu.blur1V.width);
                    gpu.h2Uniforms.setFloat('u_clamp_max_y', (b1H - 0.5) / gpu.blur1V.height);

                    const h2Layer = Clutter.LayerNode.new_to_framebuffer(
                        gpu.blur2H.framebuffer,
                        gpu.noopPipeline
                    );
                    h2Layer.set_name('AGlassDesk blur2H');
                    const h2Pipe = Clutter.PipelineNode.new(gpu.h2Pipeline);
                    h2Pipe.add_texture_rectangle(
                        new Clutter.ActorBox({ x1: 0, y1: 0, x2: b2W, y2: b2H }),
                        0, 0, b1W / gpu.blur1V.width, b1H / gpu.blur1V.height
                    );
                    h2Layer.add_child(h2Pipe);
                    node.add_child(h2Layer);

                    // Pass V2: blur2H.texture -> blur2V.framebuffer (0.25x)
                    gpu.blur2V.framebuffer.set_viewport(0, 0, b2W, b2H);
                    gpu.blur2V.framebuffer.orthographic(0, 0, b2W, b2H, -1, 1);
                    gpu.v2Uniforms.setFloat('u_step_x', 0.0);
                    gpu.v2Uniforms.setFloat('u_step_y', (s2 * 0.25) / gpu.blur2H.height);
                    gpu.v2Uniforms.setFloat('u_clamp_max_x', (b2W - 0.5) / gpu.blur2H.width);
                    gpu.v2Uniforms.setFloat('u_clamp_max_y', (b2H - 0.5) / gpu.blur2H.height);

                    const v2Layer = Clutter.LayerNode.new_to_framebuffer(
                        gpu.blur2V.framebuffer,
                        gpu.noopPipeline
                    );
                    v2Layer.set_name('AGlassDesk blur2V');
                    const v2Pipe = Clutter.PipelineNode.new(gpu.v2Pipeline);
                    v2Pipe.add_texture_rectangle(
                        new Clutter.ActorBox({ x1: 0, y1: 0, x2: b2W, y2: b2H }),
                        0, 0, b2W / gpu.blur2H.width, b2H / gpu.blur2H.height
                    );
                    v2Layer.add_child(v2Pipe);
                    node.add_child(v2Layer);

                    const qScaleX = (b2W / usedW) * scale;
                    const qScaleY = (b2H / usedH) * scale;
                    uv = {
                        originX: ((ax - rx1) * qScaleX) / gpu.blur2V.width,
                        originY: ((ay - ry1) * qScaleY) / gpu.blur2V.height,
                        sizeX: (aw * qScaleX) / gpu.blur2V.width,
                        sizeY: (ah * qScaleY) / gpu.blur2V.height,
                        minX: 0.5 / gpu.blur2V.width,
                        minY: 0.5 / gpu.blur2V.height,
                        maxX: (b2W - 0.5) / gpu.blur2V.width,
                        maxY: (b2H - 0.5) / gpu.blur2V.height,
                    };
                    activeGlassPipeline = gpu.quarterGlassPipeline;
                    activeGlassUniforms = gpu.quarterUniforms;
                } else {
                    const halfScaleX = (b1W / usedW) * scale;
                    const halfScaleY = (b1H / usedH) * scale;
                    uv = {
                        originX: ((ax - rx1) * halfScaleX) / gpu.blur1V.width,
                        originY: ((ay - ry1) * halfScaleY) / gpu.blur1V.height,
                        sizeX: (aw * halfScaleX) / gpu.blur1V.width,
                        sizeY: (ah * halfScaleY) / gpu.blur1V.height,
                        minX: 0.5 / gpu.blur1V.width,
                        minY: 0.5 / gpu.blur1V.height,
                        maxX: (b1W - 0.5) / gpu.blur1V.width,
                        maxY: (b1H - 0.5) / gpu.blur1V.height,
                    };
                    activeGlassPipeline = gpu.halfGlassPipeline;
                    activeGlassUniforms = gpu.halfUniforms;
                }
                this._applyGlassUniforms(activeGlassPipeline, activeGlassUniforms, actor, scale, uv, 0.0);
            } else {
                uv = {
                    originX: ((ax - rx1) * scale) / gpu.cap.width,
                    originY: ((ay - ry1) * scale) / gpu.cap.height,
                    sizeX: (aw * scale) / gpu.cap.width,
                    sizeY: (ah * scale) / gpu.cap.height,
                    minX: 0.5 / gpu.cap.width,
                    minY: 0.5 / gpu.cap.height,
                    maxX: (usedW - 0.5) / gpu.cap.width,
                    maxY: (usedH - 0.5) / gpu.cap.height,
                };
                activeGlassPipeline = gpu.sharpGlassPipeline;
                activeGlassUniforms = gpu.sharpUniforms;
                this._applyGlassUniforms(activeGlassPipeline, activeGlassUniforms, actor, scale, uv, 0.0);
            }

            const pipeNode = Clutter.PipelineNode.new(activeGlassPipeline);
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
            if (this._hasCloneRef) {
                this._hasCloneRef = false;
                releaseBackdropClone();
            }
        }
        super.vfunc_set_actor(actor);
    }
});
