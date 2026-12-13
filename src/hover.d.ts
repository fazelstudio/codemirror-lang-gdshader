import type { Extension } from "@codemirror/state"
import type { EditorState } from "@codemirror/state"

export const gdshaderHover: Extension

export function describeHover(
  state: EditorState,
  pos: number,
  side?: number,
): { from: number; to: number; title: string; lines: string[] } | null
