import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"

// Minimal static file server for the preview page (no dependencies).
const root = fileURLToPath(new URL(".", import.meta.url))
const port = Number(process.env.PORT || 4173)
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
}

createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0])
  const target = url === "/" ? "/index.html" : url
  const file = normalize(join(root, target))
  if (!file.startsWith(normalize(root))) {
    res.writeHead(403).end("forbidden")
    return
  }
  try {
    const body = await readFile(file)
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" })
    res.end(body)
  } catch {
    res.writeHead(404, { "content-type": "text/plain" }).end("not found")
  }
}).listen(port, () => console.log(`preview on http://localhost:${port}/`))
