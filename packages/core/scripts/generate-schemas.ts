/**
 * Writes JSON Schemas for the DevKit config files from the zod schemas, so editors can validate
 * and autocomplete them. Output: packages/vscode/schemas/ (shipped with the extension).
 *   pnpm --filter @flagsmith-devkit/core schemas
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { zodToJsonSchema } from "zod-to-json-schema";
import { DepsFileSchema, DevkitConfigSchema, ExperimentsFileSchema } from "../src/config/schema.js";

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../../vscode/schemas");
mkdirSync(out, { recursive: true });

const targets = [
  ["flagsmith-devkit.schema.json", DevkitConfigSchema, ".flagsmith-devkit.json"],
  ["flags.deps.schema.json", DepsFileSchema, "flags.deps.yaml"],
  ["flags.experiments.schema.json", ExperimentsFileSchema, "flags.experiments.yaml"],
] as const;

for (const [file, schema, title] of targets) {
  const json = zodToJsonSchema(schema, { target: "jsonSchema7", $refStrategy: "none" }) as Record<string, unknown>;
  json.title = title;
  writeFileSync(resolve(out, file), JSON.stringify(json, null, 2) + "\n");
  console.log(`wrote ${file}`);
}
