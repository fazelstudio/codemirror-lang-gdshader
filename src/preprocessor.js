// The Godot shader preprocessor, as far as an editor can reproduce it.
//
// Godot runs its preprocessor (`servers/rendering/shader_preprocessor.cpp`)
// before the shader compiler sees the text, so `#define` bodies, `#if`
// conditions and inactive branches are all real language structure. This
// module mirrors the engine rules that can be decided from the file itself:
//
// - `defined(NAME)` is true exactly for the engine's built-in defines
//   (`CURRENT_RENDERER`, `RENDERER_COMPATIBILITY`, `RENDERER_MOBILE`,
//   `RENDERER_FORWARD_PLUS`) and for macros defined earlier in the file.
//   When the file `#include`s another fragment, a `defined()` that would be
//   false is reported as unknown instead, because the included file may
//   define the name.
// - Object-like and function-like macros expand iteratively (the engine
//   allows 50 passes), with `##` token pasting and arguments substituted at
//   word boundaries.
// - A bare identifier in a condition that nothing defines makes the
//   condition unknown (the engine errors; the editor stays quiet).
//
// The parser itself does not evaluate anything: directives are trivia there.
// Activity is used here to dim (and skip lint diagnostics in) branches that
// are provably inactive, and macro expansion powers hover and completion.

import { syntaxTree } from "@codemirror/language"

// Engine defines seeded by ShaderPreprocessor::_prepare_state. The renderer
// constants are fixed values; CURRENT_RENDERER depends on the project
// rendering method, so it is defined but its value is unknown (null body).
const SEEDED = new Map([
  ["RENDERER_COMPATIBILITY", { params: null, body: "0" }],
  ["RENDERER_MOBILE", { params: null, body: "1" }],
  ["RENDERER_FORWARD_PLUS", { params: null, body: "2" }],
  ["CURRENT_RENDERER", { params: null, body: null }],
])

const WORD = /[A-Za-z0-9_]/u

function isWordChar(ch) {
  return ch !== undefined && WORD.test(ch)
}

// Every occurrence of `name` at a word boundary, as [start, end] pairs.
function wordOccurrences(text, name) {
  const found = []
  let i = text.indexOf(name)
  while (i >= 0) {
    if (!isWordChar(text[i - 1]) && !isWordChar(text[i + name.length])) found.push([i, i + name.length])
    i = text.indexOf(name, i + name.length)
  }
  return found
}

function replaceWords(text, name, replacement) {
  let out = ""
  let last = 0
  for (const [from, to] of wordOccurrences(text, name)) {
    out += text.slice(last, from) + replacement
    last = to
  }
  return out + text.slice(last)
}

// Token pasting, mirroring concatenate_macro_body: `##` is removed together
// with the blanks around it, but `###` (or more) is left alone.
function pasteTokens(body) {
  let result = body
  for (;;) {
    const at = result.indexOf("##")
    if (at < 0) return result
    let end = at + 2
    if (result[end] === "#") return result
    while (end < result.length && (result[end] === " " || result[end] === "\t")) end++
    let start = at
    while (start > 0 && (result[start - 1] === " " || result[start - 1] === "\t")) start--
    result = result.slice(0, start) + result.slice(end)
  }
}

// The argument list starting at the `(` in `text[open]`: args split at
// top-level commas, returned with the index just past the closing `)`.
function parseCallArguments(text, open) {
  const args = []
  let depth = 0
  let start = open + 1
  for (let i = open; i < text.length; i++) {
    const ch = text[i]
    if (ch === "(") depth++
    else if (ch === ")") {
      depth--
      if (depth === 0) {
        args.push(text.slice(start, i).trim())
        return { args: args.length === 1 && args[0] === "" ? [] : args, end: i + 1 }
      }
    } else if (ch === "," && depth === 1) {
      args.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  return null
}

/**
 * Expand macros in `text` the way the engine does: iteratively, at word
 * boundaries, with `##` pasting. Unknown or malformed invocations are left
 * as written. `defs` maps names to `{ params: string[] | null, body }`.
 * @param {string} text
 * @param {Map<string, {params: string[] | null, body: string | null}>} defs
 */
export function expandMacros(text, defs) {
  let result = text
  // One occurrence per macro per pass, like the engine's expand_macros_once:
  // expanding several at once would let an early replacement swallow the
  // spans of later occurrences.
  for (let pass = 0; pass < 50; pass++) {
    let changed = false
    for (const [name, def] of defs) {
      if (def.body === null || def.body === undefined) continue
      for (const [from, to] of wordOccurrences(result, name)) {
        if (!def.params) {
          result = result.slice(0, from) + ` ${pasteTokens(def.body)} ` + result.slice(to)
          changed = true
          break
        }
        let open = to
        while (result[open] === " " || result[open] === "\t") open++
        if (result[open] !== "(") continue
        const call = parseCallArguments(result, open)
        if (!call || call.args.length !== def.params.length) continue
        let body = def.body
        def.params.forEach((param, i) => {
          body = replaceWords(body, param, call.args[i])
        })
        result = result.slice(0, from) + ` ${pasteTokens(body)} ` + result.slice(call.end)
        changed = true
        break
      }
    }
    if (!changed) break
  }
  return result
}

/**
 * One `#define` as written in the file. `adjacent` is true when the body
 * starts immediately after the name, which is what makes the macro
 * function-like in C and in Godot.
 */
export function parseMacroDefinition(name, bodyText, adjacent) {
  const text = bodyText ?? ""
  if (adjacent && text.startsWith("(")) {
    const close = text.indexOf(")")
    if (close > 0) {
      const params = text
        .slice(1, close)
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
      return { name, params, body: text.slice(close + 1).trim() }
    }
  }
  return { name, params: null, body: text.trim() }
}

function defineBodyText(state, node) {
  const body = node.getChild("DirectiveBody")
  if (!body) return { text: "", adjacent: false }
  const name = node.getChild("MacroName")
  return {
    text: state.doc.sliceString(body.from, body.to),
    adjacent: Boolean(name) && body.from === name.to,
  }
}

/**
 * Every macro the file defines, by name. Later definitions win (the engine
 * rejects redefinition; the editor keeps the last word so hover stays
 * useful while typing).
 * @param {import("@codemirror/state").EditorState} state
 */
export function collectMacroDefinitions(state) {
  const defs = new Map()
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "DefineDirective") return
      const nameNode = node.node.getChild("MacroName")
      if (!nameNode) return
      const name = state.doc.sliceString(nameNode.from, nameNode.to)
      const { text, adjacent } = defineBodyText(state, node.node)
      defs.set(name, parseMacroDefinition(name, text, adjacent))
    },
  })
  return defs
}

// ---------------------------------------------------------------------------
// Condition evaluation

const UNKNOWN = Symbol("unknown")

function isDefined(name, defines, hasIncludes) {
  if (SEEDED.has(name) || defines.has(name)) return true
  // An included fragment may define it; without includes the seeded table
  // plus this file is the whole define set the engine would see.
  return hasIncludes ? UNKNOWN : false
}

function tokenizeCondition(text) {
  const tokens = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++
      continue
    }
    const num = /^(?:0[xX][0-9a-fA-F]+[uU]?|\d+\.?\d*(?:[eE][+-]?\d+)?[fFuU]?|\.\d+(?:[eE][+-]?\d+)?[fF]?)/u.exec(
      text.slice(i),
    )
    if (num) {
      const raw = num[0].replace(/u$/iu, "").replace(/f$/iu, "")
      tokens.push({ value: /^0[xX]/u.test(raw) ? parseInt(raw, 16) : parseFloat(raw) })
      i += num[0].length
      continue
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/u.exec(text.slice(i))
    if (word) {
      if (word[0] === "true") tokens.push({ value: 1 })
      else if (word[0] === "false") tokens.push({ value: 0 })
      else throw UNKNOWN
      i += word[0].length
      continue
    }
    const two = text.slice(i, i + 2)
    if (["||", "&&", "==", "!=", "<=", ">=", "<<", ">>"].includes(two)) {
      tokens.push({ op: two })
      i += 2
      continue
    }
    if ("<>+-*/%!~()?:".includes(ch)) {
      tokens.push({ op: ch })
      i++
      continue
    }
    throw UNKNOWN
  }
  return tokens
}

// Recursive descent over the usual C precedence ladder. Returns a number,
// or throws UNKNOWN.
function evaluateTokens(tokens) {
  let pos = 0
  const peek = () => tokens[pos]
  const at = (op) => peek()?.op === op

  function primary() {
    const token = peek()
    if (!token) throw UNKNOWN
    if (token.op === "(") {
      pos++
      const value = ternary()
      if (!at(")")) throw UNKNOWN
      pos++
      return value
    }
    if (typeof token.value === "number") {
      pos++
      return token.value
    }
    throw UNKNOWN
  }

  function unary() {
    if (at("!")) { pos++; return unary() ? 0 : 1 }
    if (at("~")) { pos++; return ~applyInt(unary()) }
    if (at("-")) { pos++; return -unary() }
    if (at("+")) { pos++; return unary() }
    return primary()
  }
  function applyInt(v) { return Math.trunc(v) }

  const binary = (next, ops, fn) => () => {
    let left = next()
    while (ops.includes(peek()?.op)) {
      const op = peek().op
      pos++
      left = fn(left, next(), op)
    }
    return left
  }

  const multiplicative = binary(unary, ["*", "/", "%"], (a, b, op) => {
    if (op === "*") return a * b
    if (b === 0) throw UNKNOWN
    return op === "/" ? a / b : a % b
  })
  const additive = binary(multiplicative, ["+", "-"], (a, b, op) => (op === "+" ? a + b : a - b))
  const shift = binary(additive, ["<<", ">>"], (a, b, op) =>
    op === "<<" ? applyInt(a) << applyInt(b) : applyInt(a) >> applyInt(b),
  )
  const comparison = binary(shift, ["<", ">", "<=", ">="], (a, b, op) => {
    const r = op === "<" ? a < b : op === ">" ? a > b : op === "<=" ? a <= b : a >= b
    return r ? 1 : 0
  })
  const equality = binary(comparison, ["==", "!="], (a, b, op) => ((op === "==") === (a === b) ? 1 : 0))
  const bitAnd = binary(equality, ["&"], (a, b) => applyInt(a) & applyInt(b))
  const bitXor = binary(bitAnd, ["^"], (a, b) => applyInt(a) ^ applyInt(b))
  const bitOr = binary(bitXor, ["|"], (a, b) => applyInt(a) | applyInt(b))
  const logicAnd = binary(bitOr, ["&&"], (a, b) => (a && b ? 1 : 0))
  const logicOr = binary(logicAnd, ["||"], (a, b) => (a || b ? 1 : 0))

  function ternary() {
    const cond = logicOr()
    if (!at("?")) return cond
    pos++
    const whenTrue = ternary()
    if (!at(":")) throw UNKNOWN
    pos++
    const whenFalse = ternary()
    return cond ? whenTrue : whenFalse
  }

  const value = ternary()
  if (pos !== tokens.length) throw UNKNOWN
  return value
}

/**
 * Evaluate a `#if`/`#elif` condition against the macros defined at that
 * point. Returns `true`, `false`, or `null` when the file alone cannot
 * decide (unknown identifier, included defines, division by zero).
 * @param {string} text condition text (without the directive itself)
 * @param {Map<string, {params: string[] | null, body: string | null}>} defines
 * @param {boolean} hasIncludes whether the file contains `#include`
 */
export function evaluateCondition(text, defines, hasIncludes) {
  let unknown = false
  const replaced = text.replace(
    /\bdefined\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)|\bdefined\s+([A-Za-z_][A-Za-z0-9_]*)/gu,
    (_match, paren, bare) => {
      const result = isDefined(paren ?? bare, defines, hasIncludes)
      if (result === UNKNOWN) {
        unknown = true
        return "0"
      }
      return result ? "1" : "0"
    },
  )
  if (unknown) return null
  const all = new Map([...SEEDED, ...defines])
  const expanded = expandMacros(replaced, all)
  try {
    return evaluateTokens(tokenizeCondition(expanded)) !== 0
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Inactive branches

/**
 * Ranges of code that sits in branches the preprocessor provably skips.
 * Directives themselves are not included. Ranges are merged and sorted.
 * @param {import("@codemirror/state").EditorState} state
 * @returns {{from: number, to: number}[]}
 */
export function inactiveRanges(state) {
  const doc = state.doc
  const hasIncludes = /^\s*#include\b/mu.test(doc.toString())
  const defines = new Map()
  const stack = [] // {active: boolean|null, anyTrue: boolean|null, elseSeen: boolean}
  const ranges = []

  const current = () => (stack.length ? stack[stack.length - 1].active : true)
  let segmentFrom = 0
  let segmentActive = true

  const closeSegment = (to) => {
    if (segmentActive === false && to > segmentFrom) ranges.push({ from: segmentFrom, to })
  }

  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "PreprocessorDecl") return
      const directive = node.node.firstChild
      if (!directive) return
      closeSegment(node.node.from)
      segmentFrom = node.node.to

      const bodyText = () => {
        const body = directive.getChild("DirectiveBody")
        return body ? doc.sliceString(body.from, body.to) : ""
      }
      const parentActive = stack.length > 1 ? stack[stack.length - 2].active : current()
      const combine = (cond) => {
        if (parentActive === false || cond === false) return false
        if (parentActive === null || cond === null) return null
        return true
      }

      switch (directive.name) {
        case "DefineDirective": {
          if (current() !== false) {
            const nameNode = directive.getChild("MacroName")
            if (nameNode) {
              const name = doc.sliceString(nameNode.from, nameNode.to)
              const { text, adjacent } = defineBodyText(state, directive)
              defines.set(name, parseMacroDefinition(name, text, adjacent))
            }
          }
          break
        }
        case "UndefDirective": {
          if (current() !== false) {
            const nameNode = directive.getChild("MacroName")
            if (nameNode) defines.delete(doc.sliceString(nameNode.from, nameNode.to))
          }
          break
        }
        case "IfDirective":
        case "IfdefDirective":
        case "IfndefDirective": {
          let cond = null
          if (directive.name === "IfDirective") {
            cond = evaluateCondition(bodyText(), defines, hasIncludes)
          } else {
            const nameNode = directive.getChild("MacroName")
            const name = nameNode ? doc.sliceString(nameNode.from, nameNode.to) : ""
            const definedResult = name ? isDefined(name, defines, hasIncludes) : null
            cond = definedResult === UNKNOWN ? null : directive.name === "IfndefDirective" ? !definedResult : definedResult
          }
          const active = combine(cond)
          stack.push({ active, anyTrue: cond === true ? true : cond === false ? false : null, elseSeen: false })
          break
        }
        case "ElifDirective": {
          const frame = stack[stack.length - 1]
          if (!frame || frame.elseSeen) break
          const parent = stack.length > 1 ? stack[stack.length - 2].active : true
          const cond = evaluateCondition(bodyText(), defines, hasIncludes)
          if (frame.anyTrue === true) frame.active = false
          else if (parent === false || cond === false) frame.active = false
          else if (parent === null || cond === null || frame.anyTrue === null) frame.active = null
          else frame.active = true
          if (cond === true) frame.anyTrue = true
          else if (cond === null && frame.anyTrue === false) frame.anyTrue = null
          break
        }
        case "ElseDirective": {
          const frame = stack[stack.length - 1]
          if (!frame) break
          frame.elseSeen = true
          const parent = stack.length > 1 ? stack[stack.length - 2].active : true
          if (parent === false || frame.anyTrue === true) frame.active = false
          else if (parent === null || frame.anyTrue === null) frame.active = null
          else frame.active = true
          break
        }
        case "EndifDirective":
          stack.pop()
          break
        default:
          break
      }
      segmentActive = current()
      return false
    },
  })
  closeSegment(doc.length)

  ranges.sort((a, b) => a.from - b.from)
  const merged = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to)
    else merged.push({ ...range })
  }
  return merged
}

/** Whether `range` overlaps any of `ranges`. */
export function overlapsRanges(ranges, from, to) {
  return ranges.some((range) => from < range.to && to > range.from)
}
