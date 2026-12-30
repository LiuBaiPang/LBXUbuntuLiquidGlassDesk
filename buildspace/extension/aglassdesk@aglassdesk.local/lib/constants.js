// AGlassDesk v1.3.0 shared constants, neutral tint system & macOS 27 Golden Gate x LBX Liquid Glass presets

export const SCHEMA_ID = 'org.gnome.shell.extensions.aglassdesk';

export const DEFAULT_DARK_TINT_HEX = '#161618';
export const DEFAULT_LIGHT_TINT_HEX = '#f7f7f9';

export const TINT_SWATCHES = Object.freeze([
    {
        id: 'obsidian-neutral',
        label: '曜石中性灰 (默认)',
        dark: '#161618',
        light: '#f7f7f9',
    },
    {
        id: 'clear-crystal',
        label: '纯透无色水晶',
        dark: '#222224',
        light: '#ffffff',
    },
    {
        id: 'graphite-black',
        label: '暗夜深邃炭黑',
        dark: '#0c0c0e',
        light: '#f1f1f4',
    },
    {
        id: 'warm-titanium',
        label: '钛金暖砂灰',
        dark: '#221e1b',
        light: '#faf6f0',
    },
    {
        id: 'rose-quartz',
        label: '微醺玫瑰石英',
        dark: '#261820',
        light: '#fdf3f7',
    },
    {
        id: 'emerald-mist',
        label: '松石翠雾青',
        dark: '#13221f',
        light: '#f1fbf8',
    },
]);

export function parseHexColor(hexStr, fallbackHex = DEFAULT_DARK_TINT_HEX) {
    const clean = typeof hexStr === 'string' ? hexStr.trim() : '';
    const match = /^#?([0-9a-fA-F]{6})$/.exec(clean);
    const fallbackMatch = /^#?([0-9a-fA-F]{6})$/.exec(fallbackHex);
    const hex6 = (match ? match[1] : (fallbackMatch ? fallbackMatch[1] : '161618')).toLowerCase();

    const r255 = parseInt(hex6.slice(0, 2), 16);
    const g255 = parseInt(hex6.slice(2, 4), 16);
    const b255 = parseInt(hex6.slice(4, 6), 16);

    return {
        hex: `#${hex6}`,
        r255,
        g255,
        b255,
        r: r255 / 255.0,
        g: g255 / 255.0,
        b: b255 / 255.0,
    };
}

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
        'edge-glow': 0.34,
        'tint-opacity': 0.30,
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
        'edge-glow': 0.28,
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
        'edge-glow': 0.45,
        'tint-opacity': 0.16,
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
        'edge-glow': 0.16,
        'tint-opacity': 0.50,
        'inner-shadow': 0.20,
    },
});

// Neutral macOS obsidian-graphite dark face & pure neutral crystal light face (zero blue cast)
export const DARK_TINT = Object.freeze({ r: 22 / 255, g: 22 / 255, b: 24 / 255 });
export const LIGHT_TINT = Object.freeze({ r: 247 / 255, g: 247 / 255, b: 249 / 255 });
