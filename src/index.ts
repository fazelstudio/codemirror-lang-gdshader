import {
  LRLanguage,
  LanguageSupport,
  indentNodeProp,
  foldNodeProp,
  foldInside,
  delimitedIndent,
} from "@codemirror/language"
import type { EditorState, Extension } from "@codemirror/state"
import type { Diagnostic } from "@codemirror/lint"
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete"
import type { SyntaxNode } from "@lezer/common"
import { parser } from "./parser.js"

// The JavaScript modules below carry their own runtime tests; the public
// surface is typed here so consumers of the package get useful types.
import { gdshaderCompletionSource as completionSource } from "./complete.js"
import { gdshaderDecorations as decorationsExtension } from "./decorations.js"
import { gdshaderHover as hoverExtension } from "./hover.js"
import {
  gdshaderLinter as linterExtension,
  validateGdshader as validateDocument,
} from "./validate.js"

/** Options for the semantic linter. */
export interface GdshaderLintOptions {
  /** Debounce delay in milliseconds. Defaults to 250. */
  delay?: number
  /** Maximum number of diagnostics returned by one lint pass. Defaults to 200. */
  maxDiagnostics?: number
  /** Milliseconds allowed for a full parse before validation is skipped. Defaults to 1500. */
  parseTimeout?: number
}

/** Options accepted by {@link gdshader}. */
export interface GdshaderOptions extends GdshaderLintOptions {
  /** Set to false to disable the context-aware built-in decorations. */
  decorations?: boolean
  /** Set to false to disable autocompletion. */
  autocomplete?: boolean
  /** Set to false to disable the built-in hover tooltips. */
  hover?: boolean
  /** Set to false to disable the built-in linter, or pass its options. */
  lint?: boolean | GdshaderLintOptions
}

// Fold a `struct Name { ... };` from the opening brace to the closing brace, so
// the name stays visible while the members are folded away.
function foldBracedBody(node: SyntaxNode) {
  const open = node.getChild("{")
  const close = node.getChild("}")
  return open && close && open.to < close.from ? { from: open.to, to: close.from } : null
}

export const gdshaderLanguage = LRLanguage.define({
  name: "gdshader",
  parser: parser.configure({
    props: [
      indentNodeProp.add({
        Block: delimitedIndent({ closing: "}" }),
        StructDecl: delimitedIndent({ closing: "}" }),
        SwitchStatement: delimitedIndent({ closing: "}" }),
        ArrayInitializer: delimitedIndent({ closing: "}" }),
        Arguments: delimitedIndent({ closing: ")", align: false }),
        ParenthesizedExpression: delimitedIndent({ closing: ")", align: false }),
        ArraySize: delimitedIndent({ closing: "]", align: false }),
      }),
      foldNodeProp.add({
        Block: foldInside,
        StructDecl: foldBracedBody,
        ArrayInitializer: foldInside,
      }),
    ],
  }),
  languageData: {
    commentTokens: { line: "//", block: { open: "/*", close: "*/" } },
    indentOnInput: /^\s*\}$/,
    closeBrackets: { brackets: ["(", "[", "{", '"'] },
  },
})

/**
 * Godot Shading Language support for CodeMirror 6. Covers `.gdshader` and
 * `.gdshaderinc` files, with autocompletion, hover information and a semantic
 * linter that know about every shader type of Godot 4.8.
 */
export function gdshader(options: GdshaderOptions = {}): LanguageSupport {
  const extensions: Extension[] = []

  if (options.decorations !== false) {
    extensions.push(decorationsExtension() as Extension)
  }
  if (options.autocomplete !== false) {
    extensions.push(gdshaderLanguage.data.of({ autocomplete: completionSource }) as Extension)
  }
  if (options.hover !== false) {
    extensions.push(hoverExtension as Extension)
  }
  if (options.lint !== false) {
    const lintOptions = typeof options.lint === "object" ? options.lint : options
    extensions.push(linterExtension(lintOptions) as Extension)
  }

  return new LanguageSupport(gdshaderLanguage, extensions)
}

export const validateGdshader: (
  state: EditorState,
  options?: GdshaderLintOptions,
) => Diagnostic[] = validateDocument

export const gdshaderLinter: (options?: GdshaderLintOptions) => Extension = linterExtension

export const gdshaderCompletion: (
  context: CompletionContext,
) => CompletionResult | null = completionSource

export const gdshaderDecorations: () => Extension = decorationsExtension
