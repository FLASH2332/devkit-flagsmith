// Fake metrics for the demo: GET /<flag> -> {"error_rate": n}. Used by `devkit suggest` / `devkit watch`.
//   node scripts/metrics-server.mjs          (port 4999)
import { createServer } from "node:http";

// Per-flag error rate around a base value; new_checkout is unhealthy, the rest are fine.
const BASE = { new_checkout: 8, beta_dashboard: 0.4, dark_mode: 0.6 };

createServer((req, res) => {
  const flag = (req.url ?? "/").slice(1).split("?")[0];
  const base = BASE[flag];
  if (base === undefined) {
    res.writeHead(404).end(JSON.stringify({ error: `no metric for ${flag}` }));
    return;
  }
  const errorRate = Math.round((base + (Math.random() - 0.5) * 0.4) * 100) / 100;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ error_rate: errorRate }));
}).listen(Number(process.env.PORT ?? 4999), () => console.log(`demo metrics on http://localhost:${process.env.PORT ?? 4999}`));
