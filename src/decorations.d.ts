import type { Extension, EditorState } from "@codemirror/state"

/**
 * Decorations that refine ALL_CAPS built-in highlighting with the current
 * `shader_type` and stage, and dim inactive preprocessor branches. Install
 * it through `gdshader()`; use this export only when you build the language
 * support yourself.
 */
export function gdshaderDecorations(): Extension

/** The marks `gdshaderDecorations` applies, for tests and custom plugins. */
export function gdshaderMarks(
  state: EditorState,
): { from: number; to: number; className: string }[]
