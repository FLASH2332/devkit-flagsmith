// Runs inside the Extension Development Host against examples/demo-app.
const assert = require("node:assert");
const path = require("node:path");
const vscode = require("vscode");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, timeout = 30000) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${label}`);
    await wait(250);
  }
}

exports.run = async function run() {
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const app = vscode.Uri.file(path.join(root, "src", "App.tsx"));
  const doc = await vscode.workspace.openTextDocument(app);
  await vscode.window.showTextDocument(doc);
  const results = [];

  // 1. Squiggle on the missing key.
  const diags = await until(() => {
    const d = vscode.languages.getDiagnostics(app).filter((x) => x.source === "Flagsmith DevKit");
    return d.length ? d : undefined;
  }, "diagnostics");
  const missing = diags.find((d) => d.message.includes("promo_banner"));
  assert.ok(missing, "promo_banner diagnostic");
  results.push(`diagnostics: ${diags.map((d) => d.message).join(" | ")}`);

  // 2. Quick fixes for the missing key.
  // First request can race the editor's own lightbulb request, so retry briefly.
  const cursor = new vscode.Range(missing.range.start.translate(0, 2), missing.range.start.translate(0, 2));
  const titles = await until(async () => {
    const actions = await vscode.commands.executeCommand("vscode.executeCodeActionProvider", app, cursor);
    const t = actions.map((a) => a.title).filter((x) => x.includes("promo_banner"));
    return t.length ? t : undefined;
  }, "quick fix", 10000);
  assert.ok(titles.length, "create-flag quick fix");
  results.push(`quick fixes: ${titles.join(" | ")}`);

  // 3. Hover on dark_mode.
  const line = doc.getText().split("\n").findIndex((l) => l.includes('"dark_mode"'));
  const col = doc.lineAt(line).text.indexOf("dark_mode") + 2;
  const hovers = await vscode.commands.executeCommand("vscode.executeHoverProvider", app, new vscode.Position(line, col));
  const hoverText = hovers.flatMap((h) => h.contents.map((c) => c.value ?? String(c))).join("\n");
  assert.ok(hoverText.includes("dark_mode") && hoverText.includes("production"), "hover table");
  results.push(`hover: ${hoverText.split("\n").slice(0, 6).join(" / ")}`);

  // 4. CodeLens.
  const lenses = await vscode.commands.executeCommand("vscode.executeCodeLensProvider", app, 50);
  const lensTitles = lenses.map((l) => l.command && l.command.title).filter(Boolean);
  assert.ok(lensTitles.some((t) => t.includes("dark_mode") && t.includes("rollout 100%")), "codelens with rollout");
  results.push(`codelens: ${lensTitles.join(" | ")}`);

  // 5. Completion inside a flag call.
  const edit = new vscode.WorkspaceEdit();
  edit.insert(app, new vscode.Position(doc.lineCount, 0), '\nisFeatureEnabled("dar');
  await vscode.workspace.applyEdit(edit);
  const last = doc.lineCount - 1;
  const completions = await vscode.commands.executeCommand("vscode.executeCompletionItemProvider", app, new vscode.Position(last, doc.lineAt(last).text.length));
  assert.ok(completions.items.some((i) => (i.label.label ?? i.label) === "dark_mode"), "completion");
  results.push(`completion: ${completions.items.filter((i) => typeof i.label === "string" && i.detail).length} flag keys offered`);
  await vscode.commands.executeCommand("workbench.action.files.revert");

  // 6. Expiry annotations (feature 11).
  const checkout = vscode.Uri.file(path.join(root, "src", "CheckoutPage.tsx"));
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(checkout));
  const expired = await until(() => vscode.languages.getDiagnostics(checkout).find((d) => d.message.includes("expired on")), "expiry diagnostic");
  results.push(`expiry: ${expired.message}`);

  // 7. Overlap view with combination preview opens without errors.
  await vscode.commands.executeCommand("flagsmithDevkit.showOverlap");
  const tab = await until(
    () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.label === "Experiment overlap"),
    "overlap webview tab",
    10000,
  ).catch(() => {
    const labels = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label));
    throw new Error(`overlap tab missing; open tabs: ${labels.join(", ")}`);
  });
  results.push(`overlap view: opened "${tab.label}"`);

  // 8. Test generation opens the generated file for a flag.
  await vscode.commands.executeCommand("flagsmithDevkit.generateTests", "dark_mode");
  const generated = await until(
    () => vscode.window.activeTextEditor?.document.uri.fsPath.endsWith("dark_mode.flags.test.ts") && vscode.window.activeTextEditor.document,
    "generated test file",
    10000,
  );
  assert.ok(generated.getText().includes("dark_mode on"), "generated combinations");
  results.push(`testgen: opened ${path.basename(generated.uri.fsPath)}`);

  // 9. Create-experiment flow is registered (its input boxes can't be driven headless; core is unit-tested).
  const commands = await vscode.commands.getCommands(true);
  for (const id of ["flagsmithDevkit.createExperiment", "flagsmithDevkit.generateTests"]) assert.ok(commands.includes(id), id);
  results.push("createExperiment + generateTests commands registered");

  console.log("\nE2E RESULTS\n" + results.map((r) => "  ✔ " + r).join("\n"));
};
