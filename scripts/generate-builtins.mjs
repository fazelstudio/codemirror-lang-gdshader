// Generates src/builtins.js from the Godot engine sources.
//
// Usage: node scripts/generate-builtins.mjs
//
// The script reads the engine files from `.scratch/reference/` when they are
// present (the copies used while developing this package) and otherwise
// downloads them from the Godot repository at the pinned tag. Both paths
// produce the same data: the downloaded tag is what `.scratch/reference/`
// contains.
import fs from "node:fs"
import path from "node:path"

const GODOT_TAG = "4.8-stable"
const ROOT = path.resolve(import.meta.dirname, "..")
const CACHE = path.join(ROOT, ".scratch", "reference")
const OUT = path.join(ROOT, "src", "builtins.js")

const FILES = {
  shader_types: "servers/rendering/shader_types.cpp",
  shader_language: "servers/rendering/shader_language.cpp",
}

async function readSource(name, repoPath) {
  const cached = path.join(CACHE, path.basename(repoPath))
  if (fs.existsSync(cached)) return fs.readFileSync(cached, "utf8")
  const url = `https://raw.githubusercontent.com/godotengine/godot/${GODOT_TAG}/${repoPath}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`GET ${url} -> ${response.status}`)
  return response.text()
}

const TYPES = {
  TYPE_VOID: "void",
  TYPE_BOOL: "bool",
  TYPE_BVEC2: "bvec2",
  TYPE_BVEC3: "bvec3",
  TYPE_BVEC4: "bvec4",
  TYPE_IVEC2: "ivec2",
  TYPE_IVEC3: "ivec3",
  TYPE_IVEC4: "ivec4",
  TYPE_UVEC2: "uvec2",
  TYPE_UVEC3: "uvec3",
  TYPE_UVEC4: "uvec4",
  TYPE_VEC2: "vec2",
  TYPE_VEC3: "vec3",
  TYPE_VEC4: "vec4",
  TYPE_MAT2: "mat2",
  TYPE_MAT3: "mat3",
  TYPE_MAT4: "mat4",
  TYPE_FLOAT: "float",
  TYPE_INT: "int",
  TYPE_UINT: "uint",
  TYPE_SAMPLER2D: "sampler2D",
  TYPE_ISAMPLER2D: "isampler2D",
  TYPE_USAMPLER2D: "usampler2D",
  TYPE_SAMPLER2DARRAY: "sampler2DArray",
  TYPE_ISAMPLER2DARRAY: "isampler2DArray",
  TYPE_USAMPLER2DARRAY: "usampler2DArray",
  TYPE_SAMPLER3D: "sampler3D",
  TYPE_ISAMPLER3D: "isampler3D",
  TYPE_USAMPLER3D: "usampler3D",
  TYPE_SAMPLERCUBE: "samplerCube",
  TYPE_SAMPLERCUBEARRAY: "samplerCubeArray",
  TYPE_SAMPLEREXT: "samplerExternalOES",
}

function typeName(id) {
  const key = id.replace(/^ShaderLanguage::/, "")
  const name = TYPES[key]
  if (!name) throw new Error(`Unknown data type: ${id}`)
  return name
}

const MODE_NAMES = {
  SHADER_SPATIAL: "spatial",
  SHADER_CANVAS_ITEM: "canvas_item",
  SHADER_PARTICLES: "particles",
  SHADER_SKY: "sky",
  SHADER_FOG: "fog",
  SHADER_TEXTURE_BLIT: "texture_blit",
}

// `shader_modes[RSE::SHADER_SPATIAL].functions["vertex"].built_ins["X"] = ...;`
const BUILTIN_RE =
  /shader_modes\[RSE::(SHADER_[A-Z_]+)\]\.functions\["([a-z_]+)"\]\.built_ins\["([A-Za-z0-9_]+)"\]\s*=\s*(.+?);/
const MAIN_RE =
  /shader_modes\[RSE::(SHADER_[A-Z_]+)\]\.functions\["([a-z_]+)"\]\.main_function\s*=\s*true;/
const MODE_RE =
  /shader_modes\[RSE::(SHADER_[A-Z_]+)\]\.modes\.push_back\(\{(.*)\}\);/
const STAGE_FUNC_RE =
  /shader_modes\[RSE::(SHADER_[A-Z_]+)\]\.functions\["([a-z_]+)"\]\.stage_functions\["([A-Za-z0-9_]+)"\]\s*=\s*([A-Za-z0-9_]+);/

function parseShaderTypes(source) {
  const shaderTypes = []
  for (const match of source.matchAll(/shader_types_list\.push_back\("([a-z_]+)"\);/gu)) {
    shaderTypes.push(match[1])
  }
  return shaderTypes
}

function parseBuiltins(source, shaderTypes) {
  // builtins[type][stage][NAME] = { type, const }
  const builtins = {}
  for (const type of shaderTypes) builtins[type] = {}
  for (const match of source.matchAll(new RegExp(BUILTIN_RE.source, "gu"))) {
    const [, mode, stage, name, value] = match
    const type = MODE_NAMES[mode]
    if (!type) throw new Error(`Unknown shader mode: ${mode}`)
    const builtin = /(TYPE_[A-Z0-9_]+)/u.exec(value)
    if (!builtin) throw new Error(`Cannot read built-in type: ${value}`)
    ;(builtins[type][stage] ||= {})[name] = {
      type: typeName(builtin[1]),
      const: /^const(?:vt|t)\(/u.test(value.trim()),
    }
  }
  return builtins
}

function parseStageFunctions(source, shaderTypes) {
  const entryPoints = {}
  for (const type of shaderTypes) entryPoints[type] = new Set()
  for (const match of source.matchAll(new RegExp(MAIN_RE.source, "gu"))) {
    const [, mode, stage] = match
    const type = MODE_NAMES[mode]
    if (!type) throw new Error(`Unknown shader mode: ${mode}`)
    entryPoints[type].add(stage)
  }

  // Stage helpers are built in a local variable that is then attached to one or
  // more stages, e.g.
  //   StageFunctionInfo func;
  //   func.arguments.push_back(StageFunctionInfo::Argument("sdf_pos", TYPE_VEC2));
  //   func.return_type = TYPE_FLOAT;
  //   ...functions["fragment"].stage_functions["texture_sdf"] = func;
  //   func.return_type = TYPE_VEC2;
  //   ...functions["fragment"].stage_functions["sdf_to_screen_uv"] = func;
  // Reading the file as a script keeps track of the variable state at each
  // attachment point, which handles helpers that reuse the same variable.
  const helpers = {}
  for (const type of shaderTypes) helpers[type] = {}

  const local = {}
  for (const line of source.split("\n")) {
    const declared = /StageFunctionInfo\s+([A-Za-z0-9_]+);/u.exec(line)
    if (declared) {
      local[declared[1]] = { returns: "void", args: [] }
      continue
    }
    const argument =
      /([A-Za-z0-9_]+)\.arguments\.push_back\((?:ShaderLanguage::)?StageFunctionInfo::Argument\("([A-Za-z0-9_]+)",\s*(?:ShaderLanguage::)?(TYPE_[A-Z0-9_]+)\)\)/u.exec(
        line,
      )
    if (argument) {
      local[argument[1]]?.args.push({ name: argument[2], type: typeName(argument[3]) })
      continue
    }
    const returns = /([A-Za-z0-9_]+)\.return_type\s*=\s*(?:ShaderLanguage::)?(TYPE_[A-Z0-9_]+)/u.exec(
      line,
    )
    if (returns) {
      if (local[returns[1]]) local[returns[1]].returns = typeName(returns[2])
      continue
    }
    const attach =
      /shader_modes\[RSE::(SHADER_[A-Z_]+)\]\.functions\["([a-z_]+)"\]\.stage_functions\["([A-Za-z0-9_]+)"\]\s*=\s*([A-Za-z0-9_]+);/u.exec(
        line,
      )
    if (attach) {
      const type = MODE_NAMES[attach[1]]
      if (!type) throw new Error(`Unknown shader mode: ${attach[1]}`)
      const info = local[attach[4]]
      if (!info) throw new Error(`Unknown StageFunctionInfo variable: ${attach[4]}`)
      ;(helpers[type][attach[2]] ||= []).push({ name: attach[3], ...info })
    }
  }

  const entry = {}
  for (const type of shaderTypes) entry[type] = [...entryPoints[type]].sort()
  return { entry, helpers }
}

function parseRenderModes(source, shaderTypes) {
  const modes = {}
  for (const type of shaderTypes) modes[type] = []
  for (const match of source.matchAll(new RegExp(MODE_RE.source, "gu"))) {
    const [, mode, body] = match
    const type = MODE_NAMES[mode]
    if (!type) throw new Error(`Unknown shader mode: ${mode}`)
    const parts = [...body.matchAll(/"([^"]*)"/gu)].map((part) => part[1])
    const [name, ...values] = parts
    modes[type].push({ name, values })
  }
  return modes
}

function parseBuiltinFunctions(source) {
  const start = source.indexOf("ShaderLanguage::builtin_func_defs[] = {")
  if (start < 0) throw new Error("builtin_func_defs not found")
  const end = source.indexOf("};", start)
  const body = source.slice(start, end)
  const functions = []
  for (const match of body.matchAll(
    /\{\s*"([^"]+)",\s*(?:ShaderLanguage::)?(TYPE_[A-Z0-9_]+),\s*\{([^}]*)\},\s*\{([^}]*)\},\s*(TAG_[A-Z_]+),\s*(true|false)\s*\}/gu,
  )) {
    const [, name, returns, args, names, tag, highEnd] = match
    const argTypes = [...args.matchAll(/(TYPE_[A-Z0-9_]+)/gu)]
      .map((arg) => typeName(arg[1]))
      .filter((arg) => arg !== "void")
    const argNames = [...names.matchAll(/"([^"]*)"/gu)].map((arg) => arg[1])
    functions.push({
      name,
      returns: typeName(returns),
      args: argTypes.map((type, index) => ({ name: argNames[index] || "", type })),
      out: [],
      array: tag === "TAG_ARRAY",
      highEnd: highEnd === "true",
    })
  }
  return functions
}

function parseOutArgs(source) {
  const start = source.indexOf("ShaderLanguage::builtin_func_out_args[] = {")
  const end = source.indexOf("};", start)
  const body = source.slice(start, end)
  const out = {}
  for (const match of body.matchAll(/\{\s*"([^"]+)",\s*\{\s*(-?\d+),\s*(-?\d+)\s*\}\s*\}/gu)) {
    out[match[1]] = [Number(match[2]), Number(match[3])].filter((index) => index >= 0)
  }
  return out
}

function parseFragOnly(source) {
  const start = source.indexOf("ShaderLanguage::frag_only_func_defs[] = {")
  const end = source.indexOf("};", start)
  const body = source.slice(start, end)
  return new Set([...body.matchAll(/\{\s*"([^"]+)"\s*\}/gu)].map((match) => match[1]))
}

// The keyword list is the authoritative spelling of every keyword, type,
// qualifier and hint. Keep it in the generated file so the grammar's node names
// and the completion lists cannot drift from the engine.
function parseKeywords(source) {
  const start = source.indexOf("const ShaderLanguage::KeyWord ShaderLanguage::keyword_list[] = {")
  const end = source.indexOf("};", start)
  const body = source.slice(start, end)
  const keywords = []
  const restrictions = {}
  for (const match of body.matchAll(
    /\{\s*(TK_[A-Z0-9_]+),\s*"([^"]+)",\s*[^,]+,\s*\{([^}]*)\},\s*\{([^}]*)\}\s*\}/gu,
  )) {
    const [, token, word, types, functions] = match
    keywords.push({ token, word })
    const disabledTypes = [...types.matchAll(/"([^"]+)"/gu)].map((entry) => entry[1])
    const disabledFunctions = [...functions.matchAll(/"([^"]+)"/gu)].map((entry) => entry[1])
    if (disabledTypes.length || disabledFunctions.length) {
      restrictions[word] = { types: disabledTypes, functions: disabledFunctions }
    }
  }
  return { keywords, restrictions }
}

const isHint = (token) =>
  /^TK_HINT_/u.test(token) || /^TK_FILTER_/u.test(token) || /^TK_REPEAT_/u.test(token)

const isQualifier = (token) =>
  /^TK_INTERPOLATION_/u.test(token) || /^TK_PRECISION_/u.test(token) || /^TK_ARG_/u.test(token)

const DECLARATIONS = new Set([
  "TK_UNIFORM",
  "TK_UNIFORM_GROUP",
  "TK_VARYING",
  "TK_CONST",
  "TK_STRUCT",
  "TK_SHADER_TYPE",
  "TK_RENDER_MODE",
  "TK_STENCIL_MODE",
  "TK_INSTANCE",
  "TK_GLOBAL",
])

const isControl = (token) => /^TK_CF_/u.test(token)

function unique(words) {
  return [...new Set(words)]
}

function formatFunctions(functions) {
  const lines = []
  for (const fn of functions) {
    const extra = [`out: [${fn.out.join(", ")}]`]
    if (fn.array) extra.push("array: true")
    if (fn.highEnd) extra.push("highEnd: true")
    if (fn.fragOnly) extra.push("fragOnly: true")
    lines.push(
      `  { name: ${JSON.stringify(fn.name)}, returns: ${JSON.stringify(fn.returns)}, args: [${fn.args
        .map((arg) => `{ name: ${JSON.stringify(arg.name)}, type: ${JSON.stringify(arg.type)} }`)
        .join(", ")}], ${extra.join(", ")} },`,
    )
  }
  return lines.join("\n")
}

async function main() {
  const shaderTypesSource = await readSource(FILES.shader_types, FILES.shader_types)
  const shaderLanguageSource = await readSource(FILES.shader_language, FILES.shader_language)

  const shaderTypes = parseShaderTypes(shaderTypesSource)
  const builtins = parseBuiltins(shaderTypesSource, shaderTypes)
  const { entry, helpers } = parseStageFunctions(shaderTypesSource, shaderTypes)
  const renderModes = parseRenderModes(shaderTypesSource, shaderTypes)
  const builtinFunctions = parseBuiltinFunctions(shaderLanguageSource)
  const outArgs = parseOutArgs(shaderLanguageSource)
  const fragOnly = parseFragOnly(shaderLanguageSource)
  for (const fn of builtinFunctions) {
    const out = outArgs[fn.name]
    if (out) fn.out = out
    if (fragOnly.has(fn.name)) fn.fragOnly = true
  }
  const { keywords, restrictions } = parseKeywords(shaderLanguageSource)
  const keywordWords = keywords.map((keyword) => keyword.word)

  const groups = {
    types: unique(keywords.filter((keyword) => /^TK_TYPE_/u.test(keyword.token)).map((k) => k.word)),
    hints: unique(keywords.filter((keyword) => isHint(keyword.token)).map((k) => k.word)),
    qualifiers: unique(keywords.filter((keyword) => isQualifier(keyword.token)).map((k) => k.word)),
    declarations: unique(
      keywords.filter((keyword) => DECLARATIONS.has(keyword.token)).map((k) => k.word),
    ),
    control: unique(keywords.filter((keyword) => isControl(keyword.token)).map((k) => k.word)),
    literals: unique(
      keywords.filter((keyword) => /^TK_(TRUE|FALSE)$/u.test(keyword.token)).map((k) => k.word),
    ),
  }

  const builtinsLines = []
  for (const type of shaderTypes) {
    builtinsLines.push(`  ${type}: {`)
    for (const stage of Object.keys(builtins[type]).sort()) {
      const entries = builtins[type][stage]
      const names = Object.keys(entries).sort()
      builtinsLines.push(`    ${stage}: {`)
      for (const name of names) {
        const info = entries[name]
        builtinsLines.push(
          `      ${name}: { type: ${JSON.stringify(info.type)}, const: ${info.const} },`,
        )
      }
      builtinsLines.push("    },")
    }
    builtinsLines.push("  },")
  }

  const helperLines = []
  for (const type of shaderTypes) {
    if (!Object.keys(helpers[type]).length) continue
    helperLines.push(`  ${type}: {`)
    for (const stage of Object.keys(helpers[type]).sort()) {
      helperLines.push(
        `    ${stage}: [${helpers[type][stage]
          .map(
            (helper) =>
              `{ name: ${JSON.stringify(helper.name)}, returns: ${JSON.stringify(
                helper.returns,
              )}, args: [${helper.args
                .map((arg) => `{ name: ${JSON.stringify(arg.name)}, type: ${JSON.stringify(arg.type)} }`)
                .join(", ")}] }`,
          )
          .join(", ")}],`,
      )
    }
    helperLines.push("  },")
  }

  const modeLines = []
  for (const type of shaderTypes) {
    modeLines.push(`  ${type}: [`)
    for (const mode of renderModes[type]) {
      modeLines.push(
        `    { name: ${JSON.stringify(mode.name)}, values: [${mode.values
          .map((value) => JSON.stringify(value))
          .join(", ")}] },`,
      )
    }
    modeLines.push("  ],")
  }

  const output = `// Generated by scripts/generate-builtins.mjs from Godot ${GODOT_TAG}.
// Do not edit by hand; run \`npm run generate:builtins\` instead.
//
// Sources:
//   servers/rendering/shader_types.cpp     (built-ins, stages, render modes)
//   servers/rendering/shader_language.cpp  (built-in functions, keywords)

export const godotVersion = ${JSON.stringify(GODOT_TAG.replace(/-stable$/, ""))}

/** Every \`shader_type\` the engine accepts. */
export const shaderTypes = [${shaderTypes.map((type) => JSON.stringify(type)).join(", ")}]

/** Entry point functions defined by each shader type. */
export const stageFunctions = {
${shaderTypes.map((type) => `  ${type}: [${entry[type].map((stage) => JSON.stringify(stage)).join(", ")}],`).join("\n")}
}

/**
 * Built-in variables per shader type. "global" is available in every function,
 * "constants" holds the read-only constants; the remaining keys are the entry
 * point stages and only exist inside that function.
 */
export const builtins = {
${builtinsLines.join("\n")}
}

/** Extra functions that only exist inside one stage. */
export const stageHelpers = {
${helperLines.join("\n")}
}

/** Built-in functions and constructors. */
export const builtinFunctions = [
${formatFunctions(builtinFunctions)}
]

/** \`render_mode\` keywords per shader type; \`values\` lists the options. */
export const renderModes = {
${modeLines.join("\n")}
}

/** Every keyword in the language, in engine order. */
export const keywords = [${keywordWords.map((keyword) => JSON.stringify(keyword)).join(", ")}]

/** The keyword groups the highlighter and completion use. */
export const keywordGroups = {
  types: [${groups.types.map((word) => JSON.stringify(word)).join(", ")}],
  hints: [${groups.hints.map((word) => JSON.stringify(word)).join(", ")}],
  qualifiers: [${groups.qualifiers.map((word) => JSON.stringify(word)).join(", ")}],
  declarations: [${groups.declarations.map((word) => JSON.stringify(word)).join(", ")}],
  control: [${groups.control.map((word) => JSON.stringify(word)).join(", ")}],
  literals: [${groups.literals.map((word) => JSON.stringify(word)).join(", ")}],
}

/**
 * Where a keyword is not allowed. \`types\` lists shader types that reject it,
 * \`functions\` lists function names inside which it is rejected.
 */
export const keywordRestrictions = {
${Object.keys(restrictions)
  .map(
    (word) =>
      `  ${JSON.stringify(word)}: { types: [${restrictions[word].types
        .map((type) => JSON.stringify(type))
        .join(", ")}], functions: [${restrictions[word].functions
        .map((fn) => JSON.stringify(fn))
        .join(", ")}] },`,
  )
  .join("\n")}
}
`

  fs.writeFileSync(OUT, output)
  console.log(
    `Wrote ${path.relative(ROOT, OUT)}: ${shaderTypes.length} shader types, ` +
      `${builtinFunctions.length} built-in functions, ${Object.keys(builtins).length} built-in tables`,
  )
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
