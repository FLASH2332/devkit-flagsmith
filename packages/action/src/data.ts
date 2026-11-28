/** Machine-readable payload hidden in a comment, so later runs (e.g. `/flag approve`) can read it back. */
// Matches the LAST block: ours is appended after any model-written text, which could contain a forged one.
const DATA_RE = /<!-- devkit-data:([A-Za-z0-9+/=]+) -->(?![\s\S]*<!-- devkit-data:)/;

export function encodeData(data: unknown): string {
  return `<!-- devkit-data:${Buffer.from(JSON.stringify(data), "utf8").toString("base64")} -->`;
}

/** Decode the last devkit-data block in `body`, or null when there is none or it is corrupt. */
export function decodeData<T>(body: string | null | undefined): T | null {
  const m = body ? DATA_RE.exec(body) : null;
  if (!m) return null;
  try {
    return JSON.parse(Buffer.from(m[1]!, "base64").toString("utf8")) as T;
  } catch {
    return null;
  }
}

/** Swap the devkit-data block in `body` for a new one (appends when missing). */
export function replaceData(body: string, data: unknown): string {
  return DATA_RE.test(body) ? body.replace(DATA_RE, encodeData(data)) : `${body}\n${encodeData(data)}`;
}

/** What the sticky check comment stores about the risk review. */
export interface ReviewData {
  /** Working directory relative to the repo root ("" for the root). */
  dir: string;
  findings: {
    file: string;
    line?: number;
    score: number;
    reasons: string[];
    source: "rules" | "model" | "both";
    suggestedFlag?: string;
    existingFlag?: string;
  }[];
  dismissed: string[];
}

/** Repo-relative path for a workspace-relative file. */
export const repoPath = (dir: string, file: string) => (dir ? `${dir.replace(/\/+$/, "")}/${file}` : file);
