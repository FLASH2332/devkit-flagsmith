// Launches the locally installed VS Code with the extension against examples/demo-app.
// Usage: node test/e2e/run.mjs [path-to-Code-executable]
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runTests } from "@vscode/test-electron";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDevelopmentPath = resolve(here, "../..");
await runTests({
  vscodeExecutablePath: process.argv[2] || process.env.VSCODE_EXECUTABLE,
  extensionDevelopmentPath,
  extensionTestsPath: resolve(here, "suite.cjs"),
  launchArgs: [resolve(extensionDevelopmentPath, "../../examples/demo-app"), "--disable-extensions", "--user-data-dir", resolve(here, "../../.vscode-test/user-data")],
});
