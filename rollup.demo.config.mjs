import { nodeResolve } from "@rollup/plugin-node-resolve"

// Browser bundle for the preview page. Everything (including the published
// package code from dist/) is bundled so the demo runs without a bundler.
export default {
  input: "./demo/demo.js",
  output: { file: "./demo/demo.bundle.js", format: "esm" },
  plugins: [nodeResolve({ browser: true })],
}
