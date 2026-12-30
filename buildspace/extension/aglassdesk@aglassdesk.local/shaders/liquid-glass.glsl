// AGlassDesk v1.3.4 — macOS 27 Golden Gate x LBX Liquid Glass 1.0 Fragment Shader
// Target: GNOME Shell 46 (Clutter-14 / Cogl-14)
//
// Optical pipeline (following LBX Liquid Glass 1.0 / Apple G2 Quarter-Sphere Corner Optics):
// 1. Exact outer rounded-rectangle SDF silhouette mask + 1px analytical anti-aliasing.
// 2. G2 curvature-continuous Quarter-Sphere Corner Dome (`domeR >= 1.45 * rimPx` + `u^1.85`
//    normal easing + polynomial `ag_smax` interior contour): completely eliminates the 45-degree
//    diagonal mold-parting miter seam ("合模线") when bezel width exceeds corner radius, so each
//    of the 4 corners refracts and reflects like a true 1/4 circular spherical glass lens!
// 3. Bounded-slope circular-arc rim curvature weight, center flat (0 distortion on body text),
//    3-point spectral RGB chromatic dispersion + 12-tap Golden-Angle Vogel sub-texel smoothing.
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

// C-infinity harmonic smooth-min for non-negative inward corner coordinates (qa, qb >= 0):
// Equals 0 identically on qa == 0 or qb == 0 with C1-continuous unit normal derivative,
// equals min(qa, qb) asymptotically along straight edges, and eliminates the 45-degree Voronoi
// ridge across the entire interior quadrant (1/qa^2 + 1/qb^2 = 1/c^2 rounded hyperbola contours)!
float ag_harmonic_min(float qa, float qb) {
    return (qa * qb) / sqrt(qa * qa + qb * qb + 0.0001);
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
    bool hasCornerHere = !((p.y < 0.0 && u_corners_top == 0) || (p.y >= 0.0 && u_corners_bottom == 0));
    float radius = hasCornerHere ? clamp(u_corner_radius * u_scale, 0.0, shortest * 0.5) : 0.0;

    // 1. Exact outer silhouette SDF for sub-pixel anti-aliased clipping & 1px outer hairline
    vec2 q = abs(p) - halfSize + vec2(radius);
    vec2 qPos = max(q, 0.0);
    float qLen = length(qPos);
    float sd = qLen + min(0.0, max(q.x, q.y)) - radius;
    float mask = clamp(0.5 - sd, 0.0, 1.0);
    if (mask <= 0.001) {
        cogl_color_out = vec4(0.0);
        return;
    }
    float inside = max(0.0, -sd);

    // 2. G2 Curvature-Continuous Quarter-Sphere Corner Dome:
    //    Expands the optical dome corner radius `domeR >= 1.45 * rimPx` so the entire corner bezel
    //    is a true 1/4 circular spherical glass dome rather than two flat bevel planes colliding
    //    at a 45-degree miter crease ("合模线"). `pow(uNorm, 1.85)` guarantees d(normal)/dt == 0
    //    where each quarter-sphere meets the straight cylindrical edges!
    float rimPx = clamp(u_bezel_width * u_scale, 2.0, shortest * 0.48);
    float domeR = hasCornerHere
        ? clamp(max(radius, rimPx * 1.45), 2.0, shortest * 0.5)
        : 0.0;
    vec2 qDome = abs(p) - halfSize + vec2(domeR);
    vec2 uDome = max(qDome, 0.0);
    float qDomeLen = length(uDome);

    vec2 uNorm = uDome / max(domeR, 1.0);
    vec2 gDome = pow(max(uNorm, vec2(0.0)), vec2(1.85));
    float gLen = length(gDome);
    float softSpan = max(2.0 * u_scale, 0.5 * domeR);
    vec2 softFallback = normalize(vec2(
        smoothstep(-softSpan, softSpan, qDome.x - qDome.y),
        smoothstep(-softSpan, softSpan, qDome.y - qDome.x)
    ) + vec2(0.0001));
    vec2 edge = gLen > 0.00005 ? (gDome / gLen) : softFallback;

    vec2 sgnP = vec2(p.x >= 0.0 ? 1.0 : -1.0, p.y >= 0.0 ? 1.0 : -1.0);
    vec2 boundaryNormal = normalize(edge * sgnP + vec2(0.00001));
    vec2 lensNormal = normalize(edge * sgnP + 0.16 * p / max(halfSize, vec2(1.0)) + vec2(0.00001));

    // Smooth quarter-dome radial profile x in [0..1] (0 = flat inner plateau, 1 = outer border):
    // Identical to `1 - inside/rimPx` along all straight edges, and C1/G2 circular across all 4 corners!
    float dOuterSmooth = inside;
    float x;
    if (hasCornerHere && domeR > 0.5) {
        float innerCoreR = max(0.0, domeR - rimPx);
        float dInner = max(0.0, qDomeLen - innerCoreR);
        float qa = max(-q.x, 0.0);
        float qb = max(-q.y, 0.0);
        dOuterSmooth = max(0.0, radius - qLen + ag_harmonic_min(qa, qb));
        x = clamp(dInner / max(dInner + dOuterSmooth, 0.0001), 0.0, 1.0);
    } else {
        x = clamp(1.0 - inside / max(0.5, rimPx), 0.0, 1.0);
    }

    // Bounded-slope circular-arc rim curvature (caps boundary UV slope so texels never stretch into blocks)
    float xArc = x * 0.935;
    float power = (1.0 - sqrt(max(0.0, 1.0 - xArc * xArc))) / 0.645;

    float frostDamp = mix(1.0, 0.74, clamp(u_blur_radius / max(1.0, 2.6 * u_scale), 0.0, 1.0));
    float maxAmount = shortest * 0.44;
    float amountPx = min(maxAmount, rimPx * u_refraction * 1.18 * frostDamp);
    vec2 bendPx = -lensNormal * power * amountPx;

    // Chromatic dispersion weighted smoothly along curved rim
    float diagWeight = 0.25 + 0.75 * abs(boundaryNormal.x * boundaryNormal.y) * 2.0;
    vec2 chromaPx = bendPx * clamp(u_dispersion, 0.0, 1.0) * 0.26 * clamp(diagWeight, 0.25, 1.0);

    // Sub-texel Vogel smoothing across both rim and body
    float blurPx = max(0.0, u_blur_radius * u_scale);
    float rimSoftFloor = blurPx > 0.05 ? (1.15 * u_scale) : 0.0;
    float localSoftness = max(rimSoftFloor, blurPx * mix(0.75, 1.0, smoothstep(0.0, rimPx, dOuterSmooth)));
    float ign = ag_ign_noise(floor(px));
    float jitterAngle = ign * 0.52;

    vec3 c = ag_sample_glass(localUV, bendPx, chromaPx, localSoftness, jitterAngle);

    // 1. Gentle glass saturation preservation
    float luma = ag_luminance(c);
    c = clamp(mix(vec3(luma), c, mix(1.14, 1.08, u_is_dark)), 0.0, 1.0);

    // 2. User-customizable glass base tint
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

    // 4. Soft tonemapped ambient edge caustics (driven by smooth quarter-dome depth — zero 45-deg crease!)
    float causticWidth = max(2.5 * u_scale, rimPx * 0.50);
    if (u_edge_glow > 0.005 && dOuterSmooth < causticWidth) {
        vec3 underRim = ag_tex_rgb(localUV, -boundaryNormal * rimPx * 0.38);
        float maxC = max(underRim.r, max(underRim.g, underRim.b));
        float minC = min(underRim.r, min(underRim.g, underRim.b));
        float chroma = maxC - minC;
        if (chroma > 0.04) {
            float tRim = 1.0 - dOuterSmooth / causticWidth;
            float caustic = tRim * tRim * smoothstep(0.04, 0.40, chroma) * u_edge_glow * 0.24;
            vec3 softGlow = underRim / (vec3(0.30) + underRim * 0.78);
            c = mix(c, clamp(softGlow, 0.0, 1.0), caustic);
        }
    }

    // 5. Directional quarter-sphere bevel illumination, crisp 1px outer hairline, and opposite inner shadow
    vec2 lightDir = normalize(vec2(-0.55, -0.835));
    float light = dot(boundaryNormal, lightDir);

    float glint = pow(abs(light), 4.2) * exp(-dOuterSmooth / max(2.6 * u_scale, rimPx * 0.22)) * u_specular * 0.50;
    float bevelGlow = power * max(0.0, 0.065 + 0.12 * light) * u_fresnel;

    float hairBand = 1.0 - smoothstep(0.15 * u_scale, 1.45 * u_scale, inside);
    float hairStrength = hairBand * mix(0.19, 0.50, clamp(light * 0.5 + 0.5, 0.0, 1.0))
                       * clamp(u_fresnel, 0.0, 1.4) * mix(0.92, 0.72, u_is_dark);

    float rimTotal = clamp(glint + bevelGlow + hairStrength, 0.0, 0.70);
    c = 1.0 - (1.0 - c) * (1.0 - rimTotal);

    float innerShadowBand = exp(-abs(dOuterSmooth - 5.0 * u_scale) / (4.5 * u_scale)) * max(-light, 0.0);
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
