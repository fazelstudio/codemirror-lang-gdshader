// Sample documents for the preview page. They mirror the shapes that are
// exercised by the test fixtures, so the page doubles as a visual smoke test.

export const samples = [
  {
    tab: "spatial",
    file: "res://shaders/water.gdshader",
    doc: `shader_type spatial;
render_mode blend_mix, cull_back, depth_draw_opaque;

// Uniforms with hints, groups and defaults.
uniform vec4 albedo : source_color = vec4(0.2, 0.55, 0.9, 1.0);
uniform sampler2D noise_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform float roughness : hint_range(0.0, 1.0, 0.01) = 0.35;
uniform float weights[3];

group_uniforms water.detail;
uniform vec2 scroll_speed = vec2(1.0, 0.0);

varying smooth highp vec2 v_uv;

struct Wave {
	vec2 direction;
	float amplitude;
};

#define WAVES 4
#if WAVES > 2
const int STEPS = 8;
#else
const int STEPS = 2;
#endif

float wave_height(vec2 uv, Wave w) {
	return sin(dot(uv, w.direction) * 6.28318) * w.amplitude;
}

void vertex() {
	vec3 offset = vec3(0.0);
	for (int i = 0; i < STEPS; i++) {
		Wave w;
		w.direction = normalize(vec2(float(i) + 1.0, 1.0));
		w.amplitude = weights[i % 3];
		offset.y += wave_height(UV + TIME * scroll_speed, w);
	}
	VERTEX += offset;
}

void fragment() {
	ALBEDO = texture(noise_tex, UV).rgb * albedo.rgb * roughness;
	if (ALPHA < 0.1) discard;
}
`,
  },
  {
    tab: "canvas_item",
    file: "res://shaders/outline.gdshader",
    doc: `shader_type canvas_item;

uniform vec4 line_color : source_color = vec4(0.05, 0.05, 0.08, 1.0);
uniform float width : hint_range(0.0, 8.0, 0.5) = 2.0;
uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;

void fragment() {
	vec4 base = texture(TEXTURE, UV);
	vec2 size = SCREEN_PIXEL_SIZE * width;
	vec4 around = texture(screen_tex, SCREEN_UV + vec2(size.x, 0.0));
	COLOR = mix(base, around, line_color.a) * COLOR;
	COLOR.a = max(base.a, around.a);
}
`,
  },
  {
    tab: "particles",
    file: "res://shaders/smoke.gdshader",
    doc: `shader_type particles;

uniform float drift : hint_range(0.0, 4.0, 0.1) = 1.2;
uniform vec3 start_color : source_color = vec3(0.7);

void start() {
	TRANSFORM = mat4(1.0);
	VELOCITY = vec3(0.0, drift, 0.0);
	COLOR = vec4(start_color, 1.0);
	CUSTOM = vec4(0.0);
}

void process() {
	VELOCITY.y += 0.02;
	TRANSFORM.origin += VELOCITY * DELTA;
	COLOR.a *= 0.985;
	if (COLOR.a < 0.01) {
		ACTIVE = false;
	}
}
`,
  },
  {
    tab: "sky",
    file: "res://shaders/nebula_sky.gdshader",
    doc: `shader_type sky;

uniform vec3 horizon : source_color = vec3(0.1, 0.12, 0.2);
uniform vec3 zenith : source_color = vec3(0.02, 0.03, 0.08);
uniform float density : hint_range(0.0, 1.0, 0.01) = 0.4;

void sky() {
	float height = clamp(EYEDIR.y * 0.5 + 0.5, 0.0, 1.0);
	vec3 color = mix(horizon, zenith, pow(height, 1.0 / max(density, 0.05)));
	if (LIGHT0_ENABLED) {
		color += LIGHT0_COLOR * pow(max(dot(EYEDIR, LIGHT0_DIRECTION), 0.0), 64.0);
	}
	COLOR = color;
}
`,
  },
  {
    tab: "common",
    file: "res://shaders/common.gdshaderinc",
    doc: `// Include fragment: no shader_type, so the editor offers the union of every
// stage and the linter skips the shader-type checks.

uniform sampler2D texture_albedo : source_color, filter_linear_mipmap;
uniform vec4 tint : source_color = vec4(1.0);

// A hint list split across branches is a real pattern; it parses cleanly.
uniform sampler2D detail_texture :
	source_color,
	filter_nearest,
#if defined(TEXTURE_REPEAT)
	repeat_enable;
#else
	repeat_disable;
#endif

vec3 apply_tint(vec3 sample_color, vec4 override_color) {
	vec3 result = sample_color * tint.rgb;
	if (override_color.a > 0.0) {
		result = mix(result, override_color.rgb, override_color.a);
	}
	return result;
}

#define SAMPLE_ALBEDO(uv) apply_tint(texture(texture_albedo, uv).rgb, tint)
`,
  },
  {
    tab: "split",
    file: "res://shaders/split.gdshader",
    doc: `shader_type spatial;

#define HIGH_QUALITY 1
#define SCALE_STEP(value) ((value) * 0.5)

// An initializer split: each branch contributes one alternative value.
uniform float gloss : hint_range(0.0, 1.0, 0.05) =
#if defined(HIGH_QUALITY)
	0.85
#else
	0.4
#endif
;

// Branches the preprocessor provably skips are dimmed and not linted.
#if defined(HIGH_QUALITY)
const int SAMPLES = 8;
#else
const int SAMPLES = 2;
#endif

void fragment() {
	ROUGHNESS = gloss;
	ALBEDO = vec3(SCALE_STEP(1.0)) * gloss;
}
`,
  },
  {
    tab: "broken",
    file: "res://shaders/broken.gdshader",
    doc: `shader_type spatial;
render_mode blend_teleport;
uniform float gain : hint_performance;

void vertex() {
	ALBEDO = vec3(1.0);
	discard;
	FRAGCOORD = vec4(0.0);
}

vec3 fragment(vec3 input) {
	float slope = dFdx(VERTEX.x);
	return input * gain;
}
`,
  },
]
