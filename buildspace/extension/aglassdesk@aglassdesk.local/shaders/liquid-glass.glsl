// AGlassDesk Optical Liquid Glass Fragment Shader (GNOME Shell 46 / Cogl-14)
// Physically-inspired Snell refraction + chromatic dispersion + dual-ring soft blur
// + Fresnel rim glare + directional specular glint + edge caustics + analytical rounded SDF.
//
// Sampler convention: Cogl binds layer 0 to built-in `cogl_sampler0`,
// local rectangle coordinates in `cogl_tex_coord_in[0].xy` (0..1 across glass surface).

uniform float u_width;
uniform float u_height;
uniform float u_scale;

// Mapping from actor local UV (0..1) into captured texture UV region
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

// Adaptive tint & appearance
uniform float u_tint_r;
uniform float u_tint_g;
uniform float u_tint_b;
uniform float u_tint_opacity;
uniform float u_is_dark;
uniform float u_opacity;

float ag_luminance(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// Signed distance to a rounded rectangle centered at origin
float ag_rounded_box_sdf(vec2 p, vec2 halfSize, float r) {
    float rr = min(r, min(halfSize.x, halfSize.y));
    vec2 q = abs(p) - halfSize + vec2(rr);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
}

// Analytical outward unit normal near edges/corners of rounded rectangle
vec2 ag_rounded_box_normal(vec2 p, vec2 halfSize, float r) {
    float rr = min(r, min(halfSize.x, halfSize.y));
    vec2 core = max(halfSize - vec2(rr), vec2(0.0));
    vec2 nearest = clamp(p, -core, core);
    vec2 delta = p - nearest;
    float len = length(delta);
    if (len > 0.001) {
        return delta / len;
    }
    // Interior fallback toward closest side
    vec2 distSide = halfSize - abs(p);
    if (distSide.x < distSide.y) {
        return vec2(p.x >= 0.0 ? 1.0 : -1.0, 0.0);
    }
    return vec2(0.0, p.y >= 0.0 ? 1.0 : -1.0);
}

// Convex squircle lens height profile h(x), x in [0..1] from rim inward
float ag_squircle_height(float x) {
    float t = 1.0 - clamp(x, 0.0, 1.0);
    return pow(max(0.0, 1.0 - t * t * t * t), 0.25);
}

// Snell's law lateral ray displacement magnitude across the curved glass bevel
float ag_snell_displacement(float bezelRatio, float thickness, float bezelW) {
    float x = clamp(bezelRatio, 0.03, 0.98);
    float eps = 0.002;
    float h0 = ag_squircle_height(x);
    float h1 = ag_squircle_height(min(1.0, x + eps));
    float slope = (h1 - h0) / eps;

    // Surface normal in (radial, height) plane
    float invLen = inversesqrt(slope * slope + 1.0);
    vec2 n = vec2(-slope * invLen, -invLen);

    // Air (1.0) -> optical glass (1.48)
    float eta = 1.0 / 1.48;
    float cosI = -n.y;
    float k = 1.0 - eta * eta * (1.0 - cosI * cosI);
    if (k <= 0.0) {
        return 0.0;
    }
    float sq = sqrt(k);
    vec2 refr = vec2(-(eta * cosI + sq) * n.x, eta - (eta * cosI + sq) * n.y);
    if (abs(refr.y) < 0.0005) {
        return 0.0;
    }
    float raw = refr.x * (h0 * bezelW + thickness) / refr.y;
    // Normalize & smoothly taper to 0 toward flat interior
    float taper = 1.0 - smoothstep(0.0, 1.0, bezelRatio);
    return clamp(raw / max(bezelW, 1.0), -1.8, 1.8) * taper;
}

vec2 ag_local_to_tex_uv(vec2 localUV, vec2 offsetPx) {
    vec2 shiftedLocal = localUV + offsetPx / max(vec2(u_width, u_height), vec2(1.0));
    vec2 uv = vec2(u_uv_origin_x, u_uv_origin_y) + shiftedLocal * vec2(u_uv_size_x, u_uv_size_y);
    return clamp(uv, vec2(u_uv_min_x, u_uv_min_y), vec2(u_uv_max_x, u_uv_max_y));
}

vec3 ag_sample_unpremul(vec2 localUV, vec2 offsetPx) {
    vec4 s = texture2D(cogl_sampler0, ag_local_to_tex_uv(localUV, offsetPx));
    return s.a > 0.001 ? clamp(s.rgb / s.a, 0.0, 1.0) : s.rgb;
}

// Smooth 13-tap dual-ring frosted blur (golden-angle spaced to prevent banding)
vec3 ag_sample_blurred(vec2 localUV, vec2 baseOffsetPx, float blurPx) {
    if (blurPx < 0.35) {
        return ag_sample_unpremul(localUV, baseOffsetPx);
    }

    vec3 acc = ag_sample_unpremul(localUV, baseOffsetPx) * 0.22;
    float r1 = blurPx * 0.45;
    float r2 = blurPx * 1.00;

    // Inner ring (4 taps, weight 0.10 each = 0.40)
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2( r1 * 0.866,  r1 * 0.500)) * 0.10;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2(-r1 * 0.500,  r1 * 0.866)) * 0.10;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2(-r1 * 0.866, -r1 * 0.500)) * 0.10;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2( r1 * 0.500, -r1 * 0.866)) * 0.10;

    // Outer ring (8 taps, weight 0.0475 each = 0.38)
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2( r2,          0.0       )) * 0.0475;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2( r2 * 0.707,  r2 * 0.707)) * 0.0475;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2( 0.0,         r2        )) * 0.0475;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2(-r2 * 0.707,  r2 * 0.707)) * 0.0475;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2(-r2,          0.0       )) * 0.0475;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2(-r2 * 0.707, -r2 * 0.707)) * 0.0475;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2( 0.0,        -r2        )) * 0.0475;
    acc += ag_sample_unpremul(localUV, baseOffsetPx + vec2( r2 * 0.707, -r2 * 0.707)) * 0.0475;

    return acc;
}

void main() {
    vec2 size = max(vec2(u_width, u_height), vec2(1.0));
    vec2 localUV = cogl_tex_coord_in[0].xy;
    vec2 px = localUV * size;
    vec2 halfSize = size * 0.5;
    vec2 p = px - halfSize;

    float shortest = min(size.x, size.y);
    float radius = clamp(u_corner_radius * u_scale, 0.0, shortest * 0.5);
    if ((p.y < 0.0 && u_corners_top == 0) || (p.y >= 0.0 && u_corners_bottom == 0)) {
        radius = 0.0;
    }

    float sd = ag_rounded_box_sdf(p, halfSize, radius);
    // Crisp 1-pixel analytical anti-aliasing
    float mask = clamp(0.5 - sd, 0.0, 1.0);
    if (mask <= 0.001) {
        cogl_color_out = vec4(0.0);
        return;
    }

    float distFromEdge = max(0.0, -sd);
    vec2 normalDir = ag_rounded_box_normal(p, halfSize, radius);

    float bezelPx = clamp(u_bezel_width * u_scale, 3.0, shortest * 0.48);
    float blurPx = max(0.0, u_blur_radius * u_scale);
    float bezelRatio = clamp(distFromEdge / bezelPx, 0.0, 1.0);

    // 1. Snell refraction displacement + subtle interior lens magnification
    float snellMag = 0.0;
    if (distFromEdge < bezelPx && u_refraction > 0.001) {
        float thickness = bezelPx * 0.52;
        snellMag = ag_snell_displacement(bezelRatio, thickness, bezelPx);
    }

    // Subtle convex pillow zoom across the glass body (Apple Liquid Glass signature)
    vec2 centerPull = (vec2(0.5) - localUV) * min(shortest, 120.0 * u_scale) * 0.025 * u_refraction;
    vec2 dispPx = -normalDir * snellMag * bezelPx * u_refraction * 1.15 + centerPull;

    // 2. Blur slightly less at the crisp refractive rim so light-bending reads unmistakably
    float localBlur = blurPx * mix(0.55, 1.0, smoothstep(0.0, bezelPx * 0.85, distFromEdge));

    // 3. Spectral chromatic dispersion concentrated along the curved lens rim
    vec3 refracted;
    float edgeDispFactor = (1.0 - bezelRatio) * u_dispersion;
    if (edgeDispFactor > 0.01 && dot(dispPx, dispPx) > 0.05) {
        vec2 chromaShift = dispPx * edgeDispFactor * 0.42;
        float rCh = ag_sample_blurred(localUV, dispPx + chromaShift, localBlur * 0.85).r;
        float gCh = ag_sample_blurred(localUV, dispPx,               localBlur).g;
        float bCh = ag_sample_blurred(localUV, dispPx - chromaShift, localBlur * 0.85).b;
        refracted = vec3(rCh, gCh, bCh);
    } else {
        refracted = ag_sample_blurred(localUV, dispPx, localBlur);
    }

    // 4. Subtle saturation lift inside glass so wallpapers stay luminous rather than muddy
    float luma = ag_luminance(refracted);
    float satBoost = mix(1.16, 1.12, u_is_dark);
    vec3 glassRGB = mix(vec3(luma), refracted, satBoost);
    glassRGB = clamp(glassRGB, 0.0, 1.0);

    // 5. Adaptive glass tint (dark smoked glass vs bright frosted crystal)
    vec3 tintColor = vec3(u_tint_r, u_tint_g, u_tint_b);
    glassRGB = mix(glassRGB, tintColor, clamp(u_tint_opacity, 0.0, 0.85));

    // 6. Subtle vertical depth shading & inner shadow
    float topSheen = (1.0 - smoothstep(0.0, 0.42, localUV.y)) * mix(0.11, 0.07, u_is_dark);
    glassRGB = 1.0 - (1.0 - glassRGB) * (1.0 - topSheen * u_fresnel);
    glassRGB *= 1.0 - smoothstep(0.35, 1.0, localUV.y) * u_shadow * 0.22;

    // 7. Ambient rim color caustic glow (gathers colorful content just under edge)
    float causticBand = max(2.0 * u_scale, bezelPx * 0.55);
    if (u_edge_glow > 0.005 && distFromEdge < causticBand) {
        vec3 innerColor = ag_sample_unpremul(localUV, -normalDir * bezelPx * 0.65);
        float maxC = max(innerColor.r, max(innerColor.g, innerColor.b));
        float minC = min(innerColor.r, min(innerColor.g, innerColor.b));
        float chroma = maxC - minC;
        if (chroma > 0.05) {
            vec3 vivid = (innerColor - vec3(minC)) / chroma * maxC;
            float glowWeight = pow(1.0 - distFromEdge / causticBand, 2.0)
                             * smoothstep(0.05, 0.35, chroma) * u_edge_glow * 0.45;
            glassRGB = mix(glassRGB, clamp(vivid * 1.18, 0.0, 1.0), glowWeight);
        }
    }

    // 8. Directional Fresnel rim lighting + specular glass edge glint
    // Light source angled from top-left (-0.42, -0.91) with soft internal opposite reflection
    vec2 lightDir = normalize(vec2(-0.42, -0.91));
    float lightDot = dot(normalDir, lightDir);
    float primaryRim = clamp(lightDot * 0.5 + 0.5, 0.0, 1.0);
    float oppositeRim = clamp(-lightDot, 0.0, 1.0);

    float rimLineWidth = max(1.15 * u_scale, bezelPx * 0.09);
    float crispRim = 1.0 - smoothstep(0.0, rimLineWidth, distFromEdge);
    float softRim = exp(-distFromEdge / max(2.4 * u_scale, bezelPx * 0.24));

    // Specular concentration at top-left and bottom-right curved corners
    float cornerFactor = pow(abs(normalDir.x * normalDir.y) * 2.0, 0.65);
    float directionalWeight = mix(0.28, 1.0, primaryRim) + oppositeRim * 0.42 + cornerFactor * 0.28;

    float fresnelLight = crispRim * (0.34 + 0.42 * directionalWeight) * u_fresnel * mix(0.85, 0.68, u_is_dark);
    float specGlare = (crispRim * 0.65 + softRim * 0.26) * pow(max(primaryRim, oppositeRim * 0.72), 2.2)
                    * u_specular * mix(0.55, 0.48, u_is_dark);

    float totalRimHighlight = clamp(fresnelLight + specGlare, 0.0, 0.78);
    // Screen blend for realistic optical glass glare (never clips harshly)
    glassRGB = 1.0 - (1.0 - glassRGB) * (1.0 - totalRimHighlight);

    // Hairline dark outer contour on dark-bg contrast edges so bright-on-bright glass stays defined
    float hairline = (1.0 - smoothstep(0.0, 1.0 * u_scale, distFromEdge)) * mix(0.16, 0.24, u_is_dark);
    glassRGB *= 1.0 - hairline * (1.0 - primaryRim * 0.65);

    float alpha = mask * clamp(u_opacity, 0.0, 1.0) * cogl_color_in.a;
    // Cogl expects premultiplied alpha output
    cogl_color_out = vec4(clamp(glassRGB, 0.0, 1.0) * alpha, alpha);
}
