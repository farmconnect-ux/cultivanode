// Fix prompt 16: a tiny HTTP proxy that adds a fixed delay to every request it forwards, and counts
// requests by service (auth / rest / rpc / storage). Put it between the web app and a local Supabase
// to reproduce the round trip between the Vercel function region and the Supabase region.
//   node scripts/perf/latency-proxy.mjs --target http://127.0.0.1:54321 --port 54400 --delay 90
import http from "node:http";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const target = new URL(arg("target", "http://127.0.0.1:54321"));
const port = Number(arg("port", "54400"));
const delay = Number(arg("delay", "90"));
const counts = {};

const kind = (path) =>
  path.startsWith("/auth/") ? "auth" : path.startsWith("/rest/v1/rpc/") ? "rpc" : path.startsWith("/rest/") ? "rest" : path.startsWith("/storage/") ? "storage" : "other";

http
  .createServer((req, res) => {
    if (req.url === "/__counts") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(counts));
      return;
    }
    if (req.url === "/__reset") {
      for (const k of Object.keys(counts)) delete counts[k];
      res.end("ok");
      return;
    }
    const k = kind(req.url ?? "");
    if (process.env.PERF_PROXY_VERBOSE) console.log(req.method, req.url);
    counts[k] = (counts[k] ?? 0) + 1;
    setTimeout(() => {
      const up = http.request(
        { host: target.hostname, port: target.port, path: req.url, method: req.method, headers: { ...req.headers, host: target.host } },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      up.on("error", () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(up);
    }, delay);
  })
  .listen(port, () => console.log(`latency proxy :${port} -> ${target.href} (+${delay} ms per request)`));
