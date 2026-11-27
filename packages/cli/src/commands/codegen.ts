import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Command } from "commander";
import { buildCodegenInput, generatePython, generateTypeScript } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, pc } from "../output/format.js";

/** Feature 1a/1b: write typed flag constants. `--check` fails if the files are out of date (CI). */
export function registerCodegen(program: Command, ctx: () => Context) {
  program
    .command("codegen")
    .description("Generate typed flag constants (TypeScript / Python) from Flagsmith")
    .option("--check", "exit 1 if generated files are out of date instead of writing them")
    .action(async (opts: { check?: boolean }) => {
      const c = ctx();
      const { codegen, stale } = c.ws.config;
      if (!codegen.typescript && !codegen.python) {
        fail("No codegen targets. Set codegen.typescript or codegen.python in .flagsmith-devkit.json.");
      }
      const { snapshot, refs } = await c.load();
      const input = buildCodegenInput(snapshot, refs, {
        constName: codegen.constName,
        maxAgeDays: stale.maxAgeDays,
        deps: c.ws.deps,
        experiments: c.ws.experiments,
      });
      const targets: [string, string][] = [];
      if (codegen.typescript) targets.push([codegen.typescript, generateTypeScript(input)]);
      if (codegen.python) targets.push([codegen.python, generatePython(input)]);

      let outdated = 0;
      for (const [rel, content] of targets) {
        const path = join(c.ws.root, rel);
        const current = existsSync(path) ? readFileSync(path, "utf8") : null;
        if (opts.check) {
          if (current !== content) {
            outdated++;
            console.log(`${pc.red("✖")} ${rel} is out of date. Run ${pc.bold("devkit codegen")}.`);
          } else {
            console.log(`${pc.green("✔")} ${rel} is up to date`);
          }
          continue;
        }
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content);
        console.log(`${pc.green("✔")} wrote ${rel} ${pc.gray(`(${input.flags.length} flags, ${input.deprecated.size} deprecated)`)}`);
      }
      if (outdated) process.exitCode = 1;
    });
}
