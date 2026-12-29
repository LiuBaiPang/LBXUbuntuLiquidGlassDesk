import { LiquidGlassEffect } from './liquidGlassEffect.js';

/**
 * Manages attaching and detaching a Liquid Glass effect cleanly onto any
 * GNOME Shell actor without mutating St.BoxLayout child lists.
 *
 * When `paintActorContent` is true (containers like Main.panel, menu.box, OSD),
 * LiquidGlassEffect draws the refractive glass pass first and then emits the
 * actor's own ActorNode on top so foreground icons/text remain razor-sharp.
 * When `paintActorContent` is false (leaf backgrounds like dash._background),
 * it replaces the flat background with the optical glass pass.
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
        this._backdropMode = options.backdropMode ?? 'dynamic';
        this._shape = {
            cornerRadius: options.cornerRadius ?? 22.0,
            cornersTop: options.cornersTop ?? true,
            cornersBottom: options.cornersBottom ?? true,
        };
        this._params = { ...(options.params ?? {}) };

        this._effect = null;
        this._destroyId = 0;
        this._destroyed = false;

        this._attach();
    }

    _attach() {
        if (!this._actor)
            return;

        if (this._styleTarget && this._styleClass)
            this._styleTarget.add_style_class_name(this._styleClass);
        if (this._extraStyleTarget && this._extraStyleClass)
            this._extraStyleTarget.add_style_class_name(this._extraStyleClass);

        this._installEffect();

        this._destroyId = this._actor.connect('destroy', () => {
            this._destroyId = 0;
            this._actor = null;
            this._styleTarget = null;
            this._effect = null;
            this.destroy();
        });
    }

    _installEffect() {
        if (!this._actor)
            return;

        const existing = this._actor.get_effect('aglassdesk-liquid-glass');
        if (existing)
            this._actor.remove_effect(existing);

        this._effect = new LiquidGlassEffect(this._extensionDir, {
            ...this._shape,
            paintActorContent: this._paintActorContent,
            ecoMode: this._backdropMode === 'eco',
        });
        this._effect.updateParams(this._effectiveParams());
        this._actor.add_effect_with_name('aglassdesk-liquid-glass', this._effect);
    }

    _effectiveParams() {
        // In eco mode, lower per-pixel blur/dispersion load slightly and use
        // smaller capture padding to minimize GPU bandwidth on battery power.
        if (this._backdropMode === 'eco') {
            return {
                ...this._params,
                blurRadius: Math.min(this._params.blurRadius ?? 14.0, 9.0),
                dispersion: (this._params.dispersion ?? 0.38) * 0.5,
                edgeGlow: (this._params.edgeGlow ?? 0.44) * 0.4,
            };
        }
        return this._params;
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

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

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
