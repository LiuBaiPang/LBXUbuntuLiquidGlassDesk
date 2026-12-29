import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { DARK_TINT, LIGHT_TINT } from './constants.js';
import { getLiquidGlassSnippet, PipelineUniforms } from './shaderUtils.js';

const TEXTURE_HEADROOM = 1.25;

// Mutter 46 exposes Cogl.blit_framebuffer(); Mutter 48+ moved it onto Cogl.Framebuffer.prototype.blit().
const blitFramebuffer = Cogl.Framebuffer.prototype.blit
    ? (src, dst, sx, sy, dx, dy, w, h) => src.blit(dst, sx, sy, dx, dy, w, h)
    : (src, dst, sx, sy, dx, dy, w, h) => Cogl.blit_framebuffer(src, dst, sx, sy, dx, dy, w, h);

/**
 * Transform actor local corners (0,0)-(w,h) into framebuffer pixel coordinates.
 */
function computeActorFramebufferRect(actor, framebuffer) {
    const w = actor.width;
    const h = actor.height;
    if (w <= 0 || h <= 0)
        return null;

    const m = framebuffer.get_modelview_matrix()
        .multiply(framebuffer.get_projection_matrix())
        .to_float();

    const vpX = framebuffer.get_viewport_x();
    const vpY = framebuffer.get_viewport_y();
    const vpW = framebuffer.get_viewport_width();
    const vpH = framebuffer.get_viewport_height();

    if (vpW <= 0 || vpH <= 0)
        return null;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const corners = [[0, 0], [w, 0], [0, h], [w, h]];
    for (const [cx, cy] of corners) {
        const clipW = cx * m[3] + cy * m[7] + m[15];
        if (!Number.isFinite(clipW) || Math.abs(clipW) < 1e-6)
            return null;
        const ndcX = (cx * m[0] + cy * m[4] + m[12]) / clipW;
        const ndcY = (cx * m[1] + cy * m[5] + m[13]) / clipW;
        const px = vpX + (ndcX + 1.0) * 0.5 * vpW;
        const py = vpY + (1.0 - ndcY) * 0.5 * vpH;
        if (!Number.isFinite(px) || !Number.isFinite(py))
            return null;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
    }

    return {
        x1: minX,
        y1: minY,
        x2: maxX,
        y2: maxY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
    };
}

/**
 * Real-time GNOME Shell 46 Liquid Glass Effect (Clutter-14 / Cogl-14).
 *
 * Captures the live framebuffer behind the actor (including wallpaper and
 * windows moving underneath) into a padded offscreen texture and renders the
 * Snell-refractive Liquid Glass shader via a deferred Clutter.PipelineNode.
 */
export const LiquidGlassEffect = GObject.registerClass({
    GTypeName: 'AGlassDeskLiquidGlassEffect',
}, class LiquidGlassEffect extends Clutter.Effect {
    _init(extensionDir, options = {}) {
        super._init();

        this._extensionDir = extensionDir;
        this._paintActorContent = Boolean(options.paintActorContent ?? false);

        // Per-surface shape config
        this._cornerRadius = options.cornerRadius ?? 22.0;
        this._cornersTop = options.cornersTop ?? true;
        this._cornersBottom = options.cornersBottom ?? true;

        // Optical parameters (updated live from GSettings)
        this._params = {
            refraction: 0.65,
            bezelWidth: 22.0,
            blurRadius: 14.0,
            dispersion: 0.38,
            fresnel: 0.75,
            specular: 0.60,
            edgeGlow: 0.44,
            tintOpacity: 0.36,
            innerShadow: 0.28,
            isDark: true,
            opacity: 1.0,
        };

        // Reusable Cogl.Color instance (Cogl-14 uses set_color(Cogl.Color), not set_color4f)
        this._paintColor = new Cogl.Color();
        this._paintColor.init_from_4f(1.0, 1.0, 1.0, 1.0);

        // GPU resources (created lazily on first paint with valid CoglContext)
        this._gpu = null;
        this._fallbackWarned = false;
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

    _ensureGpuTarget(context, requiredWidth, requiredHeight) {
        const reqW = Math.max(2, Math.ceil(requiredWidth));
        const reqH = Math.max(2, Math.ceil(requiredHeight));

        if (this._gpu && this._gpu.context === context) {
            if (reqW <= this._gpu.texWidth && reqH <= this._gpu.texHeight)
                return this._gpu;
        }

        const texWidth = Math.min(8192, Math.max(reqW, Math.ceil(reqW * TEXTURE_HEADROOM)));
        const texHeight = Math.min(8192, Math.max(reqH, Math.ceil(reqH * TEXTURE_HEADROOM)));

        const texture = Cogl.Texture2D.new_with_size(context, texWidth, texHeight);
        texture.set_components(Cogl.TextureComponents.RGBA);
        texture.allocate();

        const framebuffer = Cogl.Offscreen.new_with_texture(texture);
        framebuffer.allocate();
        framebuffer.clear4f(Cogl.BufferBit.COLOR, 0, 0, 0, 0);

        const pipeline = Cogl.Pipeline.new(context);
        pipeline.set_layer_texture(0, texture);
        pipeline.set_layer_filters(
            0,
            Cogl.PipelineFilter.LINEAR,
            Cogl.PipelineFilter.LINEAR
        );
        pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);

        const snippet = getLiquidGlassSnippet(this._extensionDir);
        pipeline.add_snippet(snippet);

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

    _releaseGpuTarget() {
        this._gpu = null;
    }

    _applyUniforms(gpu, actor, scale, uvMapping) {
        const u = gpu.uniforms;
        const p = this._params;
        const tint = p.isDark ? DARK_TINT : LIGHT_TINT;

        u.setFloat('u_width', actor.width * scale);
        u.setFloat('u_height', actor.height * scale);
        u.setFloat('u_scale', scale);

        u.setFloat('u_uv_origin_x', uvMapping.originX);
        u.setFloat('u_uv_origin_y', uvMapping.originY);
        u.setFloat('u_uv_size_x', uvMapping.sizeX);
        u.setFloat('u_uv_size_y', uvMapping.sizeY);
        u.setFloat('u_uv_min_x', uvMapping.minX);
        u.setFloat('u_uv_min_y', uvMapping.minY);
        u.setFloat('u_uv_max_x', uvMapping.maxX);
        u.setFloat('u_uv_max_y', uvMapping.maxY);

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

        this._paintColor.init_from_4f(1.0, 1.0, 1.0, paintOpacity);
        gpu.pipeline.set_color(this._paintColor);
    }

    vfunc_paint_node(node, paintContext) {
        const actor = this.get_actor();
        if (!actor || actor.width <= 0 || actor.height <= 0) {
            if (this._paintActorContent && actor)
                node.add_child(new Clutter.ActorNode(actor, -1));
            return;
        }

        const sourceFb = paintContext.get_framebuffer();
        if (!sourceFb) {
            if (this._paintActorContent)
                node.add_child(new Clutter.ActorNode(actor, -1));
            return;
        }

        const fbRect = computeActorFramebufferRect(actor, sourceFb);
        if (!fbRect) {
            if (this._paintActorContent)
                node.add_child(new Clutter.ActorNode(actor, -1));
            return;
        }

        const fbW = sourceFb.get_width();
        const fbH = sourceFb.get_height();
        if (fbW <= 0 || fbH <= 0)
            return;

        const scale = Math.max(
            1.0,
            St.ThemeContext.get_for_stage(global.stage)?.scale_factor ?? actor.get_resource_scale() ?? 1.0
        );

        // Capture a padded halo around the glass so Snell refraction and
        // frosted blur near edges sample real neighboring pixels.
        const padPx = Math.ceil((this._params.blurRadius + this._params.bezelWidth * 0.75) * scale);

        const srcX1 = Math.max(0, Math.floor(fbRect.x1 - padPx));
        const srcY1 = Math.max(0, Math.floor(fbRect.y1 - padPx));
        const srcX2 = Math.min(fbW, Math.ceil(fbRect.x2 + padPx));
        const srcY2 = Math.min(fbH, Math.ceil(fbRect.y2 + padPx));

        const copyW = srcX2 - srcX1;
        const copyH = srcY2 - srcY1;
        if (copyW <= 1 || copyH <= 1) {
            if (this._paintActorContent)
                node.add_child(new Clutter.ActorNode(actor, -1));
            return;
        }

        try {
            const context = sourceFb.get_context();
            const gpu = this._ensureGpuTarget(context, copyW, copyH);

            blitFramebuffer(sourceFb, gpu.framebuffer, srcX1, srcY1, 0, 0, copyW, copyH);

            const uvMapping = {
                originX: (fbRect.x1 - srcX1) / gpu.texWidth,
                originY: (fbRect.y1 - srcY1) / gpu.texHeight,
                sizeX: fbRect.width / gpu.texWidth,
                sizeY: fbRect.height / gpu.texHeight,
                minX: 0.5 / gpu.texWidth,
                minY: 0.5 / gpu.texHeight,
                maxX: (copyW - 0.5) / gpu.texWidth,
                maxY: (copyH - 0.5) / gpu.texHeight,
            };

            this._applyUniforms(gpu, actor, scale, uvMapping);

            const pipeNode = Clutter.PipelineNode.new(gpu.pipeline);
            pipeNode.set_name('AGlassDesk LiquidGlass');
            const box = new Clutter.ActorBox({
                x1: 0,
                y1: 0,
                x2: actor.width,
                y2: actor.height,
            });
            pipeNode.add_rectangle(box);
            node.add_child(pipeNode);

            if (!this._loggedFirstPaint) {
                this._loggedFirstPaint = true;
                console.log(`AGlassDesk: GLSL LiquidGlass first frame painted (${copyW}x${copyH} capture)`);
            }
        } catch (err) {
            if (!this._fallbackWarned) {
                this._fallbackWarned = true;
                console.error(`AGlassDesk: LiquidGlassEffect paint error: ${err}`);
            }
        }

        if (this._paintActorContent)
            node.add_child(new Clutter.ActorNode(actor, -1));
    }

    vfunc_set_actor(actor) {
        if (!actor)
            this._releaseGpuTarget();
        super.vfunc_set_actor(actor);
    }
});
