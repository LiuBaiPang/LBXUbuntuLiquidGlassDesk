// AGlassDesk v1.3.0 — macOS 27 Golden Gate x LBX Liquid Glass 1.0 Fragment Shader
// Target: GNOME Shell 46 (Clutter-14 / Cogl-14)
//
// Optical pipeline (following LBX Liquid Glass 1.0 / Kyant0 Backdrop 2.0):
// 1. Rounded-rectangle SDF in local pixel space + 1px analytical anti-aliasing.
// 2. Bounded-slope circular-arc rim curvature weight (eliminates infinite boundary UV stretch
//    and rectangular texel blocks), center flat (0 distortion on body text), displacement
//    strictly bounded by 0.44 * shortestSide.
// 3. 3-point spectral RGB chromatic dispersion + 12-tap Golden-Angle Vogel sub-texel smoothing.
// 4. Custom user-selectable glass base tint + 127-deg luminous quartz sheen + anti-banding dither.
// 5. Directional bevel specular glint, 1px inner specular hairline, opposite inner shadow,
//    soft tonemapped ambient edge caustics, and pointer-following local radial spotlight.

uniform float u_width;
uniform float u_height;
uniform float u_scale;

// Mapping from actor local UV (0..1) into captured backdrop texture UV region
uniform float u_uv_origin_x;
uniform float u_uv_origin_y;
uniform float u_uv_size_x;
uniform float u_uv_size_y;
uniform float u_uv_min_x;
uniform float u_uv_min_y;
uniform float u_uv_max_x;
uniform float u_uv_max_y;

// Geometry & optical controls
uniform float u_corner_radius;
uniform int u_corners_top;
uniform int u_corners_bottom;
uniform float u_refraction;
uniform float u_bezel_width;
uniform float u_blur_radius;
uniform float u_dispersion;
uniform float u_fresnel;
uniform float u_specular;
uniform float u_edge_glow;
uniform float u_shadow;

// Custom glass tint, sheen & pointer spotlight
uniform float u_tint_r;
uniform float u_tint_g;
uniform float u_tint_b;
uniform float u_tint_opacity;
uniform float u_is_dark;
uniform float u_opacity;
uniform float u_pointer_x;
uniform float u_pointer_y;
uniform float u_pointer_active;

float ag_luminance(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// Interleaved Gradient Noise (Jimenez 2014) for +/- 0.5/255 anti-banding smoothness
float ag_ign_noise(vec2 pixelPos) {
    vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
    return fract(magic.z * fract(dot(pixelPos, magic.xy)));
}

vec2 ag_local_to_tex_uv(vec2 localUV, vec2 offsetPx) {
    vec2 shifted = localUV + offsetPx / max(vec2(u_width, u_height), vec2(1.0));
    vec2 uv = vec2(u_uv_origin_x, u_uv_origin_y) + shifted * vec2(u_uv_size_x, u_uv_size_y);
    return clamp(uv, vec2(u_uv_min_x, u_uv_min_y), vec2(u_uv_max_x, u_uv_max_y));
}

vec3 ag_tex_rgb(vec2 localUV, vec2 offsetPx) {
    vec4 s = texture2D(cogl_sampler0, ag_local_to_tex_uv(localUV, offsetPx));
    return s.a > 0.001 ? clamp(s.rgb / s.a, 0.0, 1.0) : s.rgb;
}

// 3-point spectral RGB sample (LBX glass.js sampleAt)
vec3 ag_sample_dispersed(vec2 localUV, vec2 offsetPx, vec2 chromaPx) {
    vec3 c = ag_tex_rgb(localUV, offsetPx);
    if (dot(chromaPx, chromaPx) < 0.02) {
        return c;
    }
    vec3 a = ag_tex_rgb(localUV, offsetPx + chromaPx);
    vec3 b = ag_tex_rgb(localUV, offsetPx - chromaPx);
    return vec3(mix(c.r, a.r, 0.76), c.g, mix(c.b, b.b, 0.76));
}

// 12-tap Golden-Angle Vogel disk filter (eliminates bilinear texel grid & rectangular color blocks)
vec3 ag_sample_glass(vec2 localUV, vec2 baseOffsetPx, vec2 chromaPx, float softnessPx, float jitterAngle) {
    vec3 acc = ag_sample_dispersed(localUV, baseOffsetPx, chromaPx);
    if (softnessPx < 0.30) {
        return acc;
    }
    for (int i = 1; i <= 12; i++) {
        float fi = float(i);
        float angle = fi * 2.39996323 + jitterAngle;
        float r = sqrt(fi / 12.0) * softnessPx;
        vec2 off = vec2(cos(angle), sin(angle)) * r;
        acc += ag_sample_dispersed(localUV, baseOffsetPx + off, chromaPx);
    }
    return acc / 13.0;
}

void main() {
    vec2 extent = max(vec2(u_width, u_height), vec2(1.0));
    vec2 localUV = cogl_tex_coord_in[0].xy;
    vec2 px = localUV * extent;
    vec2 halfSize = extent * 0.5;
    vec2 p = px - halfSize;

    float shortest = min(extent.x, extent.y);
    float radius = clamp(u_corner_radius * u_scale, 0.0, shortest * 0.5);
    if ((p.y < 0.0 && u_corners_top == 0) || (p.y >= 0.0 && u_corners_bottom == 0)) {
        radius = 0.0;
    }

    // Signed distance inside rounded rectangle (inside > 0 inside glass, < 0 outside)
    vec2 q = abs(p) - halfSize + vec2(radius);
    float sd = length(max(q, 0.0)) + min(0.0, max(q.x, q.y)) - radius;
    float mask = clamp(0.5 - sd, 0.0, 1.0);
    if (mask <= 0.001) {
        cogl_color_out = vec4(0.0);
        return;
    }
    float inside = max(0.0, -sd);

    // Smoothly blended outward normal (no hard C1 discontinuity between straight edges & corners)
    vec2 qPos = max(q, 0.0);
    float qLen = length(qPos);
    vec2 softSide = normalize(vec2(
        smoothstep(-1.5 * u_scale, 1.5 * u_scale, q.x - q.y),
        smoothstep(-1.5 * u_scale, 1.5 * u_scale, q.y - q.x)
    ) + vec2(0.0001));
    vec2 edge = qLen > 0.001 ? (qPos / qLen) : softSide;
    vec2 boundaryNormal = normalize(edge * sign(p) + vec2(0.00001));
    vec2 lensNormal = normalize(edge * sign(p) + 0.30 * p / max(halfSize, vec2(1.0)) + vec2(0.00001));

    // Bounded-slope circular-arc rim curvature: scaling x by 0.935 preserves genuine circular
    // lens bending while capping d(power)/dx so the outer 2px never stretch 1 texel into blocks!
    float rimPx = clamp(u_bezel_width * u_scale, 2.0, shortest * 0.48);
    float x = clamp(1.0 - inside / max(0.5, rimPx), 0.0, 1.0);
    float xArc = x * 0.935;
    float power = (1.0 - sqrt(max(0.0, 1.0 - xArc * xArc))) / 0.645;

    // Smoothly moderate displacement when frosted blur is active so blurred color transitions
    // glide smoothly instead of pooling into solid patches
    float frostDamp = mix(1.0, 0.74, clamp(u_blur_radius / max(1.0, 2.6 * u_scale), 0.0, 1.0));
    float maxAmount = shortest * 0.44;
    float amountPx = min(maxAmount, rimPx * u_refraction * 1.18 * frostDamp);
    vec2 bendPx = -lensNormal * power * amountPx;

    // Chromatic dispersion weighted toward curved diagonal rim
    float diagWeight = 0.25 + 0.75 * abs(localUV.x - localUV.y);
    vec2 chromaPx = bendPx * clamp(u_dispersion, 0.0, 1.0) * 0.28 * diagWeight;

    // Sub-texel Vogel smoothing across both rim and body (eliminates any 0.5x FBO texel blocks!)
    float blurPx = max(0.0, u_blur_radius * u_scale);
    float rimSoftFloor = blurPx > 0.05 ? (1.15 * u_scale) : 0.0;
    float localSoftness = max(rimSoftFloor, blurPx * mix(0.75, 1.0, smoothstep(0.0, rimPx, inside)));
    float ign = ag_ign_noise(floor(px));
    float jitterAngle = ign * 0.52;

    vec3 c = ag_sample_glass(localUV, bendPx, chromaPx, localSoftness, jitterAngle);

    // 1. Gentle glass saturation preservation (no neon clipping)
    float luma = ag_luminance(c);
    c = clamp(mix(vec3(luma), c, mix(1.14, 1.08, u_is_dark)), 0.0, 1.0);

    // 2. User-customizable glass base tint (defaults to neutral macOS obsidian grey / crystal white)
    vec3 tintColor = vec3(u_tint_r, u_tint_g, u_tint_b);
    c = mix(c, tintColor, clamp(u_tint_opacity, 0.0, 0.94));

    // 3. macOS 27 127-deg luminous diagonal quartz sheen
    if (u_fresnel > 0.01) {
        float diagCoord = localUV.x * 0.60 + localUV.y * 0.80;
        float sheenTopLeft = (1.0 - smoothstep(0.0, 0.56, diagCoord)) * mix(0.14, 0.095, u_is_dark);
        float sheenBotRight = smoothstep(0.72, 1.36, diagCoord) * mix(0.065, 0.04, u_is_dark);
        float bodySheen = (sheenTopLeft + sheenBotRight) * clamp(u_fresnel, 0.0, 1.2);
        c = 1.0 - (1.0 - c) * (1.0 - bodySheen);
    }

    // 4. Soft tonemapped ambient edge caustics (never clips neon wallpaper into solid color blocks)
    float causticWidth = max(2.5 * u_scale, rimPx * 0.50);
    if (u_edge_glow > 0.005 && inside < causticWidth) {
        vec3 underRim = ag_tex_rgb(localUV, -boundaryNormal * rimPx * 0.38);
        float maxC = max(underRim.r, max(underRim.g, underRim.b));
        float minC = min(underRim.r, min(underRim.g, underRim.b));
        float chroma = maxC - minC;
        if (chroma > 0.04) {
            float tRim = 1.0 - inside / causticWidth;
            float caustic = tRim * tRim * smoothstep(0.04, 0.40, chroma) * u_edge_glow * 0.24;
            vec3 softGlow = underRim / (vec3(0.30) + underRim * 0.78);
            c = mix(c, clamp(softGlow, 0.0, 1.0), caustic);
        }
    }

    // 5. Directional bevel illumination, crisp 1px specular hairline, and opposite inner shadow
    vec2 lightDir = normalize(vec2(-0.55, -0.835));
    float light = dot(boundaryNormal, lightDir);

    float glint = pow(abs(light), 4.2) * exp(-inside / max(2.6 * u_scale, rimPx * 0.22)) * u_specular * 0.50;
    float bevelGlow = power * max(0.0, 0.065 + 0.12 * light) * u_fresnel;

    float hairBand = 1.0 - smoothstep(0.15 * u_scale, 1.45 * u_scale, inside);
    float hairStrength = hairBand * mix(0.19, 0.50, clamp(light * 0.5 + 0.5, 0.0, 1.0))
                       * clamp(u_fresnel, 0.0, 1.4) * mix(0.92, 0.72, u_is_dark);

    float rimTotal = clamp(glint + bevelGlow + hairStrength, 0.0, 0.70);
    c = 1.0 - (1.0 - c) * (1.0 - rimTotal);

    float innerShadowBand = exp(-abs(inside - 5.0 * u_scale) / (4.5 * u_scale)) * max(-light, 0.0);
    c *= 1.0 - innerShadowBand * u_shadow * 0.30;
    c *= 1.0 - smoothstep(0.45, 1.0, localUV.y) * u_shadow * 0.11;

    // 6. Pointer-following local radial specular spotlight (118px physical radius)
    if (u_pointer_active > 0.01) {
        vec2 ptrPx = vec2(u_pointer_x, u_pointer_y) * u_scale;
        float distPtr = length(px - ptrPx);
        float spotRadius = 118.0 * u_scale;
        float radial = clamp(1.0 - distPtr / spotRadius, 0.0, 1.0);
        radial = radial * radial * (3.0 - 2.0 * radial);
        float surfaceSpot = radial * 0.14 * u_pointer_active;
        float rimSpot = hairBand * radial * 0.36 * u_pointer_active;
        float spot = clamp(surfaceSpot + rimSpot, 0.0, 0.48);
        c = 1.0 - (1.0 - c) * (1.0 - spot);
    }

    // Subtle filmic anti-banding micro-dither (+/- 0.5 / 255)
    c += (ign - 0.5) / 255.0;

    float alpha = mask * clamp(u_opacity, 0.0, 1.0) * cogl_color_in.a;
    cogl_color_out = vec4(clamp(c, 0.0, 1.0) * alpha, alpha);
}
