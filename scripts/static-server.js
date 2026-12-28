// Minimal dependency-free static server for Playwright UI tests.
// Serves public/ on http://localhost:4173/ so app.js loads against stubbed APIs.
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "public");
const PORT = Number(process.env.STATIC_PORT || 4173);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

http.createServer((req, res) => {
  const pathname = decodeURIComponent((req.url || "/").split("?")[0]);
  let file;
  if (pathname === "/e2ee-crypto.js") {
    file = path.join(__dirname, "..", "lib", "e2ee-crypto.js");
  } else {
    const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, "index.html")) {
      res.writeHead(403).end();
      return;
    }
  }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404).end("Not found."); return; }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  });
}).listen(PORT, "127.0.0.1");
