import { dirname, relative } from "node:path";
import * as vscode from "vscode";
import {
  computeHealth,
  createClient,
  getSnapshot,
  loadWorkspace,
  mergeAnnotations,
  scanAnnotations,
  scanFlagMembers,
  readLocalOverrides,
  scanText,
  scanWorkspace,
  type Flag,
  type FlagHealth,
  type FlagMeta,
  type FlagRef,
  type FlagSnapshot,
  type FlagsmithClient,
  type LocalOverrides,
  type Workspace,
} from "@flagsmith-devkit/core";

const ENV_KEY = "flagsmithDevkit.environment";

/**
 * Single source of truth for the extension: config, flag snapshot, code references,
 * local overrides and the selected environment. Everything else re-renders on `onDidChange`.
 */
export class FlagStore implements vscode.Disposable {
  ws?: Workspace;
  snapshot?: FlagSnapshot;
  refs: FlagRef[] = [];
  /** Enum / constant members that name flags, for scanning unsaved text. */
  private members = new Map<string, string>();
  local: LocalOverrides = {};
  health = new Map<string, FlagHealth>();
  /** Owner / expiry from @flag-owner and @expires annotations. */
  meta = new Map<string, FlagMeta>();
  error?: string;

  private client?: FlagsmithClient;

  /** API client; throws if the workspace failed to load (e.g. missing admin key). */
  get api(): FlagsmithClient {
    if (!this.client) throw new Error(this.error ?? "Flagsmith DevKit is not configured for this workspace.");
    return this.client;
  }

  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  private timer?: NodeJS.Timeout;

  constructor(private readonly context: vscode.ExtensionContext) {}

  /** Find .flagsmith-devkit.json in the workspace and load it. */
  async init(): Promise<boolean> {
    const [configUri] = await vscode.workspace.findFiles("**/.flagsmith-devkit.json", "**/node_modules/**", 1);
    if (!configUri) {
      // The config was removed (for example by `devkit reset`): forget the old project.
      clearInterval(this.timer);
      this.ws = this.client = this.snapshot = this.error = undefined;
      this.refs = [];
      this.local = {};
      this.health.clear();
      this.meta.clear();
      this.emitter.fire();
      return false;
    }
    try {
      this.ws = loadWorkspace(dirname(configUri.fsPath));
      this.client = createClient(this.ws);
      this.error = undefined;
    } catch (err) {
      this.error = (err as Error).message;
      this.emitter.fire();
      return true;
    }
    const seconds = vscode.workspace.getConfiguration("flagsmithDevkit").get<number>("refreshIntervalSeconds", 30);
    if (seconds > 0) this.timer = setInterval(() => void this.refresh({ quiet: true }), seconds * 1000);
    await this.refresh();
    return true;
  }

  /** Re-read config files and refetch flags. */
  async reload(): Promise<boolean> {
    clearInterval(this.timer);
    return this.init();
  }

  async refresh(opts: { quiet?: boolean; scan?: boolean } = {}): Promise<void> {
    if (!this.ws || !this.client) return;
    try {
      this.snapshot = await getSnapshot(this.ws, this.client, { refresh: true });
      if (opts.scan !== false) {
        this.refs = await scanWorkspace(this.ws.root, this.ws.config, this.keys());
        this.members = await scanFlagMembers(this.ws.root, this.ws.config, this.keys());
        this.meta = mergeAnnotations(await scanAnnotations(this.ws.root, this.ws.config, this.refs));
      }
      this.local = readLocalOverrides(this.ws.root);
      this.health = new Map(computeHealth(this.snapshot, this.refs, this.ws.config.stale.maxAgeDays).map((h) => [h.flag, h]));
      this.error = undefined;
    } catch (err) {
      this.error = (err as Error).message;
      if (!opts.quiet) void vscode.window.showWarningMessage(`Flagsmith DevKit: ${this.error}`);
    }
    this.emitter.fire();
  }

  reloadLocal(): void {
    if (!this.ws) return;
    this.local = readLocalOverrides(this.ws.root);
    this.emitter.fire();
  }

  // ---- queries -------------------------------------------------------------

  keys(): string[] {
    return this.snapshot?.flags.map((f) => f.name) ?? [];
  }

  flag(key: string): Flag | undefined {
    return this.snapshot?.flags.find((f) => f.name === key);
  }

  get envNames(): string[] {
    return this.ws?.config.environments ?? this.snapshot?.environments.map((e) => e.name) ?? [];
  }

  get env(): string {
    const saved = this.context.workspaceState.get<string>(ENV_KEY);
    const names = this.envNames;
    if (saved && names.includes(saved)) return saved;
    return this.ws?.config.defaultEnvironment ?? names[0] ?? "development";
  }

  async setEnv(name: string): Promise<void> {
    await this.context.workspaceState.update(ENV_KEY, name);
    this.emitter.fire();
  }

  environment(name = this.env) {
    return this.snapshot?.environments.find((e) => e.name === name);
  }

  /** Is this document inside the DevKit project? */
  owns(doc: vscode.TextDocument): boolean {
    if (!this.ws || doc.uri.scheme !== "file") return false;
    const rel = relative(this.ws.root, doc.uri.fsPath);
    return !rel.startsWith("..") && !rel.includes("node_modules");
  }

  relPath(uri: vscode.Uri): string {
    return this.ws ? relative(this.ws.root, uri.fsPath).replace(/\\/g, "/") : uri.fsPath;
  }

  /** Live references in an open document (uses unsaved text). */
  docRefs(doc: vscode.TextDocument): FlagRef[] {
    if (!this.ws || !this.owns(doc)) return [];
    const { scan, codegen } = this.ws.config;
    if (codegen.typescript && this.relPath(doc.uri) === codegen.typescript) return [];
    return scanText(doc.getText(), this.relPath(doc.uri), {
      functions: scan.functions,
      constName: codegen.constName,
      knownKeys: this.keys(),
      members: this.members,
    });
  }

  refRange(ref: FlagRef): vscode.Range {
    return new vscode.Range(ref.line - 1, ref.column, ref.line - 1, ref.endColumn);
  }

  refUri(ref: FlagRef): vscode.Uri {
    return vscode.Uri.file(`${this.ws!.root}/${ref.file}`);
  }

  /** Flag key under the cursor, if any. */
  keyAt(doc: vscode.TextDocument, pos: vscode.Position): FlagRef | undefined {
    return this.docRefs(doc).find((r) => r.line - 1 === pos.line && pos.character >= r.column && pos.character <= r.endColumn);
  }

  dispose(): void {
    clearInterval(this.timer);
    this.emitter.dispose();
  }
}

/** Days until a YYYY-MM-DD date (negative = past). */
export function daysUntil(date: string): number {
  const today = Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  return Math.round((Date.parse(`${date}T00:00:00Z`) - today) / 86_400_000);
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const mins = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
