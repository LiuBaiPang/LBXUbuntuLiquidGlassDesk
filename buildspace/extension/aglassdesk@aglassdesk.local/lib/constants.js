// AGlassDesk 2.0 shared constants and macOS 27 Golden Gate x LBX Liquid Glass presets

export const SCHEMA_ID = 'org.gnome.shell.extensions.aglassdesk';

export const PRESETS = Object.freeze({
    'tahoe-dark': {
        label: 'macOS 27 Dark Crystal (深色液态玻璃 · 默认)',
        'appearance-mode': 'dark',
        'glass-clarity': 0.62,
        'refraction-strength': 0.72,
        'bezel-width': 20.0,
        'blur-radius': 12.0,
        'chromatic-dispersion': 0.28,
        'fresnel-gloss': 0.65,
        'specular-strength': 0.55,
        'edge-glow': 0.38,
        'tint-opacity': 0.32,
        'inner-shadow': 0.22,
    },
    'tahoe-light': {
        label: 'macOS 27 Light Quartz (浅色冰透石英)',
        'appearance-mode': 'light',
        'glass-clarity': 0.64,
        'refraction-strength': 0.70,
        'bezel-width': 20.0,
        'blur-radius': 13.0,
        'chromatic-dispersion': 0.26,
        'fresnel-gloss': 0.72,
        'specular-strength': 0.60,
        'edge-glow': 0.32,
        'tint-opacity': 0.34,
        'inner-shadow': 0.14,
    },
    'clear-crystal': {
        label: 'Ultra-Clear Lens (高通透强折射透镜)',
        'appearance-mode': 'auto',
        'glass-clarity': 0.90,
        'refraction-strength': 1.05,
        'bezel-width': 26.0,
        'blur-radius': 6.0,
        'chromatic-dispersion': 0.48,
        'fresnel-gloss': 0.88,
        'specular-strength': 0.78,
        'edge-glow': 0.55,
        'tint-opacity': 0.18,
        'inner-shadow': 0.16,
    },
    'subtle-frost': {
        label: 'Frosted Reading Glass (高对比柔光磨砂)',
        'appearance-mode': 'auto',
        'glass-clarity': 0.28,
        'refraction-strength': 0.36,
        'bezel-width': 15.0,
        'blur-radius': 18.0,
        'chromatic-dispersion': 0.12,
        'fresnel-gloss': 0.50,
        'specular-strength': 0.36,
        'edge-glow': 0.18,
        'tint-opacity': 0.52,
        'inner-shadow': 0.20,
    },
});

// LBX Liquid Glass sapphire-slate dark face & pure quartz light face
export const DARK_TINT = Object.freeze({ r: 0.08, g: 0.12, b: 0.22 });
export const LIGHT_TINT = Object.freeze({ r: 0.95, g: 0.97, b: 1.00 });
