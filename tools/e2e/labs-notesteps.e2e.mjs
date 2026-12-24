// Terminal Labs "Work through a note's commands" (labsNoteSteps) against a running host: a release note written in the real Notes app is
// opened from there, worked through in a real shell (one step passes, one has a blank to fill, one fails and is changed by hand, one is
// skipped), its results are saved to the note and taken out again. Then what is kept, a server, a busy terminal, dark and narrow.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.terminal", NOTES = "dev.mini.notes", ON = { labsNoteSteps: true, renderer: "dom" };
// A home of its own: a plain prompt on every machine. `ignoreboth` is what Ubuntu gives, and it keeps a repeated command back.
const HOME = mkdtempSync(join(tmpdir(), "mini-steps-home-"));
for (const f of [".bashrc", ".bash_profile"]) writeFileSync(join(HOME, f), "PS1='shop $ '\nHISTFILE=\nHISTCONTROL=ignoreboth\n");
Object.assign(process.env, { HOME, SHELL: "/bin/bash" });
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-notesteps needs the real host: pass --binary target/debug/mini"); }
const { host } = t, W = host.workspace;
writeFileSync(join(W, "ship.sh"), "#!/bin/sh\necho 'Uploading the shop'\nsleep 1\n[ \"$1\" = --force ] && { echo 'Shipped'; exit 0; }\necho 'error: version 1.4.0 is already there' >&2\nexit 3\n");
writeFileSync(join(W, "check.sh"), "#!/bin/sh\necho '14 passed'\nsleep 1.2\n");
for (const f of ["ship.sh", "check.sh"]) chmodSync(join(W, f), 0o755);

const api = async (method, path, body) => {
  const r = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const act = async (action, input) => { const r = await api("POST", "actions/invoke", { action, input }); if (r.status !== "ok") throw new Error(JSON.stringify(r)); return r.output; };
const until = async (what, fn, ms = 10_000) => { const end = Date.now() + ms; let last; for (;;) { last = await fn().catch((e) => String(e)); if (last === true) return; if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 700)}`); await new Promise((r) => setTimeout(r, 80)); } };

const RELEASE = `# Release the shop

Only from main, and never on a Friday.

## 1. Check

\`\`\`sh
node --version
./check.sh   # All green?
\`\`\`

## 2. Write the version down

\`\`\`sh
echo "shop {{version}}" > RELEASE.txt
\`\`\`

## 3. Ship it

- [ ] Upload it with \`./ship.sh\`
- [ ] Tell everyone with \`./tell.sh team@shop.example\`
`;
const SERVER = "# Set up the server\n\nStart it, and look at it from another tab:\n\n```bash\nsleep 300\necho ready && \\\n  echo 'really ready'\n```\n";

const panel = (f) => f.locator(".spanel"), step = (f, n) => f.locator(".nstep").nth(n - 1);
/** A time is what the machine made of it: "Done · 1s" is any "Done". */
const says = (f, n, word) => until(`step ${n} says ${word}`, async () => { const s = (await step(f, n).textContent()) ?? ""; return s.includes(word.replace(/ · \d+s$/, "")) || s; });
const screen = (f) => f.evaluate(() => [...document.querySelectorAll(".pane-term:not(.hidden) .xterm-rows > div")].map((r) => r.textContent.replace(/\u00a0/g, " ").trimEnd()).join("\n"));
const shows = (f, text) => until(`the screen shows ${text}`, async () => { const s = await screen(f); return s.includes(text) || s; });
const press = (f, name) => f.getByRole("button", { name, exact: true }).click();
const menu = async (f, name) => { await f.getByRole("button", { name: "More", exact: true }).first().click(); await f.getByRole("menuitem", { name }).click(); };
const terminal = async (o = {}) => {
  const v = await t.open(APP, { w: 1000, h: 560, ...o, settings: { ...ON, ...o.settings } });
  await v.frame.locator(".pane-term:not(.hidden) .xterm-rows").first().waitFor();
  await until("a prompt", async () => /\$ ?$/m.test(await screen(v.frame)) || await screen(v.frame));
  return v;
};
/** Only what the view asks of Notes. */
const watch = (page, seen) => page.on("request", (r) => { const b = r.url().includes("/actions/invoke") ? r.postData() ?? "" : ""; const m = /"action":"(notes\.[\w.]+)"/.exec(b); if (m) seen.push(m[1]); });

try {
  await host.install(APP); await host.install(NOTES);
  const { id } = await act("notes.create.v1", { text: RELEASE });
  await act("notes.create.v1", { text: SERVER });
  await act("notes.create.v1", { text: "# Groceries\n\n- bread\n- `eggs`" });

  await check("off: no row in Terminal or Notes, and no note is read", async () => {
    const seen = [], { page, frame } = await terminal({ settings: { labsNoteSteps: false }, onPage: (p) => watch(p, seen) });
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: /Command history/ }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: /Work through/ }).count(), 0);
    assert.deepEqual(seen, []);
    await page.close();
    const n = await t.open(NOTES, { w: 1000, h: 600, params: { noteId: id } });
    await n.frame.locator('.editor [aria-label="More"]').click();
    await n.frame.getByRole("menuitem", { name: /Delete|More…/ }).first().waitFor();
    await n.page.waitForTimeout(500);
    assert.equal(await n.frame.getByRole("menuitem", { name: /Work through it/ }).count(), 0);
    await n.page.close();
  });

  await api("PUT", `apps/${APP}/settings`, ON);
  // In Mini's own window, where one app can open another.
  const { page, frame: notes } = await t.open(NOTES, { w: 1360, h: 760, shell: "Notes" });
  const frameOf = async (app) => { let f; await until(`${app} is open`, async () => { f = page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${app}/`) && new URL(x.url()).searchParams.get("view") === "main"); return !!f; }, 20_000); return f; };
  let f;
  const type = async (line) => { await page.keyboard.type(line); };

  await check("Notes offers it on a note with commands, and Terminal opens it as steps", async () => {
    await notes.getByText("Release the shop").first().click();
    await notes.locator('.editor [aria-label="More"]').click();
    const more = notes.getByRole("menuitem", { name: /^More/ });
    const row = notes.getByRole("menuitem", { name: "Work through it in Terminal" });
    await row.or(more).first().waitFor();
    if (!await row.count()) await more.click();
    await row.waitFor();
    await snap(page, "notes-row");
    await row.click();
    f = await frameOf(APP);
    await f.locator(".nstep").first().waitFor({ timeout: 20_000 });
    assert.equal(await panel(f).locator("h2").textContent(), "Release the shop");
    assert.deepEqual(await f.locator(".nstep-cmd").allTextContents(), ["node --version", "./check.sh", 'echo "shop version" > RELEASE.txt', "./ship.sh", "./tell.sh team@shop.example"]);
    assert.deepEqual(await f.locator(".nstep-words").allTextContents(), ["Check", "All green?", "Write the version down", "Upload it with", "Tell everyone with"]);
    await until("a prompt", async () => /\$ ?$/m.test(await screen(f)) || await screen(f));
    await snap(page, "steps-first");
  });

  await check("a press puts it at the prompt and runs nothing; Enter does, and it says so by itself", async () => {
    await press(f, "Put at the prompt");
    await shows(f, "$ node --version");
    await says(f, 1, "At the prompt");
    await page.waitForTimeout(400);
    assert.doesNotMatch(await screen(f), /^v\d/m);
    await snap(page, "steps-at-prompt");
    await page.keyboard.press("Enter"); // the keyboard is in the terminal already
    await says(f, 1, "Done · under 1s");
    await press(f, "Put at the prompt");
    await shows(f, "$ ./check.sh");
    await page.keyboard.press("Enter");
    await says(f, 2, "Running 0:0");
    await snap(page, "steps-running");
    await says(f, 2, "Done · 1s");
    assert.equal(await f.locator(".nsteps-count").textContent(), "2 of 5 done");
  });

  await check("a blank is asked for in place first", async () => {
    const put = f.getByRole("button", { name: "Put at the prompt" });
    assert.equal(await put.isDisabled(), true);
    await f.getByLabel("version").fill("1.4.0");
    await snap(page, "steps-blank");
    await page.keyboard.press("Enter");
    await shows(f, '$ echo "shop 1.4.0" > RELEASE.txt');
    await until("the keyboard is in the terminal", async () => f.evaluate(() => !!document.activeElement?.closest(".pane-term")));
    await page.keyboard.press("Enter");
    await says(f, 3, "Done");
  });

  await check("a failure stays in turn; the very same command again counts, and one changed by hand says what ran", async () => {
    await press(f, "Put at the prompt");
    await shows(f, "$ ./ship.sh");
    await page.keyboard.press("Enter");
    await says(f, 4, "Failed · exit 3");
    await snap(page, "steps-failed");
    // Its text is not told twice (ignoreboth), and it still is this step's.
    await press(f, "Put it there again");
    await says(f, 4, "At the prompt");
    await page.keyboard.press("Enter");
    await says(f, 4, "Running");
    await says(f, 4, "Failed · exit 3");
    // Something else in between says nothing about it.
    await f.locator(".pane-term:visible").first().click();
    await type("ls\n");
    await shows(f, "RELEASE.txt  check.sh");
    await says(f, 4, "Failed · exit 3");
    await press(f, "Put it there again");
    await says(f, 4, "At the prompt");
    await type(" --force\n");
    await says(f, 4, "Done · 1s");
    assert.match(await step(f, 4).textContent(), /You ran.\/ship\.sh --force/);
  });

  await check("a skipped step ends it, and the results go into the note, seen in Notes, and out again with Undo", async () => {
    await press(f, "Skip");
    await until("the closing line", async () => { const s = await panel(f).locator(".spanel-foot").textContent(); return /4 of 5 steps done, 1 skipped · (?:\d+s|under 1s)/.test(s) || s; });
    await snap(page, "steps-over");
    await press(f, "Save the results to the note");
    await f.getByText("Saved to the note").waitFor();
    await page.getByText("Saved the results to the note").first().waitFor();
    await snap(page, "steps-saved");
    const { note } = await act("notes.get.v1", { id });
    assert.match(note.text, /never on a Friday\.\n\n## Runs\n\n\*\*.+\*\*: 4 of 5 steps done\. The commands took (?:\d+s|under 1s)\.\n- Step 4 was changed first\. This ran: `\.\/ship\.sh --force`\n- Step 5 was skipped: `\.\/tell\.sh team@shop\.example`\n\n## 1\. Check/);
    await page.getByRole("button", { name: "Show the note" }).click();
    await until("the results in Notes", async () => notes.evaluate(() => /4 of 5 steps done/.test([...document.querySelectorAll(".editor textarea")].map((x) => x.value).join("\n") + document.querySelector(".editor").textContent)));
    await snap(page, "notes-results");
  });

  await check("Undo puts the note back", async () => {
    const before = (await act("notes.get.v1", { id })).note.text;
    const other = (await act("notes.create.v1", { text: RELEASE.replace("Release the shop", "Release the blog") })).id;
    const v = await terminal({ params: { steps: { noteId: other } } });
    await v.frame.locator(".nstep").first().waitFor();
    for (let i = 0; i < 5; i++) await press(v.frame, "Skip");
    await press(v.frame, "Save the results to the note");
    await until("the toast", async () => v.page.evaluate(() => window.__shell.toasts.some((x) => x.startsWith("Saved the results"))));
    assert.match((await act("notes.get.v1", { id: other })).note.text, /## Runs/);
    await v.page.evaluate(() => { document.querySelector("iframe").contentWindow.postMessage({ mini: 1, type: "command", name: "toast.action", args: { action: "Undo save" } }, "*"); });
    await until("the note is as it was", async () => !(await act("notes.get.v1", { id: other })).note.text.includes("Runs"));
    assert.equal((await act("notes.get.v1", { id })).note.text, before);
    await v.page.close();
  });
  await page.close();

  await check("the list: what was begun comes first, and it goes on where it was", async () => {
    const seen = [], { page: p, frame } = await terminal({ onPage: (x) => watch(x, seen), theme: "dark" });
    assert.deepEqual(seen, []);
    await menu(frame, /Work through a note/);
    await frame.locator(".spanel-rows li").first().waitFor();
    const rows = await frame.locator(".spanel-rows li").allTextContents();
    assert.equal(rows.length, 3, JSON.stringify(rows));
    assert.ok(!rows.join().includes("Groceries"));
    await snap(p, "list-dark");
    await frame.getByText("Release the shop").click();
    await says(frame, 4, "Done · 1s");
    assert.match(await step(frame, 4).textContent(), /You ran/);
    await snap(p, "steps-back-dark");
    await p.close();
  });

  await check("a server: go on while it runs, the next one in a new tab, and stopping it is not a failure", async () => {
    const { page: p, frame } = await terminal({ theme: "dark" });
    await menu(frame, /Work through a note/);
    await frame.getByText("Set up the server").click();
    await press(frame, "Put at the prompt");
    await shows(frame, "$ sleep 300");
    await p.keyboard.press("Enter");
    await frame.getByRole("button", { name: "Go on with the next step" }).waitFor({ timeout: 9000 });
    await snap(p, "server-running-dark");
    await press(frame, "Go on with the next step");
    await press(frame, "Put it in a new tab");
    await until("two tabs", async () => (await frame.locator('[role="tab"]').count()) === 2 || await frame.locator('[role="tab"]').count());
    await says(frame, 2, "At the prompt");
    await shows(frame, "echo 'really ready'");
    await p.keyboard.press("Enter");
    await says(frame, 2, "Done");
    await frame.getByText("1 of 2 steps done, 1 still running").waitFor();
    await snap(p, "server-over-dark");
    await frame.locator('[role="tab"]').first().click();
    await p.keyboard.press("Control+c");
    await says(frame, 1, "Stopped");
    await frame.getByText(/All 2 steps done/).waitFor();
    await p.close();
  });

  await act("notes.create.v1", { text: RELEASE.replace("Release the shop", "Release the site") });
  await check("something typed at the prompt is never written over", async () => {
    const { page: p, frame } = await terminal();
    await menu(frame, /Work through a note/);
    await frame.getByText("Release the site").click();
    await frame.locator(".nstep").first().waitFor();
    await frame.locator(".pane-term:visible").first().click();
    await p.keyboard.type("echo mine");
    await shows(frame, "$ echo mine");
    await press(frame, "Put at the prompt");
    await until("it says so", async () => p.evaluate(() => window.__shell.toasts.some((x) => x.startsWith("Something is typed"))));
    assert.match(await screen(frame), /\$ echo mine$/m);
    await frame.locator(".pane-term:visible").first().click();
    await p.keyboard.press("Control+u");
    await p.close();
  });

  await check("narrow: the steps lie over the terminal, step aside for the command, and a button brings them back", async () => {
    for (const theme of ["light", "dark"]) {
      const { page: p, frame } = await terminal({ w: 380, h: 560, slot: "dock", theme });
      await menu(frame, /Work through a note/);
      await frame.locator(".spanel-rows li").first().waitFor();
      await snap(p, `dock-list-${theme}`);
      await frame.getByText("Release the site").click();
      await frame.locator(".nstep").first().waitFor();
      await snap(p, `dock-steps-${theme}`);
      if (theme === "light") {
        await press(frame, "Put at the prompt");
        await panel(frame).waitFor({ state: "detached" });
        await shows(frame, "$ node --version");
        await p.keyboard.press("Enter");
        await shows(frame, "v");
        await snap(p, "dock-aside");
        await frame.getByRole("button", { name: /Steps of Release the site, 1 of 5 done/ }).click();
        await says(frame, 1, "Done");
        await snap(p, "dock-back");
      }
      await p.close();
    }
  });
} finally { await t.close(); rmSync(HOME, { recursive: true, force: true }); }
// Mini's own page preloads a stylesheet its frames do not use, and answers 409 to what two windows ask at once: neither is this lab's.
done(t.errors.filter((e) => !/was preloaded using link preload|A preload for|409 \(Conflict\)/.test(e)));
