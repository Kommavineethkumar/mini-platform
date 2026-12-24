// @vitest-environment happy-dom
// Work through a note's commands with nothing pretended but the window: a real host, a real shell, the real Notes app, and Terminal's own
// page (tools/e2e/two-people.ts, one person). What it looks like is in tools/e2e/labs-notesteps.e2e.mjs.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.terminal", NOTES = "dev.mini.notes";
let leave: (() => Promise<void>) | undefined;
afterEach(async () => { await leave?.(); leave = undefined; vi.doUnmock("@mini/sdk"); vi.unstubAllEnvs(); });

describe.skipIf(!process.env.MINI_E2E_BINARY)("a release note", () => {
  it("is worked through in a real shell, and its results go into the note and out again", async () => {
    // What Ubuntu gives: bash keeps back the text of a command that is repeated, as a step that is tried again is.
    vi.stubEnv("SHELL", "/bin/bash"); vi.stubEnv("HISTCONTROL", "ignoreboth");
    const dir = mkdtempSync(join(tmpdir(), "mini-steps-")), t = await team({ people: ["Sam"], apps: [APP, NOTES] });
    try {
      writeFileSync(join(dir, "ship.sh"), "#!/bin/sh\n[ \"$1\" = --force ] && exit 0\nexit 3\n"); chmodSync(join(dir, "ship.sh"), 0o755);
      const note = `# Release the shop\n\nNever on a Friday.\n\n## 1. Go there\n\n\`\`\`sh\ncd ${dir}\n# Write it down\necho "shop {{version}}" > RELEASE.txt\nfor f in *.txt; do\n  cat "$f"\ndone\n\`\`\`\n\n- [ ] Upload it with \`./ship.sh\`\n- [ ] Tell them with \`./tell.sh\`\n`;
      const sam = t.of("Sam"), { id } = await sam.action("notes.create.v1", { text: note }), text = async (): Promise<string> => (await sam.action("notes.get.v1", { id })).note.text;
      expect(await sam.action("terminal.steps.ready.v1")).toEqual({ on: false });
      await sam.call("PUT", `/apps/${APP}/settings`, { labsNoteSteps: true });
      expect(await sam.action("terminal.steps.ready.v1")).toEqual({ on: true });
      await expect(sam.asAgent("outside", "terminal.steps.ready.v1")).rejects.toThrow("This is for the Notes app");

      const mini = await sam.mini(APP, { labsNoteSteps: true }), toasts: string[][] = [], hears: ((c: unknown) => void)[] = [];
      const over = <T extends object>(o: T, own: Record<string, unknown>) => new Proxy(o, { get: (x, k) => (typeof k === "string" && k in own ? own[k] : Reflect.get(x, k)) });
      const said = (...a: string[]) => { toasts.push(a); };
      const page = over(mini, { ui: over(mini.ui, { toast: said, toastError: said }), on: (e: string, f: (c: unknown) => void) => { if (e === "command") hears.push(f); return mini.on(e as never, f as never); } });
      vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini: page }));
      const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
      const root = document.createElement("div");
      document.body.append(root);
      await act(async () => { render(h(App, {}), root); });
      leave = async () => { await act(async () => { render(null, root); }); root.remove(); };

      const named = (n: string) => [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === n);
      const press = async (n: string) => { const b = await until(`button ${n}`, () => named(n)).catch((e) => { throw new Error(`${e.message}\n${[...document.querySelectorAll('button, [role="menuitem"]')].map((b) => b.getAttribute("aria-label") ?? b.textContent).join(" | ")}\n${JSON.stringify(toasts)}`); }); await act(async () => { b.click(); }); };
      const session = async () => (await mini.pty.list())[0], sid = async () => (await session())?.id ?? "";
      const keys = async (k: string) => mini.pty.write(await sid(), k);
      const step = (n: number) => root.querySelectorAll(".nstep")[n - 1]?.textContent ?? "";
      const says = (n: number, w: string) => until(`step ${n}: ${w}`, () => step(n).includes(w)).catch((e) => { throw new Error(`${e.message}\n${root.querySelector(".spanel")?.textContent}\n${JSON.stringify(toasts)}`); });
      const screen = async () => (await mini.pty.snapshot(await sid())).text;
      const waits = (what: string) => until(`${what} at the prompt`, async () => (await screen()).includes(what) && (await session())?.commandRunning === false);
      await until("a prompt", async () => (await session())?.commandRunning === false, 30_000);

      // The session's first moments may still close a menu that was opened in them.
      await until("the row in More", async () => { if (!named("Work through a note…")) { await press("More"); await new Promise((r) => setTimeout(r, 300)); } return named("Work through a note…"); });
      await press("Work through a note…");
      const row = await until("the note", () => [...root.querySelectorAll<HTMLElement>(".spanel [data-prow]")].find((r) => r.textContent?.includes("Release the shop")));
      expect(row.textContent).toContain("5 commands");
      await act(async () => { row.click(); });
      await until("the steps", () => root.querySelectorAll(".nstep").length === 5);

      await press("Put at the prompt");
      await waits(`cd ${dir}`);
      await says(1, "At the prompt");
      expect((await session())?.cwd).not.toBe(dir); // it did not run
      await keys("\r");
      await says(1, "Done");

      const field = await until("the blank", () => root.querySelector<HTMLInputElement>(".nstep-acts input"));
      expect(named("Put at the prompt")).toHaveProperty("disabled", true);
      await act(async () => { field.value = "1.4.0"; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await press("Put at the prompt");
      await waits('echo "shop 1.4.0" > RELEASE.txt');
      await keys("\r");
      await says(2, "Done");

      // Several lines are one command at the prompt, and one in the shell's own words.
      await press("Put at the prompt");
      await waits("done");
      await keys("\r");
      await says(3, "Done");
      expect(step(3)).not.toContain("You ran");
      expect(await screen()).toMatch(/^shop 1\.4\.0\r?$/m);

      await press("Put at the prompt");
      await waits("./ship.sh");
      await keys("\r");
      await says(4, "Failed · exit 3");
      await keys("ls\r");
      await until("ls to end", async () => (await screen()).includes("RELEASE.txt  ship.sh"));
      expect(step(4)).toContain("Failed · exit 3");
      // The very same again, twice: the shell keeps the second one's text back.
      for (let i = 0; i < 2; i++) {
        await press("Put it there again");
        await says(4, "At the prompt");
        await keys("\r");
        await says(4, "Failed · exit 3");
      }
      await press("Put it there again");
      await says(4, "At the prompt");
      await keys(" --force\r");
      await says(4, "Done");
      expect(step(4)).toContain("You ran./ship.sh --force");
      await press("Skip");
      expect(root.querySelector(".spanel-foot")?.textContent).toContain("4 of 5 steps done, 1 skipped");

      await press("Save the results to the note");
      await until("the toast", () => toasts.find((x) => x[0] === "Saved the results to the note")).catch((e) => { throw new Error(`${e.message}\n${JSON.stringify(toasts)}\n${root.querySelector(".spanel-foot")?.textContent}`); });
      expect(toasts.at(-1)).toEqual(["Saved the results to the note", "Show the note", "Undo save"]);
      expect(await text()).toMatch(/never on a friday\.\n\n## Runs\n\n\*\*[^*]+\*\*: 4 of 5 steps done[^\n]*\n- Step 4 was changed first\. This ran: `\.\/ship\.sh --force`\n- Step 5 was skipped: `\.\/tell\.sh`\n\n## 1\. Go there/i);
      await act(async () => { for (const f of hears) f({ name: "toast.action", args: { action: "Undo save" } }); });
      await until("the note as it was", async () => (await text()) === note);

      // Closed and opened again, by a page that knows nothing of it: it goes on where it was.
      const kept = JSON.stringify(await mini.kv.get("note-steps/v1"));
      expect(kept).toContain(id);
      expect(kept).not.toMatch(/echo|tell\.sh|RELEASE/);
      await sam.action("notes.update.v1", { id, text: note.replace("`./tell.sh`", "`./tell-everyone.sh`") });
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      await until("the changed step", () => step(5).includes("tell-everyone"));
      expect(step(4)).toContain("Done");
      expect(step(5)).not.toContain("Skipped");
      await press("More for these steps");
      await press("Mark this step as done");
      await sam.action("notes.delete.v1", { id });
      await press("Save the results to the note");
      await until("the reason", () => toasts.at(-1)?.[0] === "This note is in Trash. Nothing was saved.");
    } finally { await leave?.(); leave = undefined; await t.end(); rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);
});
