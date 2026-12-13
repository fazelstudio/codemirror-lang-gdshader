# CHANGELOG

## 0.3.0

- Preprocessor-split expressions now parse: when each `#if` branch contributes one alternative
  value (initializer, assignment, `return`, call argument, ternary branch), the alternatives
  form one `SplitExpression` with no error nodes. A juxtaposition with no directive between
  the alternatives is linted as a likely missing semicolon.
- Macro invocations whose expansion is whole declarations or statements parse as
  `MacroInvocation` (top level and statement level). Macro expansion mirrors the engine
  (`servers/rendering/shader_preprocessor.cpp`): iterative passes, function-like macros with
  balanced arguments, `##` token pasting. Hovering a macro shows its `#define` and the expanded
  text of the invocation; completion offers file macros, with a tab stop per parameter.
- Preprocessor conditions are evaluated when the file decides them (`defined()`, in-file
  macros, and the engine's renderer defines). Branches that provably do not compile are dimmed
  with the `cm-gdshader-inactive` class and skipped by the linter; undecidable conditions are
  left fully active.
- Context-aware decorations (`gdshaderDecorations`, on by default, `decorations: false` to
  disable): ALL_CAPS names are classified against the current `shader_type` and stage as
  valid built-ins, wrong-stage built-ins, other-type built-ins, declared names, or unknown
  names (`.cm-gdshader-builtin`, `.cm-gdshader-builtin-wrong-stage`,
  `.cm-gdshader-builtin-other-type`, `.cm-gdshader-declared-name`,
  `.cm-gdshader-unknown-name`). Structs with `ALL_CAPS` names now parse as types.
- Uniform hint checks: sampler-only hints on non-sampler uniforms, numeric hints on
  samplers/bools, `instance_index` without `instance uniform`, and `hint_range` without three
  numeric arguments are reported. Hints carry descriptions in hover and completion.
- `gdshader()` gained the `decorations` option; the `gdshaderDecorations` export is available.
- Script renamed: `build:builtins` is now `generate:builtins`, matching the sibling packages.
  Tests: 102 passing (51 fixture cases, 3 error-recovery tests, and 48 feature tests for
  validation, completion, hover, the preprocessor, decorations and the public API). The demo
  gained a preprocessor/macro sample.

## 0.2.0

- Engine data generated from Godot 4.8 sources (`scripts/generate-builtins.mjs` → `src/builtins.js`): every shader type and stage, built-in variables with their type and writability, built-in functions and overloads, render modes, uniform hints and keywords.
- Context-aware autocompletion: `shader_type` names, per-stage built-ins, built-in functions with snippets, combined `render_mode` spellings, `stencil_mode` values, uniform hints, directives, macros and names declared in the file.
- Semantic linter (`validateGdshader`, `gdshaderLinter`): unknown shader types, render modes and hints; built-ins used in the wrong stage or shader type; writes to read-only built-ins; invalid stage entry point signatures; restricted keywords.
- Hover tooltips for built-ins, functions, shader types, stages, hints, types and macros.
- `gdshader()` gained `autocomplete`, `hover` and `lint` options; the new `validateGdshader`, `gdshaderLinter` and `gdshaderCompletion` exports are available.
- Grammar: engine numeric literal forms (uppercase `X`/`E`/`F`/`U`, trailing dot, leading dot), `stencil_mode`, empty statements, and preprocessor-split declaration lists now parse without error nodes. The real-world corpus (91 files) parses with zero error nodes.
- Highlighting now uses the generated keyword, type, hint and directive lists so it cannot drift from the engine.
- Tests: 83 passing (50 fixture cases plus 33 feature tests for validation, completion, hover and the public API).

## 0.1.0

- Initial release of `@fazelstudio/codemirror-lang-gdshader`.
- Lezer grammar for Godot 4 `.gdshader` and `.gdshaderinc` files, generated with `@lezer/generator`.
- Syntax highlighting for shader configuration, declarations, uniforms and hints, varyings, structs, functions, statements, expressions, literals, comments, and preprocessor directives.
- External tokenizers for `ALL_CAPS` built-in variables and for preprocessor directive bodies with line continuations.
- Indentation with `}` as the closing delimiter, bracket closing, and folding for blocks, structs, and array initializers.
- Fixture tests for 41 cases across 13 categories, plus 3 error-recovery tests.
