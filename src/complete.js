// Context aware autocompletion for Godot shading language files.
//
// The lists come from the generated engine data, so a `spatial` shader only
// offers the built-ins of the function the cursor is in, and the "extra"
// built-ins of other stages stay visible with a lower boost.

import { snippetCompletion } from "@codemirror/autocomplete"
import { syntaxTree } from "@codemirror/language"
import {
  availableBuiltins,
  documentInfo,
  functionOverloads,
  helpersFor,
  hintInfo,
  isBuiltinFunction,
  keywordCompletions,
  renderModeCompletions,
  shaderTypes,
  signature,
  stageAt,
  stageFunctions,
  stencilModes,
} from "./analysis.js"
import { builtinFunctions, keywordGroups } from "./builtins.js"

const directiveNames = [
  "include",
  "define",
  "undef",
  "if",
  "ifdef",
  "ifndef",
  "elif",
  "else",
  "endif",
  "error",
  "pragma",
]

const PRAGMAS = ["disable_preprocessor"]

const hintSnippets = {
  hint_range: "hint_range(${0.0}, ${1.0}, ${0.01})",
  hint_enum: 'hint_enum("${First}", "${Second}")',
}

const builtinFunctionNames = [...new Set(builtinFunctions.map((fn) => fn.name))]

// Regexp matched against the text before the cursor. Group 1 is the part that
// the completion replaces, so `from` always points at the typed word.
function rangeOf(context, re) {
  const line = context.state.doc.lineAt(context.pos)
  const before = line.text.slice(0, context.pos - line.from)
  const match = re.exec(before)
  if (!match) return null
  const typed = match[1] ?? ""
  return { from: context.pos - typed.length, typed }
}

function inCommentOrString(state, pos) {
  let node = syntaxTree(state).resolveInner(pos, -1)
  for (let current = node; current; current = current.parent) {
    if (/Comment/u.test(current.name)) return true
    if (current.name === "String") return true
  }
  return false
}

function hintCompletions() {
  return keywordGroups.hints.map((hint) => {
    const detail = hintInfo[hint]?.detail
    if (hintSnippets[hint]) {
      return snippetCompletion(hintSnippets[hint], { label: hint, type: "property", detail })
    }
    return { label: hint, type: "property", detail }
  })
}

function functionCompletions(type, stage, declared) {
  const options = []
  const seen = new Set()

  const add = (name, overloads, extraBoost = 0) => {
    if (seen.has(name)) return
    // `frag_only_func_defs` (dFdx, dFdy, fwidth, textureQueryLod, ...) are
    // rejected inside the vertex function by the engine.
    const usable = overloads.filter((fn) => !(stage === "vertex" && fn.fragOnly))
    if (overloads.length && !usable.length) return
    seen.add(name)
    const first = usable[0] ?? overloads[0]
    const detail = first
      ? signature(first) + (overloads.length > 1 ? ` (+${overloads.length - 1} more)` : "")
      : "function"
    const args = first?.args.length ? first.args.map((arg) => `\${${arg.name || "arg"}}`) : []
    options.push(
      snippetCompletion(`${name}(${args.join(", ")})`, {
        label: name,
        detail,
        type: "function",
        boost: 1 + extraBoost,
      }),
    )
  }

  for (const name of new Set(declared.functions.map((entry) => entry.label))) {
    add(name, [], 3)
  }
  for (const name of builtinFunctionNames) add(name, functionOverloads(name))
  for (const helper of helpersFor(type, stage)) add(helper.name, [helper], 2)
  return options
}

export function gdshaderCompletionSource(context) {
  const { state, pos, explicit } = context
  const info = documentInfo(state)
  const type = info.type
  const stage = stageAt(state, pos, type)

  // `#` starts a directive. The `#` is part of the label so the completion
  // replaces it cleanly.
  const hash = context.matchBefore(/#[A-Za-z_]*/u)
  if (hash) {
    return {
      from: hash.from,
      options: directiveNames.map((name) => ({ label: `#${name}`, type: "keyword" })),
      validFor: /^#[A-Za-z_]*$/u,
    }
  }

  if (inCommentOrString(state, pos)) return null

  // Contexts that are decided from the line text: the cursor is often right
  // after a keyword, where the tree does not have a node yet.
  const shaderTypeContext = rangeOf(context, /(?:^|[^\w])shader_type\s+([A-Za-z_]*)$/u)
  if (shaderTypeContext) {
    return {
      from: shaderTypeContext.from,
      options: shaderTypes.map((name) => ({
        label: name,
        type: "type",
        detail: stageFunctions[name].join(", "),
      })),
    }
  }

  const renderModeContext = rangeOf(context, /(?:^|[^\w])render_mode\s+[^;]*?([A-Za-z_]*)$/u)
  if (renderModeContext) {
    return {
      from: renderModeContext.from,
      options: renderModeCompletions(type),
    }
  }

  const stencilContext = rangeOf(context, /(?:^|[^\w])stencil_mode\s+[^;]*?([A-Za-z_]*)$/u)
  if (stencilContext) {
    return {
      from: stencilContext.from,
      options: stencilModes.map((name) => ({ label: name, type: "property" })),
    }
  }

  const pragmaContext = rangeOf(context, /#pragma\s+([A-Za-z_]*)$/u)
  if (pragmaContext) {
    return {
      from: pragmaContext.from,
      options: PRAGMAS.map((name) => ({ label: name, type: "keyword" })),
    }
  }

  const macroContext = rangeOf(
    context,
    /(?:#(?:ifdef|ifndef|undef)\s+|\bdefined\s*\(\s*)([A-Za-z_]*)$/u,
  )
  if (macroContext) {
    return {
      from: macroContext.from,
      options: [...info.macros].map((name) => ({ label: name, type: "constant" })),
    }
  }

  // Uniform hints live after the `:` of a uniform declaration.
  const hintContext = rangeOf(
    context,
    /(?:^|[^\w])(?:global\s+|instance\s+)?uniform\b[^;]*:\s*([^;]*)$/u,
  )
  if (hintContext) {
    const open = hintContext.typed.lastIndexOf("(")
    const close = hintContext.typed.lastIndexOf(")")
    // Inside the arguments of `hint_range(...)` / `hint_enum(...)` there is
    // nothing useful to suggest.
    if (open > close) return null
    const word = /[A-Za-z_]*$/u.exec(hintContext.typed)[0]
    return { from: pos - word.length, options: hintCompletions() }
  }

  // A preprocessor line that is not one of the handled forms (`#if`, `#elif`,
  // `#include`, `#define`) should not get language completions.
  const line = state.doc.lineAt(pos)
  const before = line.text.slice(0, pos - line.from)
  if (/^\s*#/u.test(before)) return null

  const word = context.matchBefore(/[A-Za-z_][A-Za-z0-9_]*/u)
  const wordStart = word ? word.from : pos

  const options = []

  // Stage entry points: `void fragment()` is the only valid signature.
  if (/^\s*(?:(?:lowp|mediump|highp)\s+)?void\s+[A-Za-z_]*$/u.test(before)) {
    for (const name of stageFunctions[type] || []) {
      const existing = info.functions.some((entry) => entry.label === name)
      options.push(
        snippetCompletion(`${name}() {\n\t\${}\n}`, {
          label: name,
          detail: "stage function",
          type: "function",
          boost: existing ? -1 : 4,
        }),
      )
    }
  }

  options.push(
    ...keywordCompletions().filter((option) => !isBuiltinFunction(option.label)),
  )

  for (const entry of availableBuiltins(type, stage)) {
    let boost = entry.boost
    if (!type) boost = Math.max(0, boost - 2)
    options.push({
      label: entry.name,
      detail: `${entry.const ? "const " : ""}${entry.type}${
        entry.stage === "global" || entry.stage === "constants" ? "" : ` · ${entry.stage}`
      }`,
      type: entry.const ? "constant" : "variable",
      boost,
    })
  }

  options.push(...functionCompletions(type, stage, info))
  options.push(...info.types.map((entry) => ({ label: entry.label, type: "type", boost: 5 })))
  options.push(...info.variables.map((entry) => ({ label: entry.label, type: "variable", boost: 4 })))

  // Macros defined in the file: object-like ones insert their name (the
  // detail shows the body), function-like ones insert a call with a tab
  // stop per parameter.
  const taken = new Set(options.map((option) => option.label))
  for (const [name, def] of info.macroDefs) {
    if (taken.has(name)) continue
    taken.add(name)
    if (def.params) {
      const placeholders = def.params.map((param, i) => `\${${i + 1}:${param}}`).join(", ")
      options.push(
        snippetCompletion(`${name}(${placeholders})`, {
          label: name,
          detail: `#define ${name}(${def.params.join(", ")})`,
          type: "function",
          boost: 4,
        }),
      )
    } else {
      options.push({
        label: name,
        detail: def.body ? `#define ${name} ${def.body}` : `#define ${name}`,
        type: "constant",
        boost: 4,
      })
    }
  }

  if (!explicit && wordStart === pos) return null

  return {
    from: wordStart,
    options,
    validFor: /^[A-Za-z_][A-Za-z0-9_]*$/u,
  }
}
