// AGlassDesk shared constants and optical presets

export const SCHEMA_ID = 'org.gnome.shell.extensions.aglassdesk';

export const PRESETS = Object.freeze({
    'tahoe-dark': {
        label: 'Tahoe Dark Glass (深色暗夜液态玻璃)',
        'appearance-mode': 'dark',
        'refraction-strength': 0.65,
        'bezel-width': 22.0,
        'blur-radius': 14.0,
        'chromatic-dispersion': 0.38,
        'fresnel-gloss': 0.75,
        'specular-strength': 0.60,
        'edge-glow': 0.44,
        'tint-opacity': 0.36,
        'inner-shadow': 0.28,
    },
    'tahoe-light': {
        label: 'Tahoe Light Ice (浅色冰透液态玻璃)',
        'appearance-mode': 'light',
        'refraction-strength': 0.62,
        'bezel-width': 22.0,
        'blur-radius': 15.0,
        'chromatic-dispersion': 0.34,
        'fresnel-gloss': 0.82,
        'specular-strength': 0.66,
        'edge-glow': 0.36,
        'tint-opacity': 0.38,
        'inner-shadow': 0.14,
    },
    'clear-crystal': {
        label: 'Clear Crystal (高通透强折射水晶)',
        'appearance-mode': 'auto',
        'refraction-strength': 0.95,
        'bezel-width': 28.0,
        'blur-radius': 8.0,
        'chromatic-dispersion': 0.62,
        'fresnel-gloss': 1.05,
        'specular-strength': 0.88,
        'edge-glow': 0.62,
        'tint-opacity': 0.20,
        'inner-shadow': 0.18,
    },
    'subtle-frost': {
        label: 'Subtle Frost (低功耗柔光磨砂)',
        'appearance-mode': 'auto',
        'refraction-strength': 0.32,
        'bezel-width': 16.0,
        'blur-radius': 18.0,
        'chromatic-dispersion': 0.14,
        'fresnel-gloss': 0.48,
        'specular-strength': 0.35,
        'edge-glow': 0.20,
        'tint-opacity': 0.42,
        'inner-shadow': 0.20,
    },
});

export const DARK_TINT = Object.freeze({ r: 0.09, g: 0.10, b: 0.14 });
export const LIGHT_TINT = Object.freeze({ r: 0.94, g: 0.96, b: 0.99 });
