import type { EditorState, Extension } from "@codemirror/state"
import type { Diagnostic } from "@codemirror/lint"

export interface GdshaderLintOptions {
  delay?: number
  maxDiagnostics?: number
  parseTimeout?: number
}

export function validateGdshader(
  state: EditorState,
  options?: GdshaderLintOptions,
): Diagnostic[]

export function gdshaderLinter(options?: GdshaderLintOptions): Extension
