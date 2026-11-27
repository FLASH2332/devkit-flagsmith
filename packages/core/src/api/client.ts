import type { ApiPage } from "./types.js";

export class FlagsmithApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "FlagsmithApiError";
  }
}

export interface ClientOptions {
  /** e.g. http://localhost:8000/api/v1 */
  apiUrl: string;
  /** Organisation (admin) API key. */
  adminKey: string;
  fetchImpl?: typeof fetch;
}

/** Thin fetch wrapper for the Flagsmith Admin API. */
export class FlagsmithClient {
  readonly apiUrl: string;
  private readonly adminKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: ClientOptions) {
    if (!opts.adminKey) {
      throw new FlagsmithApiError("Missing Flagsmith admin key. Set FLAGSMITH_ADMIN_KEY (run `pnpm seed` locally).");
    }
    this.apiUrl = opts.apiUrl.replace(/\/+$/, "");
    this.adminKey = opts.adminKey;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async request<T>(method: string, path: string, body?: unknown, retries = 2): Promise<T> {
    const url = path.startsWith("http") ? path : `${this.apiUrl}${path}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: { Authorization: `Api-Key ${this.adminKey}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      // Servers drop idle keep-alive sockets; retry on a fresh connection.
      if (retries > 0) return this.request<T>(method, path, body, retries - 1);
      throw new FlagsmithApiError(`Cannot reach Flagsmith at ${this.apiUrl}: ${(err as Error).message}`);
    }
    const text = await res.text();
    if (!res.ok) {
      throw new FlagsmithApiError(`${method} ${path} failed (${res.status}): ${text.slice(0, 200)}`, res.status);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** GET a list endpoint, following pagination. Accepts plain arrays too. */
  async list<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    let next: string | null | undefined = path;
    while (next) {
      const data: T[] | ApiPage<T> = await this.request<T[] | ApiPage<T>>("GET", next);
      if (Array.isArray(data)) return data;
      out.push(...data.results);
      next = data.next;
    }
    return out;
  }
}
