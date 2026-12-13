// Hover information for shader built-ins, functions and declaration names.
//
// This is what gives the editor per-`shader_type` detail for names that the
// syntax highlighter can only tag by convention.

import { syntaxTree } from "@codemirror/language"
import { hoverTooltip } from "@codemirror/view"
import {
  builtinStages,
  builtins,
  documentInfo,
  findBuiltin,
  functionOverloads,
  hintInfo,
  shaderTypes,
  signature,
  stageAt,
  stageFunctions,
} from "./analysis.js"
import { keywordGroups } from "./builtins.js"
import { expandMacros } from "./preprocessor.js"

const HINTS = new Set(keywordGroups.hints)
const TYPES = new Set(keywordGroups.types)

const DOCS = {
  spatial: "https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/spatial_shader.html",
  canvas_item:
    "https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/canvas_item_shader.html",
  particles:
    "https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/particle_shader.html",
  sky: "https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/sky_shader.html",
  fog: "https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/fog_shader.html",
  texture_blit:
    "https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/texture_blit_shader.html",
}

function element(tag, text, style) {
  const node = document.createElement(tag)
  node.textContent = text
  if (style) node.style.cssText = style
  return node
}

function tooltip(from, to, title, lines) {
  return {
    pos: from,
    end: to,
    create() {
      const dom = document.createElement("div")
      dom.className = "cm-gdshader-hover"
      dom.style.cssText = "padding: 4px 8px; max-width: 32em"
      dom.append(element("div", title, "font-family: monospace; font-weight: 600"))
      for (const line of lines) {
        if (!line) continue
        dom.append(element("div", line, "font-size: 90%; opacity: 0.85"))
      }
      return { dom }
    },
  }
}

function builtinEntry(type, name) {
  if (type && builtins[type]) return findBuiltin(type, name)
  for (const key of shaderTypes) {
    const entry = findBuiltin(key, name)
    if (entry) return { ...entry, shaderType: key }
  }
  return null
}

function describeBuiltin(type, stage, name) {
  const entry = builtinEntry(type, name)
  if (!entry) return null
  const lines = []
  if (type && builtins[type]) {
    const stages = builtinStages(type, name)
    for (const table of stages) {
      if (table === "global") lines.push("Available in every function.")
      else if (table === "constants") lines.push("Read-only constant.")
      else lines.push(`Only available in the ${table} function.`)
    }
    if (!stage) lines.push("Write the value inside the stage function that owns it.")
  } else {
    lines.push("Built-in variable; the exact availability depends on the shader type.")
  }
  if (entry.const) lines.push("Read-only.")
  return { title: `${entry.const ? "const " : ""}${entry.type} ${name}`, lines }
}

function truncate(text, max = 120) {
  const flat = text.replace(/\s+/gu, " ").trim()
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat
}

function describeMacro(state, info, node, name) {
  const def = info.macroDefs.get(name)
  if (!def) return { title: name, lines: ["Preprocessor macro."] }
  const signature = def.params
    ? `#define ${name}(${def.params.join(", ")}) ${def.body}`
    : `#define ${name} ${def.body}`
  // Expand the invocation the cursor is on: the whole call when the name is
  // a callee, the name itself otherwise.
  let invoked = name
  const call = node.parent?.name === "CallName" ? node.parent.parent : null
  if (call && (call.name === "CallExpression" || call.name === "MacroInvocation")) {
    invoked = state.doc.sliceString(call.from, call.to)
  }
  const expanded = truncate(expandMacros(invoked, info.macroDefs))
  const lines = [truncate(signature)]
  if (expanded && expanded !== name) lines.push(`Expands to: ${expanded}`)
  else if (node.name === "MacroName" && def.params) lines.push(`Expands to: ${truncate(def.body)}`)
  return { title: name, lines }
}

function describeFunction(name) {
  const overloads = functionOverloads(name)
  if (!overloads.length) return null
  const lines = overloads.slice(0, 8).map(signature)
  if (overloads.length > 8) lines.push(`…and ${overloads.length - 8} more overloads.`)
  if (overloads.every((fn) => fn.fragOnly)) lines.push("Only available in fragment-like stages.")
  if (overloads.some((fn) => fn.highEnd)) lines.push("Some overloads require the high-end renderer.")
  return { title: `${name}()`, lines }
}

/**
 * The hover description at `pos`, or null. Exported so the behaviour can be
 * tested without a DOM.
 */
export function describeHover(state, pos, side = -1) {
  const info = documentInfo(state)
  const type = info.type
  const node = syntaxTree(state).resolveInner(pos, side)
  if (!node || node.firstChild) return null
  if (/Comment|String/u.test(node.name)) return null

  // Hovering a `#define` body describes the macro being defined.
  if (node.name === "DirectiveBody" && node.parent?.name === "DefineDirective") {
    const macroName = node.parent.getChild("MacroName")
    if (!macroName) return null
    const macroText = state.doc.sliceString(macroName.from, macroName.to)
    return { from: node.from, to: node.to, ...describeMacro(state, info, macroName, macroText) }
  }
  if (node.name === "DirectiveBody") return null

  const name = state.doc.sliceString(node.from, node.to)
  const stage = stageAt(state, pos, type)
  const at = { from: node.from, to: node.to }

  if (info.macroDefs.has(name)) {
    return { ...at, ...describeMacro(state, info, node, name) }
  }

  const builtin = describeBuiltin(type, stage, name)
  if (builtin) return { ...at, ...builtin }

  const fn = describeFunction(name)
  if (fn) return { ...at, ...fn }

  if (type && stageFunctions[type]?.includes(name)) {
    return {
      ...at,
      title: `void ${name}()`,
      lines: [`Entry point called by Godot for ${type} shaders.`, DOCS[type]],
    }
  }

  if (shaderTypes.includes(name)) {
    return {
      ...at,
      title: `shader_type ${name}`,
      lines: [`Stage functions: ${stageFunctions[name].join(", ")}.`, DOCS[name]],
    }
  }

  if (HINTS.has(name)) {
    const info = hintInfo[name]
    const lines = [info?.detail ? `Uniform hint: ${info.detail}.` : "Uniform hint."]
    if (info?.samplerOnly) lines.push("Only valid on sampler uniforms.")
    if (info?.numeric) lines.push("Only valid on numeric uniforms.")
    if (info?.instanceOnly) lines.push("Requires an instance uniform.")
    return { ...at, title: name, lines }
  }
  if (TYPES.has(name)) return { ...at, title: name, lines: ["Built-in type."] }

  return null
}

/**
 * `hoverTooltip` extension for shader files.
 */
export const gdshaderHover = hoverTooltip((view, pos, side) => {
  const found = describeHover(view.state, pos, side)
  if (!found) return null
  return tooltip(found.from, found.to, found.title, found.lines)
})
