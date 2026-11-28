import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  createPlan,
  experimentReadout,
  readExperimentResults,
  type FlagSnapshot,
  type PlanAction,
} from "@flagsmith-devkit/core";
import { checkEnv, fail, findFlag, InputError, safe, text, type ToolContext } from "../context.js";

const CHANGE = "Changes nothing directly: writes a pending plan that a human must approve before it is applied.";
const reason = z.string().min(1).describe("Why this change is needed; shown to the approver");
const value = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const annotations = (destructive: boolean) => ({ readOnlyHint: false, destructiveHint: destructive, idempotentHint: false, openWorldHint: false });

/** Reply every propose tool returns. */
export function planReply(id: string, preview: string): string {
  return [
    `Plan ${id} is waiting for approval.`,
    "",
    preview,
    "",
    `Ask the user to approve it: VS Code (Flagsmith: Pending changes), or \`devkit plan approve ${id}\` in their own terminal. Never approve it yourself.`,
    `Do not report this change as done until get_plan shows status "applied".`,
  ].join("\n");
}

export function registerProposeTools(server: McpServer, ctx: ToolContext): void {
  const { ws } = ctx;

  /** Validate with a fresh snapshot, then write the plan. */
  const propose = async (
    tool: string,
    build: (snap: FlagSnapshot) => { title: string; reason: string; actions: PlanAction[]; evidence?: string },
  ) => {
    const snap = await ctx.snapshot(true);
    const input = build(snap);
    const plan = createPlan(ws, snap, await ctx.refs(snap), { ...input, source: `mcp:${tool}` }, ctx.now());
    return text(planReply(plan.id, plan.preview));
  };

  server.registerTool(
    "propose_create_flag",
    {
      title: "Propose: create flag",
      description: `Propose a new flag (off everywhere except enableIn, default the dev environments). ${CHANGE}`,
      inputSchema: {
        name: z.string(),
        description: z.string().min(1),
        enableIn: z.array(z.string()).optional().describe("Environments to turn it on in; default environments starting with 'dev'"),
        reason,
      },
      annotations: annotations(false),
    },
    safe(({ name, description, enableIn, reason }) =>
      propose("propose_create_flag", (snap) => {
        const pattern = ws.config.conventions.namePattern;
        if (!new RegExp(pattern).test(name)) throw new InputError(`"${name}" does not match the naming convention ${pattern}.`);
        if (snap.flags.some((f) => f.name === name)) throw new InputError(`Flag "${name}" already exists. Use get_flag or another name.`);
        const isDev = (e: string) => /^dev/i.test(e) && !ws.config.protectedEnvironments.includes(e);
        const envs = enableIn ?? snap.environments.map((e) => e.name).filter(isDev);
        envs.forEach((e) => checkEnv(snap, e));
        const notDev = envs.filter((e) => !isDev(e));
        if (notDev.length) {
          throw new InputError(
            `New flags can only start on in dev environments, not ${notDev.join(", ")}. Create the flag first, then use propose_toggle for other environments.`,
          );
        }
        return { title: `Create flag ${name}`, reason, actions: [{ type: "create_flag", flag: name, description, enableIn: envs }] };
      }),
    ),
  );

  server.registerTool(
    "propose_toggle",
    {
      title: "Propose: toggle flag",
      description: `Propose turning a flag on or off in one environment. ${CHANGE}`,
      inputSchema: { flag: z.string(), environment: z.string(), enabled: z.boolean(), reason },
      annotations: annotations(false),
    },
    safe(({ flag, environment, enabled, reason }) =>
      propose("propose_toggle", (snap) => {
        findFlag(snap, flag);
        checkEnv(snap, environment);
        return { title: `Turn ${flag} ${enabled ? "on" : "off"} in ${environment}`, reason, actions: [{ type: "toggle", flag, environment, enabled }] };
      }),
    ),
  );

  server.registerTool(
    "propose_segment_override",
    {
      title: "Propose: segment override",
      description: `Propose turning a flag on/off (optionally with a value) for one segment in one environment. The segment must exist in Flagsmith. ${CHANGE}`,
      inputSchema: { flag: z.string(), environment: z.string(), segment: z.string(), enabled: z.boolean(), value: value.optional(), reason },
      annotations: annotations(false),
    },
    safe(({ flag, environment, segment, enabled, value, reason }) =>
      propose("propose_segment_override", (snap) => {
        findFlag(snap, flag);
        checkEnv(snap, environment);
        return {
          title: `${flag} ${enabled ? "on" : "off"} for ${segment} in ${environment}`,
          reason,
          actions: [{ type: "segment_override", flag, environment, segment, enabled, value }],
        };
      }),
    ),
  );

  server.registerTool(
    "propose_set_value",
    {
      title: "Propose: set value",
      description: `Propose setting a flag's value (remote config) in one environment. ${CHANGE}`,
      inputSchema: { flag: z.string(), environment: z.string(), value, reason },
      annotations: annotations(false),
    },
    safe(({ flag, environment, value, reason }) =>
      propose("propose_set_value", (snap) => {
        findFlag(snap, flag);
        checkEnv(snap, environment);
        return { title: `Set ${flag} value in ${environment}`, reason, actions: [{ type: "set_value", flag, environment, value }] };
      }),
    ),
  );

  server.registerTool(
    "propose_delete_flag",
    {
      title: "Propose: delete flag",
      description: `Propose deleting a flag from every environment. Remove its code references first (find_references). ${CHANGE}`,
      inputSchema: { flag: z.string(), reason },
      annotations: annotations(true),
    },
    safe(({ flag, reason }) =>
      propose("propose_delete_flag", (snap) => {
        findFlag(snap, flag);
        return { title: `Delete flag ${flag}`, reason, actions: [{ type: "delete_flag", flag }] };
      }),
    ),
  );

  server.registerTool(
    "propose_update_flag",
    {
      title: "Propose: update flag",
      description: `Propose a new description for a flag. ${CHANGE}`,
      inputSchema: { flag: z.string(), description: z.string().min(1), reason },
      annotations: annotations(false),
    },
    safe(({ flag, description, reason }) =>
      propose("propose_update_flag", (snap) => {
        findFlag(snap, flag);
        return { title: `Update ${flag} description`, reason, actions: [{ type: "update_flag", flag, description }] };
      }),
    ),
  );

  server.registerTool(
    "propose_kill_switch",
    {
      title: "Propose: kill switch",
      description: `Propose turning a flag off in an environment (default production) during an incident, with evidence for the approver. ${CHANGE}`,
      inputSchema: {
        flag: z.string(),
        environment: z.string().default("production"),
        evidence: z.string().min(1).describe("Metrics, errors or suspects that justify the kill switch (markdown)"),
        reason,
      },
      annotations: annotations(true),
    },
    safe(({ flag, environment, evidence, reason }) =>
      propose("propose_kill_switch", (snap) => {
        findFlag(snap, flag);
        checkEnv(snap, environment);
        return {
          title: `Kill switch: turn ${flag} off in ${environment}`,
          reason,
          evidence,
          actions: [{ type: "toggle", flag, environment, enabled: false }],
        };
      }),
    ),
  );

  server.registerTool(
    "propose_experiment_rollout",
    {
      title: "Propose: experiment rollout",
      description: `Propose rolling out an experiment's winning variant: turn its flag on and set the value to the winner. Only when experiment_readout says "winner". ${CHANGE}`,
      inputSchema: { experiment: z.string(), environment: z.string().default("production"), reason },
      annotations: annotations(false),
    },
    safe(async ({ experiment, environment, reason }) => {
      const result = readExperimentResults(ws).find((r) => r.experiment === experiment);
      if (!result) return fail(`No results for experiment "${experiment}". Call experiment_readout.`);
      const readout = experimentReadout(result);
      if (readout.verdict !== "winner" || !readout.winner) {
        return fail(`Not rolling out: the verdict is "${readout.verdict}", not "winner".\n\n${readout.summary}`);
      }
      const winner = readout.winner;
      return propose("propose_experiment_rollout", (snap) => {
        const s = findFlag(snap, result.flag).states[checkEnv(snap, environment)];
        const split = s && s.rolloutPercent !== null && s.rolloutPercent !== 0 && s.rolloutPercent !== 100;
        if (s && (s.segmentOverrides > 0 || split)) {
          throw new InputError(
            `\`${result.flag}\` in ${environment} still has ${s.segmentOverrides} segment override(s)${split ? ` and a ${s.rolloutPercent}% split` : ""}. ` +
              "Remove the experiment's split and segment overrides first (they would keep serving other variants), then propose the rollout again.",
          );
        }
        return {
          title: `Roll out ${experiment} winner ${winner} in ${environment}`,
          reason,
          evidence: readout.summary,
          actions: [
            { type: "toggle", flag: result.flag, environment, enabled: true },
            { type: "set_value", flag: result.flag, environment, value: winner },
          ],
        };
      });
    }),
  );
}
