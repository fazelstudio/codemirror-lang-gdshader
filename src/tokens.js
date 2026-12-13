// External tokenizers for the Godot shading language grammar.
//
// `BuiltinVariable` gives ALL CAPS identifiers (`UV`, `ALBEDO`, `MODEL_MATRIX`,
// ...) their own token. The grammar only accepts it where an identifier is
// read as an expression, so declaring `float ALBEDO;` still parses as a normal
// identifier.
//
// `DirectiveBody` reads the rest of a preprocessor line (`#if A && B`,
// `#pragma disable_preprocessor`, ...). It stops before a trailing comment so
// that `//` and `/* */` after a directive are still highlighted, and it never
// crosses a line break unless the line ends with a backslash.

import { ExternalTokenizer } from "@lezer/lr"
import { BuiltinVariable, DirectiveBody } from "./parser.terms.js"

const eof = -1
const tab = 9
const newline = 10
const cr = 13
const space = 32
const quote = 34
const star = 42
const slash = 47
const backslash = 92
const underscore = 95
const digit0 = 48
const digit9 = 57
const upperA = 65
const upperZ = 90
const lowerA = 97
const lowerZ = 122

function isDigit(ch) {
  return ch >= digit0 && ch <= digit9
}

function isUpper(ch) {
  return ch >= upperA && ch <= upperZ
}

function isLower(ch) {
  return ch >= lowerA && ch <= lowerZ
}

function isLineBreak(ch) {
  return ch === newline || ch === cr
}

export const builtinIdentifier = new ExternalTokenizer((input) => {
  const first = input.next
  if (first !== underscore && !isUpper(first)) return
  let length = 1
  while (true) {
    const ch = input.peek(length)
    if (ch === underscore || isUpper(ch) || isDigit(ch)) length++
    else break
  }
  // `_foo`, `Albedo` and the like are ordinary identifiers: let the regular
  // tokenizer read them instead of splitting off a built-in prefix.
  if (isLower(input.peek(length))) return
  input.acceptToken(BuiltinVariable, length)
})

// Index (relative to the stream) just past a `*/`, or -1 when the comment does
// not close on the same line.
function blockCommentEnd(input, from) {
  for (let i = from; ; i++) {
    const ch = input.peek(i)
    if (ch === eof || isLineBreak(ch)) return -1
    if (ch === star && input.peek(i + 1) === slash) return i + 2
  }
}

function skipBlanks(input, from) {
  let i = from
  while (true) {
    const ch = input.peek(i)
    if (ch === space || ch === tab) i++
    else return i
  }
}

// Length of the directive body at the current position, or 0 when the
// directive line has nothing left (only blanks or a comment).
function directiveBodyLength(input) {
  // The parser skips whitespace before asking for a token, so a body that
  // starts at the beginning of a line belongs to the next directive instead.
  let back = -1
  while (true) {
    const ch = input.peek(back)
    if (ch === space || ch === tab) back--
    else break
  }
  const before = input.peek(back)
  if (before === eof || isLineBreak(before)) return 0

  let i = 0
  let end = 0
  let inString = false
  while (true) {
    const ch = input.peek(i)
    if (ch === eof || isLineBreak(ch)) break

    if (inString) {
      if (ch === backslash) {
        i += 2
        end = i
        continue
      }
      if (ch === quote) inString = false
      i++
      end = i
      continue
    }

    if (ch === quote) {
      inString = true
      i++
      end = i
      continue
    }

    if (ch === backslash) {
      const next = input.peek(i + 1)
      if (next === newline) {
        i += 2
        continue
      }
      if (next === cr && input.peek(i + 2) === newline) {
        i += 3
        continue
      }
      i++
      end = i
      continue
    }

    if (ch === slash) {
      const next = input.peek(i + 1)
      if (next === slash) break
      if (next === star) {
        const close = blockCommentEnd(input, i + 2)
        if (close < 0) break
        // A block comment that is followed by more code belongs to the body;
        // one at the end of the directive is left to the comment highlighter.
        const rest = skipBlanks(input, close)
        const restChar = input.peek(rest)
        if (
          restChar === eof ||
          isLineBreak(restChar) ||
          (restChar === slash && input.peek(rest + 1) === slash)
        ) {
          break
        }
        i = close
        continue
      }
    }

    if (ch === space || ch === tab || ch === cr) {
      i++
      continue
    }

    i++
    end = i
  }
  return end
}

export const directiveBody = new ExternalTokenizer((input) => {
  const length = directiveBodyLength(input)
  if (length > 0) input.acceptTokenTo(DirectiveBody, input.pos + length)
})
