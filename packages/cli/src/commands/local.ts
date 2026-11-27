import type { Command } from "commander";
import {
  ensureGitignored,
  LOCAL_FILE,
  parseOverrideValue,
  readLocalOverrides,
  setLocalOverride,
  unsetLocalOverride,
} from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { pc, printJson } from "../output/format.js";

function printOverrides(overrides: Record<string, unknown>) {
  const entries = Object.entries(overrides);
  if (!entries.length) {
    console.log(pc.gray("No local overrides."));
    return;
  }
  for (const [k, v] of entries) console.log(`  ${pc.bold(k)} = ${pc.cyan(JSON.stringify(v))}`);
}

/** Feature N2: force flag values locally via the gitignored .flagsmith-local.json. */
export function registerLocal(program: Command, ctx: () => Context) {
  const local = program.command("local").description(`Manage local flag overrides (${LOCAL_FILE}, gitignored)`);

  local
    .command("set <key> <value>")
    .description("Force a flag locally: true | false | number | string")
    .action((key: string, value: string) => {
      const c = ctx();
      if (ensureGitignored(c.ws.root)) console.log(pc.gray(`added ${LOCAL_FILE} to .gitignore`));
      const next = setLocalOverride(c.ws.root, key, parseOverrideValue(value));
      console.log(`${pc.green("✔")} ${key} overridden locally`);
      printOverrides(next);
    });

  local
    .command("unset [key]")
    .description("Remove one override, or all when no key is given")
    .action((key: string | undefined) => {
      const c = ctx();
      const next = unsetLocalOverride(c.ws.root, key);
      console.log(`${pc.green("✔")} ${key ? `${key} override removed` : "all overrides removed"}`);
      printOverrides(next);
    });

  local
    .command("list", { isDefault: true })
    .description("Show current overrides")
    .action(() => {
      const c = ctx();
      const overrides = readLocalOverrides(c.ws.root);
      if (c.opts.json) return printJson(overrides);
      printOverrides(overrides);
    });
}
