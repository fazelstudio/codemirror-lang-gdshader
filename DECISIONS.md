# Decisions

Working notes for `@fazelstudio/codemirror-lang-gdshader`: what the brief asked for, what was
changed, and why. The structure mirrors the sibling packages (`codemirror-lang-godot-resource`,
`codemirror-lang-gdscript`) so the three stay consistent and cross-linked.

## Reference version

- **Godot 4.8-stable** is the reference for the language.
  `docs.godotengine.org/en/stable/` pointed at the 4.8 branch while this package was written.
- Sources consulted:
  - [`servers/rendering/shader_language.cpp`](https://github.com/godotengine/godot/blob/4.8-stable/servers/rendering/shader_language.cpp)
    — tokenizer, keyword list, hints, render modes, numeric literal rules.
  - [`servers/rendering/shader_types.cpp`](https://github.com/godotengine/godot/blob/4.8-stable/servers/rendering/shader_types.cpp)
    — per-type built-ins, stage entry points, render modes.
  - [`servers/rendering/shader_preprocessor.cpp`](https://github.com/godotengine/godot/blob/4.8-stable/servers/rendering/shader_preprocessor.cpp)
    — directive shape, `defined()` handling, macro expansion (`##`, 50-pass limit),
    built-in defines (`CURRENT_RENDERER`, `RENDERER_*`).
  - `docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/` — per-type pages.
- No code or grammar was copied from community tree-sitter grammars; the Lezer grammar is
  written from the engine sources above. Only the general shape of C-family
  declaration/expression structure was taken from `@lezer/cpp` and `lezer-java` as a Lezer
  style reference.

## Followed exactly

- Lezer grammar (`.grammar`) + `@lezer/generator` + `@lezer/lr`; no `StreamParser`.
- One `LRLanguage` (`gdshaderLanguage`) and one `LanguageSupport` factory (`gdshader()`).
- Highlighting lives in `src/highlight.js` and is attached with
  `@external propSource gdshaderHighlighting from "./highlight.js"`.
- Indentation and folding are added in `src/index.ts` through
  `parser.configure({ props: [indentNodeProp…, foldNodeProp…] })`.
- Package layout, `package.json` fields, `@codemirror/*` and `@lezer/*` as `dependencies`
  (not peer), `sideEffects: false`, export condition order `types` → `import` → `require`,
  `files: ["dist"]`, `publishConfig.access: public`, and the mocha fixture runner follow the
  sibling packages.
- `languageData`: line and block `commentTokens`, `indentOnInput: /^\s*\}$/`, and
  `closeBrackets` for `(`, `[`, `{`, `"`.

## Adjustments and why

1. **Preprocessor directives as trivia (`@skip`).** Directives still produce nodes
   (`PreprocessorDecl` plus its subnodes), but they may appear between any two tokens.
   Reason: real Godot shaders split a single declaration across `#if` blocks, for example
   `render_mode` followed by one mode per branch, or a uniform hint list split per branch.
   If directives were only allowed at the top level, those files would fail to parse.

2. **`StencilModeDecl` and `#pragma`** exist in the Godot 4.8 source. `stencil_mode` accepts
   a mix of mode names and the reference number. `#pragma` only uses `DirectiveBody`.

3. **`CallName` node.** Function calls must be tagged separately from plain variables, so
   `f(x)` can be distinguished without a function list in the grammar. `CallName` also serves
   as the callee of `MacroInvocation` (see 0.3.0 additions).

4. **`HintArguments` separate from `Arguments`.** `hint_enum("Add", "Multiply")` uses string
   literals, which are not general expression operands. The fixture for `hint_enum` caught
   the reuse of `Arguments` before release.

5. **A `@skip {}` block for directives and block comments.** Directive bodies and block
   comments are parsed with skipping disabled to keep skip sets consistent (an optional
   `#define NAME` body triggered "Inconsistent skip sets" at one point). Whitespace inside
   directives is spelled out explicitly (`space+`) instead of relying on skip.

6. **`BuiltinVariable` via an external tokenizer.** `ALL_CAPS` identifiers are tokenized
   separately so they can be tagged `t.special(t.variableName)` without a per-`shader_type`
   built-in list in the grammar. The *classification* of those names (valid here, wrong
   stage, other type, declared, unknown) happens in `src/decorations.js`, which does know
   the shader type and stage (0.3.0 additions).

7. **Numeric literals follow the Godot tokenizer**, including uppercase `x`, `e`, `f`, `u`,
   the trailing-dot form (`1.`) and the leading-dot form (`.5`), because the engine
   lowercases the character it is looking at.

8. **Arrays** are accepted both before and after the name (`float[3] a;` and `float a[3];`),
   including several declarators in one declaration. Array constructors
   (`float[3](...)`) and brace initializers are supported for local variables and constants.

9. **Hint fallback to `identifier`.** Unknown hint names are still accepted as `identifier`,
   so hints added in later Godot versions do not immediately become error nodes. The linter
   warns about unknown hints (and now about known hints used on the wrong kind of uniform).

10. **`~typeName` for the struct-vs-expression ambiguity**, so `MyStruct a;`, `a = b;`, and
    `a(1.0);` all parse correctly. The marker is applied symmetrically to `Identifier` and
    `StructTypeName`, including their `BuiltinVariable` branches, so `ALL_CAPS` struct names
    (`struct LIGHT { … }; LIGHT l;`) parse as types too.

11. **Dangling `else` and precedence** follow C (`else @right`, ternary and assignment
    right-associative; `unary → update → scope/subscript/call → * / % → + - → shift →
    relational → equality → & → ^ → | → && → || → ternary → assignment`).

12. **`discard`** is parsed as an ordinary statement anywhere; the semantic restriction
    (only valid in vertex/fragment/light, not in sky/particles) is the linter's job, driven
    by the engine's keyword restriction table.

13. **`flat` / `smooth`** are only accepted on `varying`; precision is accepted on
    declarations, parameters, and struct members. **`group_uniforms`** supports dotted names
    (`group_uniforms surface.detail;`) and the empty form.

14. **Rollup config.** `external` keeps every bare import external but bundles the package's
    own modules, checking for relative, absolute and Windows drive-letter paths. The literal
    `(id) => !/^[./]/.test(id)` marks the entry (passed to the hook as an absolute path) as
    external, and Rollup fails with “Entry module … cannot be external”.

## 0.2.0 additions

15. **Engine data is generated (`scripts/generate-builtins.mjs` → `src/builtins.js`).** It
    extracts shader types and stages, built-in variables with type and writability, stage
    helpers, render modes, built-in functions and overloads (including fragment-only and
    high-end-only flags and out-arguments), and the keyword list with its restriction table.
    The generated file is committed so `npm run build` needs no network access. The script is
    named `generate:builtins`, like the sibling packages' generators.

16. **Semantic validation lives in plain JS (`src/validate.js`), exposed as
    `validateGdshader(state, options)` and `gdshaderLinter(options)`.** It only reports what
    the engine data can prove: unknown shader types/render modes/hints, built-in availability
    by stage and type, writes to read-only built-ins, stage entry point signatures, and
    restricted keywords. Include fragments (no `shader_type`) skip the type checks, declared
    or macro `ALL_CAPS` names are never reported as unknown built-ins, and a partial syntax
    tree makes validation return no diagnostics rather than guess.

17. **Completion, hover and shared analysis are separate JS modules**
    (`src/complete.js`, `src/hover.js`, `src/analysis.js`), typed for consumers through small
    `*.d.ts` files next to them. Completion is per-stage: the lists come from the generated
    data, so a `spatial` shader only offers the built-ins of the function the cursor is in.

18. **Real-world preprocessor splits in declaration lists.**
    `EmptyStatement` accepts a stray `;` left by a branch that ended a declaration already,
    and `BranchRemainder` accepts the leftover hint list of the inactive branch at the top
    level. `BranchRemainder` is intentionally not part of `statement`: adding it there
    created shift/reduce and reduce/reduce conflicts with `hintName`/`Identifier`. The
    91-file corpus parses with zero error nodes.

## 0.3.0 additions

19. **Expressions split across preprocessor branches parse (`SplitExpression`).** Each branch
    contributes one alternative value; because directives are skipped trivia, the alternatives
    are juxtaposed expressions in the text. Making `expression expression+` a general
    alternative (tried first) produces fatal reduce/reduce and shift/reduce conflicts around
    calls (`f(x)`) and unary operators, so the split is restricted to value positions —
    initializers, uniform defaults, assignments, `return`, call arguments, the middle ternary
    branch — with the first alternative a full expression and the rest *flat primaries*
    (`SplitPrimary`: name/call/constructor plus `.`/`[…]` postfixes spelled out without
    recursing through `expression`). Flat operands cannot start with `(` or a unary operator
    through a nested expression, which keeps the juxtaposition unambiguous; a token
    precedence (`Number` before `.`) resolves the `.5` leading-dot overlap. The trade-off is
    a missing-semicolon case: `float x = 1.0` followed by `ALBEDO = …` reads the assignment
    target as a second alternative, producing one error node at the `=`. The linter reports
    directive-less splits as a likely missing semicolon, which is the actionable signal.
    GLR ambiguity markers (`~split` with `dynamicPrecedence`) were tried to backtrack to the
    declaration reading; precedence markers resolve the ambiguity statically before any fork
    can form, so the deterministic grammar plus the lint warning is the shipped behaviour.

20. **Macro invocations parse structurally (`MacroInvocation`).** A call whose expansion is
    code lands at the top level (`MAKE_STAGE(fragment)`) or as a whole statement, where a
    plain call would need a `;`. `MacroInvocation { CallName Arguments !macroCall }` needs
    the precedence marker to generate at all (otherwise it is a reduce/reduce conflict with
    `CallExpression` before `;`), and the marker makes call-statements with a `;` parse as
    `MacroInvocation` + `EmptyStatement`. A *bare* name expanding to a terminated statement
    (`CLEAR` alone in a block) is deliberately not a grammar form: a lone name is
    indistinguishable from the start of a declaration (`S s;`), and both a precedence marker
    and a `~typeName` fork were observed to steal the declaration reading.

21. **The preprocessor is modelled in `src/preprocessor.js`, mirroring the engine.**
    Macro definitions are collected from the tree (function-like only when `(` is adjacent
    to the name, as in C and in `process_define`); expansion is iterative with a 50-pass
    limit, word-boundary substitution, balanced argument parsing and `##` pasting
    (`expand_macros_once`/`concatenate_macro_body`). Conditions replace `defined()` first
    (true exactly for in-file macros and the seeded renderer defines), then expand macros,
    then evaluate as a numeric expression; a bare unknown identifier or division by zero is
    *unknown*, because the engine errors there and includes may decide it. When the file
    contains `#include`, a `defined()` that would be false is also unknown.
    `inactiveRanges` walks directives in order, tracking the define table and the branch
    stack, and returns the segments that provably do not compile. Validation skips
    diagnostics inside them; decorations dim them.

22. **Built-in classification moved from convention to decorations
    (`src/decorations.js`, mirroring `codemirror-lang-godot-resource`).** The grammar still
    tags `ALL_CAPS` names by the engine's naming convention, but a `ViewPlugin` now marks
    each name against the current `shader_type`, stage and declared names, and dims inactive
    branches. The builder (`gdshaderMarks`) is exported for tests, like `describeHover`.
    `gdshader({ decorations: false })` turns the plugin off.

23. **Uniform hints are checked where they land.** Grammar keeps accepting unknown hints
    (forward compatibility), the linter warns about them, and known hints are checked
    against the uniform: sampler-only hints (`filter_*`, `repeat_*`, `hint_default_*`,
    `hint_screen_texture`, …) on non-samplers, numeric hints (`hint_range`, `hint_enum`) on
    samplers/bools, `instance_index` without `instance uniform`, and `hint_range` without
    exactly three numeric arguments (the engine parses three numeric constants). Checks are
    kept to what `shader_language.cpp` proves. Hover and completion carry per-hint
    descriptions from `hintInfo` in `src/analysis.js`.

24. **Scope is the Godot 4 shading language, cross-linked like the siblings.** Godot 3
    `.shader` files are a different dialect, and visual shaders are `.tres` resources owned
    by `@fazelstudio/codemirror-lang-godot-resource`; both READMEs link the family table
    both ways, and `gdshaderLanguage` is exported for nesting shader code inside resource
    strings.

## Checklist

| Item | Result |
| --- | --- |
| `build:grammar` without unexplained ambiguity/conflict | Pass — generator reports no conflicts |
| `build` emits `dist/index.js`, `dist/index.cjs`, `dist/index.d.ts` | Pass |
| `npm test` 100% | Pass — 102 tests (51 fixtures + 3 recovery + 48 runtime) |
| Manual `EditorView` check with a light and a dark theme | Pass — see “Manual verification” |
| Real Godot files, no unexpected error nodes | Pass — 91 files, 0 error nodes |
| Local error recovery | Pass — recovery fixtures; the missing-semicolon case is one localised error node plus a lint warning (see 19) |
| `npm pack --dry-run` only ships `dist/`, `README.md`, `LICENSE`, `package.json` | Pass |
| `README.md`, `LICENSE` (MIT, Fazel Studio), `CHANGELOG.md` with `## 0.3.0` | Pass |
| `npm publish --access public` | Not run — publishing is by version tag via `.github/workflows/publish.yml`, which needs an `NPM_TOKEN` secret; no `git init` was run in this workspace |

## Manual verification

The `demo/` page mounts a real `EditorView` (with `gdshader()` from `dist/`, history, fold
gutter, bracket matching, line numbers, lint gutter, autocompletion and hover) and was driven
in a real browser. Screenshots in `shots/`:

| Screenshot | What it shows |
| --- | --- |
| `shots/light-water.png` | `.gdshader` (spatial) in the light theme: render modes, hints, struct, stage functions |
| `shots/mobile-water.png` | The same document at mobile width: stacked editor and problems panel |
| `shots/light-completion.png` | Completion inside `fragment`: mix, TIME and per-stage built-ins with detail |
| `shots/light-split.png` | The split/macro sample: split initializer, macro call, dimmed inactive branch |
| `shots/dark-hover.png` | Dark theme with a hover tooltip for a built-in |
| `shots/dark-broken.png` | The deliberately broken shader in the dark theme: gutter markers and diagnostics |

Programmatic checks in the same session returned `0` parser error nodes for the valid samples
(including the preprocessor-split sample: split initializer, macro invocation, and the dimmed
inactive branch), and the expected diagnostics for `broken.gdshader`. The demo has seven
samples: spatial, canvas_item, particles, sky, an include fragment, the split/macro sample,
and the broken shader; clicking a problem moves the selection to its `from` offset.

## Real-file verification

The 91-file corpus (godot-demo-projects, TerraBrush, scatter and Terrain3D) parses with zero
error nodes under the current grammar, including the expression-split and macro-invocation
forms added in 0.3.0. Corpus checks are development-workspace scripts (`.scratch/`, not
shipped); the shipped fixture suite covers the same shapes in `test/preprocessor-split.txt`.
