// One-command setup of the DevKit repo: install, build, start local Flagsmith, seed demo data.
// Usage: node scripts/setup.mjs   (needs Node 20+, Docker Desktop running; never deletes data)
import { execSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const steps = [
  ["Install dependencies", "corepack pnpm install"],
  ["Build packages", 'corepack pnpm -r --filter "./packages/**" run build'],
  ["Start local Flagsmith", "docker compose -f infra/flagsmith/docker-compose.yml up -d"],
  ["Seed demo data", "corepack pnpm run seed"],
];

for (const [i, [name, command]] of steps.entries()) {
  console.log(`\n[${i + 1}/${steps.length}] ${name}`);
  try {
    execSync(command, { cwd: root, stdio: "inherit" });
  } catch {
    console.error(`\nSetup stopped at "${name}". Fix the error above and run this again.`);
    process.exit(1);
  }
}
console.log("\nDone. Try:  cd examples/demo-app  then  node ../../packages/cli/dist/index.js check");
