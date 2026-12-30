#!/usr/bin/env gjs -m
// GJS ESM unit verifier for AGlassDesk 3.0 shaders, constants, uniform parity & GSettings schema

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const extDir = ARGV[0];
if (!extDir) {
    printerr('Usage: verify-extension.mjs <extension-dir>');
    imports.system.exit(1);
}

function readText(relParts) {
    const p = GLib.build_filenamev([extDir, ...relParts]);
    const [ok, bytes] = GLib.file_get_contents(p);
    if (!ok)
        throw new Error(`Failed to read ${p}`);
    return new TextDecoder().decode(bytes);
}

function verifyShader(relParts, effectSrc, minUniforms) {
    const src = readText(relParts);
    const name = relParts.at(-1);
    const uniforms = [...src.matchAll(/^\s*uniform\s+(?:float|int|vec[234])\s+(\w+)\s*;/gm)]
        .map(m => m[1]);
    if (uniforms.length < minUniforms)
        throw new Error(`${name}: expected >= ${minUniforms} uniforms, got ${uniforms.length}`);

    for (const uName of uniforms) {
        if (!effectSrc.includes(`'${uName}'`))
            throw new Error(`${name}: uniform '${uName}' is never set in liquidGlassEffect.js`);
    }

    const mainMatch = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/.exec(src);
    if (!mainMatch)
        throw new Error(`${name}: missing void main()`);
    let depth = 0;
    let idx = src.indexOf('{', mainMatch.index);
    while (idx < src.length) {
        if (src[idx] === '{') depth++;
        else if (src[idx] === '}') depth--;
        idx++;
        if (depth === 0) break;
    }
    if (depth !== 0)
        throw new Error(`${name}: unbalanced braces in main()`);

    return uniforms.length;
}

// 1. Validate metadata.json
const meta = JSON.parse(readText(['metadata.json']));
if (meta.uuid !== 'aglassdesk@aglassdesk.local')
    throw new Error(`Unexpected uuid: ${meta.uuid}`);
if (!Array.isArray(meta['shell-version']) || !meta['shell-version'].includes('46'))
    throw new Error('metadata.json must include shell-version "46"');

// 2. Validate constants & presets
const { PRESETS, SCHEMA_ID } = await import(`file://${extDir}/lib/constants.js`);
if (SCHEMA_ID !== meta['settings-schema'])
    throw new Error('SCHEMA_ID mismatch with metadata.json');
for (const [name, preset] of Object.entries(PRESETS)) {
    if (!preset.label || typeof preset['refraction-strength'] !== 'number')
        throw new Error(`Invalid preset: ${name}`);
}

// 3. Validate ALL THREE GLSL shaders and uniform parity
const effectSrc = readText(['lib', 'liquidGlassEffect.js']);
const animSrc = readText(['lib', 'windowAnimations.js']);
const glassUniforms = verifyShader(['shaders', 'liquid-glass.glsl'], effectSrc, 20);
const blurUniforms = verifyShader(['shaders', 'gaussian-blur.glsl'], effectSrc, 4);
const genieUniforms = verifyShader(['shaders', 'genie.glsl'], animSrc, 12);

// 4. Validate GSettings schema keys & defaults (strictly against compiled schema)
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    GLib.build_filenamev([extDir, 'schemas']),
    Gio.SettingsSchemaSource.get_default(),
    false
);
const schema = schemaSource.lookup(SCHEMA_ID, true);
if (!schema)
    throw new Error(`Failed to lookup schema ${SCHEMA_ID}`);

const settings = new Gio.Settings({ settings_schema: schema });
for (const key of schema.list_keys()) {
    const val = settings.get_value(key);
    if (!val)
        throw new Error(`Schema key ${key} has null value`);
}

for (const reqKey of [
    'enable-window-glass',
    'window-glass-mode',
    'window-sidebar-opacity',
    'enable-settings-overlay',
    'enable-window-animations',
    'close-animation-style',
    'enable-magic-lamp',
    'animation-duration',
    'wallpaper-dir',
    'widget-layout',
    'show-widget-clock',
    'show-widget-compute',
    'show-widget-storage',
    'show-widget-thermal',
    'show-widget-network',
    'dock-magnification',
    'dock-magnification-strength',
    'dock-magnification-radius',
    'dock-base-size',
    'dock-auto-shrink',
    'dock-max-width-ratio',
    'dock-maximized-backdrop',
    'dock-backdrop-opacity',
    'dark-tint-color',
    'light-tint-color',
]) {
    if (!schema.has_key(reqKey))
        throw new Error(`Missing required v1.3.0 schema key '${reqKey}'`);
}

for (const [pName, preset] of Object.entries(PRESETS)) {
    for (const k of Object.keys(preset)) {
        if (k === 'label') continue;
        if (!schema.has_key(k))
            throw new Error(`Preset '${pName}' references unknown schema key '${k}'`);
    }
}

print(`PASS: metadata v${meta['version-name']}, ${Object.keys(PRESETS).length} presets, ${glassUniforms + blurUniforms + genieUniforms} GLSL uniforms (3 shaders), and ${schema.list_keys().length} GSettings keys verified.`);
