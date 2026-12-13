# @fazelstudio/codemirror-lang-gdshader

[![npm version](https://img.shields.io/npm/v/@fazelstudio/codemirror-lang-gdshader.svg)](https://www.npmjs.com/package/@fazelstudio/codemirror-lang-gdshader)

Godot Shading Language support for the [CodeMirror](https://codemirror.net/) code editor. It
parses `.gdshader` and `.gdshaderinc` files with a native [Lezer](https://lezer.codemirror.net/)
grammar and adds syntax highlighting, indentation, folding, context-aware autocompletion, hover
information, context-aware built-in decorations and a semantic linter for Godot 4 shaders.

This package covers the **shading language only**. GDScript (`.gd`) and Godot's text resource
format (`.tscn`, `.tres`, `project.godot`) are separate packages with their own grammars:

| File | Package |
| --- | --- |
| `.gdshader`, `.gdshaderinc` | this package |
| `.gd` | [`@fazelstudio/codemirror-lang-gdscript`](https://www.npmjs.com/package/@fazelstudio/codemirror-lang-gdscript) |
| `.tscn`, `.escn`, `.tres`, `project.godot`, `.cfg`, `.import`, `.gdextension` | [`@fazelstudio/codemirror-lang-godot-resource`](https://www.npmjs.com/package/@fazelstudio/codemirror-lang-godot-resource) |

The built-in data (shader types, stages, built-in variables, built-in functions, render modes,
uniform hints and keywords) is generated from the Godot 4.8 engine sources, so it matches what
the engine actually accepts.

This code is released under an MIT license.

## Usage

```js
import { EditorView, basicSetup } from "codemirror"
import { gdshader } from "@fazelstudio/codemirror-lang-gdshader"

const view = new EditorView({
  doc: `shader_type canvas_item;

uniform vec4 tint : source_color = vec4(1.0);

void fragment() {
  COLOR = texture(TEXTURE, UV) * tint;
}
`,
  extensions: [basicSetup, gdshader()],
  parent: document.querySelector("#editor"),
})
```

`gdshader()` returns a `LanguageSupport` that can be mixed with any other CodeMirror extension.
If you only need the language itself, use `gdshaderLanguage`. Map both file extensions to it in
your editor integration so include files get the same support as shaders.

## API

| Export | Description |
| --- | --- |
| `gdshader(options?)` | `LanguageSupport` with the grammar plus decorations, autocompletion, hover and lint. |
| `gdshaderLanguage` | The underlying `LRLanguage`, for parser configuration or nesting into another language. |
| `validateGdshader(state, options?)` | Runs the semantic checks and returns `Diagnostic[]` (`source: "gdshader"`). |
| `gdshaderLinter(options?)` | The `@codemirror/lint` extension on its own (the same checks, debounced). |
| `gdshaderCompletion` | The completion source, if you want to register it yourself. |
| `gdshaderDecorations()` | The built-in/inactive-branch decorations on their own. |

Options for `gdshader()`:

| Option | Default | Meaning |
| --- | --- | --- |
| `autocomplete` | `true` | Set to `false` to disable the completion source. |
| `hover` | `true` | Set to `false` to disable hover tooltips. |
| `decorations` | `true` | Set to `false` to disable the context-aware built-in decorations. |
| `lint` | `true` | Set to `false` to disable the linter, or pass its options. |
| `delay` | `250` | Lint debounce, milliseconds. |
| `maxDiagnostics` | `200` | Cap one lint pass. |
| `parseTimeout` | `1500` | Milliseconds allowed for a full parse before validation is skipped. |

### Language data

- `commentTokens: { line: "//", block: { open: "/*", close: "*/" } }`
- `indentOnInput: /^\s*\}$/` and bracket closing for `(`, `[`, `{`, `"`.
- Blocks, structs, switch bodies and array initializers indent on `}` and fold from their braces.

## Features

- **Per-`shader_type` completion.** The editor reads the `shader_type` declaration and only
  offers the built-in variables of the function the cursor is in. Inside `fragment` you get
  `ALBEDO`, `FRAGCOORD`, `NORMAL`, …; inside `vertex` you get `VERTEX`, `CUSTOM0`, …; global
  names like `TIME` are always available. Include fragments (`.gdshaderinc`) offer the union of
  every shader type.
- **Semantic lint.** Unknown shader types, render modes and uniform hints are reported.
  A built-in used in the wrong stage (`ALBEDO` in `vertex`), a built-in from another shader type
  (`ALBEDO` in a `canvas_item` shader), a write to a read-only built-in (`FRAGCOORD = …`),
  a stage entry point with parameters or a non-`void` return, and restricted keywords
  (`discard` in `vertex`, `varying` in `particles`) are diagnosed with an explanation.
  Uniform hints are also checked against the uniform they annotate (sampler-only hints on a
  `float`, `hint_range` on a sampler, `instance_index` without `instance`), and `hint_range`
  must have three numeric arguments. Files without a `shader_type` are treated as include
  fragments and skip these checks.
- **Hover.** Hovering a built-in shows its type and the stages where it is available; hovering
  a function shows its overloads; hovering `shader_type`, a stage function, a uniform hint
  (with what the hint means and where it applies), a type or a macro explains it. Hovering a
  macro invocation shows the `#define` and the text it expands to.
- **Completion for declarations and functions.** `shader_type` names, combined `render_mode`
  spellings (`cull_back`, `depth_draw_opaque`, …), `stencil_mode` values, uniform hints (with
  descriptions, plus `hint_range(...)` and `hint_enum(...)` snippets), preprocessor directives,
  macros (function-like macros complete with one tab stop per parameter), keywords, built-in
  functions with argument snippets, and names declared in the file.
- **Engine-accurate literals and syntax.** Uppercase `X`/`E`/`F`/`U` in numbers, trailing-dot
  (`1.`) and leading-dot (`.5`) forms, `stencil_mode`, empty statements, and preprocessor-split
  declaration lists (`render_mode`, uniform hints, parameter lists, struct members) parse
  without error nodes. The real-world corpus (91 files) parses with zero error nodes.

## Decorations

The grammar tags every `ALL_CAPS` identifier as a built-in, because that is the Godot
convention; the decorations then refine it with the information the parser cannot use — the
current `shader_type`, the enclosing stage, and the names the file itself declares:

| Class | What it marks |
| --- | --- |
| `cm-gdshader-builtin` | A built-in valid at this position |
| `cm-gdshader-builtin-wrong-stage` | A built-in of this type, unavailable in this stage/function |
| `cm-gdshader-builtin-other-type` | A built-in belonging to another shader type |
| `cm-gdshader-unknown-name` | Neither declared in the file nor a known built-in |
| `cm-gdshader-declared-name` | Declared in the file (or a macro), so not a built-in |
| `cm-gdshader-inactive` | Code in a preprocessor branch that provably does not compile in |

The classes are stable, so you can restyle them with `EditorView.theme` or
`EditorView.baseTheme`. Disable them with `gdshader({ decorations: false })`.

## Preprocessor

Godot preprocesses shaders before compiling them, and the editor mirrors the parts that can be
decided from the file itself (the full rules are in `servers/rendering/shader_preprocessor.cpp`):

- **Split expressions parse.** When each `#if` branch contributes one alternative value to an
  initializer, assignment, `return`, call argument or ternary branch, the alternatives are
  collected into a single `SplitExpression` instead of producing an error node. A juxtaposition
  with no directive between the alternatives is linted as a likely missing semicolon.
- **Macro invocations parse where their expansion lands.** `MAKE_STAGE(fragment)` generating a
  function at the top level, or a call expanding to a whole statement inside a block, is a
  `MacroInvocation` node. Hover expands invocations (object-like and function-like, with `##`
  token pasting) the same way the engine does, and completion offers the macros defined in the
  file.
- **Inactive branches are recognised.** Conditions built from `defined()`, macros defined in
  the file and the engine's renderer defines (`RENDERER_FORWARD_PLUS`, …) are evaluated:
  branches that provably do not compile are dimmed and skipped by the linter. Branches whose
  condition depends on an include or on a value the file does not decide are left alone.

## File extensions

| Extension | Language | Notes |
| --- | --- | --- |
| `.gdshader` | `gdshader` | Godot 4 shader files |
| `.gdshaderinc` | `gdshader` | Godot 4 shader include files |

## Behaviour at the edges

- The grammar targets **Godot 4** shaders. Godot 3 `.shader` files use a different dialect and
  are out of scope; visual shaders are resources, edited with
  [`@fazelstudio/codemirror-lang-godot-resource`](https://www.npmjs.com/package/@fazelstudio/codemirror-lang-godot-resource),
  whose `code`/`script/source` strings can be nested with `gdshaderLanguage` from this package.
- Macro bodies are not inlined into the syntax tree — `#define` bodies stay directive text, so
  the tokens inside a body are not highlighted or linted as code. Invocations parse structurally
  and expand on hover; a bare macro name that expands to a whole terminated statement is parsed
  like any other name in that position (write the call form, or keep the terminator at the use
  site) because a lone name is indistinguishable from the start of a declaration.
- Unknown uniform hints are accepted by the grammar so hints added by future Godot versions
  still parse; the linter warns about them.
- Preprocessor activity is only reported when the file itself decides it. Conditions that
  depend on `#include`d fragments or on project settings are treated as unknown and left
  un-dimmed and fully linted.

## Development

```sh
npm install
npm run generate:builtins  # regenerate src/builtins.js from the engine sources
npm run build:grammar      # src/gdshader.grammar -> src/parser.js
npm run build              # dist/index.js, dist/index.cjs, dist/index.d.ts
npm test                   # 102 tests: fixtures, semantic checks, preprocessor, decorations
npm run demo               # build everything and serve demo/ on http://localhost:4173/
```

`npm run generate:builtins` reads the engine files from `.scratch/reference/` when present and
otherwise downloads them from the Godot repository at the pinned tag. The grammar lives in
`src/gdshader.grammar`; highlighting in `src/highlight.js`; completion, hover, lint and
decorations in `src/complete.js`, `src/hover.js`, `src/validate.js` and `src/decorations.js`;
shared analysis in `src/analysis.js`; the preprocessor model in `src/preprocessor.js`; and the
generated engine data in `src/builtins.js`.

`demo/` is a browser preview that mounts a real `EditorView` with this package: seven sample
shaders (every shader type plus an include fragment, a preprocessor-split/macro sample and a
deliberately broken shader), a light/dark toggle, completion, hover, and a live diagnostics
panel next to the lint gutter. `npm run demo` builds the package and the bundle, then serves the
page on `http://localhost:4173/`. Screenshots taken from it are kept in `shots/`.
