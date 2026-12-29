import GLib from 'gi://GLib';

import { LiquidGlassEffect } from './liquidGlassEffect.js';

/**
 * Manages attaching and detaching a Liquid Glass effect cleanly onto any
 * GNOME Shell actor without mutating St.BoxLayout child lists, and handles
 * local pointer-following specular spotlight coordinates.
 */
export class GlassSurface {
    constructor(extensionDir, options) {
        this._extensionDir = extensionDir;
        this._name = options.name ?? 'aglass-surface';
        this._actor = options.actor;
        this._styleTarget = options.styleTarget ?? options.actor;
        this._styleClass = options.styleClass ?? null;
        this._extraStyleTarget = options.extraStyleTarget ?? null;
        this._extraStyleClass = options.extraStyleClass ?? null;
        this._paintActorContent = Boolean(options.paintActorContent ?? true);
        this._hostWindowActor = options.hostWindowActor ?? null;
        this._backdropMode = options.backdropMode ?? 'dynamic';
        this._shape = {
            cornerRadius: options.cornerRadius ?? 24.0,
            cornersTop: options.cornersTop ?? true,
            cornersBottom: options.cornersBottom ?? true,
        };
        this._params = { ...(options.params ?? {}) };
        this._overrides = { ...(options.overrides ?? {}) };
        this._onDestroy = options.onDestroy ?? null;

        this._effect = null;
        this._destroyId = 0;
        this._nudgeIds = [];
        this._pointerInside = false;
        this._destroyed = false;

        this._attach();
    }

    get actor() {
        return this._actor;
    }

    _attach() {
        if (!this._actor)
            return;

        if (this._styleTarget && this._styleClass)
            this._styleTarget.add_style_class_name(this._styleClass);
        if (this._extraStyleTarget && this._extraStyleClass)
            this._extraStyleTarget.add_style_class_name(this._extraStyleClass);

        this._installEffect();
        this._scheduleNudges();

        this._destroyId = this._actor.connect('destroy', () => {
            const deadActor = this._actor;
            this._destroyId = 0;
            this._actor = null;
            this._styleTarget = null;
            this._extraStyleTarget = null;
            this._effect = null;
            this.destroy();
            this._onDestroy?.(deadActor);
        });
    }

    _scheduleNudges() {
        for (const ms of [220, 850, 2200]) {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                this._nudgeIds = this._nudgeIds.filter(i => i !== id);
                this._actor?.queue_redraw();
                this._effect?.queue_repaint();
                return GLib.SOURCE_REMOVE;
            });
            this._nudgeIds.push(id);
        }
    }

    _installEffect() {
        if (!this._actor)
            return;

        const existing = this._actor.get_effect('aglassdesk-liquid-glass');
        if (existing)
            this._actor.remove_effect(existing);

        this._effect = new LiquidGlassEffect(this._extensionDir, {
            ...this._shape,
            name: this._name,
            paintActorContent: this._paintActorContent,
            hostWindowActor: this._hostWindowActor,
        });
        this._effect.updateParams(this._effectiveParams());
        this._actor.add_effect_with_name('aglassdesk-liquid-glass', this._effect);
    }

    _effectiveParams() {
        const base = { ...this._params, ...this._overrides };
        if (this._backdropMode === 'lite') {
            return { ...base, lite: true };
        }
        if (this._backdropMode === 'eco') {
            return {
                ...base,
                blurRadius: Math.min(base.blurRadius ?? 12.0, 8.0),
                dispersion: (base.dispersion ?? 0.28) * 0.45,
                edgeGlow: (base.edgeGlow ?? 0.38) * 0.35,
            };
        }
        return base;
    }

    updatePointerFromStage(stageX, stageY, enabled) {
        if (this._destroyed || !this._effect || !this._actor)
            return;
        if (!enabled || !this._actor.mapped || !this._actor.visible || !this._actor.get_stage()) {
            if (this._pointerInside) {
                this._pointerInside = false;
                this._effect.setPointer(0, 0, 0.0);
            }
            return;
        }

        const [ax, ay] = this._actor.get_transformed_position();
        const aw = this._actor.width;
        const ah = this._actor.height;
        if (!Number.isFinite(ax) || !Number.isFinite(ay) || aw <= 0 || ah <= 0)
            return;

        const halo = 42.0;
        if (stageX >= ax - halo && stageX <= ax + aw + halo &&
            stageY >= ay - halo && stageY <= ay + ah + halo) {
            const lx = stageX - ax;
            const ly = stageY - ay;
            const dx = Math.max(0, -lx, lx - aw);
            const dy = Math.max(0, -ly, ly - ah);
            const distOut = Math.hypot(dx, dy);
            const weight = Math.max(0.0, 1.0 - distOut / halo);
            this._pointerInside = weight > 0.01;
            this._effect.setPointer(lx, ly, weight);
        } else if (this._pointerInside) {
            this._pointerInside = false;
            this._effect.setPointer(0, 0, 0.0);
        }
    }

    setBackdropMode(mode) {
        if (this._destroyed || this._backdropMode === mode)
            return;
        this._backdropMode = mode;
        this._effect?.updateParams(this._effectiveParams());
    }

    setShape(shape) {
        if (this._destroyed)
            return;
        Object.assign(this._shape, shape);
        this._effect?.setShape(this._shape);
    }

    updateParams(params) {
        if (this._destroyed)
            return;
        Object.assign(this._params, params);
        this._effect?.updateParams(this._effectiveParams());
    }

    queueRepaint() {
        if (this._destroyed)
            return;
        this._actor?.queue_redraw();
        this._effect?.queue_repaint();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        for (const id of this._nudgeIds)
            GLib.source_remove(id);
        this._nudgeIds = [];

        if (this._actor && this._destroyId) {
            try {
                this._actor.disconnect(this._destroyId);
            } catch {
                // Already disposed
            }
            this._destroyId = 0;
        }

        if (this._actor) {
            try {
                const existing = this._actor.get_effect('aglassdesk-liquid-glass');
                if (existing)
                    this._actor.remove_effect(existing);
            } catch {
                // Already disposed
            }
        }

        if (this._styleTarget && this._styleClass) {
            try {
                this._styleTarget.remove_style_class_name(this._styleClass);
            } catch {
                // Already disposed
            }
        }

        if (this._extraStyleTarget && this._extraStyleClass) {
            try {
                this._extraStyleTarget.remove_style_class_name(this._extraStyleClass);
            } catch {
                // Already disposed
            }
        }

        this._effect = null;
        this._actor = null;
        this._styleTarget = null;
        this._extraStyleTarget = null;
    }
}
