import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addExperiment, DevkitConfigSchema, parseExperiments, previewNewExperiment, scanText, type Workspace } from "../src/index.js";

const EXISTING = `# yaml-language-server: $schema=../schema.json
# Running experiments. Keep this comment.
experiments:
  - name: checkout_button_test
    flags: [checkout_button]
    owner: "@alice"
    status: running
`;

describe("addExperiment", () => {
  it("appends without losing comments or existing entries", () => {
    const root = mkdtempSync(join(tmpdir(), "devkit-exp-"));
    writeFileSync(join(root, "flags.experiments.yaml"), EXISTING);
    addExperiment(root, { name: "checkout_copy_test", flags: ["checkout_copy", "checkout_copy"], owner: "@erin", layer: "checkout" });
    const text = readFileSync(join(root, "flags.experiments.yaml"), "utf8");
    expect(text).toContain("# Running experiments. Keep this comment.");
    expect(text).toContain("flags: [checkout_copy]");
    expect(text).toContain(EXISTING.trimEnd()); // existing entries are byte-for-byte unchanged
    const parsed = parseExperiments(text);
    expect(parsed.experiments.map((e) => e.name)).toEqual(["checkout_button_test", "checkout_copy_test"]);
    expect(parsed.experiments[1]).toMatchObject({ owner: "@erin", layer: "checkout", status: "running", flags: ["checkout_copy"] });
  });

  it("creates the file when missing and rejects duplicates and bad input", () => {
    const root = mkdtempSync(join(tmpdir(), "devkit-exp-"));
    addExperiment(root, { name: "first", flags: ["a"] });
    expect(parseExperiments(readFileSync(join(root, "flags.experiments.yaml"), "utf8")).experiments).toHaveLength(1);
    expect(() => addExperiment(root, { name: "first", flags: ["b"] })).toThrow("already exists");
    expect(() => addExperiment(root, { name: "bad name", flags: ["b"] })).toThrow("Experiment name");
    expect(() => addExperiment(root, { name: "x", flags: [] })).toThrow("at least one flag");
    expect(() => addExperiment(root, { name: "y", flags: ["no spaces"] })).toThrow("Invalid flag key");
  });
});

describe("previewNewExperiment", () => {
  it("reports collisions with running experiments before writing", async () => {
    const ws: Workspace = {
      root: ".",
      config: DevkitConfigSchema.parse({ projectId: 1 }),
      deps: { rules: [] },
      experiments: parseExperiments(EXISTING),
      adminKey: "k",
      apiUrl: "http://x/api/v1",
    };
    const refs = scanText("export function CheckoutPage() { isFeatureEnabled('checkout_button'); }", "src/CheckoutPage.tsx");
    const hits = await previewNewExperiment(ws, refs, { name: "copy", flags: ["checkout_copy"], components: ["CheckoutPage"] });
    expect(hits).toEqual([{ a: "checkout_button_test", b: "copy", files: [], components: ["CheckoutPage"], routes: [] }]);
    expect(await previewNewExperiment(ws, refs, { name: "draft", flags: ["z"], status: "draft", components: ["CheckoutPage"] })).toEqual([]);
  });
});
