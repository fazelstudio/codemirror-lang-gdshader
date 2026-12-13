// Semantic validation for Godot shading language files.
//
// The checks are deliberately limited to things the engine data can prove:
// shader types, render/stencil modes, uniform hints, built-in variable
// availability, assignments to read-only built-ins, keyword restrictions and
// the signatures of stage entry points. Anything that depends on macros,
// includes or types the engine would infer is left alone.

import { linter } from "@codemirror/lint"
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import {
  builtinInfo,
  builtinStages,
  documentInfo,
  functionOverloads,
  hintInfo,
  otherTypesWithBuiltin,
  shaderTypes,
  stageFunctions,
  stencilModes,
  validRenderModes,
} from "./analysis.js"
import { keywordGroups, keywordRestrictions } from "./builtins.js"
import { inactiveRanges, overlapsRanges } from "./preprocessor.js"

const HINTS = new Set(keywordGroups.hints)
const RESTRICTED = new Set(Object.keys(keywordRestrictions))
const STENCIL = new Set(stencilModes)

const DEFAULT_MAX = 200
const DEFAULT_TIMEOUT = 1500

function textOf(state, node) {
  return state.doc.sliceString(node.from, node.to)
}

function keywordList(list) {
  if (list.length <= 1) return list.join("")
  return `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`
}

/**
 * @typedef {Object} GdshaderLintOptions
 * @property {number} [delay] Debounce delay in milliseconds. Defaults to 250.
 * @property {number} [maxDiagnostics] Maximum number of diagnostics. Defaults to 200.
 * @property {number} [parseTimeout] Milliseconds allowed for the parse. Defaults to 1500.
 */

/**
 * Validate a shader document and return CodeMirror diagnostics.
 * @param {import("@codemirror/state").EditorState} state
 * @param {GdshaderLintOptions} [options]
 */
export function validateGdshader(state, options = {}) {
  const maxDiagnostics = options.maxDiagnostics ?? DEFAULT_MAX
  const timeout = options.parseTimeout ?? DEFAULT_TIMEOUT
  const tree = ensureSyntaxTree(state, state.doc.length, timeout) || syntaxTree(state)
  // A partial tree means the checks below would report valid names as unknown.
  if (tree.length < state.doc.length) return []
  const info = documentInfo(state)
  const type = info.type
  const diagnostics = []
  // Code in branches the preprocessor provably skips is not compiled by the
  // engine, so it is not linted either.
  const inactive = inactiveRanges(state)

  const report = (node, message, severity = "error") => {
    if (diagnostics.length >= maxDiagnostics) return
    if (overlapsRanges(inactive, node.from, node.to)) return
    diagnostics.push({ from: node.from, to: node.to, severity, message, source: "gdshader" })
  }

  let functionName = null
  let stage = null

  const enterFunction = (node) => {
    const name = node.getChild("FunctionName")
    functionName = name ? textOf(state, name) : null
    stage = functionName && type && stageFunctions[type]?.includes(functionName) ? functionName : null
  }

  tree.iterate({
    enter(node) {
      switch (node.name) {
        case "FunctionDecl":
          enterFunction(node.node)
          return
        case "ShaderTypeName": {
          const name = textOf(state, node.node)
          if (!shaderTypes.includes(name)) {
            report(node.node, `Unknown shader type '${name}'. Expected ${keywordList(shaderTypes)}.`)
          }
          return false
        }
        case "RenderModeName": {
          if (!type) return false
          const parent = node.node.parent
          if (!parent) return false
          if (parent.name === "stencilModeArg") {
            const name = textOf(state, node.node)
            if (!STENCIL.has(name)) {
              report(node.node, `Unknown stencil mode '${name}'. Expected ${keywordList(stencilModes)}.`)
            }
            return false
          }
          const name = textOf(state, node.node)
          const valid = validRenderModes(type)
          if (!valid.has(name)) {
            report(
              node.node,
              `'${name}' is not a render mode for ${type} shaders.`,
              "warning",
            )
          }
          return false
        }
        case "UniformHint": {
          const hintNode = node.node
          const nameNode = hintNode.firstChild
          const match = /^[A-Za-z_][A-Za-z0-9_]*/u.exec(textOf(state, hintNode))
          const name = match?.[0]
          if (!name) return
          const where = nameNode ?? hintNode
          if (!HINTS.has(name)) {
            report(where, `Unknown uniform hint '${name}'.`, "warning")
            return
          }
          const info = hintInfo[name]
          let decl = hintNode.parent
          while (decl && decl.name !== "UniformDecl") decl = decl.parent
          if (!decl) return
          let uniformType = null
          let scope = null
          for (let child = decl.firstChild; child; child = child.nextSibling) {
            if (child.name === "instance" || child.name === "global") scope = child.name
            if (child.name === "StructTypeName") uniformType = textOf(state, child)
            else if (keywordGroups.types.includes(child.name)) uniformType ??= child.name
          }
          const isSampler = uniformType !== null && /sampler/iu.test(uniformType)
          if (info?.samplerOnly && uniformType && !isSampler) {
            report(where, `'${name}' only applies to sampler uniforms, not '${uniformType}'.`, "warning")
          } else if (info?.numeric && (isSampler || uniformType === "bool")) {
            report(where, `'${name}' only applies to numeric uniforms, not '${uniformType}'.`, "warning")
          } else if (info?.instanceOnly && scope !== "instance") {
            report(where, `'${name}' requires an instance uniform ('instance uniform …').`, "warning")
          }
          if (name === "hint_range") {
            const argsNode = hintNode.getChild("HintArguments")
            const args = []
            if (argsNode) {
              for (let child = argsNode.firstChild; child; child = child.nextSibling) {
                if (child.name !== "(" && child.name !== ")" && child.name !== ",") args.push(child)
              }
            }
            const numeric = args.every((arg) => {
              if (arg.name === "Number" || arg.name === "Identifier") return true
              if (arg.name !== "UnaryExpression") return false
              for (let child = arg.firstChild; child; child = child.nextSibling) {
                if (child.name === "Number") return true
              }
              return false
            })
            if (args.length !== 3 || !numeric) {
              report(
                where,
                "hint_range expects three numeric arguments: hint_range(min, max, step).",
                "warning",
              )
            }
          }
          return
        }
        case "BuiltinVariable": {
          if (!type) return false
          const name = textOf(state, node.node)
          if (info.declared.has(name)) return false
          if (builtinInfo(type, stage, name)) return false
          const stages = builtinStages(type, name)
          if (stages.length) {
            const where = stage
              ? `the ${stage} function`
              : functionName
                ? "ordinary functions"
                : "the global scope"
            report(
              node.node,
              `'${name}' is not available in ${where} of a ${type} shader; it is used in ${keywordList(
                stages,
              )}.`,
            )
            return false
          }
          const elsewhere = otherTypesWithBuiltin(type, name)
          if (elsewhere.length) {
            report(
              node.node,
              `'${name}' is not available in ${type} shaders; it is a ${keywordList(elsewhere)} built-in.`,
              "warning",
            )
          }
          // Otherwise the name may be a macro or a name from an included
          // fragment, so staying quiet is the only safe option.
          return false
        }
        case "SplitExpression": {
          // A genuine split has a conditional directive between its
          // alternatives. Without one, the likeliest reading is a missing
          // semicolon before the following expression.
          const operands = []
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name !== "PreprocessorDecl") operands.push(child)
          }
          for (let i = 1; i < operands.length; i++) {
            const gap = state.doc.sliceString(operands[i - 1].to, operands[i].from)
            if (!/#(?:if|ifdef|ifndef|elif|else)\b/u.test(gap)) {
              report(
                operands[i],
                "Juxtaposed expressions with no preprocessor branch between them; a semicolon may be missing.",
                "warning",
              )
            }
          }
          return
        }
        case "CallName": {
          if (stage !== "vertex" || !type) return
          const name = textOf(state, node.node)
          if (info.declared.has(name)) return
          const overloads = functionOverloads(name)
          if (overloads.length && overloads.every((fn) => fn.fragOnly)) {
            report(node.node, `'${name}' is not available in the vertex function.`)
          }
          return false
        }
        case "AssignmentExpression":
        case "UpdateExpression": {
          const first = node.node.firstChild
          if (!first) return
          let target = first.name === "UpdateOp" ? node.node.getChild("Identifier") : first
          // `FRAGCOORD.x = ...` and `FRAGCOORD[0] = ...` write through a const
          // as well; walk down to the base identifier.
          while (
            target &&
            (target.name === "FieldAccess" ||
              target.name === "IndexExpression" ||
              target.name === "ParenthesizedExpression")
          ) {
            target = target.firstChild
          }
          if (!target || target.name !== "Identifier") return
          const variable = target.firstChild
          if (!variable || variable.name !== "BuiltinVariable" || !type) return
          const name = textOf(state, variable)
          const entry = builtinInfo(type, stage, name)
          if (entry?.const) {
            report(variable, `'${name}' is read-only.`)
          }
          return
        }
        case "FunctionName": {
          if (!type || !stage || !functionName) return
          const parent = node.node.parent
          if (!parent || parent.name !== "FunctionDecl") return
          // `parameters` and `typeName` are lowercase rules, so Lezer inlines
          // them: the parameters are direct `Parameter` children and the return
          // type is the raw token(s) before the function name.
          for (let child = parent.firstChild; child; child = child.nextSibling) {
            if (child.name === "Parameter") {
              report(child, `The ${stage} stage function cannot take parameters.`)
              break
            }
          }
          const prefix = state.doc
            .sliceString(parent.from, node.node.from)
            .trim()
            .split(/\s+/u)
          const returnType = prefix[prefix.length - 1]
          if (returnType && returnType !== "void") {
            report(node.node, `The ${stage} stage function must return void.`)
          }
          return false
        }
        default:
          if (RESTRICTED.has(node.name) && type) {
            const restriction = keywordRestrictions[node.name]
            if (restriction.types.includes(type)) {
              report(node.node, `'${node.name}' is not available in ${type} shaders.`)
            } else if (stage && restriction.functions.includes(stage)) {
              report(node.node, `'${node.name}' is not available in the ${stage} function.`)
            }
            return false
          }
      }
    },
    leave(node) {
      if (node.name === "FunctionDecl") {
        functionName = null
        stage = null
      }
    },
  })

  return diagnostics
}

/**
 * CodeMirror linter extension for shader documents.
 * @param {GdshaderLintOptions} [options]
 */
export function gdshaderLinter(options = {}) {
  const delay = options.delay ?? 250
  return linter((view) => validateGdshader(view.state, options), { delay })
}
