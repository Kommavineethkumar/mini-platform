import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup } from "./lib.mjs";

const packageDir = process.env.MINI_FILES_STAGE;
assert.ok(packageDir, "Set MINI_FILES_STAGE to the directory containing the staged Files package.");
assert.ok(process.argv.includes("--binary") || process.env.MINI_E2E_BINARY, "Use a real Mini host binary.");
const t = await setup({ packageDir });
try {
  const disk = (name) => join(t.host.workspace, name);
  writeFileSync(disk("original.txt"), "Version opened\n");
  writeFileSync(disk("taken.txt"), "Unrelated existing file\n");
  const rejected = [];
  const { frame } = await t.open("dev.mini.files", {
    params: { path: "original.txt" },
    onPage: page => page.on("response", response => {
      if (response.status() < 400) return;
      const url = new URL(response.url()).pathname;
      const request = url === "/api/v1/actions/invoke" ? response.request().postDataJSON() : null;
      rejected.push([response.status(), url, request?.action, request?.input?.path]);
    }),
  });
  const button = (name) => frame.getByRole("button", { name, exact: true });
  await check("a stale Save compares disk and recovers to a new sibling only", async () => {
    await frame.getByText("Version opened", { exact: true }).waitFor();
    await button("Edit").click();
    const editor = frame.getByLabel("Edit original.txt");
    await editor.fill("My private draft\n");
    writeFileSync(disk("original.txt"), "Changed on disk\n");
    await button("Save file").click();
    await frame.getByText(/changed since you opened/).waitFor();
    await button("Compare with disk").click();
    const comparison = frame.getByLabel("Disk comparison");
    await comparison.getByText(/Changed on disk/).waitFor();
    assert.match(await comparison.textContent(), /-Version opened/);
    assert.doesNotMatch(await comparison.textContent(), /My private draft/);
    await button("Close comparison").click();
    assert.equal(await editor.inputValue(), "My private draft\n");
    assert.equal(readFileSync(disk("original.txt"), "utf8"), "Changed on disk\n");

    await button("Save a copy").click();
    const copyName = frame.getByRole("dialog").getByLabel("Name", { exact: true });
    await copyName.fill("taken.txt");
    await button("Create copy").click();
    await frame.getByRole("dialog").getByText(/already exists/).waitFor();
    assert.equal(readFileSync(disk("taken.txt"), "utf8"), "Unrelated existing file\n");
    assert.equal(existsSync(disk("copy.txt")), false);
    await copyName.fill("copy.txt");
    await button("Create copy").click();
    await frame.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(readFileSync(disk("copy.txt"), "utf8"), "My private draft\n");
    assert.equal(readFileSync(disk("original.txt"), "utf8"), "Changed on disk\n");
    assert.equal(await editor.inputValue(), "My private draft\n");
    assert.deepEqual(rejected, [
      [500, "/api/v1/actions/invoke", "files.write.v1", "original.txt"],
      [500, "/api/v1/actions/invoke", "files.create.v1", "taken.txt"],
    ]);
  });
} finally {
  await t.close();
}
// Host worker refusals currently surface as HTTP 500. The test asserts the exact two failing requests above.
done(t.errors.filter(error => error !== "[dev.mini.files] error: Failed to load resource: the server responded with a status of 500 (Internal Server Error)"));
