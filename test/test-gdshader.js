import { parser } from "../src/parser.js"
import { fileTests } from "@lezer/generator/dist/test"
import * as fs from "fs"
import * as path from "path"
import { fileURLToPath } from "url"
import assert from "node:assert/strict"

const caseDir = path.dirname(fileURLToPath(import.meta.url))
for (const file of fs.readdirSync(caseDir)) {
  if (!/\.txt$/.test(file)) continue
  const name = /^[^.]*/.exec(file)[0]
  describe(name, () => {
    for (const { name, run } of fileTests(fs.readFileSync(path.join(caseDir, file), "utf8"), file))
      it(name, () => run(parser))
  })
}

// The fixture format runs the parser in strict mode, where error recovery is
// disabled. These cases exercise recovery explicitly.
describe("error recovery", () => {
  const broken = "void broken() {\n  float x = ;\n}\n\nvoid fine() {\n  ALBEDO = vec3(1.0);\n}\n"

  function collect(tree, src, name) {
    const found = []
    tree.iterate({
      enter(node) {
        if (node.name === name) found.push(source(node))
      },
    })
    function source(node) {
      return src.slice(node.from, node.to)
    }
    return found
  }

  function errorCount(tree, from = 0) {
    let count = 0
    tree.iterate({
      from,
      enter(node) {
        if (node.type.isError) count++
      },
    })
    return count
  }

  it("keeps the function after a broken initializer", () => {
    const tree = parser.parse(broken)
    assert.deepEqual(collect(tree, broken, "FunctionName"), ["broken", "fine"])
    assert.equal(errorCount(tree, broken.indexOf("void fine")), 0)
  })

  it("recovers at the next statement after a missing semicolon", () => {
    // Without the `;` the following assignment target is read as a second
    // split-expression alternative, so the damage is exactly one error node
    // at the `=`; the names and the rest of the file survive. The linter
    // reports the directive-less split as a likely missing semicolon.
    const src = "void fragment() {\n  float x = 1.0\n  ALBEDO = vec3(1.0);\n}\n"
    const tree = parser.parse(src)
    assert.deepEqual(collect(tree, src, "FunctionName"), ["fragment"])
    assert.deepEqual(collect(tree, src, "VariableName"), ["x"])
    assert.equal(collect(tree, src, "SplitExpression").length, 1)
    assert.equal(errorCount(tree), 1)
  })

  it("does not report errors in the untouched rest of the file", () => {
    const src = "void fragment() {\n  ALBEDO = vec3(1.0);\n}\n\nvoid vertex() {\n  VERTEX = vec3(0.0);\n}\n"
    assert.equal(errorCount(parser.parse(src)), 0)
  })
})
