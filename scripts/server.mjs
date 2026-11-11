// A static file server with no dependencies. ES modules need http, not file://.
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = new URL("../public/", import.meta.url).pathname;
const shots = new URL("../shots/", import.meta.url).pathname;
const port = Number(process.env.PORT ?? 8123);

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

createServer(async (req, res) => {
  const raw = decodeURIComponent((req.url ?? "/").split("?")[0]);

  // Screenshot sink for the debug hook: POST a data URL, get a file in shots/.
  if (req.method === "POST" && raw === "/__shot") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString("utf8");
    const comma = body.indexOf(",");
    const meta = body.slice(0, comma);
    const ext = meta.includes("jpeg") ? "jpg" : "png";
    const name = (new URL(req.url, "http://x").searchParams.get("name") ?? "shot").replace(
      /[^a-z0-9-]/gi,
      "",
    );
    await mkdir(shots, { recursive: true });
    await writeFile(join(shots, `${name}.${ext}`), Buffer.from(body.slice(comma + 1), "base64"));
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`shots/${name}.${ext}`);
    return;
  }

  const path = raw === "/" ? "index.html" : normalize(raw).replace(/^(\.\.[/\\])+/, "");
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, {
      "content-type": types[extname(path)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  }
}).listen(port, () => {
  console.log(`viraemia act 1  ->  http://localhost:${port}`);
});
