import Table from "cli-table3";
import pc from "picocolors";
import type { Finding, HealthVerdict, Severity } from "@flagsmith-devkit/core";

export { pc };

export function table(head: string[]): Table.Table {
  return new Table({ head: head.map((h) => pc.bold(h)), style: { head: [], border: ["gray"] },
    chars: { mid: "", "left-mid": "", "mid-mid": "", "right-mid": "" },
  });
}

export function printJson(data: unknown): void {
  process.stdout.write(JSON.stringify(data, null, 2) + "\n");
}

export const onOff = (on: boolean | undefined): string => (on === undefined ? pc.gray("—") : on ? pc.green("on") : pc.red("off"));

const SEVERITY: Record<Severity, (s: string) => string> = { error: pc.red, warning: pc.yellow, info: pc.cyan };
const ICON: Record<Severity, string> = { error: "✖", warning: "▲", info: "●" };

export function printFindings(findings: Finding[]): void {
  for (const f of findings) {
    const color = SEVERITY[f.severity];
    console.log(`${color(`${ICON[f.severity]} ${f.severity.padEnd(7)}`)} ${pc.gray(`[${f.check}]`)} ${f.message}`);
    for (const r of (f.refs ?? []).slice(0, 5)) console.log(pc.gray(`    ${r.file}:${r.line}:${r.column + 1}`));
    if ((f.refs?.length ?? 0) > 5) console.log(pc.gray(`    … ${f.refs!.length - 5} more`));
  }
}

export function verdictLabel(v: HealthVerdict): string {
  switch (v) {
    case "active":
      return pc.green("● active");
    case "stale-candidate":
      return pc.yellow("● stale candidate");
    case "unused":
      return pc.yellow("● unused");
    case "dead":
      return pc.red("● dead");
  }
}

export function fail(message: string): never {
  console.error(pc.red(`error: ${message}`));
  process.exit(1);
}
