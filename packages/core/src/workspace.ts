import { FlagsmithClient } from "./api/client.js";
import type { Workspace } from "./config/load.js";

/** Build an API client from a loaded workspace (throws if the admin key is missing). */
export function createClient(ws: Workspace): FlagsmithClient {
  return new FlagsmithClient({ apiUrl: ws.apiUrl, adminKey: ws.adminKey ?? "" });
}
