import { styleTags, tags as t } from "@lezer/highlight"
import { keywordGroups } from "./builtins.js"

// Node names must match the rules in gdshader.grammar. Keyword nodes are named
// after their spelling because the grammar specializes them from `identifier`
// (`kw<"uniform">` and friends), so `shader_type` is a node name, not a token id.
//
// The word lists come from the generated engine data (src/builtins.js), so a
// Godot update only needs a regenerated data file, not edits here.

const shaderKeywords = keywordGroups.declarations
const controlKeywords = keywordGroups.control
const modifiers = keywordGroups.qualifiers
const builtinTypes = keywordGroups.types
const uniformHints = keywordGroups.hints

const directives = [
  "IncludeKeyword",
  "DefineKeyword",
  "UndefKeyword",
  "IfKeyword",
  "IfdefKeyword",
  "IfndefKeyword",
  "ElifKeyword",
  "ElseKeyword",
  "EndifKeyword",
  "ErrorKeyword",
  "PragmaKeyword",
]

const operators = [
  "AssignOp",
  "LogicOrOp",
  "LogicAndOp",
  "BitOrOp",
  "BitXorOp",
  "BitAndOp",
  "EqualityOp",
  "CompareOp",
  "ShiftOp",
  "AddOp",
  "MulOp",
  "UnaryOp",
  "UpdateOp",
]

const tags = {
  // Shader configuration and declarations.
  ShaderTypeName: t.atom,
  RenderModeName: t.atom,
  StructName: t.typeName,
  StructTypeName: t.typeName,

  // Names and values.
  FunctionName: t.function(t.definition(t.variableName)),
  CallName: t.function(t.variableName),
  BuiltinVariable: t.special(t.variableName),
  VariableName: t.variableName,
  Identifier: t.variableName,
  PropertyName: t.propertyName,
  MacroName: t.macroName,
  Number: t.number,
  String: t.string,
  DirectiveBody: t.meta,
  LineComment: t.lineComment,
  BlockComment: t.blockComment,

  // Punctuation and operators.
  "(": t.paren,
  ")": t.paren,
  "[": t.squareBracket,
  "]": t.squareBracket,
  "{": t.brace,
  "}": t.brace,
  ";": t.punctuation,
  ":": t.punctuation,
  "?": t.punctuation,
  "=": t.definitionOperator,
  ",": t.separator,
  ".": t.derefOperator,
}

for (const name of shaderKeywords) tags[name] = t.definitionKeyword
for (const name of controlKeywords) tags[name] = t.controlKeyword
for (const name of modifiers) tags[name] = t.modifier
for (const name of builtinTypes) tags[name] = t.typeName
for (const name of uniformHints) tags[name] = t.annotation
for (const name of directives) tags[name] = t.processingInstruction
for (const name of operators) tags[name] = t.operator

tags["true"] = t.bool
tags["false"] = t.bool

export const gdshaderHighlighting = styleTags(tags)
