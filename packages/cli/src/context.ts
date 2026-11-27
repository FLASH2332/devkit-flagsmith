import {
  createClient,
  getSnapshot,
  loadWorkspace,
  scanWorkspace,
  type FlagRef,
  type FlagSnapshot,
  type FlagsmithClient,
  type Workspace,
} from "@flagsmith-devkit/core";

export interface GlobalOptions {
  cwd?: string;
  refresh?: boolean;
  json?: boolean;
}

/** Shared per-command setup: workspace, API client, snapshot and code references. */
export class Context {
  readonly ws: Workspace;
  private _client?: FlagsmithClient;

  constructor(readonly opts: GlobalOptions) {
    this.ws = loadWorkspace(opts.cwd ?? process.cwd());
  }

  get client(): FlagsmithClient {
    return (this._client ??= createClient(this.ws));
  }

  snapshot(refresh = this.opts.refresh): Promise<FlagSnapshot> {
    return getSnapshot(this.ws, this.client, { refresh });
  }

  async refs(snapshot?: FlagSnapshot): Promise<FlagRef[]> {
    return scanWorkspace(this.ws.root, this.ws.config, snapshot?.flags.map((f) => f.name));
  }

  /** Snapshot, then refs (alias resolution needs the flag names). */
  async load(): Promise<{ snapshot: FlagSnapshot; refs: FlagRef[] }> {
    const snapshot = await this.snapshot();
    return { snapshot, refs: await this.refs(snapshot) };
  }

  envNames(snapshot: FlagSnapshot): string[] {
    return this.ws.config.environments ?? snapshot.environments.map((e) => e.name);
  }
}
