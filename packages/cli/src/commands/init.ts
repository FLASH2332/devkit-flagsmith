import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { createInterface, type Interface } from "node:readline/promises";
import { Writable } from "node:stream";
import type { Command } from "commander";
import {
  addEnvValues,
  addGitignoreEntries,
  addPackageScript,
  applyReset,
  buildProjectConfig,
  CONFIG_FILE,
  createFlag,
  detectCodegen,
  detectPackageManager,
  fetchSnapshot,
  findUp,
  findTypos,
  FlagsmithClient,
  INIT_DESCRIPTION,
  gitRoot,
  IGNORE_ENTRIES,
  listEnvironments,
  loadDotEnv,
  loadWorkspace,
  missingFlagKeys,
  planReset,
  runCodegen,
  runScriptCommand,
  setConfigCodegen,
  scanWorkspace,
  setConfigProjectId,
  WORKFLOW_FILE,
  WORKFLOW_SECRETS,
  writeProjectConfig,
  writeWorkflow,
} from "@flagsmith-devkit/core";
import type { GlobalOptions } from "../context.js";
import { fail, pc } from "../output/format.js";

const DEFAULT_URL = "http://localhost:8000/api/v1";
const isLocal = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);

/** Questions on a terminal; `secret` input is not echoed. */
function prompts() {
  let muted = false;
  const out = new Writable({
    write(chunk, _enc, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const rl: Interface = createInterface({ input: process.stdin, output: out, terminal: true });
  return {
    async ask(question: string, fallback = ""): Promise<string> {
      return (await rl.question(`${question}${fallback ? ` ${pc.gray(`[${fallback}]`)}` : ""} `)).trim() || fallback;
    },
    async secret(question: string): Promise<string> {
      process.stdout.write(`${question} `);
      muted = true;
      const answer = await rl.question("");
      muted = false;
      process.stdout.write("\n");
      return answer.trim();
    },
    async confirm(question: string): Promise<boolean> {
      return /^y(es)?$/i.test((await rl.question(`${question} ${pc.gray("[y/N]")} `)).trim());
    },
    close: () => rl.close(),
  };
}

async function runInit(root: string): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) fail("devkit init asks questions: run it in an interactive terminal.");
  const q = prompts();
  try {
    const configPath = join(root, CONFIG_FILE);
    const existing = existsSync(configPath)
      ? (JSON.parse(readFileSync(configPath, "utf8")) as { apiUrl?: string; projectId?: number; codegen?: { typescript?: string; python?: string } })
      : undefined;
    loadDotEnv(root);
    console.log(pc.bold(`Setting up Flagsmith DevKit in ${root}`));

    const url = (process.env.FLAGSMITH_API_URL || (await q.ask("Flagsmith API URL?", existing?.apiUrl ?? DEFAULT_URL))).replace(/\/+$/, "");
    if (!isLocal(url) && !(await q.confirm(pc.yellow(`${url} is not a local Flagsmith. Continue?`)))) return;
    const envKey = process.env.FLAGSMITH_ADMIN_KEY;
    const key = envKey || (await q.secret("Flagsmith organisation API key (input hidden; saved to .env):"));
    if (!key) fail("An API key is required (Flagsmith: Organisation settings > API keys).");
    console.log(pc.gray(`Using ${url}${envKey ? " with the key already in your environment or .env" : ""}`));

    const client = new FlagsmithClient({ apiUrl: url, adminKey: key });
    const projects = await client.list<{ id: number; name: string }>("/projects/");
    if (!projects.length) fail("This key sees no projects. Create one in the Flagsmith dashboard first.");

    let projectId = existing?.projectId;
    if (!projectId || !projects.some((p) => p.id === projectId)) {
      if (existing) console.log(pc.yellow(`Project ${projectId} from the config was not found.`));
      for (const p of projects) console.log(`  ${p.id}  ${p.name}`);
      const only = projects.length === 1 ? String(projects[0]!.id) : "";
      const picked = Number(await q.ask("Project ID?", only));
      if (!projects.some((p) => p.id === picked)) fail("That is not one of the listed projects.");
      projectId = picked;
    }
    const environments = (await listEnvironments(client, projectId)).map((e) => e.name);
    if (!environments.length) fail("The project has no environments. Create them in the dashboard first.");

    // The .env that already supplies the key (here or in a parent folder) is left alone.
    const needsEnv = !envKey || !findUp(".env", root);
    const manager = detectPackageManager(root);
    // Only offered when the config names no output yet.
    const codegen = existing?.codegen?.typescript || existing?.codegen?.python ? undefined : detectCodegen(root);
    const codegenFile = codegen?.typescript ?? codegen?.python;
    console.log(`\nEnvironments: ${environments.join(", ")}\nThis will:`);
    if (!existing) console.log(`  - create ${CONFIG_FILE}`);
    else if (existing.projectId !== projectId) console.log(`  - set projectId to ${projectId} in ${CONFIG_FILE}`);
    if (needsEnv) console.log("  - save the URL and key to .env");
    console.log(`  - add to .gitignore (if missing): ${IGNORE_ENTRIES.join(", ")}`);
    if (codegenFile) console.log(`  - generate flag constants in ${codegenFile}`);
    if (!(await q.confirm("Continue?"))) return console.log("Nothing changed.");

    // Ignore .env before writing a key into it.
    const ignored = addGitignoreEntries(root);
    if (ignored.length) console.log(`${pc.green("✔")} .gitignore: added ${ignored.join(", ")}`);
    if (needsEnv) {
      const added = addEnvValues(root, { FLAGSMITH_API_URL: url, FLAGSMITH_ADMIN_KEY: key });
      if (added.length) console.log(`${pc.green("✔")} .env: added ${added.join(", ")}`);
    }
    if (writeProjectConfig(root, buildProjectConfig({ apiUrl: url, projectId, environments, codegen }))) {
      console.log(`${pc.green("✔")} created ${CONFIG_FILE}`);
    } else if (existing && existing.projectId !== projectId) {
      setConfigProjectId(root, projectId);
      console.log(`${pc.green("✔")} projectId set to ${projectId}`);
    }

    if (existing && codegen) {
      setConfigCodegen(root, codegen);
      console.log(`${pc.green("✔")} codegen output set to ${codegenFile}`);
    }

    const cli = resolve(process.argv[1] ?? "");
    if (
      existsSync(join(root, "package.json")) &&
      (await q.confirm(`Add a "devkit" script to package.json? It contains a path on this machine (${cli})`)) &&
      addPackageScript(root, "devkit", `node "${cli.replace(/\\/g, "/")}"`)
    ) {
      console.log(`${pc.green("✔")} added. Run it with: ${runScriptCommand(manager, "devkit", "check")}`);
    }

    process.env.FLAGSMITH_ADMIN_KEY = key;
    process.env.FLAGSMITH_API_URL = url;
    const ws = loadWorkspace(root);
    const snapshot = await fetchSnapshot(client, projectId);
    const names = snapshot.flags.map((f) => f.name);
    const unknown = missingFlagKeys(await scanWorkspace(ws.root, ws.config, names), names);
    // Likely typos are never created: the code should be fixed instead.
    const typos = new Map(findTypos(snapshot.flags, unknown.map((m) => m.key)).map((t) => [t.key, t.suggestions[0]!]));
    for (const m of unknown.filter((m) => typos.has(m.key))) {
      console.log(pc.yellow(`Possible typo, not created: "${m.key}" (${m.file}:${m.line}). Did you mean "${typos.get(m.key)}"?`));
    }
    const missing = unknown.filter((m) => !typos.has(m.key));
    if (!unknown.length) console.log(`${pc.green("✔")} every flag the code uses exists in Flagsmith.`);
    else if (missing.length) {
      console.log(`\nUsed in code but missing from Flagsmith (check for false positives):`);
      for (const m of missing) console.log(`  ${m.key}  ${pc.gray(`${m.file}:${m.line}${m.count > 1 ? ` (+${m.count - 1} more)` : ""}`)}`);
      if (await q.confirm(`Create these ${missing.length} flag(s) in project ${projectId}, off everywhere?`)) {
        for (const m of missing) {
          try {
            await createFlag(client, projectId, m.key, INIT_DESCRIPTION);
            console.log(`${pc.green("✔")} ${m.key}`);
          } catch (err) {
            console.log(`${pc.red("✗")} ${m.key}: ${(err as Error).message}`);
          }
        }
      }
    }
    if (codegenFile) {
      // After any new flags, so they are included.
      const latest = await fetchSnapshot(client, projectId);
      const keys = latest.flags.map((f) => f.name);
      runCodegen(ws, latest, await scanWorkspace(ws.root, ws.config, keys));
      console.log(`${pc.green("✔")} generated ${codegenFile}`);
    }
    console.log(`\n${pc.green("Done.")} Next: devkit check`);
  } finally {
    q.close();
  }
}

export function registerInit(program: Command) {
  const root = () => resolve(program.opts<GlobalOptions>().cwd ?? process.cwd());

  program
    .command("init")
    .description("Set up DevKit in this project: config, .gitignore, .env and missing flags (asks first)")
    .action(async () => {
      try {
        await runInit(root());
      } catch (err) {
        fail((err as Error).message);
      }
    });

  program
    .command("reset")
    .description("Remove DevKit from this project: config, generated files and added lines (asks first)")
    .action(async () => {
      if (!process.stdin.isTTY || !process.stdout.isTTY) fail("devkit reset asks before deleting: run it in an interactive terminal.");
      try {
        const dir = root();
        const steps = planReset(dir);
        console.log(pc.bold(`In ${dir} this will:`));
        for (const s of steps) console.log(`  ${s.action === "delete" ? pc.red("delete") : pc.yellow("edit  ")} ${s.file}  ${pc.gray(s.detail)}`);
        console.log(pc.gray("Flags in Flagsmith are not touched."));
        const q = prompts();
        const ok = await q.confirm("Continue?");
        q.close();
        if (!ok) return console.log("Nothing changed.");
        applyReset(dir, steps);
        console.log(pc.green("✔ DevKit removed from this project."));
      } catch (err) {
        fail((err as Error).message);
      }
    });

  program
    .command("workflow")
    .description(`Write ${WORKFLOW_FILE} so DevKit runs on GitHub (never overwrites)`)
    .option("--ref <ref>", "branch or tag of the DevKit action", "main")
    .action((opts: { ref: string }) => {
      const dir = root();
      const configPath = findUp(CONFIG_FILE, dir);
      if (!configPath) fail(`No ${CONFIG_FILE} found. Run devkit init first.`);
      let repo = dirname(configPath);
      try {
        repo = gitRoot(dir);
      } catch {
        /* not a git repository */
      }
      const workingDirectory = relative(resolve(repo), dirname(configPath)).replace(/\\/g, "/") || ".";
      if (!writeWorkflow(repo, { ref: opts.ref, workingDirectory })) return console.log(`${WORKFLOW_FILE} already exists; left unchanged.`);
      console.log(`${pc.green("✔")} wrote ${join(repo, WORKFLOW_FILE)}`);
      console.log(`Add these repository secrets on GitHub (Settings > Secrets and variables > Actions): ${WORKFLOW_SECRETS.join(", ")}.`);
      console.log("GitHub runners must be able to reach that Flagsmith; a localhost URL won't work.");
    });
}
