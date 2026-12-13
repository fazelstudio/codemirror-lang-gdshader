import { EditorState } from "@codemirror/state"
import { CompletionContext } from "@codemirror/autocomplete"
import assert from "node:assert/strict"
import {
  gdshader,
  gdshaderCompletion,
  gdshaderLanguage,
  gdshaderLinter,
  validateGdshader,
} from "../dist/index.js"
import {
  availableBuiltins,
  documentInfo,
  stageAt,
} from "../src/analysis.js"
import { describeHover } from "../src/hover.js"
import { gdshaderMarks } from "../src/decorations.js"
import {
  collectMacroDefinitions,
  evaluateCondition,
  expandMacros,
  inactiveRanges,
} from "../src/preprocessor.js"

// ---------------------------------------------------------------------------
// Helpers

const makeState = (doc) => EditorState.create({ doc, extensions: [gdshaderLanguage] })

const diagnose = (doc, options) => validateGdshader(makeState(doc), options)
const messages = (list) => list.map((entry) => entry.message).join(" | ")
const severities = (list) => list.map((entry) => entry.severity)
const expectMessage = (list, pattern, label) => {
  if (!list.some((entry) => pattern.test(entry.message))) {
    assert.fail(`${label || pattern}: no diagnostic matched, got: ${messages(list) || "(none)"}`)
  }
}

function complete(doc) {
  const pos = doc.indexOf("|")
  assert.ok(pos >= 0, "the test document needs a | cursor marker")
  const text = doc.slice(0, pos) + doc.slice(pos + 1)
  const state = makeState(text)
  const result = gdshaderCompletion(new CompletionContext(state, pos, true))
  return result ? result.options : []
}

const labels = (doc) => complete(doc).map((option) => option.label)

const middle = (doc, needle) => {
  const index = doc.indexOf(needle)
  assert.ok(index >= 0, `missing ${needle}`)
  return { state: makeState(doc), pos: index + Math.floor(needle.length / 2) }
}

// ---------------------------------------------------------------------------
// Validation

describe("semantic validation", () => {
  it("accepts a valid spatial shader without diagnostics", () => {
    const doc = `shader_type spatial;
render_mode blend_mix, cull_back, depth_draw_opaque;
uniform sampler2D tex : source_color, filter_nearest, repeat_enable;
uniform float scale : hint_range(0.0, 1.0, 0.01) = 0.5;

const float DOUBLE_TAU = TAU * 2.0;

struct Thing {
	vec3 offset;
};

void fragment() {
	ALBEDO = texture(tex, UV).rgb * scale;
	ROUGHNESS = 0.4;
}

void vertex() {
	VERTEX = vec3(0.0);
}
`
    assert.equal(messages(diagnose(doc)), "")
  })

  it("reports a built-in used in the wrong stage of the current shader type", () => {
    const doc = `shader_type spatial;
void vertex() {
	ALBEDO = vec3(1.0);
}
`
    const found = diagnose(doc)
    assert.equal(found.length, 1)
    assert.equal(found[0].severity, "error")
    expectMessage(found, /'ALBEDO' is not available in the vertex function/)
    expectMessage(found, /fragment or light/)
  })

  it("reports a built-in that belongs to another shader type", () => {
    const doc = `shader_type canvas_item;
void vertex() {
	ALBEDO = vec3(1.0);
}
`
    const found = diagnose(doc)
    assert.equal(found.length, 1)
    assert.equal(found[0].severity, "warning")
    expectMessage(found, /'ALBEDO' is not available in canvas_item shaders/)
  })

  it("reports stage built-ins inside ordinary functions and at the global level", () => {
    const doc = `shader_type spatial;
const float X = METALLIC;

void helper() {
	UV;
}
`
    const found = diagnose(doc)
    expectMessage(found, /'METALLIC' is not available in the global scope/)
    expectMessage(found, /'UV' is not available in ordinary functions/)
  })

  it("reports unknown shader types, render modes and hints", () => {
    const doc = `shader_type volumetrics;
render_mode blend_teleport;
uniform float x : hint_performance;
`
    const found = diagnose(doc)
    expectMessage(found, /Unknown shader type 'volumetrics'/)
    expectMessage(found, /'blend_teleport' is not a render mode for volumetrics shaders/)
    expectMessage(found, /Unknown uniform hint 'hint_performance'/)
    assert.deepEqual(severities(found), ["error", "warning", "warning"])
  })

  it("accepts every render mode spelling the engine defines", () => {
    const doc = `shader_type spatial;
render_mode unshaded, wireframe, depth_test_disabled, cull_disabled, diffuse_toon, specular_disabled;
`
    assert.equal(messages(diagnose(doc)), "")
  })

  it("reports assignments to read-only built-ins", () => {
    const doc = `shader_type spatial;
void fragment() {
	FRAGCOORD = vec4(0.0);
	FRAGCOORD.x = 1.0;
	FRAGCOORD++;
}
`
    const found = diagnose(doc)
    assert.equal(found.length, 3)
    for (const entry of found) expectMessage([entry], /'FRAGCOORD' is read-only/)
  })

  it("reports invalid stage function signatures", () => {
    const doc = `shader_type spatial;
vec3 fragment(vec3 input) {
	return input;
}
`
    const found = diagnose(doc)
    expectMessage(found, /The fragment stage function cannot take parameters/)
    expectMessage(found, /The fragment stage function must return void/)
  })

  it("reports restricted keywords only in the stages that reject them", () => {
    const vertex = `shader_type spatial;
void vertex() {
	discard;
}
`
    const fragment = vertex.replace("void vertex", "void fragment")
    expectMessage(diagnose(vertex), /'discard' is not available in the vertex function/)
    assert.deepEqual(messages(diagnose(fragment)), "")

    const particles = `shader_type particles;
varying vec3 offset;
`
    expectMessage(diagnose(particles), /'varying' is not available in particles shaders/)
  })

  it("reports fragment-only functions inside the vertex function", () => {
    const vertex = `shader_type spatial;
void vertex() {
\tfloat slope = dFdx(VERTEX.x);
}
`
    expectMessage(diagnose(vertex), /'dFdx' is not available in the vertex function/)
    assert.equal(messages(diagnose(vertex.replace("void vertex", "void fragment"))), "")
  })

  it("accepts macros and declared ALL_CAPS names", () => {
    const doc = `#define SPEED 2.0
#define APPLY(value) ((value) * SPEED)

shader_type spatial;

uniform float GAIN;

const float LIMIT = 4.0;

void fragment() {
	ALBEDO = vec3(APPLY(LIMIT) * GAIN);
}
`
    assert.equal(messages(diagnose(doc)), "")
  })

  it("skips shader type checks in include fragments", () => {
    const doc = `uniform sampler2D tex;

void helper() {
	ALBEDO = vec3(1.0);
	SOMETHING_FROM_INCLUDE = 1.0;
}
`
    assert.equal(messages(diagnose(doc)), "")
  })

  it("never reports more than maxDiagnostics entries", () => {
    const doc = `shader_type spatial;
void vertex() {
${Array.from({ length: 10 }, () => "\tALBEDO = vec3(1.0);").join("\n")}
}
`
    assert.equal(diagnose(doc, { maxDiagnostics: 3 }).length, 3)
  })
})

// ---------------------------------------------------------------------------
// Completion

describe("autocomplete", () => {
  it("suggests shader types after shader_type", () => {
    const found = labels("shader_type |")
    for (const type of ["spatial", "canvas_item", "particles", "sky", "fog", "texture_blit"]) {
      assert.ok(found.includes(type), `missing ${type} in ${found.join(", ")}`)
    }
  })

  it("only offers built-ins of the function the cursor is in", () => {
    const vertex = labels("shader_type spatial;\nvoid vertex() {\n\t|\n}\n")
    assert.ok(vertex.includes("VERTEX"))
    assert.ok(vertex.includes("CUSTOM0"))
    assert.ok(!vertex.includes("ALBEDO"))

    const fragment = labels("shader_type spatial;\nvoid fragment() {\n\t|\n}\n")
    assert.ok(fragment.includes("ALBEDO"))
    assert.ok(fragment.includes("FRAGCOORD"))
    assert.ok(!fragment.includes("CUSTOM0"))
  })

  it("offers the built-ins of every type in an include fragment", () => {
    const found = labels("void helper() {\n\t|\n}\n")
    assert.ok(found.includes("ALBEDO"))
    assert.ok(found.includes("COLOR"))
    assert.ok(found.includes("UVW"))
  })

  it("offers combined render mode names", () => {
    const found = labels("shader_type spatial;\nrender_mode |")
    assert.ok(found.includes("cull_back"))
    assert.ok(found.includes("depth_draw_opaque"))
    assert.ok(!found.includes("blend"))
    assert.ok(!found.includes("cull"))
  })

  it("offers stencil modes", () => {
    const found = labels("shader_type spatial;\nstencil_mode |")
    assert.ok(found.includes("read"))
    assert.ok(found.includes("compare_greater_or_equal"))
  })

  it("offers uniform hints, including argument snippets", () => {
    const found = complete("shader_type spatial;\nuniform sampler2D tex : |")
    const options = found.map((option) => option.label)
    assert.ok(options.includes("source_color"))
    assert.ok(options.includes("repeat_enable"))
    const range = found.find((option) => option.label === "hint_range")
    assert.ok(range && typeof range.apply === "function")
  })

  it("offers directives, pragmas and macros", () => {
    assert.ok(labels("#|").includes("#include"))
    assert.ok(labels("#import|").includes("#include"))
    assert.ok(labels("#pragma |").includes("disable_preprocessor"))
    assert.deepEqual(labels("#define USE_FOG 1\n#ifdef |"), ["USE_FOG"])
    assert.deepEqual(labels("#define USE_FOG 1\n#if defined(|"), ["USE_FOG"])
  })

  it("offers built-in functions with a call snippet", () => {
    const found = complete("shader_type spatial;\nvoid fragment() {\n\tmi|\n}\n")
    const mix = found.find((option) => option.label === "mix")
    assert.ok(mix, "mix is missing")
    assert.match(mix.detail, /mix\(/)
    assert.equal(typeof mix.apply, "function")
  })

  it("hides fragment-only functions in vertex but offers them in fragment", () => {
    const vertex = labels("shader_type spatial;\nvoid vertex() {\n\t|\n}\n")
    assert.ok(!vertex.includes("dFdx"))
    assert.ok(vertex.includes("mix"))
    const fragment = labels("shader_type spatial;\nvoid fragment() {\n\t|\n}\n")
    assert.ok(fragment.includes("dFdx"))
  })

  it("offers declared names and user types", () => {
    const doc = `shader_type spatial;

struct Surface {
	vec3 normal;
};

uniform float wetness;

float remap_value(float v) {
	return v;
}

void fragment() {
	|
}
`
    const found = labels(doc)
    assert.ok(found.includes("Surface"))
    assert.ok(found.includes("wetness"))
    assert.ok(found.includes("remap_value"))
  })

  it("does not offer language completions inside comments or directives", () => {
    assert.deepEqual(labels("// |"), [])
    assert.deepEqual(labels("shader_type spatial;\n#if |"), [])
  })
})

// ---------------------------------------------------------------------------
// Hover

describe("hover", () => {
  it("describes built-in variables with their stage", () => {
    const doc = `shader_type spatial;
void fragment() {
	ALBEDO = vec3(1.0);
}
`
    const { state, pos } = middle(doc, "ALBEDO")
    const found = describeHover(state, pos)
    assert.ok(found)
    assert.equal(found.title, "vec3 ALBEDO")
    assert.match(found.lines.join(" "), /fragment function/)
  })

  it("marks read-only built-ins", () => {
    const doc = `shader_type spatial;
void fragment() {
	FRAGCOORD;
}
`
    const fragcoord = middle(doc, "FRAGCOORD")
    const found = describeHover(fragcoord.state, fragcoord.pos)
    assert.ok(found)
    assert.equal(found.title, "const vec4 FRAGCOORD")
    assert.match(found.lines.join(" "), /Read-only/)
  })

  it("describes built-in functions and shader types", () => {
    const fn = middle(`shader_type spatial;\nvoid fragment() {\n\tvec3 x = mix(vec3(0.0), vec3(1.0), 0.5);\n}\n`, "mix")
    const fnHover = describeHover(fn.state, fn.pos)
    assert.ok(fnHover)
    assert.equal(fnHover.title, "mix()")
    assert.ok(fnHover.lines.some((line) => line.includes("mix(")))

    const type = middle("shader_type spatial;", "spatial")
    const typeHover = describeHover(type.state, type.pos)
    assert.ok(typeHover)
    assert.equal(typeHover.title, "shader_type spatial")
    assert.match(typeHover.lines[0], /fragment, light, vertex/)
  })

  it("has nothing to say about ordinary names", () => {
    const { state, pos } = middle("shader_type spatial;\nvoid fragment() {\n\tfloat wetness = 1.0;\n}\n", "wetness")
    assert.equal(describeHover(state, pos), null)
  })
})

// ---------------------------------------------------------------------------
// Shared analysis

describe("analysis helpers", () => {
  it("finds the stage of a position", () => {
    const doc = `shader_type spatial;

void helper() {
	VERTEX;
}

void vertex() {
	VERTEX;
}
`
    const state = makeState(doc)
    assert.equal(stageAt(state, doc.indexOf("VERTEX") + 1), null)
    assert.equal(stageAt(state, doc.lastIndexOf("VERTEX") + 1), "vertex")
  })

  it("collects macros and declared names", () => {
    const doc = `#define SCALE 2.0
shader_type spatial;
uniform float wetness;
struct Surface { vec3 normal; };
float helper() { return wetness; }
`
    const info = documentInfo(makeState(doc))
    assert.ok(info.macros.has("SCALE"))
    assert.ok(info.declared.has("wetness"))
    assert.ok(info.declared.has("Surface"))
    assert.ok(info.declared.has("helper"))
    assert.equal(info.type, "spatial")
  })

  it("exposes stage filtered built-in lists", () => {
    const stage = availableBuiltins("spatial", "fragment").map((entry) => entry.name)
    assert.ok(stage.includes("ALBEDO"))
    assert.ok(stage.includes("TIME"))
    assert.ok(!stage.includes("CUSTOM0"))
  })
})

// ---------------------------------------------------------------------------
// Preprocessor and macros

describe("preprocessor", () => {
  it("collects object-like and function-like macros", () => {
    const doc = `#define HIGH 1
#define SCALE(x, k) ((x) * (k))
#define EMPTY
`
    const defs = collectMacroDefinitions(makeState(doc))
    assert.deepEqual(defs.get("HIGH"), { name: "HIGH", params: null, body: "1" })
    assert.deepEqual(defs.get("SCALE"), { name: "SCALE", params: ["x", "k"], body: "((x) * (k))" })
    assert.deepEqual(defs.get("EMPTY"), { name: "EMPTY", params: null, body: "" })
  })

  it("expands macros iteratively, with arguments and token pasting", () => {
    const defs = new Map([
      ["DOUBLE", { name: "DOUBLE", params: ["x"], body: "((x) + (x))" }],
      ["QUAD", { name: "QUAD", params: ["x"], body: "DOUBLE(DOUBLE(x))" }],
      ["JOIN", { name: "JOIN", params: ["a", "b"], body: "a##b" }],
    ])
    assert.equal(
      expandMacros("QUAD(3)", defs).replace(/\s+/gu, " "),
      " (( ((3) + (3)) ) + ( ((3) + (3)) )) ",
    )
    assert.equal(expandMacros("JOIN(foo, bar)", defs).trim(), "foobar")
    assert.equal(expandMacros("DOUBLE(1, 2)", defs), "DOUBLE(1, 2)") // wrong arity: left alone
  })

  it("evaluates conditions like the engine", () => {
    const defs = new Map([["HIGH", { name: "HIGH", params: null, body: "2" }]])
    assert.equal(evaluateCondition("defined(HIGH)", defs, false), true)
    assert.equal(evaluateCondition("defined(MISSING)", defs, false), false)
    assert.equal(evaluateCondition("defined(MISSING)", defs, true), null) // an include may define it
    assert.equal(evaluateCondition("HIGH > 1 && defined(HIGH) || 0", defs, false), true)
    assert.equal(evaluateCondition("RENDERER_FORWARD_PLUS == 2", defs, false), true)
    assert.equal(evaluateCondition("SOMETHING_ELSE", defs, false), null)
    assert.equal(evaluateCondition("1 / 0", defs, false), null)
  })

  it("finds provably inactive branches and skips their diagnostics", () => {
    const doc = `#define HIGH 1
shader_type spatial;
#if defined(HIGH)
void fragment() {
	ALBEDO = vec3(1.0);
}
#else
void vertex() {
	ALBEDO = vec3(0.0);
}
#endif
`
    const state = makeState(doc)
    const ranges = inactiveRanges(state)
    assert.equal(ranges.length, 1)
    assert.match(doc.slice(ranges[0].from, ranges[0].to), /void vertex/)
    // ALBEDO in vertex would be an error anywhere else; here it is skipped.
    assert.equal(messages(diagnose(doc)), "")
  })

  it("warns about juxtaposed expressions with no branch between them", () => {
    const missing = diagnose("shader_type spatial;\nvoid fragment() {\n\tfloat x = 1.0\n\tALBEDO = vec3(1.0);\n}\n")
    expectMessage(missing, /no preprocessor branch between them/)
    const split = diagnose(
      "shader_type spatial;\nvoid fragment() {\n\tfloat x =\n#if A\n1.0\n#else\n2.0\n#endif\n;\n}\n",
    )
    assert.equal(messages(split), "")
  })

  it("describes macros on hover, with their expansion", () => {
    const doc = `#define APPLY(v) ((v) * 2.0)
shader_type spatial;
void fragment() {
	ALBEDO = vec3(APPLY(0.5));
}
`
    const at = { state: makeState(doc), pos: doc.lastIndexOf("APPLY") + 2 }
    const found = describeHover(at.state, at.pos)
    assert.ok(found)
    assert.match(found.lines.join(" "), /#define APPLY\(v\)/)
    assert.match(found.lines.join(" "), /Expands to:.*0\.5/)
  })

  it("completes macros, with argument placeholders for function-like ones", () => {
    const doc = `#define APPLY(v) ((v) * 2.0)
#define GAIN 3.0
shader_type spatial;
void fragment() {
	AP|
}
`
    const options = complete(doc)
    const apply = options.find((option) => option.label === "APPLY")
    assert.ok(apply && typeof apply.apply === "function")
    assert.ok(options.some((option) => option.label === "GAIN"))
  })
})

// ---------------------------------------------------------------------------
// Built-in decorations

describe("built-in decorations", () => {
  const marksOf = (doc) => gdshaderMarks(makeState(doc))
  const markFor = (doc, name) => {
    // A declared name is only a BuiltinVariable node at its usages, not at
    // the declaration, so scan every occurrence.
    for (let at = doc.indexOf(name); at >= 0; at = doc.indexOf(name, at + 1)) {
      const mark = marksOf(doc).find((entry) => entry.from <= at && at < entry.to)
      if (mark) return mark
    }
    return undefined
  }

  it("marks built-ins valid at their position", () => {
    const doc = "shader_type spatial;\nvoid fragment() {\n\tALBEDO = vec3(1.0);\n}\n"
    assert.equal(markFor(doc, "ALBEDO").className, "cm-gdshader-builtin")
  })

  it("marks wrong-stage and other-type built-ins differently", () => {
    const wrongStage = "shader_type spatial;\nvoid vertex() {\n\tALBEDO = vec3(1.0);\n}\n"
    assert.equal(markFor(wrongStage, "ALBEDO").className, "cm-gdshader-builtin-wrong-stage")
    const otherType = "shader_type canvas_item;\nvoid fragment() {\n\tALBEDO = vec3(1.0);\n}\n"
    assert.equal(markFor(otherType, "ALBEDO").className, "cm-gdshader-builtin-other-type")
  })

  it("does not call declared ALL_CAPS names built-ins", () => {
    const doc = "shader_type spatial;\nuniform float GAIN;\nvoid fragment() {\n\tALBEDO = vec3(GAIN);\n}\n"
    assert.equal(markFor(doc, "GAIN").className, "cm-gdshader-declared-name")
    assert.equal(markFor(doc, "ALBEDO").className, "cm-gdshader-builtin")
  })

  it("marks names that are neither declared nor built-ins as unknown", () => {
    const doc = "shader_type spatial;\nvoid fragment() {\n\tSOMEWHERE = vec3(1.0);\n}\n"
    assert.equal(markFor(doc, "SOMEWHERE").className, "cm-gdshader-unknown-name")
  })

  it("dims inactive branches", () => {
    const doc = "#define HIGH 1\n#if defined(HIGH)\nuniform float a;\n#else\nuniform float b;\n#endif\n"
    const inactive = marksOf(doc).filter((mark) => mark.className === "cm-gdshader-inactive")
    assert.equal(inactive.length, 1)
    assert.match(doc.slice(inactive[0].from, inactive[0].to), /uniform float b/)
  })
})

// ---------------------------------------------------------------------------
// Hint compatibility

describe("uniform hint compatibility", () => {
  it("reports sampler hints on non-sampler uniforms and vice versa", () => {
    const doc = `shader_type spatial;
uniform float tex : filter_linear;
uniform sampler2D noise : hint_range(0.0, 1.0, 0.1);
`
    const found = diagnose(doc)
    expectMessage(found, /'filter_linear' only applies to sampler uniforms, not 'float'/)
    expectMessage(found, /'hint_range' only applies to numeric uniforms, not 'sampler2D'/)
    assert.equal(messages(diagnose("shader_type spatial;\nuniform sampler2D t : filter_linear, repeat_enable;\n")), "")
  })

  it("reports hint_range without three numeric arguments", () => {
    const found = diagnose("shader_type spatial;\nuniform float x : hint_range(0.0, 1.0);\n")
    expectMessage(found, /hint_range expects three numeric arguments/)
    assert.equal(messages(diagnose("shader_type spatial;\nuniform float x : hint_range(-1.0, PI, 0.1);\n")), "")
  })

  it("reports instance_index on a plain uniform", () => {
    const found = diagnose("shader_type spatial;\nuniform float x : instance_index;\n")
    expectMessage(found, /requires an instance uniform/)
    assert.equal(messages(diagnose("shader_type spatial;\ninstance uniform float x : instance_index;\n")), "")
  })
})

// ---------------------------------------------------------------------------
// Public surface

describe("public API", () => {
  it("returns a LanguageSupport with extensions by default", () => {
    const support = gdshader()
    assert.ok(Array.isArray(support.extension) || support.extension)
  })

  it("can disable individual features", () => {
    const support = gdshader({ autocomplete: false, hover: false, lint: false })
    assert.ok(support)
    assert.equal(typeof gdshaderLinter, "function")
  })
})
