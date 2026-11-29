import { Command } from "commander";
import { ConfigError, FlagsmithApiError } from "@flagsmith-devkit/core";
import { registerCheck } from "./commands/check.js";
import { registerCodegen } from "./commands/codegen.js";
import { registerCollisions } from "./commands/collisions.js";
import { registerDiff } from "./commands/diff.js";
import { registerExperiments } from "./commands/experiments.js";
import { registerFlags } from "./commands/flags.js";
import { registerInit } from "./commands/init.js";
import { registerHealth } from "./commands/health.js";
import { registerLocal } from "./commands/local.js";
import { registerMcp } from "./commands/mcp.js";
import { registerPlan } from "./commands/plan.js";
import { registerProposeFeature } from "./commands/propose-feature.js";
import { registerRefs } from "./commands/refs.js";
import { registerReview } from "./commands/review.js";
import { registerStale } from "./commands/stale.js";
import { registerTestgen } from "./commands/testgen.js";
import { registerWatch } from "./commands/watch.js";
import { Context, type GlobalOptions } from "./context.js";
import { pc } from "./output/format.js";

const program = new Command()
  .name("devkit")
  .description("Flagsmith DevKit: flag lifecycle tooling for self-hosted Flagsmith")
  .version("0.1.0")
  .option("-C, --cwd <dir>", "project directory (default: current)")
  .option("-r, --refresh", "ignore the flag cache")
  .option("--json", "machine-readable output");

let context: Context | undefined;
const ctx = () => (context ??= new Context(program.opts<GlobalOptions>()));

registerCodegen(program, ctx);
registerRefs(program, ctx);
registerStale(program, ctx);
registerDiff(program, ctx);
registerHealth(program, ctx);
registerLocal(program, ctx);
registerFlags(program, ctx);
registerCheck(program, ctx);
registerCollisions(program, ctx);
registerExperiments(program, ctx);
registerTestgen(program, ctx);
registerWatch(program, ctx);
registerPlan(program, ctx);
registerReview(program, ctx);
registerProposeFeature(program, ctx);
registerMcp(program);
registerInit(program);

program.parseAsync().catch((err: unknown) => {
  const known = err instanceof ConfigError || err instanceof FlagsmithApiError;
  console.error(pc.red(`error: ${err instanceof Error ? err.message : String(err)}`));
  if (!known && err instanceof Error && err.stack) console.error(pc.gray(err.stack));
  process.exit(1);
});
