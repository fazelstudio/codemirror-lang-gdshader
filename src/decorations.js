import { syntaxTree } from "@codemirror/language"
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view"
import {
  builtinInfo,
  builtinStages,
  documentInfo,
  findBuiltin,
  otherTypesWithBuiltin,
  shaderTypes,
  stageAt,
} from "./analysis.js"
import { inactiveRanges } from "./preprocessor.js"

// Context-aware marks for ALL_CAPS names. The grammar tags every ALL_CAPS
// identifier as a built-in (that is the Godot convention), which cannot know
// the current `shader_type` or stage; these marks refine that styling:
//
// - `cm-gdshader-builtin`             a built-in valid at this position
// - `cm-gdshader-builtin-wrong-stage` a built-in of this shader type, but
//                                     not available in this stage/function
// - `cm-gdshader-builtin-other-type`  a built-in of another shader type
// - `cm-gdshader-unknown-name`        neither declared nor a known built-in
// - `cm-gdshader-declared-name`       declared in the file (or a macro), so
//                                     not a built-in at all
// - `cm-gdshader-inactive`            code in a provably inactive
//                                     preprocessor branch
//
// The classes are stable so they can be restyled with EditorView.theme.

export const BUILTIN_CLASS = "cm-gdshader-builtin"
export const WRONG_STAGE_CLASS = "cm-gdshader-builtin-wrong-stage"
export const OTHER_TYPE_CLASS = "cm-gdshader-builtin-other-type"
export const UNKNOWN_CLASS = "cm-gdshader-unknown-name"
export const DECLARED_CLASS = "cm-gdshader-declared-name"
export const INACTIVE_CLASS = "cm-gdshader-inactive"

function classifyBuiltin(state, info, node, name) {
  const type = info.type
  if (info.declared.has(name) || info.macros.has(name)) return DECLARED_CLASS
  if (!type) {
    for (const key of shaderTypes) {
      if (findBuiltin(key, name)) return BUILTIN_CLASS
    }
    return UNKNOWN_CLASS
  }
  const stage = stageAt(state, node.from, type)
  if (builtinInfo(type, stage, name)) return BUILTIN_CLASS
  if (builtinStages(type, name).length) return WRONG_STAGE_CLASS
  if (otherTypesWithBuiltin(type, name).length) return OTHER_TYPE_CLASS
  return UNKNOWN_CLASS
}

/**
 * All marks for a document: built-in classification for every ALL_CAPS name
 * plus ranges of inactive preprocessor branches. Exported for tests; the
 * editor extension below turns the same list into decorations.
 * @param {import("@codemirror/state").EditorState} state
 * @returns {{from: number, to: number, className: string}[]}
 */
export function gdshaderMarks(state) {
  const info = documentInfo(state)
  const marks = []
  const cursor = syntaxTree(state).cursor()
  do {
    if (cursor.name !== "BuiltinVariable") continue
    const node = cursor.node
    const name = state.doc.sliceString(node.from, node.to)
    marks.push({ from: node.from, to: node.to, className: classifyBuiltin(state, info, node, name) })
  } while (cursor.next())

  for (const range of inactiveRanges(state)) {
    marks.push({ from: range.from, to: range.to, className: INACTIVE_CLASS })
  }
  marks.sort((a, b) => a.from - b.from || a.to - b.to)
  return marks
}

function buildDecorations(view) {
  const ranges = gdshaderMarks(view.state).map((mark) =>
    Decoration.mark({ class: mark.className }).range(mark.from, mark.to),
  )
  return Decoration.set(ranges, true)
}

class ShaderHighlighter {
  constructor(view) {
    this.decorations = buildDecorations(view)
  }

  update(update) {
    if (update.docChanged || update.viewportChanged || update.transactions.some((tr) => tr.reconfigured))
      this.decorations = buildDecorations(update.view)
  }
}

// The two-class selectors outrank the generated highlight classes, so the
// recolouring below wins over the ALL_CAPS built-in tag colour.
const shaderTheme = EditorView.baseTheme({
  ".cm-editor .cm-gdshader-builtin": { fontWeight: "600" },
  ".cm-editor .cm-gdshader-builtin-wrong-stage": {
    color: "#b45309",
    textDecoration: "underline wavy #d97706",
    textDecorationSkipInk: "none",
  },
  ".cm-editor .cm-gdshader-builtin-other-type": {
    color: "#6d28d9",
    textDecoration: "underline wavy #8b5cf6",
    textDecorationSkipInk: "none",
  },
  ".cm-editor .cm-gdshader-unknown-name": { color: "#64748b", fontStyle: "italic" },
  ".cm-editor .cm-gdshader-declared-name": { color: "inherit", fontWeight: "normal", fontStyle: "normal" },
  ".cm-editor .cm-gdshader-inactive": { opacity: "0.55" },
  "&dark .cm-editor .cm-gdshader-builtin-wrong-stage": { color: "#fcd34d" },
  "&dark .cm-editor .cm-gdshader-builtin-other-type": { color: "#c4b5fd" },
  "&dark .cm-editor .cm-gdshader-unknown-name": { color: "#94a3b8" },
})

export function gdshaderDecorations() {
  return [
    ViewPlugin.fromClass(ShaderHighlighter, { decorations: (plugin) => plugin.decorations }),
    shaderTheme,
  ]
}
