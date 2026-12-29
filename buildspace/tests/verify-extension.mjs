#!/usr/bin/env gjs -m
// GJS ESM unit verifier for AGlassDesk shader splitter, constants, uniform parity & GSettings schema

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const extDir = ARGV[0];
if (!extDir) {
    printerr('Usage: verify-extension.mjs <extension-dir>');
    imports.system.exit(1);
}

// 1. Validate metadata.json
const metaPath = GLib.build_filenamev([extDir, 'metadata.json']);
const [okMeta, metaBytes] = GLib.file_get_contents(metaPath);
if (!okMeta)
    throw new Error('Failed to read metadata.json');
const meta = JSON.parse(new TextDecoder().decode(metaBytes));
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

// 3. Validate GLSL shader structure and uniform parity with liquidGlassEffect.js
const shaderPath = GLib.build_filenamev([extDir, 'shaders', 'liquid-glass.glsl']);
const [okShader, shaderBytes] = GLib.file_get_contents(shaderPath);
if (!okShader)
    throw new Error('Failed to read liquid-glass.glsl');
const shaderSrc = new TextDecoder().decode(shaderBytes);

const effectPath = GLib.build_filenamev([extDir, 'lib', 'liquidGlassEffect.js']);
const [okEffect, effectBytes] = GLib.file_get_contents(effectPath);
if (!okEffect)
    throw new Error('Failed to read liquidGlassEffect.js');
const effectSrc = new TextDecoder().decode(effectBytes);

const declaredUniforms = [...shaderSrc.matchAll(/^\s*uniform\s+(?:float|int|vec[234])\s+(\w+)\s*;/gm)]
    .map(m => m[1]);
if (declaredUniforms.length < 20)
    throw new Error(`Expected >= 20 GLSL uniforms, got ${declaredUniforms.length}`);

for (const uName of declaredUniforms) {
    if (!effectSrc.includes(`'${uName}'`))
        throw new Error(`GLSL uniform '${uName}' is never set in liquidGlassEffect.js`);
}

// Check main() brace balance
const mainMatch = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/.exec(shaderSrc);
if (!mainMatch)
    throw new Error('liquid-glass.glsl missing void main()');
let depth = 0;
let idx = shaderSrc.indexOf('{', mainMatch.index);
while (idx < shaderSrc.length) {
    if (shaderSrc[idx] === '{') depth++;
    else if (shaderSrc[idx] === '}') depth--;
    idx++;
    if (depth === 0) break;
}
if (depth !== 0)
    throw new Error('Unbalanced braces in liquid-glass.glsl main()');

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

// Ensure every preset key exists in the schema
for (const [pName, preset] of Object.entries(PRESETS)) {
    for (const k of Object.keys(preset)) {
        if (k === 'label') continue;
        if (!schema.has_key(k))
            throw new Error(`Preset '${pName}' references unknown schema key '${k}'`);
    }
}

print(`PASS: metadata, ${Object.keys(PRESETS).length} presets, ${declaredUniforms.length} GLSL uniforms, and ${schema.list_keys().length} GSettings keys verified.`);
