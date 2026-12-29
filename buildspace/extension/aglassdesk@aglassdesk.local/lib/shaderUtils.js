import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';

let cachedGlassSnippet = null;
let cachedBlurSnippet = null;
let cachedGenieSnippet = null;

function readShaderFile(extensionDir, filename) {
    const shaderPath = GLib.build_filenamev([extensionDir, 'shaders', filename]);
    const [ok, bytes] = GLib.file_get_contents(shaderPath);
    if (!ok)
        throw new Error(`AGlassDesk: failed to load shader from ${shaderPath}`);
    return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Split GLSL source into top-level declarations/helpers and the body of main().
 */
export function splitFragmentShader(source) {
    const match = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/.exec(source);
    if (!match)
        throw new Error('AGlassDesk: fragment shader is missing void main()');

    const mainIndex = match.index;
    const openBrace = source.indexOf('{', mainIndex);
    let depth = 0;
    let idx = openBrace;

    while (idx < source.length) {
        const ch = source[idx];
        if (ch === '{')
            depth++;
        else if (ch === '}')
            depth--;
        idx++;
        if (depth === 0)
            break;
    }

    if (depth !== 0)
        throw new Error('AGlassDesk: unbalanced braces in fragment shader main()');

    return {
        declarations: source.slice(0, mainIndex).trim(),
        body: source.slice(openBrace + 1, idx - 1).trim(),
    };
}

export function getLiquidGlassSnippet(extensionDir) {
    if (cachedGlassSnippet !== null)
        return cachedGlassSnippet;

    const source = readShaderFile(extensionDir, 'liquid-glass.glsl');
    const { declarations, body } = splitFragmentShader(source);

    const snippet = Cogl.Snippet.new(
        Cogl.SnippetHook.FRAGMENT,
        `${declarations}\nvoid aglass_fragment_main() {\n${body}\n}`,
        null
    );
    snippet.set_replace('aglass_fragment_main();');
    cachedGlassSnippet = snippet;
    return cachedGlassSnippet;
}

export function getGaussianBlurSnippet(extensionDir) {
    if (cachedBlurSnippet !== null)
        return cachedBlurSnippet;

    const source = readShaderFile(extensionDir, 'gaussian-blur.glsl');
    const { declarations, body } = splitFragmentShader(source);

    const snippet = Cogl.Snippet.new(
        Cogl.SnippetHook.FRAGMENT,
        `${declarations}\nvoid aglass_blur_main() {\n${body}\n}`,
        null
    );
    snippet.set_replace('aglass_blur_main();');
    cachedBlurSnippet = snippet;
    return cachedBlurSnippet;
}

export function getGenieSnippet(extensionDir) {
    if (cachedGenieSnippet !== null)
        return cachedGenieSnippet;

    const source = readShaderFile(extensionDir, 'genie.glsl');
    const { declarations, body } = splitFragmentShader(source);

    const snippet = Cogl.Snippet.new(
        Cogl.SnippetHook.FRAGMENT,
        `${declarations}\nvoid aglass_genie_main() {\n${body}\n}`,
        null
    );
    snippet.set_replace('aglass_genie_main();');
    cachedGenieSnippet = snippet;
    return cachedGenieSnippet;
}

/**
 * Lightweight uniform location & dirty-value cache per Cogl.Pipeline.
 */
export class PipelineUniforms {
    constructor(pipeline) {
        this._pipeline = pipeline;
        this._locations = new Map();
        this._values = new Map();
    }

    _loc(name) {
        let loc = this._locations.get(name);
        if (loc === undefined) {
            loc = this._pipeline.get_uniform_location(name);
            this._locations.set(name, loc);
        }
        return loc;
    }

    setFloat(name, value) {
        const v = Number.isFinite(value) ? value : 0.0;
        if (this._values.get(name) === v)
            return;
        this._values.set(name, v);
        const loc = this._loc(name);
        if (loc >= 0)
            this._pipeline.set_uniform_1f(loc, v);
    }

    setInt(name, value) {
        const v = Math.trunc(Number.isFinite(value) ? value : 0);
        if (this._values.get(name) === v)
            return;
        this._values.set(name, v);
        const loc = this._loc(name);
        if (loc >= 0)
            this._pipeline.set_uniform_1i(loc, v);
    }

    resetCache() {
        this._values.clear();
    }
}
