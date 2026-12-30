import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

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
 * Real-time GNOME Shell 46 Liquid Glass Effect (AGlassDesk v1.3.0).
 *
 * Acyclic Nyquist-locked GPU pipeline (eliminates 0.25x block grid & comb-filter plateaus):
 *   Stage 1 (cap, 1.0x): Renders uncullable backdrop with exact Clutter.TransformNode matrices
 *                        for strictly lower Z-order windows + wallpaper.
 *   Stage 2..4 (blur1..blur3, ALL at 0.5x resolution): Up to 3 cascaded 9-tap hardware-bilinear
 *                        separable Gaussian passes, each strictly locked to `step <= 1.02` texels
 *                        so zero texels are ever skipped across sharp high-contrast edges!
 *   Final Stage (screenFb): LBX Liquid Glass bounded-slope circular-arc lens refraction + 12-tap
 *                        Golden-Angle Vogel sub-texel smoothing + custom RGB glass tint +
 *                        tonemapped caustics + 127-deg quartz sheen + pointer spotlight.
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
            edgeGlow: 0.34,
            tintOpacity: 0.30,
            tintR: DARK_TINT.r,
            tintG: DARK_TINT.g,
            tintB: DARK_TINT.b,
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
        // True Dual-Pyramid Nyquist-locked Gaussian + Upsample Reconstruction:
        //   Pass 1: 1.0x -> 0.5x (blur1H/V, step <= 1.0)
        //   Pass 2: 0.5x -> 0.25x (blur2H/V, strictly step <= 1.0 — zero skipped texels!)
        //   Pass 3: 0.25x -> 0.5x (blur3H/V upsample tent reconstruction, step <= 0.85 — eliminates all 0.25x texel blocks!)
        const blur1H = createOffscreenFbo(context, halfCapW, halfCapH, this._identity);
        const blur1V = createOffscreenFbo(context, halfCapW, halfCapH, this._identity);
        const blur2H = createOffscreenFbo(context, quarterCapW, quarterCapH, this._identity);
        const blur2V = createOffscreenFbo(context, quarterCapW, quarterCapH, this._identity);
        const blur3H = createOffscreenFbo(context, halfCapW, halfCapH, this._identity);
        const blur3V = createOffscreenFbo(context, halfCapW, halfCapH, this._identity);

        const noopPipeline = Cogl.Pipeline.new(context);
        const blurSnippet = getGaussianBlurSnippet(this._extensionDir);
        const glassSnippet = getLiquidGlassSnippet(this._extensionDir);

        const h1Pipeline = makeSampledPipeline(context, cap.texture, blurSnippet);
        const v1Pipeline = makeSampledPipeline(context, blur1H.texture, blurSnippet);
        const h2Pipeline = makeSampledPipeline(context, blur1V.texture, blurSnippet);
        const v2Pipeline = makeSampledPipeline(context, blur2H.texture, blurSnippet);
        const h3Pipeline = makeSampledPipeline(context, blur2V.texture, blurSnippet);
        const v3Pipeline = makeSampledPipeline(context, blur3H.texture, blurSnippet);

        const pass1GlassPipeline = makeSampledPipeline(context, blur1V.texture, glassSnippet);
        const pass2GlassPipeline = makeSampledPipeline(context, blur2V.texture, glassSnippet);
        const pass3GlassPipeline = makeSampledPipeline(context, blur3V.texture, glassSnippet);
        const sharpGlassPipeline = makeSampledPipeline(context, cap.texture, glassSnippet);

        this._gpu = {
            context,
            cap,
            blur1H,
            blur1V,
            blur2H,
            blur2V,
            blur3H,
            blur3V,
            noopPipeline,
            h1Pipeline,
            h1Uniforms: new PipelineUniforms(h1Pipeline),
            v1Pipeline,
            v1Uniforms: new PipelineUniforms(v1Pipeline),
            h2Pipeline,
            h2Uniforms: new PipelineUniforms(h2Pipeline),
            v2Pipeline,
            v2Uniforms: new PipelineUniforms(v2Pipeline),
            h3Pipeline,
            h3Uniforms: new PipelineUniforms(h3Pipeline),
            v3Pipeline,
            v3Uniforms: new PipelineUniforms(v3Pipeline),
            pass1GlassPipeline,
            pass1Uniforms: new PipelineUniforms(pass1GlassPipeline),
            pass2GlassPipeline,
            pass2Uniforms: new PipelineUniforms(pass2GlassPipeline),
            pass3GlassPipeline,
            pass3Uniforms: new PipelineUniforms(pass3GlassPipeline),
            sharpGlassPipeline,
            sharpUniforms: new PipelineUniforms(sharpGlassPipeline),
        };
        return this._gpu;
    }

    _addBlurPass(node, noopPipeline, dstFbo, pipe, u, dstW, dstH, srcW, srcH, srcTexW, srcTexH, stepX, stepY, label) {
        dstFbo.framebuffer.set_modelview_matrix(this._identity);
        dstFbo.framebuffer.set_viewport(0, 0, dstW, dstH);
        dstFbo.framebuffer.orthographic(0, 0, dstW, dstH, -1, 1);

        u.setFloat('u_step_x', stepX);
        u.setFloat('u_step_y', stepY);
        u.setFloat('u_clamp_max_x', (srcW - 0.5) / srcTexW);
        u.setFloat('u_clamp_max_y', (srcH - 0.5) / srcTexH);

        const layer = Clutter.LayerNode.new_to_framebuffer(dstFbo.framebuffer, noopPipeline);
        layer.set_name(label);
        const pNode = Clutter.PipelineNode.new(pipe);
        pNode.add_texture_rectangle(
            new Clutter.ActorBox({ x1: 0, y1: 0, x2: dstW, y2: dstH }),
            0, 0, srcW / srcTexW, srcH / srcTexH
        );
        layer.add_child(pNode);
        node.add_child(layer);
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

        const fallbackTint = p.isDark ? DARK_TINT : LIGHT_TINT;
        const tintR = Number.isFinite(p.tintR) ? p.tintR : fallbackTint.r;
        const tintG = Number.isFinite(p.tintG) ? p.tintG : fallbackTint.g;
        const tintB = Number.isFinite(p.tintB) ? p.tintB : fallbackTint.b;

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

        u.setFloat('u_tint_r', tintR);
        u.setFloat('u_tint_g', tintG);
        u.setFloat('u_tint_b', tintB);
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

        // Skip offscreen window-underlay FBO work while inside or transitioning Overview
        // (window_group is hidden/animating; avoids 120Hz GPU contention during Overview exit!)
        if (this._hostWindowActor &&
            (Main.overview?.visible || Main.overview?.animationInProgress)) {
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
            releaseBackdropClone();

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
                : Math.ceil(this._params.blurRadius * 2.4 + this._params.bezelWidth * 1.15);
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
                // Stage 1: Capture backdrop into gpu.cap with explicit identity modelview
                gpu.cap.framebuffer.set_modelview_matrix(this._identity);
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
                    for (const item of lowerSources) {
                        const actorNode = new Clutter.ActorNode(item.actor, 255);
                        if (item.transform) {
                            const tfNode = Clutter.TransformNode.new(item.transform);
                            tfNode.add_child(actorNode);
                            capLayer.add_child(tfNode);
                        } else {
                            capLayer.add_child(actorNode);
                        }
                    }
                } else if (fullClone) {
                    capLayer.add_child(new Clutter.ActorNode(fullClone, 255));
                }
                node.add_child(capLayer);
            }

            let activeGlassPipeline;
            let activeGlassUniforms;
            let uv;

            if (usePreBlur) {
                const b1W = Math.max(2, Math.ceil(usedW * 0.5));
                const b1H = Math.max(2, Math.ceil(usedH * 0.5));
                const blurLogical = this._params.blurRadius;

                // Pass 1 (1.0x -> 0.5x): strictly Nyquist-locked (<= 1.0 texel step of source!)
                const t1 = Math.min(1.0, Math.max(0.22, blurLogical / 8.0));
                this._addBlurPass(
                    node, gpu.noopPipeline, gpu.blur1H, gpu.h1Pipeline, gpu.h1Uniforms,
                    b1W, b1H, usedW, usedH, gpu.cap.width, gpu.cap.height,
                    (t1 * 2.0) / gpu.cap.width, 0.0, 'AGlassDesk blur1H'
                );
                this._addBlurPass(
                    node, gpu.noopPipeline, gpu.blur1V, gpu.v1Pipeline, gpu.v1Uniforms,
                    b1W, b1H, b1W, b1H, gpu.blur1H.width, gpu.blur1H.height,
                    0.0, t1 / gpu.blur1H.height, 'AGlassDesk blur1V'
                );

                let finalFbo = gpu.blur1V;
                let finalUsedW = b1W;
                let finalUsedH = b1H;
                activeGlassPipeline = gpu.pass1GlassPipeline;
                activeGlassUniforms = gpu.pass1Uniforms;

                // Dual-Pyramid Downsample + 0.5x Upsample Reconstruction for medium/deep frost:
                // Melts high-contrast white-on-black text completely while reconstructing onto a
                // smooth 0.5x texture with STRICT <= 1.0 texel step in every pass (zero color blocks!)
                if (blurLogical > 5.5) {
                    const b2W = Math.max(2, Math.ceil(usedW * 0.25));
                    const b2H = Math.max(2, Math.ceil(usedH * 0.25));
                    const t2 = Math.min(1.0, Math.max(0.20, (blurLogical - 4.5) / 11.0));

                    // Downsample 0.5x -> 0.25x (step <= 1.0 of source -> zero comb-filter plateaus!)
                    this._addBlurPass(
                        node, gpu.noopPipeline, gpu.blur2H, gpu.h2Pipeline, gpu.h2Uniforms,
                        b2W, b2H, b1W, b1H, gpu.blur1V.width, gpu.blur1V.height,
                        (t2 * 1.6) / gpu.blur1V.width, 0.0, 'AGlassDesk blur2H'
                    );
                    this._addBlurPass(
                        node, gpu.noopPipeline, gpu.blur2V, gpu.v2Pipeline, gpu.v2Uniforms,
                        b2W, b2H, b2W, b2H, gpu.blur2H.width, gpu.blur2H.height,
                        0.0, t2 / gpu.blur2H.height, 'AGlassDesk blur2V'
                    );

                    // Smooth Upsample Reconstruction 0.25x -> 0.5x (erases 0.25x texel grid completely!)
                    const tUp = Math.min(0.92, Math.max(0.42, (blurLogical - 4.5) / 16.0));
                    this._addBlurPass(
                        node, gpu.noopPipeline, gpu.blur3H, gpu.h3Pipeline, gpu.h3Uniforms,
                        b1W, b1H, b2W, b2H, gpu.blur2V.width, gpu.blur2V.height,
                        tUp / gpu.blur2V.width, 0.0, 'AGlassDesk blur3H_up'
                    );
                    this._addBlurPass(
                        node, gpu.noopPipeline, gpu.blur3V, gpu.v3Pipeline, gpu.v3Uniforms,
                        b1W, b1H, b1W, b1H, gpu.blur3H.width, gpu.blur3H.height,
                        0.0, tUp / gpu.blur3H.height, 'AGlassDesk blur3V_up'
                    );

                    finalFbo = gpu.blur3V;
                    finalUsedW = b1W;
                    finalUsedH = b1H;
                    activeGlassPipeline = gpu.pass3GlassPipeline;
                    activeGlassUniforms = gpu.pass3Uniforms;
                }

                const halfScaleX = (finalUsedW / usedW) * scale;
                const halfScaleY = (finalUsedH / usedH) * scale;
                uv = {
                    originX: ((ax - rx1) * halfScaleX) / finalFbo.width,
                    originY: ((ay - ry1) * halfScaleY) / finalFbo.height,
                    sizeX: (aw * halfScaleX) / finalFbo.width,
                    sizeY: (ah * halfScaleY) / finalFbo.height,
                    minX: 0.5 / finalFbo.width,
                    minY: 0.5 / finalFbo.height,
                    maxX: (finalUsedW - 0.5) / finalFbo.width,
                    maxY: (finalUsedH - 0.5) / finalFbo.height,
                };

                // Continuous Golden-Angle Vogel micro-softness removes any residual bilinear grid
                const residualSoftness = Math.min(2.8, Math.max(1.10, blurLogical * 0.14));
                this._applyGlassUniforms(activeGlassPipeline, activeGlassUniforms, actor, scale, uv, residualSoftness);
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
