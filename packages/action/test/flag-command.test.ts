import { describe, expect, it } from "vitest";
import { DEFAULT_LLM_BASE_URL, GITHUB_MODELS_BASE_URL } from "@flagsmith-devkit/core";
import { decodeData, encodeData, replaceData, repoPath, type ReviewData } from "../src/data.js";
import { canApprove, parseFlagCommand, safeSkeletonPath } from "../src/flag-command.js";
import { GITHUB_MODELS_DEFAULT_MODEL, selectLlm } from "../src/llm.js";
import { oldUnusedFlags, uniformState } from "../src/stale-cleanup.js";
import { isTrustedAuthor, matchesNamePattern } from "../src/gh.js";

describe("parseFlagCommand", () => {
  it("parses approve and reject", () => {
    expect(parseFlagCommand("/flag approve checkout_v2")).toEqual({ verb: "approve", flag: "checkout_v2" });
    expect(parseFlagCommand("/flag   reject  new.thing-1  ")).toEqual({ verb: "reject", flag: "new.thing-1" });
  });

  it("finds the command on a later line", () => {
    expect(parseFlagCommand("Looks good.\n/flag approve pay_flow\nthanks")).toEqual({ verb: "approve", flag: "pay_flow" });
  });

  it("rejects other text", () => {
    expect(parseFlagCommand("/flag approve")).toBeNull();
    expect(parseFlagCommand("/flag delete x")).toBeNull();
    expect(parseFlagCommand("please /flag approve x")).toBeNull();
    expect(parseFlagCommand("/flag approve a b")).toBeNull();
    expect(parseFlagCommand("/flag approve bad$name")).toBeNull();
  });
});

describe("canApprove", () => {
  it("allows write-access associations only", () => {
    for (const a of ["OWNER", "MEMBER", "COLLABORATOR"]) expect(canApprove(a)).toBe(true);
    for (const a of ["CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", "NONE", ""]) expect(canApprove(a)).toBe(false);
  });
});

describe("devkit-data", () => {
  const data: ReviewData = {
    dir: "examples/demo-app",
    findings: [{ file: "src/payments/charge.ts", line: 3, score: 8, reasons: ["sensitive path"], source: "rules", suggestedFlag: "payments_charge" }],
    dismissed: [],
  };

  it("round-trips through a comment body", () => {
    const body = `## Report\n\nsome text\n${encodeData(data)}\nfooter`;
    expect(decodeData<ReviewData>(body)).toEqual(data);
  });

  it("handles non-ASCII and missing/corrupt blocks", () => {
    expect(decodeData(encodeData({ s: "café ✓ -->" }))).toEqual({ s: "café ✓ -->" });
    expect(decodeData("no data here")).toBeNull();
    expect(decodeData("<!-- devkit-data:!!!! -->")).toBeNull();
    expect(decodeData("<!-- devkit-data:bm90IGpzb24= -->")).toBeNull();
  });

  it("replaces the block in place", () => {
    const body = `a\n${encodeData(data)}\nb`;
    const next = replaceData(body, { ...data, dismissed: ["payments_charge"] });
    expect(decodeData<ReviewData>(next)?.dismissed).toEqual(["payments_charge"]);
    expect(next.startsWith("a\n") && next.endsWith("\nb")).toBe(true);
  });

  it("builds repo paths", () => {
    expect(repoPath("examples/demo-app", "src/a.ts")).toBe("examples/demo-app/src/a.ts");
    expect(repoPath("", "src/a.ts")).toBe("src/a.ts");
  });
});

describe("safeSkeletonPath", () => {
  it("refuses escapes and workflow files", () => {
    expect(safeSkeletonPath("src/features/x.ts")).toBe(true);
    expect(safeSkeletonPath("../x.ts")).toBe(false);
    expect(safeSkeletonPath("/etc/x")).toBe(false);
    expect(safeSkeletonPath("C:/x")).toBe(false);
    expect(safeSkeletonPath(".github/workflows/x.yml")).toBe(false);
  });

  it("normalises ./ and backslashes and ignores case", () => {
    expect(safeSkeletonPath("./src/x.ts")).toBe(true);
    expect(safeSkeletonPath(String.raw`src\features\x.ts`)).toBe(true);
    expect(safeSkeletonPath("./.github/workflows/x.yml")).toBe(false);
    expect(safeSkeletonPath(".GitHub/workflows/x.yml")).toBe(false);
    expect(safeSkeletonPath(String.raw`.github\workflows\x.yml`)).toBe(false);
    expect(safeSkeletonPath(String.raw`src\..\..\x.ts`)).toBe(false);
    expect(safeSkeletonPath(String.raw`\abs\x.ts`)).toBe(false);
    expect(safeSkeletonPath(String.raw`c:\x.ts`)).toBe(false);
    expect(safeSkeletonPath("./")).toBe(false);
  });
});

describe("selectLlm", () => {
  it("returns null without a key or opt-in", () => {
    expect(selectLlm({ githubToken: "ghs_x" }, {})).toBeNull();
    expect(selectLlm({ useGithubModels: true }, {})).toBeNull();
  });

  it("uses an explicit key with defaults", () => {
    const llm = selectLlm({ apiKey: "sk-1", baseUrl: "http://localhost:11434/v1/" }, {});
    expect(llm?.config).toEqual({ apiKey: "sk-1", baseUrl: "http://localhost:11434/v1", model: expect.any(String) });
    expect(selectLlm({ apiKey: "sk-1" }, {})?.config.baseUrl).toBe(DEFAULT_LLM_BASE_URL);
  });

  it("uses GitHub Models with the job token when opted in", () => {
    const llm = selectLlm({ useGithubModels: true, githubToken: "ghs_x" }, {});
    expect(llm?.config).toEqual({ apiKey: "ghs_x", baseUrl: GITHUB_MODELS_BASE_URL, model: GITHUB_MODELS_DEFAULT_MODEL });
  });

  it("prefers the explicit key over GitHub Models, and falls back to DEVKIT_LLM_* env", () => {
    expect(selectLlm({ apiKey: "sk-1", useGithubModels: true, githubToken: "ghs_x" }, {})?.config.apiKey).toBe("sk-1");
    const env = selectLlm({}, { DEVKIT_LLM_API_KEY: "env-key", DEVKIT_LLM_MODEL: "llama3.2" });
    expect(env?.config).toMatchObject({ apiKey: "env-key", model: "llama3.2" });
  });
});

describe("uniformState", () => {
  const state = (enabled: boolean, segmentOverrides = 0) => ({
    featureStateId: 1,
    enabled,
    value: null,
    updatedAt: null,
    segmentOverrides,
    rolloutPercent: enabled ? 100 : 0,
    segments: [],
  });
  const snap = (states: Record<string, ReturnType<typeof state>>) => ({
    fetchedAt: "",
    projectId: 1,
    environments: [],
    flags: [{ id: 1, name: "f", description: "", createdDate: "2020-01-01", owners: [], archived: false, states }],
  });

  it("keeps on/off only when every environment agrees with no segment overrides", () => {
    expect(uniformState(snap({ dev: state(true), prod: state(true) }), "f")).toBe("on");
    expect(uniformState(snap({ dev: state(false), prod: state(false) }), "f")).toBe("off");
    expect(uniformState(snap({ dev: state(true), prod: state(false) }), "f")).toBeNull();
    expect(uniformState(snap({ dev: state(true), prod: state(true, 1) }), "f")).toBeNull();
    expect(uniformState(snap({}), "f")).toBeNull();
  });
});

describe("isTrustedAuthor", () => {
  it("trusts only the bot account", () => {
    expect(isTrustedAuthor({ login: "github-actions[bot]", type: "Bot" })).toBe(true);
    expect(isTrustedAuthor({ login: "mallory", type: "User" })).toBe(false);
    // A user can't be named "...[bot]", but check the type anyway.
    expect(isTrustedAuthor({ login: "github-actions[bot]", type: "User" })).toBe(false);
    expect(isTrustedAuthor(null)).toBe(false);
  });

  it("accepts an overridden login (e.g. a PAT user)", () => {
    expect(isTrustedAuthor({ login: "devkit-bot", type: "User" }, "devkit-bot")).toBe(true);
    expect(isTrustedAuthor({ login: "github-actions[bot]", type: "Bot" }, "devkit-bot")).toBe(false);
  });
});

describe("matchesNamePattern", () => {
  it("checks the rule and refuses an invalid one", () => {
    expect(matchesNamePattern("checkout_v2", "^[a-z][a-z0-9_]*$")).toBe(true);
    expect(matchesNamePattern("Checkout", "^[a-z][a-z0-9_]*$")).toBe(false);
    expect(matchesNamePattern("anything", "([")).toBe("invalid-pattern");
  });
});

describe("oldUnusedFlags", () => {
  const flag = (name: string, createdDate: string) => ({ id: 1, name, description: "", createdDate, owners: [], archived: false, states: {} });
  const snapshot = {
    fetchedAt: "",
    projectId: 1,
    environments: [],
    flags: [flag("old_unused", "2026-01-01T00:00:00Z"), flag("fresh_unused", "2026-11-27T00:00:00Z")],
  };
  const unused = (name: string) => ({ check: "unused" as const, severity: "warning" as const, flag: name, message: "" });

  it("lists only unused flags older than maxAgeDays", () => {
    const now = new Date("2026-11-28T00:00:00Z");
    const findings = [unused("old_unused"), unused("fresh_unused"), unused("not_in_snapshot")];
    expect(oldUnusedFlags(findings, snapshot, 90, now)).toEqual(["old_unused"]);
  });
});
