// AGlassDesk 3.0 — Per-Pixel Analytical macOS Genie (Magic Lamp) Funnel Fragment Shader (Cogl-14)
// Computes the exact analytical inverse (px, py) -> (u, v) of the S-curve cosine funnel
// flowing between the window frame and its Dock icon. Composites translucent/XRGB window surfaces
// cleanly over a rounded glass backing inside the window's frame rect so zero background bleeds through.

uniform float u_quad_x;
uniform float u_quad_y;
uniform float u_quad_w;
uniform float u_quad_h;

uniform float u_win_w;
uniform float u_win_h;
uniform float u_uv_max_x;
uniform float u_uv_max_y;

uniform float u_frame_x1;
uniform float u_frame_y1;
uniform float u_frame_x2;
uniform float u_frame_y2;
uniform float u_is_dark;

uniform float u_target_left;
uniform float u_target_right;
uniform float u_target_y;
uniform float u_progress;
uniform float u_alpha;

void main() {
    vec2 qUV = cogl_tex_coord_in[0].xy;
    float px = u_quad_x + qUV.x * u_quad_w;
    float py = u_quad_y + qUV.y * u_quad_h;

    float p = clamp(u_progress, 0.0, 1.0);

    // Vertical flow: bottom spout leads into Dock icon while top follows smoothly
    float lead = smoothstep(0.0, 0.76, p);
    float trail = smoothstep(0.22, 1.0, p);
    float topY = mix(0.0, u_target_y, trail);
    float botY = mix(u_win_h, u_target_y, lead);

    float minY = min(topY, botY);
    float maxY = max(topY, botY);
    if (py < minY - 1.5 || py > maxY + 1.5) {
        cogl_color_out = vec4(0.0);
        return;
    }

    float spanH = botY - topY;
    if (abs(spanH) < 0.75) {
        cogl_color_out = vec4(0.0);
        return;
    }

    float v = (py - topY) / spanH;
    if (v < -0.01 || v > 1.01) {
        cogl_color_out = vec4(0.0);
        return;
    }
    float vc = clamp(v, 0.0, 1.0);

    // Cosine S-curve funnel profile sliding smoothly from bottom (v=1) to top (v=0)
    float pinch = smoothstep(0.0, 0.36, p);
    float slide = smoothstep(0.16, 1.0, p);
    float effV = clamp(vc + slide * (1.0 - vc), 0.0, 1.0);
    float sCurve = 0.5 - 0.5 * cos(3.14159265 * effV);
    float funnel = pinch * sCurve;

    float curLeft = mix(0.0, u_target_left, funnel);
    float curRight = mix(u_win_w, u_target_right, funnel);
    float spanW = max(1.0, curRight - curLeft);

    if (px < curLeft - 1.5 || px > curRight + 1.5) {
        cogl_color_out = vec4(0.0);
        return;
    }

    float u = (px - curLeft) / spanW;
    float edgeAA = smoothstep(-1.2, 0.35, px - curLeft)
                 * smoothstep(-1.2, 0.35, curRight - px)
                 * smoothstep(-1.2, 0.35, py - minY)
                 * smoothstep(-1.2, 0.35, maxY - py);
    if (edgeAA <= 0.001) {
        cogl_color_out = vec4(0.0);
        return;
    }

    vec2 sampleUV = clamp(
        vec2(u * u_uv_max_x, vc * u_uv_max_y),
        vec2(0.0005, 0.0005),
        vec2(u_uv_max_x - 0.0005, u_uv_max_y - 0.0005)
    );
    vec4 tex = texture2D(cogl_sampler0, sampleUV);

    // Compute rounded-rectangle mask of the visible window frame (excluding outer CSD shadow margin)
    vec2 winPt = vec2(clamp(u, 0.0, 1.0) * u_win_w, vc * u_win_h);
    vec2 fCenter = vec2(u_frame_x1 + u_frame_x2, u_frame_y1 + u_frame_y2) * 0.5;
    vec2 fHalf = max(vec2(u_frame_x2 - u_frame_x1, u_frame_y2 - u_frame_y1) * 0.5, vec2(1.0));
    float rad = min(13.0, min(fHalf.x, fHalf.y) * 0.5);
    vec2 q = abs(winPt - fCenter) - fHalf + vec2(rad);
    float sd = length(max(q, 0.0)) + min(0.0, max(q.x, q.y)) - rad;
    float frameMask = clamp(0.5 - sd, 0.0, 1.0);

    // Back translucent sidebars & XRGB surfaces cleanly inside the rounded window frame
    vec3 glassBase = mix(vec3(0.93, 0.95, 0.99), vec3(0.12, 0.15, 0.22), u_is_dark);
    float effTexA = clamp(tex.a, 0.0, 1.0);
    vec3 compRgb = tex.rgb + glassBase * max(0.0, frameMask - effTexA);
    float compA = max(effTexA, frameMask);

    // Subtle 3D glass highlight along narrowed S-funnel neck
    float neckHighlight = funnel * (1.0 - abs(clamp(u, 0.0, 1.0) - 0.5) * 2.0) * 0.07 * compA;
    vec3 finalRgb = clamp(compRgb + vec3(neckHighlight), 0.0, 1.0);

    float fade = edgeAA * clamp(u_alpha, 0.0, 1.0);
    cogl_color_out = vec4(finalRgb * fade, compA * fade);
}
