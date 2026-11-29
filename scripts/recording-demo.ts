/**
 * Builds a fresh project for recording the demo, from "not set up" to every feature:
 *   - a small shop app in its own git repository, outside this repo, with no DevKit config or
 *     generated files, but with the code and rule files each feature needs;
 *   - 18 matching flags (4 more are only in the code, for setup to create: loyalty_points,
 *     wishlist, gift_cards, saved_carts) in local Flagsmith (states, ages, rollout, segment, demo users). The free
 *     plan allows one project, so the existing one is used and --reset replaces ALL its flags.
 *
 *   corepack pnpm exec tsx scripts/recording-demo.ts            create
 *   corepack pnpm exec tsx scripts/recording-demo.ts --reset    replace all flags and the app folder
 *   corepack pnpm exec tsx scripts/recording-demo.ts watch      after setup: add metric rules
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ADMIN, ORGANISATION } from "../infra/flagsmith/seed/seed-data.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEMO = resolve(process.env.DEMO_DIR ?? join(ROOT, "..", "trials", "demo-shop"));
const MARKER = ".demo-shop";
const API = "http://localhost:8000/api/v1";
const COMPOSE = resolve(ROOT, "infra/flagsmith/docker-compose.yml");
const ENVS = ["development", "staging", "production"];
const [DEV, STG, PROD] = ENVS as [string, string, string];

/** [name, description, environments it is on in, age in days, value] */
const FLAGS: [string, string, string[], number, string?][] = [
  ["new_checkout", "Redesigned checkout flow", [DEV, STG], 142],
  ["dark_mode", "Dark theme", [DEV, STG, PROD], 210],
  ["old_pricing", "Legacy pricing table", [], 287],
  ["spring_sale_banner", "Seasonal banner, no longer used", [DEV], 120],
  ["checkout_button", "Experiment: button colour", [STG], 20, "green"],
  ["checkout_pricing", "Experiment: pricing layout", [STG], 15],
  ["search_v2", "New search backend", [DEV], 30],
  ["express_shipping", "Experiment: express shipping offer", [DEV, STG], 12],
  ["recommendations_carousel", "Experiment: recommendations", [STG], 10],
  ["search_ranking", "Experiment: ranking model", [DEV, STG], 9],
  ["beta_dashboard", "Beta dashboard shell", [DEV, STG], 40],
  ["beta_dashboard_charts", "Charts inside the beta dashboard", [DEV, PROD], 35],
  ["payments_retry", "Retry failed charges", [DEV], 5],
  ["order_tracking", "Live order tracking", [DEV, STG, PROD], 130],
  ["one_click_reorder", "Reorder in one click", [], 150],
  ["address_autocomplete", "Suggest addresses while typing", [STG, PROD], 25],
  ["chat_support", "Support chat provider", [PROD], 60, "inbox"],
  ["debug_toolbar", "Developer toolbar, never wired up", [DEV], 45],
];

const FILES: Record<string, string> = {
  "package.json": `{
  "name": "demo-shop",
  "version": "1.0.0",
  "private": true
}
`,
  "tsconfig.json": `{
  "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "bundler", "jsx": "preserve", "strict": true },
  "include": ["src"]
}
`,
  "README.md": "# Demo Shop\n\nA small shop app that uses Flagsmith.\n",
  "src/flags.ts": `/** Stand-in for the Flagsmith SDK. */
export const isFeatureEnabled = (key: string): boolean => key.length < 0;
export const getValue = (key: string): string => key;
`,
  "src/features.ts": `/** Member names differ from the flag keys on purpose. */
export enum Feature {
  RANKING_MODEL = "search_ranking",
  CAROUSEL = "recommendations_carousel",
}
`,
  "src/App.tsx": `import { isFeatureEnabled } from "./flags";

export function App() {
  // @flag-owner @dana @expires 2026-12-02
  const theme = isFeatureEnabled("dark_mode") ? "dark" : "light";
  const showBeta = isFeatureEnabled("beta_dashboard");
  const showCharts = isFeatureEnabled("beta_dashboard_charts");
  const showPoints = isFeatureEnabled("loyalty_points"); // not created in Flagsmith yet

  return (
    <div data-theme={theme}>
      {showBeta && <section>Beta dashboard {showCharts && <canvas />}</section>}
      {showPoints && <aside>Your points</aside>}
    </div>
  );
}
`,
  "src/pages/checkout.tsx": `import { getValue, isFeatureEnabled } from "../flags";

export function CheckoutPage() {
  // @flag-owner @alice @expires 2026-11-20
  const newCheckout = isFeatureEnabled("new_checkout");
  const buttonColour = isFeatureEnabled("checkout_button") ? getValue("checkout_button") : "blue";
  const showPricingGrid = isFeatureEnabled("checkout_pricing");
  const expressPay = isFeatureEnabled("new_chekout"); // typo

  return (
    <main>
      <h1>{newCheckout ? "Checkout" : "Your basket"}</h1>
      {showPricingGrid ? <section className="grid" /> : <section className="list" />}
      <button style={{ background: buttonColour }}>{expressPay ? "Express pay" : "Pay now"}</button>
    </main>
  );
}
`,
  "src/pages/cart.tsx": `import { Feature } from "../features";
import { isFeatureEnabled } from "../flags";

export function CartPage() {
  const express = isFeatureEnabled("express_shipping");
  const carousel = isFeatureEnabled(Feature.CAROUSEL);
  const ranked = isFeatureEnabled(Feature.RANKING_MODEL);
  const saved = isFeatureEnabled("saved_carts"); // not created in Flagsmith yet

  return (
    <main>
      {express && <p>Express shipping available</p>}
      {saved && <button>Save this cart</button>}
      {carousel && <ul data-ranked={ranked} />}
    </main>
  );
}
`,
  "src/pages/account.tsx": `import { getValue, isFeatureEnabled } from "../flags";

export function AccountPage() {
  const tracking = isFeatureEnabled("order_tracking");
  const reorder = isFeatureEnabled("one_click_reorder");
  const wishlist = isFeatureEnabled("wishlist"); // not created in Flagsmith yet
  const autocomplete = isFeatureEnabled("address_autocomplete");
  const giftCards = isFeatureEnabled("gift_cards"); // not created in Flagsmith yet
  const chat = isFeatureEnabled("chat_support") ? getValue("chat_support") : "none";

  return (
    <main data-chat={chat}>
      {tracking && <section>Where is my order?</section>}
      {reorder && <button>Order again</button>}
      {wishlist && <section>Saved items</section>}
      <input autoComplete={autocomplete ? "on" : "off"} />
      {giftCards && <button>Use a gift card</button>}
    </main>
  );
}
`,
  "src/search.ts": `import { isFeatureEnabled } from "./flags";

export function search(query: string): string {
  if (isFeatureEnabled("search_v2")) return "v2:" + query;
  return isFeatureEnabled("serach_v2") ? "preview:" + query : query; // typo
}
`,
  "src/payments/charge.ts": `export interface ChargeRequest {
  userId: string;
  amountCents: number;
}

export async function charge(request: ChargeRequest) {
  if (request.amountCents <= 0) throw new Error("amount must be positive");
  return { ok: true, reference: "ch_" + request.userId };
}
`,
  "jobs/retry.py": `from flags import is_feature_enabled


def retry_failed_charges(charges):
    if not is_feature_enabled("payments_retry"):
        return []
    return [c for c in charges if c.failed]
`,
  "flags.deps.yaml": `# A child flag may only be on where the flags it requires are on.
rules:
  - child: beta_dashboard_charts
    requires: beta_dashboard
    note: Charts live inside the beta dashboard.
`,
  "flags.experiments.yaml": `experiments:
  # 1. Simple: one flag, nothing else touches its file.
  - name: search_relevance
    flags: [search_v2]
    owner: "@carol"
    status: running

  # 2. Collision: both change the checkout page with no layer, so results get mixed up.
  - name: checkout_button_test
    flags: [checkout_button]
    owner: "@alice"
    status: running
  - name: checkout_pricing_test
    flags: [checkout_pricing]
    owner: "@bob"
    status: running

  # 3. Layered: both change the cart page, but a user is only ever in one of them.
  - name: shipping_offer_test
    flags: [express_shipping]
    owner: "@dana"
    status: running
    layer: cart
  - name: recommendations_test
    flags: [recommendations_carousel, search_ranking]
    owner: "@erin"
    status: running
    layer: cart
`,
  "flags.experiments.results.json": JSON.stringify(
    [
      result("checkout_button_test", "checkout_button", false, [["blue", 4210, 506, 0.03], ["green", 4188, 591, 0.97, 0.174, [0.041, 0.312]]]),
      result("checkout_pricing_test", "checkout_pricing", true, [["control", 5120, 602, 0.41], ["annual_first", 3310, 401, 0.59, 0.031, [-0.072, 0.139]]]),
      result("search_relevance", "search_v2", false, [["control", 1900, 703, 0.48], ["v2", 1885, 704, 0.52, 0.006, [-0.055, 0.067]]]),
    ],
    null,
    2,
  ) + "\n",
  "metrics-server.mjs": `// Fake error rates: GET /<flag>. new_checkout is unhealthy, the others are fine.
import { createServer } from "node:http";
const BASE = { new_checkout: 8, express_shipping: 0.4, dark_mode: 0.6 };
createServer((req, res) => {
  const base = BASE[(req.url ?? "/").slice(1).split("?")[0]];
  if (base === undefined) return res.writeHead(404).end("{}");
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ error_rate: Math.round((base + (Math.random() - 0.5) * 0.4) * 100) / 100 }));
}).listen(4999, () => console.log("metrics on http://localhost:4999"));
`,
  "feature-request.md": `# Saved carts

Let signed-in shoppers keep their cart between visits. Roll it out to staff first, then 10% of users.
`,
};

/**
 * Delete what is inside the demo folder but keep the folder: Windows refuses to remove a folder
 * that a terminal or editor still has open. The marker goes last, so a failed run can be repeated.
 */
function emptyDemoFolder() {
  if (!existsSync(DEMO)) return;
  for (const name of readdirSync(DEMO).sort((a, b) => Number(a === MARKER) - Number(b === MARKER))) {
    rmSync(join(DEMO, name), { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Added after the first commit, so the risk review has an unflagged change to find. */
const RISKY_EDIT = `
export async function refund(reference: string, amountCents: number) {
  return { ok: true, reference, refunded: amountCents };
}
`;

function result(experiment: string, flag: string, srmWarning: boolean, variants: [string, number, number, number, number?, number[]?][]) {
  return {
    experiment,
    flag,
    primaryMetric: "conversion",
    updatedAt: "2026-11-29T06:00:00Z",
    srmWarning,
    variants: variants.map(([name, users, conversions, winProbability, lift = 0, ci = [0, 0]]) => ({ name, users, conversions, winProbability, lift, ci })),
  };
}

let auth = "";
async function http<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const send = () =>
    fetch(`${API}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  // The server drops idle connections: retry once.
  const res = await send().catch(send);
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : undefined) as T;
}
const list = (data: any): any[] => (Array.isArray(data) ? data : data.results);
const condition = (operator: string, property: string | null, value: string) => [
  { type: "ALL", rules: [{ type: "ANY", rules: [], conditions: [{ operator, property, value }] }], conditions: [] },
];

async function override(featureId: number, envId: number, segmentId: number) {
  const fs = await http("POST", "/features/feature-segments/", { feature: featureId, segment: segmentId, environment: envId });
  await http("POST", "/features/featurestates/", { feature: featureId, environment: envId, feature_segment: fs.id, enabled: true });
}

async function seed(project: { id: number }): Promise<void> {
  const found = list(await http("GET", `/environments/?project=${project.id}`));
  const envs: Record<string, any> = {};
  for (const name of ENVS) {
    envs[name] = found.find((e) => e.name === name) ?? (await http("POST", "/environments/", { name, project: project.id }));
  }

  const ids: Record<string, number> = {};
  for (const [name, description, on, , value] of FLAGS) {
    const feature = await http("POST", `/projects/${project.id}/features/`, { name, description, default_enabled: false, initial_value: value ?? null });
    ids[name] = feature.id;
    for (const env of on) {
      const key = envs[env].api_key;
      const states = list(await http("GET", `/environments/${key}/featurestates/?feature=${feature.id}`));
      const state = states.find((s) => s.feature === feature.id && !s.identity && !s.feature_segment);
      await http("PATCH", `/environments/${key}/featurestates/${state.id}/`, { enabled: true });
    }
  }

  const segment = (name: string, rules: unknown) => http("POST", `/projects/${project.id}/segments/`, { name, project: project.id, rules });
  const rollout = await segment("new_checkout_rollout_25", condition("PERCENTAGE_SPLIT", null, "25"));
  await override(ids.new_checkout!, envs[PROD].id, rollout.id);
  const beta = await segment("beta_testers", condition("EQUAL", "beta", "true"));
  await override(ids.search_v2!, envs[STG].id, beta.id);

  const key = envs[STG].api_key;
  for (const [identifier, traits] of [["user_42", { beta: true, plan: "pro" }], ["user_7", { plan: "free" }], ["user_99", { plan: "free" }]] as const) {
    await http(
      "POST",
      "/identities/",
      { identifier, traits: Object.entries(traits).map(([trait_key, trait_value]) => ({ trait_key, trait_value })) },
      { "X-Environment-Key": key },
    );
  }
  const user7 = list(await http("GET", `/environments/${key}/identities/?q=user_7`)).find((i) => i.identifier === "user_7");
  await http("POST", `/environments/${key}/identities/${user7.id}/featurestates/`, { feature: ids.search_v2, enabled: true });

  // created_date is read-only in the API, so set the ages through the Django shell.
  const py = [
    "from datetime import timedelta",
    "from django.utils import timezone",
    "from features.models import Feature",
    `for name, days in [${FLAGS.map(([n, , , age]) => `("${n}", ${age})`).join(",")}]:`,
    `    Feature.objects.filter(project_id=${project.id}, name=name).update(created_date=timezone.now() - timedelta(days=days))`,
  ].join("\n");
  execFileSync("docker", ["compose", "-f", COMPOSE, "exec", "-T", "flagsmith", "python", "manage.py", "shell", "-c", py], { stdio: "pipe" });
}

/** Delete every segment and flag in the project. */
async function clear(projectId: number, flags: any[], segments: any[]) {
  for (const s of segments) await http("DELETE", `/projects/${projectId}/segments/${s.id}/`);
  for (const f of flags) await http("DELETE", `/projects/${projectId}/features/${f.id}/`);
  console.log(`Removed ${flags.length} flag(s) and ${segments.length} segment(s) from project ${projectId}.`);
}

function writeApp() {
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(DEMO, file)), { recursive: true });
    writeFileSync(join(DEMO, file), text);
  };
  put(MARKER, "Created by scripts/recording-demo.ts. Safe to delete.\n");
  for (const [file, text] of Object.entries(FILES)) put(file, text);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: DEMO, stdio: "pipe" });
  git("init", "-b", "main");
  git("add", "-A");
  git("commit", "-m", "initial shop app");
  put("src/payments/charge.ts", FILES["src/payments/charge.ts"]! + RISKY_EDIT);
}

/** After setup: add the metric rules `Suggest from metrics` and `Watch` need. */
function addWatchRules() {
  const path = join(DEMO, ".flagsmith-devkit.json");
  if (!existsSync(path)) throw new Error("Run Set up this project first: no .flagsmith-devkit.json yet.");
  const config = JSON.parse(readFileSync(path, "utf8"));
  const rule = (flag: string, env: string) => ({
    flag,
    env,
    url: `http://localhost:4999/${flag}`,
    metric: "error_rate",
    offAbove: 5,
    onBelow: 1,
    samples: 3,
  });
  config.watch = { intervalSeconds: 5, rules: [rule("new_checkout", STG), rule("express_shipping", PROD), rule("dark_mode", PROD)] };
  writeFileSync(path, JSON.stringify(config, null, 2) + "\n");
  console.log("Added three metric rules. Start the metrics with:  node metrics-server.mjs");
}

async function main() {
  if (process.argv.includes("watch")) return addWatchRules();
  const reset = process.argv.includes("--reset");

  const { key } = await http<{ key: string }>("POST", "/auth/login/", { email: ADMIN.email, password: ADMIN.password });
  auth = `Token ${key}`;
  const org = list(await http("GET", "/organisations/")).find((o) => o.name === ORGANISATION);
  if (!org) throw new Error("Run `corepack pnpm run seed` once first.");
  const project = list(await http("GET", `/projects/?organisation=${org.id}`))[0];
  if (!project) throw new Error("No project found. Run `corepack pnpm run seed` once first.");
  const flags = list(await http("GET", `/projects/${project.id}/features/?page_size=999`));
  const segments = list(await http("GET", `/projects/${project.id}/segments/?page_size=999`));

  // Only ever delete a folder this script made.
  if (existsSync(DEMO) && !existsSync(join(DEMO, MARKER))) throw new Error(`${DEMO} exists and was not created by this script.`);
  if ((existsSync(DEMO) || flags.length) && !reset) {
    throw new Error(`Project "${project.name}" has ${flags.length} flag(s). Use --reset to delete them all and recreate the demo.`);
  }
  emptyDemoFolder();
  await clear(project.id, flags, segments);

  await seed(project);
  writeApp();
  console.log(`\nDemo app:          ${DEMO}`);
  console.log(`Flagsmith project: ${project.id} "${project.name}" (${FLAGS.length} flags)`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
