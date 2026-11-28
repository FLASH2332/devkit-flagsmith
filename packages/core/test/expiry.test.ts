import { describe, expect, it } from "vitest";
import { checkExpiry, mergeAnnotations, parseAnnotations, scanText } from "../src/index.js";
import { NOW, SNAPSHOT } from "./fixtures.js";

const src = [
  "// @flag-owner new_checkout @alice",
  "// @expires new_checkout 2026-11-20",
  "const a = isFeatureEnabled('new_checkout');",
  "",
  "// @flag-owner @bob @expires 2026-11-30",
  "if (isFeatureEnabled('dark_mode')) {}",
  "# @expires parent 2027-06-01",
].join("\n");
const refs = scanText(src, "src/x.ts");
const annotations = parseAnnotations(src, "src/x.ts", refs);

describe("parseAnnotations", () => {
  it("reads keyed and keyless annotations", () => {
    const meta = mergeAnnotations(annotations);
    expect(meta.get("new_checkout")).toMatchObject({ owners: ["@alice"], expires: "2026-11-20" });
    expect(meta.get("dark_mode")).toMatchObject({ owners: ["@bob"], expires: "2026-11-30" });
    expect(meta.get("parent")).toMatchObject({ expires: "2027-06-01" });
  });
});

describe("checkExpiry", () => {
  const findings = checkExpiry(SNAPSHOT, refs, annotations, { warnDays: 7, requireOwner: false, now: NOW });
  it("errors on expired flags", () => {
    const f = findings.find((x) => x.flag === "new_checkout")!;
    expect(f.severity).toBe("error");
    expect(f.message).toContain("expired on 2026-11-20 (owner @alice)");
    expect(f.refs).toHaveLength(1);
  });
  it("warns on flags expiring soon", () => {
    expect(findings.find((x) => x.flag === "dark_mode")).toMatchObject({ severity: "warning" });
    expect(findings.find((x) => x.flag === "dark_mode")!.message).toContain("in 3 days");
  });
  it("ignores far-away expiry", () => expect(findings.find((x) => x.flag === "parent")).toBeUndefined());
});
