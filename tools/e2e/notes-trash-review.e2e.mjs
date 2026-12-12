import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";

const packageDir = process.env.MINI_NOTES_STAGE;
assert.ok(packageDir, "Set MINI_NOTES_STAGE to the directory containing the staged Notes package.");
assert.ok(process.argv.includes("--binary") || process.env.MINI_E2E_BINARY, "Use a real Mini host binary.");
const t = await setup({ packageDir });
const app = "dev.mini.notes";
try {
  await t.host.install(app);
  const workspace = t.host.workspaceId;
  const request = async (path, token, input) => {
    const response = await fetch(t.host.url + "/api/v1" + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(8000),
    });
    const result = await response.json();
    assert.ok(response.ok, `${path}: ${response.status} ${JSON.stringify(result)}`);
    return result;
  };
  const invoke = async (action, input) => {
    const result = await request("/actions/invoke", t.host.shellToken, { action, input, context: { workspace } });
    assert.equal(result.status, "ok", `${action}: ${JSON.stringify(result)}`);
    return result.output;
  };
  const { token } = await request(`/apps/${app}/token`, t.host.shellToken, { context: { workspace } });
  const value = async key => (await request("/cap/storage.kv/getGuarded", token, { key, expectedWorkspace: workspace })).value ?? null;
  const initial = await invoke("notes.create.v1", { text: "Disposable rehearsal note\nOriginal" });
  const { id } = initial;
  await invoke("notes.update.v1", { id, text: "Disposable rehearsal note\nEdited", expectedWorkspace: workspace });
  await invoke("notes.delete.v1", { id, expectedWorkspace: workspace });
  const history = await value(`rev:${id}`);
  assert.ok(Array.isArray(history) && history.length > 0, "The fixture must contain actual earlier history");

  const { page, frame } = await t.open(app, { params: { trash: true } });
  const row = frame.locator(".item", { hasText: "Disposable rehearsal note" });
  const button = name => frame.getByRole("button", { name, exact: true });
  const dialog = frame.getByRole("dialog", { name: "Delete permanently?" });
  const review = async () => {
    await row.click();
    await button("Delete permanently").click();
    await dialog.waitFor();
  };
  await check("a separately restored note and history survive the old Trash confirmation", async () => {
    await review();
    assert.equal((await invoke("notes.restore.v1", { id, expectedWorkspace: workspace })).restored, true);
    await dialog.getByRole("button", { name: "Delete permanently", exact: true }).click();
    await frame.getByText(/Confirmed 0 of 1 permanent deletions/).waitFor();
    assert.match((await value(`note:${id}`)).text, /Edited/);
    assert.deepEqual(await value(`rev:${id}`), history);
    await button("Retry Trash").click();
    await frame.getByText("Trash is empty", { exact: true }).waitFor();
    assert.match((await value(`note:${id}`)).text, /Edited/);
  });
  await check("a fresh explicit review removes the synthetic note and history together", async () => {
    await invoke("notes.delete.v1", { id, expectedWorkspace: workspace });
    await page.evaluate(() => window.__shell.send({ type: "visibility", visible: true }));
    await row.waitFor();
    await review();
    await dialog.getByRole("button", { name: "Delete permanently", exact: true }).click();
    await frame.getByText("Trash is empty", { exact: true }).waitFor();
    assert.equal(await value(`note:${id}`), null);
    assert.equal(await value(`rev:${id}`), null);
  });
} finally {
  await t.close();
}
done(t.errors);
