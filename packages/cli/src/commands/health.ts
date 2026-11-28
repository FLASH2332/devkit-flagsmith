import type { Command } from "commander";
import { computeHealth, mergeAnnotations, scanAnnotations } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { pc, printJson, table, verdictLabel } from "../output/format.js";

/** Feature N1 (+11): per-flag health dashboard with owner and expiry. */
export function registerHealth(program: Command, ctx: () => Context) {
  program
    .command("health")
    .description("Per-flag health: age, environments on, code refs, owner, expiry and a verdict")
    .action(async () => {
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const rows = computeHealth(snapshot, refs, c.ws.config.stale.maxAgeDays);
      const meta = mergeAnnotations(await scanAnnotations(c.ws.root, c.ws.config, refs));
      const owners = new Map(snapshot.flags.map((f) => [f.name, f.owners]));
      const today = new Date().toISOString().slice(0, 10);

      if (c.opts.json) {
        return printJson(rows.map((h) => ({ ...h, owners: meta.get(h.flag)?.owners ?? owners.get(h.flag) ?? [], expires: meta.get(h.flag)?.expires ?? null })));
      }

      const t = table(["Flag", "Age", "Envs on", "Code refs", "Owner", "Expires", "Status", "Why"]);
      for (const h of rows) {
        const envs = h.envsOn.length === 0 ? pc.gray("none") : h.envsOn.length === h.envsTotal ? "all" : h.envsOn.join(", ");
        const refsCol = h.refCount ? `${h.refCount} in ${h.fileCount} file${h.fileCount === 1 ? "" : "s"}` : pc.gray("0");
        const m = meta.get(h.flag);
        const owner = m?.owners.join(", ") || pc.gray(owners.get(h.flag)?.[0]?.split("@")[0] ?? "—");
        const expires = m?.expires ? (m.expires < today ? pc.red(`${m.expires} ✖`) : m.expires) : pc.gray("—");
        t.push([h.flag, `${h.ageDays}d`, envs, refsCol, owner, expires, verdictLabel(h.verdict), pc.gray(h.reason)]);
      }
      console.log(t.toString());

      const count = (v: string) => rows.filter((r) => r.verdict === v).length;
      const review = count("stale-candidate") + count("unused");
      const expired = [...meta.values()].filter((m) => m.expires && m.expires < today).length;
      console.log(
        `${pc.green(`${count("active")} active`)} · ${pc.yellow(`${review} to review`)} · ${pc.red(`${count("dead")} dead`)}${expired ? ` · ${pc.red(`${expired} expired`)}` : ""}`,
      );
      if (count("dead")) console.log(pc.gray("Delete a dead flag with: devkit delete <key>"));
    });
}
