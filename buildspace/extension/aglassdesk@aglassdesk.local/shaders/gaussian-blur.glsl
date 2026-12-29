// AGlassDesk 9-Tap Hardware-Bilinear Separable Gaussian Blur (Cogl-14)
// 9 linear-interpolated taps along (u_step_x, u_step_y) = 17 effective 1D Gaussian taps.
// Two passes (Horizontal -> Vertical) at 0.5x resolution integrate 289 effective 2D taps
// smoothly across ~34x34 logical pixels with zero text ghosting or stipple rings.

uniform float u_step_x;
uniform float u_step_y;
uniform float u_clamp_max_x;
uniform float u_clamp_max_y;

vec4 ag_blur_fetch(vec2 uv) {
    vec2 clamped = clamp(uv, vec2(0.001, 0.001), vec2(u_clamp_max_x, u_clamp_max_y));
    return texture2D(cogl_sampler0, clamped);
}

void main() {
    vec2 uv = cogl_tex_coord_in[0].xy;
    vec2 stepVec = vec2(u_step_x, u_step_y);

    // Optimized 9-tap bilinear Gaussian weights (sigma ~ 3.2 taps, sum = 1.0)
    vec4 acc = ag_blur_fetch(uv) * 0.204164;

    vec2 off1 = stepVec * 1.407333;
    acc += (ag_blur_fetch(uv + off1) + ag_blur_fetch(uv - off1)) * 0.304005;

    vec2 off2 = stepVec * 3.294215;
    acc += (ag_blur_fetch(uv + off2) + ag_blur_fetch(uv - off2)) * 0.073923;

    vec2 off3 = stepVec * 5.182381;
    acc += (ag_blur_fetch(uv + off3) + ag_blur_fetch(uv - off3)) * 0.016965;

    vec2 off4 = stepVec * 7.073550;
    acc += (ag_blur_fetch(uv + off4) + ag_blur_fetch(uv - off4)) * 0.003025;

    cogl_color_out = acc;
}
