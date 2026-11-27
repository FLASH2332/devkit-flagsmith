/**
 * Seeds the local Flagsmith instance with an org, project, 3 environments and demo flags,
 * then writes FLAGSMITH_ADMIN_KEY to the repo-root .env and the project id into the demo app config.
 *
 *   pnpm flagsmith:up && pnpm seed
 *
 * Safe to re-run: existing objects are reused.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ADMIN, ENVIRONMENTS, FLAGS, ORGANISATION, PROJECT } from "./seed-data.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const API = process.env.FLAGSMITH_API_URL ?? "http://localhost:8000/api/v1";
const COMPOSE_FILE = resolve(ROOT, "infra/flagsmith/docker-compose.yml");

let authHeader = "";

async function http<T = any>(method: string, path: string, body?: unknown, retries = 2): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(authHeader ? { Authorization: authHeader } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    // gunicorn drops idle keep-alive sockets; retry on a fresh connection.
    if (retries > 0) return http<T>(method, path, body, retries - 1);
    throw err;
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

const list = <T>(data: T[] | { results: T[] }): T[] => (Array.isArray(data) ? data : data.results);

async function waitForApi(): Promise<void> {
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch(`${API.replace(/\/api\/v1$/, "")}/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Flagsmith not reachable at ${API}. Run: pnpm flagsmith:up`);
}

async function login(): Promise<void> {
  try {
    await http("POST", "/auth/users/", {
      email: ADMIN.email,
      password: ADMIN.password,
      re_password: ADMIN.password,
      first_name: ADMIN.firstName,
      last_name: ADMIN.lastName,
    });
    console.log("  created admin user");
  } catch {
    /* user already exists */
  }
  const { key } = await http<{ key: string }>("POST", "/auth/login/", { email: ADMIN.email, password: ADMIN.password });
  authHeader = `Token ${key}`;
}

async function main() {
  console.log(`Seeding Flagsmith at ${API}`);
  await waitForApi();
  await login();

  const orgs = list(await http<any>("GET", "/organisations/"));
  const org = orgs.find((o: any) => o.name === ORGANISATION) ?? (await http("POST", "/organisations/", { name: ORGANISATION }));
  console.log(`  organisation #${org.id}`);

  const projects = list(await http<any>("GET", `/projects/?organisation=${org.id}`));
  const project =
    projects.find((p: any) => p.name === PROJECT) ?? (await http("POST", "/projects/", { name: PROJECT, organisation: org.id }));
  console.log(`  project #${project.id}`);

  const existingEnvs = list(await http<any>("GET", `/environments/?project=${project.id}`));
  const envs: Record<string, { api_key: string }> = {};
  for (const name of ENVIRONMENTS) {
    envs[name] = existingEnvs.find((e: any) => e.name === name) ?? (await http("POST", "/environments/", { name, project: project.id }));
  }
  console.log(`  environments: ${ENVIRONMENTS.join(", ")}`);

  const existingFeatures = list(await http<any>("GET", `/projects/${project.id}/features/?page_size=999`));
  for (const flag of FLAGS) {
    let feature = existingFeatures.find((f: any) => f.name === flag.name);
    if (!feature) {
      feature = await http("POST", `/projects/${project.id}/features/`, {
        name: flag.name,
        description: flag.description,
        default_enabled: false,
        initial_value: flag.value ?? null,
      });
    }
    for (const envName of ENVIRONMENTS) {
      const envKey = envs[envName]!.api_key;
      const states = list(await http<any>("GET", `/environments/${envKey}/featurestates/?feature=${feature.id}`));
      const state = states.find((s: any) => s.feature === feature.id && !s.identity && !s.feature_segment);
      if (state) {
        await http("PATCH", `/environments/${envKey}/featurestates/${state.id}/`, { enabled: flag.enabledIn.includes(envName) });
      }
    }
  }
  console.log(`  flags: ${FLAGS.map((f) => f.name).join(", ")}`);

  backdateFeatures(project.id);
  await ensureAdminKey(org.id);
  writeDemoConfig(project.id);
  console.log("Done. Dashboard: http://localhost:8000  (login details: infra/flagsmith/seed/seed-data.ts)");
}

/** created_date is read-only in the API, so set it through the Django shell (best effort). */
function backdateFeatures(projectId: number) {
  const updates = FLAGS.map((f) => `("${f.name}", ${f.ageDays})`).join(",");
  const py = [
    "from datetime import timedelta",
    "from django.utils import timezone",
    "from features.models import Feature",
    `for name, days in [${updates}]:`,
    `    Feature.objects.filter(project_id=${projectId}, name=name).update(created_date=timezone.now() - timedelta(days=days))`,
  ].join("\n");
  try {
    execFileSync("docker", ["compose", "-f", COMPOSE_FILE, "exec", "-T", "flagsmith", "python", "manage.py", "shell", "-c", py], {
      stdio: "pipe",
    });
    console.log("  backdated flag ages");
  } catch (err) {
    console.warn(`  could not backdate flag ages (ages will show as 0d): ${(err as Error).message.split("\n")[0]}`);
  }
}

async function ensureAdminKey(orgId: number) {
  const envPath = resolve(ROOT, ".env");
  const current = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  if (/^FLAGSMITH_ADMIN_KEY=\S+/m.test(current)) {
    console.log("  .env already has FLAGSMITH_ADMIN_KEY");
    return;
  }
  const created = await http<{ key: string }>("POST", `/organisations/${orgId}/master-api-keys/`, {
    name: "devkit-local",
    is_admin: true,
  });
  const lines = current
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("FLAGSMITH_ADMIN_KEY=") && !l.startsWith("FLAGSMITH_API_URL="));
  lines.push(`FLAGSMITH_API_URL=${API}`, `FLAGSMITH_ADMIN_KEY=${created.key}`);
  writeFileSync(envPath, lines.join("\n") + "\n");
  console.log("  wrote FLAGSMITH_ADMIN_KEY to .env");
}

function writeDemoConfig(projectId: number) {
  const cfgPath = resolve(ROOT, "examples/demo-app/.flagsmith-devkit.json");
  if (!existsSync(cfgPath)) return;
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  if (cfg.projectId !== projectId) {
    cfg.projectId = projectId;
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n");
    console.log(`  set projectId=${projectId} in demo-app config`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
