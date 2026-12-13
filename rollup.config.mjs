import { nodeResolve } from "@rollup/plugin-node-resolve"
import typescript from "@rollup/plugin-typescript"

// Keep every bare import (dependencies) external, but bundle the package's own
// relative/absolute modules. The absolute-path check is needed because Rollup
// hands the entry module to this hook as a resolved path on Windows too.
const external = (id) =>
  !id.startsWith(".") && !id.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(id)

export default {
  input: "./src/index.ts",
  output: [
    { file: "dist/index.js", format: "esm" },
    { file: "dist/index.cjs", format: "cjs" },
  ],
  external,
  plugins: [nodeResolve(), typescript({ declaration: true, declarationDir: "dist" })],
}
