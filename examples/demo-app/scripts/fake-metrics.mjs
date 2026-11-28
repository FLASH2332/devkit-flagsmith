#!/usr/bin/env node
// Simulated monitoring endpoint for the agent demo (features 7 and 11).
//
//   node scripts/fake-metrics.mjs            # http://localhost:4319
//   GET /metrics?flag=new_checkout&environment=production
//     -> { "on": { "error_rate": 6.8, "p95_ms": 910 }, "off": { "error_rate": 1.1, "p95_ms": 420 } }
//
// Flags listed in BAD_FLAGS (comma separated, default new_checkout) look unhealthy for users
// with the flag on; every other flag looks the same on and off. GET /value?flag=... returns a
// single number (error rate with the flag on), which `devkit watch --url` understands.
import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 4319);
const bad = new Set((process.env.BAD_FLAGS ?? "new_checkout").split(",").map((s) => s.trim()).filter(Boolean));
const jitter = (n) => Math.round((n + (Math.random() - 0.5) * n * 0.1) * 100) / 100;

function metricsFor(flag) {
  const off = { error_rate: jitter(1.1), p95_ms: jitter(420) };
  const on = bad.has(flag) ? { error_rate: jitter(6.8), p95_ms: jitter(910) } : { error_rate: jitter(1.2), p95_ms: jitter(430) };
  return { on, off };
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const flag = url.searchParams.get("flag") ?? "";
  if (url.pathname === "/metrics") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(metricsFor(flag)));
  } else if (url.pathname === "/value") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end(String(metricsFor(flag).on.error_rate));
  } else {
    res.writeHead(404).end("try /metrics?flag=new_checkout");
  }
}).listen(port, () => console.log(`fake metrics on http://localhost:${port}/metrics?flag=new_checkout (unhealthy: ${[...bad].join(", ")})`));
