// Shared, shader-type aware lookups used by completion, validation and hover.
//
// The data itself is generated from the Godot engine sources (see
// scripts/generate-builtins.mjs); this module only shapes it for the editor.

import { syntaxTree } from "@codemirror/language"
import { collectMacroDefinitions } from "./preprocessor.js"
import {
  builtinFunctions,
  builtins,
  keywords,
  keywordGroups,
  renderModes,
  shaderTypes,
  stageFunctions,
  stageHelpers,
} from "./builtins.js"

const ALL_TYPES = "__all__"

const infoCache = new WeakMap()

/**
 * The `shader_type` declared by the file, or null for an include fragment.
 * @param {import("@codemirror/state").EditorState} state
 * @returns {string | null}
 */
export function shaderTypeOf(state) {
  const doc = state.doc
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "ShaderTypeDecl") {
      const name = node.getChild("ShaderTypeName")
      if (name) return doc.sliceString(name.from, name.to)
    }
  }
  return null
}

function startOfFunction(node) {
  return node.name === "FunctionDecl" ? node : null
}

/**
 * The enclosing `FunctionDecl` of a position, if any.
 * @param {import("@codemirror/state").EditorState} state
 * @param {number} pos
 */
export function enclosingFunction(state, pos) {
  let node = syntaxTree(state).resolveInner(pos, -1)
  while (node) {
    const fn = startOfFunction(node)
    if (fn) return fn
    node = node.parent
  }
  return null
}

/**
 * The stage entry point that contains `pos` (`fragment`, `vertex`, ...), or
 * null inside an ordinary function or at the top level.
 * @param {import("@codemirror/state").EditorState} state
 * @param {number} pos
 * @param {string | null} [type]
 */
export function stageAt(state, pos, type = shaderTypeOf(state)) {
  if (!type) return null
  const fn = enclosingFunction(state, pos)
  if (!fn) return null
  const name = fn.getChild("FunctionName")
  if (!name) return null
  const text = state.doc.sliceString(name.from, name.to)
  return stageFunctions[type]?.includes(text) ? text : null
}

/**
 * Names declared by the document: uniforms, variables, parameters, functions,
 * structs and macros. Used to avoid treating user names as unknown built-ins
 * and to offer them in completion.
 * @param {import("@codemirror/state").EditorState} state
 */
export function documentInfo(state) {
  const cached = infoCache.get(state)
  if (cached) return cached

  const doc = state.doc
  const macros = new Set()
  const declared = new Set()
  const variables = []
  const functions = []
  const types = []
  const constants = []

  const text = (node) => doc.sliceString(node.from, node.to)
  const add = (list, node) => {
    const name = text(node)
    if (!name) return
    if (list.some((entry) => entry.label === name)) return
    list.push({ label: name, node })
  }

  syntaxTree(state).iterate({
    enter(node) {
      switch (node.name) {
        case "ShaderTypeDecl":
          // The type name is not an identifier that can be referenced.
          return false
        case "DefineDirective": {
          const name = node.node.getChild("MacroName")
          if (name) {
            macros.add(text(name))
            add(constants, name)
          }
          return false
        }
        case "UndefDirective":
        case "IfdefDirective":
        case "IfndefDirective":
          return false
        case "FunctionName": {
          const name = text(node.node)
          declared.add(name)
          add(functions, node.node)
          return
        }
        case "StructName": {
          const name = text(node.node)
          declared.add(name)
          add(types, node.node)
          return
        }
        case "VariableName": {
          const name = text(node.node)
          declared.add(name)
          add(variables, node.node)
          return
        }
        case "MacroName":
          macros.add(text(node.node))
          return
        default:
          return
      }
    },
  })

  const info = {
    type: shaderTypeOf(state),
    macros,
    macroDefs: collectMacroDefinitions(state),
    declared,
    variables,
    functions,
    types,
    constants,
    get all() {
      return [...variables, ...functions, ...types, ...constants]
    },
  }
  infoCache.set(state, info)
  return info
}

/** A readable signature for one built-in overload. */
export function signature(fn) {
  return `${fn.returns} ${fn.name}(${fn.args.map((arg) => arg.type).join(", ")})`
}

const byName = new Map()
for (const fn of builtinFunctions) {
  const list = byName.get(fn.name) || []
  list.push(fn)
  byName.set(fn.name, list)
}

/** All overloads of a built-in function, or an empty list. */
export function functionOverloads(name) {
  return byName.get(name) || []
}

/** `true` when `name` is a built-in function or constructor. */
export function isBuiltinFunction(name) {
  return byName.has(name)
}

/**
 * Built-in variables available at `stage` for `type`, in completion order.
 * Without a shader type (an include fragment) the union of every type is
 * returned, which is the closest thing to a correct answer.
 * @param {string | null} type
 * @param {string | null} stage
 * @returns {{ name: string, type: string, const: boolean, stage: string, boost: number }[]}
 */
export function availableBuiltins(type, stage) {
  const result = []
  const seen = new Set()
  const types = type && builtins[type] ? [type] : shaderTypes
  for (const key of types) {
    const tables = builtins[key]
    if (!tables) continue
    // Without a shader type (an include fragment) there is no stage to filter
    // by, so the union of every table is offered. With a type the stage decides
    // what is visible, and the global scope only sees `global`/`constants`.
    const order = !type
      ? Object.keys(tables)
      : ["global", "constants", stage].filter(Boolean)
    for (const table of order) {
      const entries = tables[table]
      if (!entries) continue
      for (const name of Object.keys(entries)) {
        if (seen.has(name)) continue
        seen.add(name)
        const info = entries[name]
        let boost = 1
        if (table === stage) boost = 3
        else if (table === "global") boost = 2
        else if (table === "constants") boost = 2
        // With no shader type, mark the availability so the list stays useful.
        const where = types.length > 1 ? null : table
        result.push({
          name,
          type: info.type,
          const: info.const,
          stage: table,
          boost: where ? boost : 1,
        })
      }
    }
  }
  return result
}

/**
 * Which stages expose `name` for `type` (`["fragment"]`, `["global"]`, ...).
 * @param {string} type
 * @param {string} name
 */
export function builtinStages(type, name) {
  const tables = builtins[type]
  if (!tables) return []
  return Object.keys(tables).filter((table) => tables[table][name])
}

/** The other shader types that define `name`, ignoring `type`. */
export function otherTypesWithBuiltin(type, name) {
  return shaderTypes.filter((other) => other !== type && builtins[other] && builtinStages(other, name).length)
}

/** The built-in variable entry for `name` at `type`/`stage`, if present. */
export function builtinInfo(type, stage, name) {
  const tables = builtins[type]
  if (!tables) return null
  const order = ["constants", "global", stage].filter(Boolean)
  for (const table of order) {
    const entry = tables[table]?.[name]
    if (entry) return { ...entry, stage: table }
  }
  return null
}

/** The first entry for `name` across every table of `type`. */
export function findBuiltin(type, name) {
  const tables = builtins[type]
  if (!tables) return null
  for (const table of Object.keys(tables)) {
    const entry = tables[table][name]
    if (entry) return { ...entry, stage: table }
  }
  return null
}

/** Stage helpers (`texture_sdf`, `emit_subparticle`, ...) for a stage. */
export function helpersFor(type, stage) {
  if (!type || !stage) return []
  return stageHelpers[type]?.[stage] || []
}

/**
 * `render_mode` names for a shader type. Godot spells the option as part of the
 * name (`blend_mix`, `cull_back`), so both the bare name and the combinations
 * are listed.
 * @param {string | null} type
 */
export function renderModeCompletions(type) {
  const result = []
  const seen = new Set()
  const types = type ? [type] : shaderTypes
  for (const key of types) {
    for (const mode of renderModes[key] || []) {
      if (!mode.values.length) {
        if (seen.has(mode.name)) continue
        seen.add(mode.name)
        result.push({ label: mode.name, detail: "render_mode" })
      } else {
        for (const value of mode.values) {
          const label = `${mode.name}_${value}`
          if (seen.has(label)) continue
          seen.add(label)
          result.push({ label, detail: `${mode.name} = ${value}` })
        }
      }
    }
  }
  return result
}

/**
 * Every accepted `render_mode` spelling for `type`.
 * @param {string} type
 */
export function validRenderModes(type) {
  const names = new Set()
  for (const mode of renderModes[type] || []) {
    if (!mode.values.length) names.add(mode.name)
    else for (const value of mode.values) names.add(`${mode.name}_${value}`)
  }
  return names
}

// Stencil modes are registered by the rendering server, not by
// shader_types.cpp, so they are spelled out here. Values from
// docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/spatial_shader.html
// ("Stencil modes", Godot 4.5+); `stencil_mode` also accepts an integer
// reference value, which the grammar handles as a number.
export const stencilModes = [
  "read",
  "write",
  "write_depth_fail",
  "compare_never",
  "compare_less",
  "compare_equal",
  "compare_less_or_equal",
  "compare_greater",
  "compare_not_equal",
  "compare_greater_or_equal",
  "compare_always",
]

/**
 * What each uniform hint means and where it may be used. `samplerOnly`
 * hints are accepted by the engine only on sampler uniforms; `numeric`
 * hints only on non-sampler, non-bool scalars and vectors.
 */
export const hintInfo = {
  source_color: { detail: "sRGB-encoded colour value" },
  color_conversion_disabled: { detail: "Disable automatic colour conversion" },
  hint_range: { detail: "Numeric range (min, max, step)", numeric: true },
  hint_enum: { detail: "Enum with named values", numeric: true },
  instance_index: { detail: "Index into the instance data array", instanceOnly: true },
  hint_normal: { detail: "Texture is a normal map", samplerOnly: true },
  hint_default_white: { detail: "Default texture is white", samplerOnly: true },
  hint_default_black: { detail: "Default texture is black", samplerOnly: true },
  hint_default_transparent: { detail: "Default texture is transparent", samplerOnly: true },
  hint_anisotropy: { detail: "Anisotropic filtering hint", samplerOnly: true },
  hint_roughness_r: { detail: "Roughness stored in the red channel", samplerOnly: true },
  hint_roughness_g: { detail: "Roughness stored in the green channel", samplerOnly: true },
  hint_roughness_b: { detail: "Roughness stored in the blue channel", samplerOnly: true },
  hint_roughness_a: { detail: "Roughness stored in the alpha channel", samplerOnly: true },
  hint_roughness_normal: { detail: "Roughness normal map", samplerOnly: true },
  hint_roughness_gray: { detail: "Grayscale roughness map", samplerOnly: true },
  hint_screen_texture: { detail: "The screen texture (SCREEN_TEXTURE)", samplerOnly: true },
  hint_normal_roughness_texture: { detail: "Normal and roughness packed texture", samplerOnly: true },
  hint_depth_texture: { detail: "The depth texture (DEPTH_TEXTURE)", samplerOnly: true },
  hint_blit_source0: { detail: "Blit source texture 0", samplerOnly: true },
  hint_blit_source1: { detail: "Blit source texture 1", samplerOnly: true },
  hint_blit_source2: { detail: "Blit source texture 2", samplerOnly: true },
  hint_blit_source3: { detail: "Blit source texture 3", samplerOnly: true },
  filter_nearest: { detail: "Nearest filtering, no mipmaps", samplerOnly: true },
  filter_linear: { detail: "Linear filtering, no mipmaps", samplerOnly: true },
  filter_nearest_mipmap: { detail: "Nearest filtering with mipmaps", samplerOnly: true },
  filter_linear_mipmap: { detail: "Linear filtering with mipmaps", samplerOnly: true },
  filter_nearest_mipmap_anisotropic: { detail: "Nearest anisotropic filtering", samplerOnly: true },
  filter_linear_mipmap_anisotropic: { detail: "Linear anisotropic filtering", samplerOnly: true },
  repeat_enable: { detail: "Texture repeats (wrap)", samplerOnly: true },
  repeat_disable: { detail: "Texture does not repeat (clamp)", samplerOnly: true },
  no_storage: { detail: "Sampler is not backed by storage" },
  no_editor: { detail: "Hidden in the inspector" },
}

/** Words used to complete inside a function body or at the global level. */
export function keywordCompletions() {
  const words = []
  const seen = new Set()
  const push = (word, detail, boost) => {
    if (seen.has(word)) return
    seen.add(word)
    words.push({ label: word, detail, boost })
  }
  for (const word of keywordGroups.declarations) push(word, "keyword", 0)
  for (const word of keywordGroups.control) push(word, "keyword", 0)
  for (const word of keywordGroups.qualifiers) push(word, "qualifier", 0)
  for (const word of keywordGroups.literals) push(word, "bool", 0)
  for (const word of keywordGroups.types) push(word, "type", 0)
  return words
}

/** All known keyword spellings (including types and hints). */
export const allKeywords = new Set(keywords)

export { shaderTypes, stageFunctions, keywordGroups, builtins, ALL_TYPES }
