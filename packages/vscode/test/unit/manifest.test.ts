import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const source = (dir: string): string =>
  readdirSync(dir, { withFileTypes: true })
    .map((e) => (e.isDirectory() ? source(join(dir, e.name)) : readFileSync(join(dir, e.name), "utf8")))
    .join("\n");

const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const contributed: string[] = manifest.contributes.commands.map((c: { command: string }) => c.command.replace("flagsmithDevkit.", ""));
const code = source(join(root, "src"));

describe("manifest", () => {
  it("every contributed command is registered", () => {
    const missing = contributed.filter((id) => !new RegExp(`(reg\\("${id}"|^\\s*${id}: ")`, "m").test(code));
    expect(missing).toEqual([]);
  });

  it("every sidebar action is a contributed command", () => {
    const tree = readFileSync(join(root, "src/ui/actions-tree.ts"), "utf8");
    const used = [...tree.matchAll(/command: "([A-Za-z]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter((id) => !contributed.includes(id))).toEqual([]);
  });

  it("the sidebar icon ships with the extension", () => {
    expect(readFileSync(join(root, manifest.contributes.viewsContainers.activitybar[0].icon), "utf8")).toContain("<svg");
  });
});
