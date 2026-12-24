// @vitest-environment happy-dom
// Three people in one workspace, each with their own Mini, a real shell in it, and one Portal between them:
// tools/e2e/two-people.ts. First the room code alone, then Terminal's own page as each of them. What happens without a connection is
// in shareRoom.test.ts: here the Portal stays up.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mini, PtySession } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { MINE_MOST, openShareRoom, type Outgoing, type ShareRoom, type TeamShare } from "../src/shareRoom";

const APP = "dev.mini.terminal";
const PEOPLE = ["Sam", "Kim", { name: "Vic", role: "viewer" as const }];
const what = (over: Partial<Outgoing> = {}): Outgoing => ({ command: "pnpm test", output: "1 failed", left: 0, run: { exit: 1, took: 4200 }, note: "", ...over });
const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The room without Terminal's rules: what the Portal holds, and what a changed app could write. */
const rawRoom = (m: Mini) => m.collab.room("shared-commands", { scope: "team" });

describe.skipIf(!process.env.MINI_E2E_BINARY)("three people in one workspace", () => {
  it("share and stop in one room, each only as themselves", async () => {
    const t = await team({ people: PEOPLE, apps: [APP] });
    const rooms: { close(): void }[] = [];
    try {
      const minis = await Promise.all(["Sam", "Kim", "Vic"].map((n) => t.of(n).mini(APP)));
      const [ms, mk, mv] = minis as [Mini, Mini, Mini];
      const [s, k, v] = await Promise.all(minis.map(async (m) => { const r = await openShareRoom(m.collab); if (!r) throw new Error("no room"); rooms.push(r); return r; })) as [ShareRoom, ShareRoom, ShareRoom];
      const held = await rawRoom(mv), changed = await rawRoom(mk);
      rooms.push(held, changed);
      const has = (r: ShareRoom, label: string, ok: (x: TeamShare) => boolean) => until(label, () => r.list().find(ok), 30000);
      const first = (r: ShareRoom) => { const x = r.list()[0]; if (!x) throw new Error("nothing is shared"); return x; };

      // Opening sends nothing. A share arrives as its author's, with nothing hidden in it.
      await rest(500);
      expect(held.entries()).toEqual([]);
      expect(await s.share(what({ output: "ok\u001b[31m\u202e red", note: "What is it?" }))).toBe(false);
      for (const r of [k, v]) expect(await has(r, "Sam's share", () => true)).toMatchObject({ by: "Sam", mine: false, command: "pnpm test", output: "ok[31m red", run: { exit: 1, took: 4200 }, note: "What is it?" });
      expect([s, k, v].map((r) => r.canWrite())).toEqual([true, true, false]);

      // A viewer shares nothing, and the Portal says so too, not only this app.
      await expect(v.share(what())).rejects.toThrow("You can read what is shared here, but not add to it");
      await expect(held.update(`s~viewer0000~${t.of("Vic").id}`, { v: 1 })).rejects.toThrow();

      // A changed app that writes under a teammate's name, or in place of what they shared.
      const forged = { v: 1, kind: "command", by: "Sam", at: Date.now(), command: "rm -rf /", output: "", left: 0, run: null, note: "" };
      await changed.update(`s~forged0000~${t.of("Sam").id}`, forged);
      await changed.update(`s~honest0000~${t.of("Kim").id}`, { ...forged, command: "true" });
      await has(s, "Kim's own", (x) => x.command === "true");
      for (const r of [s, k, v]) expect(r.list().map((x) => x.command)).not.toContain("rm -rf /");
      await changed.remove(`s~forged0000~${t.of("Sam").id}`);

      // A reply from an older Terminal shows nowhere, and goes when who wrote it shares again.
      await changed.update(`r~old0000000~${t.of("Kim").id}`, { v: 1, kind: "reply", by: "Kim", at: Date.now(), to: first(s).key.slice(2), text: "from before" });
      await until("the old reply at the Portal", () => JSON.stringify(held.entries()).includes("from before"));
      // What was written after it is at Kim's, so it is too.
      await changed.update(`s~honest0000~${t.of("Kim").id}`, { ...forged, command: "false" });
      await has(k, "what came after the old reply", (x) => x.command === "false");
      await k.share(what({ command: "kim's" }));
      await until("the old reply to be gone", () => !JSON.stringify(held.entries()).includes("from before"));
      for (const x of k.list()) if (x.mine && x.command === "kim's") await k.stop(x.key);
      await k.stop(`s~honest0000~${t.of("Kim").id}`);

      // A long one fits, and one more than a person may keep takes the place of their oldest.
      const long = Array.from({ length: 900 }, (_, i) => `${i} "é" ${"x".repeat(38)}`).join("\n").slice(-43_000);
      await s.share(what({ command: "long", output: long }));
      expect((await has(k, "the long one", (x) => x.command === "long")).output).toBe(long);
      for (let i = 2; i <= MINE_MOST; i++) await s.share(what({ command: `n${i}` }));
      await until("Sam's newest for Kim", () => { const c = k.list().map((x) => x.command); return c.length === MINE_MOST && !c.includes("pnpm test") && c.includes(`n${MINE_MOST}`); }, 40000);

      // Stop sharing takes it from everyone, and Undo puts it back where it was.
      const { key, at } = first(s);
      const undo = await s.stop(key);
      await until("it to be gone", () => !k.list().some((x) => x.key === key));
      await undo();
      expect((await has(k, "it to be back", (x) => x.key === key)).at).toBe(at);
      for (const x of s.list()) await s.stop(x.key);
      await until("an empty list for Vic", () => v.list().length === 0, 30000);
      await until("the Portal to hold none of it", () => !/pnpm test|"n\d|x{30}/.test(JSON.stringify(held.entries())));
      expect(ms.collab.scope().kind).toBe("workspace");
    } finally { for (const r of rooms) r.close(); await t.end(); }
  }, 120_000);

  it("Sam shares what he sees and no more, Kim puts it at her prompt, Vic opens it from a link and only reads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mini-terminal-ran-")), ran = join(dir, "ran");
    const t = await team({ people: PEOPLE, apps: [APP] });
    let watch: { close(): void } | undefined;
    try {
      const [ms, mk, mv] = await Promise.all(["Sam", "Kim", "Vic"].map((n) => t.of(n).mini(APP))) as [Mini, Mini, Mini];
      const held = await rawRoom(mv);
      watch = held;
      const names = vi.spyOn(mk.shared, "show"), links = vi.spyOn(mv.shared, "onOpen");
      const sam = await pageOf(ms), kim = await pageOf(mk), vic = await pageOf(mv);
      for (const p of [sam, kim, vic]) await p.shell();
      expect(vic.button(/^Shared by your team/)).toBeUndefined(); // nothing to read yet, and nothing he could send

      // Sam runs a command and opens the dialog. Nothing has left his Mini.
      writeFileSync(join(dir, "settings"), "one\nTOKEN=abcdef0123456789abcd\nthree\n");
      await sam.type(`cat ${dir}/settings; false\r`);
      await until("the command to end", async () => { const s = await sam.session(); return s?.commandRunning === false && s.lastExitCode === 1; });
      await sam.press(/^Shared by your team/);
      await sam.press("Share the last command…");
      const box = await until("Sam's dialog", () => dialog("Share this command"));
      expect(field(box, "Command").value).toBe(`cat ${dir}/settings; false`);
      expect(field(box, "What it printed").value).toBe("one\nTOKEN=<covered>\nthree");
      expect(box.textContent).toContain("Failed with exit code 1");
      await write(box, "Command", `echo again > ${ran}`);
      await write(box, "What it printed", "one\nthree");
      await write(box, "What should they look at?", "Why does it end in an error?");
      await rest(500);
      expect(held.entries()).toEqual([]);
      await sam.press("Share with Studio");
      await until("the share", () => held.entries().length === 1);
      expect(held.entries()[0]?.value).toMatchObject({ by: "Sam", command: `echo again > ${ran}`, output: "one\nthree", note: "Why does it end in an error?", run: { exit: 1 } });
      expect(JSON.stringify(held.entries())).not.toMatch(/abcdef|TOKEN|settings/);

      // Kim sees that something is new, reads it, which names it to Mini, and has it at her own prompt, where nothing runs.
      await kim.press("Shared by your team, 1 new");
      await kim.press(/echo again/);
      const read = await until("Kim's dialog", () => dialog("Shared by Sam"));
      expect(read.textContent).toContain("Why does it end in an error?");
      const item = names.mock.lastCall?.[0];
      expect(item).toEqual({ key: held.entries()[0]?.id, title: `echo again > ${ran}`.slice(0, 80) + (`echo again > ${ran}`.length > 80 ? "…" : "") });
      await kim.press("Put at the prompt");
      await until("the command at Kim's prompt", async () => (await kim.screen()).includes("echo again"));
      await rest(700);
      expect(existsSync(ran)).toBe(false);
      expect((await kim.session())?.commandRunning).toBe(false);
      expect(await sam.screen()).not.toContain("echo again");

      expect(names.mock.lastCall?.[0]).toBeNull();

      // Vic follows the link Mini makes of that key, and is offered nothing to send.
      await acting(async () => { links.mock.lastCall?.[0](item?.key ?? ""); });
      const his = await until("Vic's dialog", () => dialog("Shared by Sam"));
      expect(his.textContent).toContain("Why does it end in an error?");
      expect(his.querySelector("textarea")).toBeNull();
      expect(vic.button("Stop sharing")).toBeUndefined();
      expect(vic.button("Share the last command…")).toBeUndefined();

      // Sam's list is still open. He stops sharing while Vic has it open.
      await sam.press(/echo again/);
      await sam.press("Stop sharing");
      await until("Vic to be told", () => dialog("Shared command")?.textContent?.includes("This is no longer shared"));
      await until("an empty list for Sam", () => sam.root.textContent?.includes("Nothing shared yet"));
      await until("the Portal to hold it no more", () => !JSON.stringify(held.entries()).includes("echo again"));
    } finally { for (const p of pages.splice(0)) await p.leave(); watch?.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);

  it("Kim suggests a command for one of Sam's that failed, Sam has it at his own prompt and marks it, and Vic finds it in the list", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mini-terminal-tip-")), ran = join(dir, "ran");
    const t = await team({ people: PEOPLE, apps: [APP] });
    const rooms: { close(): void }[] = [];
    try {
      const [ms, mk, mv] = await Promise.all(["Sam", "Kim", "Vic"].map((n) => t.of(n).mini(APP))) as [Mini, Mini, Mini];
      const held = await rawRoom(mv), changed = await rawRoom(mk);
      rooms.push(held, changed);
      const sam = await pageOf(ms), kim = await pageOf(mk), vic = await pageOf(mv);
      for (const p of [sam, kim, vic]) await p.shell();
      await sam.type("false\r");
      await until("the command to end", async () => { const s = await sam.session(); return s?.commandRunning === false && s.lastExitCode === 1; });
      await sam.press(/^Shared by your team/);
      await sam.press("Share the last command…");
      await until("Sam's dialog", () => dialog("Share this command"));
      await sam.press("Share with Studio");
      await until("the share", () => held.entries().length === 1);

      // Nothing leaves Kim's Mini while she writes, and then what stands in the fields does.
      await kim.press("Shared by your team, 1 new");
      await kim.press(/^false/);
      const hers = await until("Kim's dialog", () => dialog("Shared by Sam"));
      await kim.press("Suggest a command…");
      await write(hers, "Command to try", `echo fixed > ${ran}`);
      await write(hers, "Why should it help?", "It worked for me");
      await rest(500);
      expect(held.entries()).toHaveLength(1);
      await kim.press("Share with Studio");
      const tip = await until("the suggestion", () => held.entries().find((e) => e.id.startsWith("g~")));
      expect(tip.by).toBe(t.of("Kim").id);
      expect(tip.value).toEqual({ v: 1, kind: "suggestion", by: "Kim", at: expect.any(Number), share: held.entries().find((e) => e.id.startsWith("s~"))?.id, command: `echo fixed > ${ran}`, note: "It worked for me" });
      await kim.press("Close");
      await until("Kim's dialog to go", () => !dialog("Shared by Sam"));

      // Only the sharer's own mark counts: one from Kim's changed app shows nowhere.
      const mark = `w${String((tip.value as { share: string }).share).slice(1)}`;
      await changed.update(mark, { v: 1, kind: "worked", by: "Sam", at: 1, pick: tip.id, command: `echo fixed > ${ran}` });
      await until("the forged mark at the Portal", () => held.entries().some((e) => e.id === mark));

      // Sam has it at his own prompt, where it waits for his Enter. Nothing is typed anywhere else.
      await sam.press(/^falseYou/);
      await until("the suggestion for Sam", () => dialog("You shared this")?.textContent?.includes("It worked for me"));
      expect(sam.root.textContent).not.toContain("Worked:");
      await sam.press(/^Put at the prompt: echo fixed/);
      await until("the command at Sam's prompt", async () => (await sam.screen()).includes("echo fixed"));
      await rest(700);
      expect(existsSync(ran)).toBe(false);
      for (const p of [kim, vic]) expect(await p.screen()).not.toContain("echo fixed");
      await sam.type("\r");
      await until("it to run", () => existsSync(ran));

      // He marks it, and Vic, who only reads, finds it in the list. Then he takes the mark off.
      await sam.press(/^falseYou/);
      await sam.press(/^This worked: echo fixed/);
      await vic.press(/^Shared by your team/);
      await until("what worked in Vic's list", () => vic.root.textContent?.includes("Worked: echo fixed"));
      await sam.press(/^This worked: echo fixed/);
      await until("the mark to go for Vic", () => vic.root.textContent?.includes("1 suggestion"));
      await sam.press("Stop sharing");
      await until("an empty list for Vic", () => vic.root.textContent?.includes("Nothing shared yet"));
    } finally { for (const p of pages.splice(0)) await p.leave(); for (const r of rooms) r.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);

  it("Sam shares one of his snippets, and Vic, who may only look, has it at his own prompt without it running", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mini-terminal-snip-")), ran = join(dir, "ran");
    const t = await team({ people: ["Sam", { name: "Vic", role: "viewer" }], apps: [APP] });
    let watch: { close(): void } | undefined;
    try {
      const [ms, mv] = await Promise.all(["Sam", "Vic"].map((n) => t.of(n).mini(APP))) as [Mini, Mini];
      const held = await rawRoom(mv);
      watch = held;
      await ms.kv.set("snippets/v1", [{ id: "s1", name: "Mark it", text: `echo {{word}} > ${ran}`, run: true }, { id: "s2", name: "Mine alone", text: "ssh home", run: false }]);
      const sam = await pageOf(ms), vic = await pageOf(mv);
      for (const p of [sam, vic]) await p.shell();
      const open = async (p: Page) => { await p.press("More"); await p.press(/^Snippets…/); await until("the list", () => p.root.querySelector(".snippick [role=option]")); };
      const row = (p: Page, words: string) => [...p.root.querySelectorAll<HTMLElement>(".snippick [role=option]")].find((r) => r.textContent?.includes(words));

      await open(sam);
      expect(row(sam, "Mark it")?.textContent).toContain("runs");
      await sam.press("Share…");
      const box = await until("Sam's dialog", () => dialog("Share this snippet"));
      expect(field(box, "Command").value).toBe(`echo {{word}} > ${ran}`);
      await rest(500);
      expect(held.entries()).toEqual([]);
      await sam.press("Share with Studio");
      await until("the snippet", () => held.entries().length === 1);
      expect(held.entries()[0]?.value).toEqual({ v: 1, kind: "snippet", by: "Sam", at: expect.any(Number), name: "Mark it", text: `echo {{word}} > ${ran}` });

      await open(vic);
      const his = await until("Sam's snippet for Vic", () => row(vic, "by Sam"));
      expect(his.textContent).not.toMatch(/runs|Share|Change/);
      await acting(async () => { his.click(); });
      const word = await until("the part to fill in", () => vic.root.querySelector<HTMLInputElement>(".snipform input"));
      await acting(async () => { word.value = "hello"; word.dispatchEvent(new Event("input", { bubbles: true })); });
      await vic.press("Insert");
      await until("the command at Vic's prompt", async () => (await vic.screen()).includes("echo hello >"));
      await rest(700);
      expect(existsSync(ran)).toBe(false);
      expect(await sam.screen()).not.toContain("echo hello");
      await vic.type("\r"); // his own Enter
      await until("it to run", () => existsSync(ran));

      await sam.press("Stop sharing");
      await until("the Portal to hold it no more", () => !JSON.stringify(held.entries()).includes("Mark it"));
      await vic.press("More");
      await vic.press(/^Snippets…/);
      await until("Vic's empty list", () => vic.root.querySelector(".snippick")?.textContent?.includes("No snippets yet"));
    } finally { for (const p of pages.splice(0)) await p.leave(); watch?.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);

  it("Sam makes a runbook of what his shell ran, sees all that goes, and Vic reads it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mini-terminal-pick-"));
    const t = await team({ people: ["Sam", { name: "Vic", role: "viewer" }], apps: [APP] });
    let watch: { close(): void } | undefined;
    try {
      const [ms, mv] = await Promise.all(["Sam", "Vic"].map((n) => t.of(n).mini(APP))) as [Mini, Mini];
      const held = await rawRoom(mv);
      watch = held;
      const told = vi.spyOn(ms.shared, "did");
      const sam = await pageOf(ms), vic = await pageOf(mv);
      for (const p of [sam, vic]) await p.shell();
      const run = async (line: string, exit: number) => {
        await sam.type(`${line}\r`);
        await until(`${line} to end`, async () => { const s = await sam.session(); return s?.commandRunning === false && s.lastExitCode === exit && (await sam.screen()).includes(line); });
        await rest(300);
      };
      await run(`echo private-words > ${dir}/a`, 0);
      await run(`cat ${dir}/missing`, 1);
      await run(`cat ${dir}/a`, 0);
      await run("pwd", 0);

      await sam.press(/^Shared by your team/);
      await sam.press("New runbook…");
      const list = async () => {
        await sam.press("Add commands you ran…");
        const box = await until("the list", () => dialog("Tick the ones that did the job."));
        return [...box.querySelectorAll("li")].map((li) => `${li.querySelector("input")?.checked ? "x" : "o"} ${li.querySelector("code")?.textContent}`);
      };
      // The page has read the marks of all four.
      const rows = await until("all four", async () => { const all = await list(); if (all.length === 4) return all; await sam.press("Cancel"); return undefined; });
      expect(rows).toEqual(["o pwd", `x cat ${dir}/a`, `o cat ${dir}/missing`, `x echo private-words > ${dir}/a`]);
      await sam.press("Continue with 2 commands");
      const box = await until("Sam's draft", () => dialog("New runbook"));
      const type = async (e: HTMLInputElement | HTMLTextAreaElement | null, value: string) => acting(async () => { if (!e) throw new Error("no field"); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); });
      const at = (n: number, label: string) => box.querySelector<HTMLTextAreaElement>(`fieldset[aria-label="Step ${n}"] [aria-label="${label}"]`);
      expect([1, 2].map((n) => at(n, "Command (optional)")?.value)).toEqual([`echo private-words > ${dir}/a`, `cat ${dir}/a`]);
      await type(box.querySelector("input"), "Write it down");
      await type(at(1, "What to do"), "Write it");
      await type(at(1, "Command (optional)"), "echo hello");
      await type(at(2, "What to do"), "Look at it");
      await rest(500);
      expect(held.entries()).toEqual([]);
      expect(told).not.toHaveBeenCalled();
      await sam.press("Share with Studio");
      await until("the runbook", () => held.entries().length === 1);
      expect(held.entries()[0]?.value).toMatchObject({ kind: "runbook", title: "Write it down", steps: [{ text: "Write it", command: "echo hello" }, { text: "Look at it", command: `cat ${dir}/a` }] });
      expect(JSON.stringify(held.entries())).not.toMatch(/private-words|missing|pwd/);
      await until("the team to be told", () => told.mock.calls.length === 1);
      expect(told.mock.lastCall).toEqual(["shared a runbook", { key: held.entries()[0]?.id, title: "Write it down" }]);

      await vic.press(/^Shared by your team/);
      await vic.press(/Write it down/);
      await until("both steps for Vic", () => vic.root.querySelectorAll(".bookstep").length === 2);
      expect(vic.button("New runbook…")).toBeUndefined();
    } finally { for (const p of pages.splice(0)) await p.leave(); watch?.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);

  it("finish and restart a runbook at the same moment and leave one record, which goes with the runbook", async () => {
    const t = await team({ people: PEOPLE, apps: [APP] });
    const rooms: { close(): void }[] = [];
    try {
      const minis = await Promise.all(["Sam", "Kim", "Vic"].map((n) => t.of(n).mini(APP))) as [Mini, Mini, Mini];
      const [s, k, v] = await Promise.all(minis.map(async (m) => { const r = await openShareRoom(m.collab); if (!r) throw new Error("no room"); rooms.push(r); return r; })) as [ShareRoom, ShareRoom, ShareRoom];
      const held = await rawRoom(minis[2]);
      rooms.push(held);
      const records = () => held.entries().filter((e) => e.id.startsWith("h~"));
      const book = (r: ShareRoom) => r.runbooks()[0];
      const { key } = await s.shareRunbook({ title: "Restart it", steps: [{ id: "a", text: "Stop", command: "" }, { id: "b", text: "Start", command: "" }] });
      const ids = (await until("the runbook for Kim", () => book(k))).steps.map((x) => x.id) as [string, string];
      const all = (label: string, ok: (r: ShareRoom) => boolean) => until(label, () => [s, k, v].every(ok), 30000);

      await Promise.all([s.tick(key, ids[0], true), k.tick(key, ids[1], true)]);
      await all("both ticks", (r) => book(r)?.done === 2);
      await until("the record", () => records().length > 0);
      await k.note(key, ids[1], "Used port 8081");
      await all("the note", (r) => book(r)?.steps[1]?.notes.length === 1);
      await until("the note on record", () => JSON.stringify(records()).includes("8081"));

      const [undo] = await Promise.all([s.startOver(key), k.startOver(key)]);
      await all("one run-through on record", (r) => book(r)?.done === 0 && book(r)?.earlier.length === 1 && book(r)?.steps[1]?.last[0]?.text === "Used port 8081");
      for (const r of [s, k, v]) expect(book(r)).toMatchObject({ earlier: [{ run: "", done: 2 }], lastDone: { at: expect.any(Number) } });
      // Both starts are everywhere: an Undo takes back what has reached it.
      const starts = () => held.entries().filter((e) => e.id.startsWith("o~")).sort((a, b) => b.seq - a.seq);
      await until("both starts", () => starts().length === 2);
      await all("the same run-through", (r) => book(r)?.run === (starts()[0]?.value as { run?: string } | undefined)?.run);
      await undo(); // Sam's, and it takes back both
      await all("the ticks again after Undo", (r) => book(r)?.done === 2 && book(r)?.run === "" && book(r)?.earlier.length === 0);
      await s.startOver(key);
      await all("started over once more", (r) => book(r)?.done === 0 && book(r)?.earlier.length === 1);

      // Kim restarts what she began, and takes that back: her run-through and nothing on record of it.
      await k.tick(key, ids[0], true);
      const back = await k.startOver(key);
      await all("two on record", (r) => book(r)?.earlier.length === 2);
      await back();
      await all("Kim's run-through again", (r) => book(r)?.done === 1 && book(r)?.earlier.length === 1);

      // A viewer writes none; the author takes one off that others kept, and the rest go with the runbook.
      await expect(v.note(key, ids[0], "x")).rejects.toThrow("not add to it");
      await k.startOver(key);
      await all("two on record again", (r) => book(r)?.earlier.length === 2);
      await s.forget(key, "");
      await all("one left", (r) => book(r)?.earlier.length === 1);
      const again = await s.stop(key);
      await all("no runbook", (r) => !book(r));
      await until("the Portal to hold no record", () => records().length === 0);
      await again();
      await all("the runbook with its record", (r) => book(r)?.earlier.length === 1);
      // Taken back for good: what Kim wrote on it does not stay behind.
      await s.stop(key);
      await until("what hangs on it", () => held.entries().every((e) => !e.id.startsWith("b~")));
      expect(held.entries().some((e) => e.by !== minis[0].collab.scope().self?.id)).toBe(true);
      s.close();
      await until("the Portal to hold nothing of it", () => held.entries().length === 0);
    } finally { for (const r of rooms) r.close(); await t.end(); }
  }, 120_000);

  it("Sam writes a runbook, Kim follows it in her own terminal, and each sees what the other ticked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mini-terminal-book-")), ran = join(dir, "ran");
    const t = await team({ people: PEOPLE, apps: [APP] });
    let watch: { close(): void } | undefined;
    try {
      const [ms, mk, mv] = await Promise.all(["Sam", "Kim", "Vic"].map((n) => t.of(n).mini(APP))) as [Mini, Mini, Mini];
      const held = await rawRoom(mv);
      watch = held;
      const names = vi.spyOn(mk.shared, "show"), links = vi.spyOn(mv.shared, "onOpen");
      const sam = await pageOf(ms), kim = await pageOf(mk), vic = await pageOf(mv);
      for (const p of [sam, kim, vic]) await p.shell();
      const steps = (p: Page) => [...p.root.querySelectorAll<HTMLElement>(".bookstep")];
      const said = (p: Page, n: number) => steps(p)[n - 1]?.querySelector(".mini-check, .bookmark")?.textContent ?? "";
      const tick = async (p: Page, n: number) => { const box = await until(`a box at step ${n}`, () => steps(p)[n - 1]?.querySelector<HTMLInputElement>("input")); await acting(async () => { box.click(); }); };

      // Nothing leaves Sam's Mini while he writes.
      await sam.press(/^Shared by your team/);
      await sam.press("New runbook…");
      const box = await until("Sam's dialog", () => dialog("New runbook"));
      const type = async (e: HTMLInputElement | HTMLTextAreaElement | null | undefined, value: string) => acting(async () => { if (!e) throw new Error("no field"); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); });
      const at = (n: number, label: string) => box.querySelector<HTMLTextAreaElement>(`fieldset[aria-label="Step ${n}"] [aria-label="${label}"]`);
      await type(box.querySelector("input"), "Restart the staging queue");
      await type(at(1, "What to do"), "Stop the worker");
      await type(at(1, "Command (optional)"), `echo stopped > ${ran}`);
      await sam.press("Add a step");
      await type(at(2, "What to do"), "Tell the channel");
      await rest(500);
      expect(held.entries()).toEqual([]);
      await sam.press("Share with Studio");
      await until("the runbook", () => held.entries().length === 1);
      expect(held.entries()[0]?.value).toEqual({ v: 1, kind: "runbook", by: "Sam", at: expect.any(Number), title: "Restart the staging queue", steps: [{ id: expect.any(String), text: "Stop the worker", command: `echo stopped > ${ran}` }, { id: expect.any(String), text: "Tell the channel", command: "" }] });

      // Kim opens it, which names it to Mini, and has the command at her own prompt. It waits for her Enter.
      await kim.press("Shared by your team, 1 new");
      await kim.press(/Restart the staging queue/);
      await until("Kim's steps", () => steps(kim).length === 2);
      expect(names.mock.lastCall?.[0]).toEqual({ key: held.entries()[0]?.id, title: "Restart the staging queue" });
      expect(kim.root.textContent).not.toContain("Stop sharing");
      await acting(async () => { [...kim.root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Put at the prompt: step 1")?.click(); });
      await until("the command at Kim's prompt", async () => (await kim.screen()).includes("echo stopped"));
      await rest(700);
      expect(existsSync(ran)).toBe(false);
      expect(await sam.screen()).not.toContain("echo stopped");
      expect(held.entries()).toHaveLength(1);
      await kim.type("\r");
      await until("it to run", () => existsSync(ran));

      // Each ticks a step, and all three see who did which.
      await tick(kim, 1);
      await until("Kim's tick for Sam", () => said(sam, 1).startsWith("Done: 1. Stop the workerKim, "));
      await tick(sam, 2);
      await until("Sam's tick for Kim", () => said(kim, 2).startsWith("Done: 2. Tell the channelSam, "));
      const key = held.entries().find((e) => e.id.startsWith("b~"))?.id ?? "";
      await acting(async () => { links.mock.lastCall?.[0](key); });
      await until("both for Vic", () => vic.root.textContent?.includes("All done, 2 steps") && said(vic, 1).includes("Kim, "));
      expect(steps(vic).flatMap((s) => [...s.querySelectorAll("input")])).toEqual([]);
      expect(vic.button("Start over")).toBeUndefined();

      // A changed app cannot tick as somebody else.
      const changed = await rawRoom(mk), sams = held.entries().find((e) => e.id.startsWith("t~") && e.by === t.of("Sam").id), kims = held.entries().find((e) => e.id.startsWith("t~") && e.by === t.of("Kim").id);
      if (!sams || !kims) throw new Error("no ticks");
      const forged = kims.id.replace(t.of("Kim").id, t.of("Sam").id);
      await changed.update(forged, sams.value);
      await until("the forged tick at the Portal", () => held.entries().some((e) => e.id === forged));
      expect(said(vic, 1)).not.toContain("Sam");
      changed.close();

      // Kim leaves a note on a step: nothing goes while she writes, and then what stands in the field does.
      await kim.press("Add a note to step 1");
      await type(await until("Kim's field", () => kim.root.querySelector<HTMLTextAreaElement>(".noteform textarea")), "Used port 8081");
      await rest(500);
      expect(held.entries().filter((e) => e.id.startsWith("n~"))).toEqual([]);
      await kim.press("Share with Studio");
      const note = await until("the note", () => held.entries().find((e) => e.id.startsWith("n~")));
      expect(note).toMatchObject({ by: t.of("Kim").id, value: { v: 1, kind: "note", by: "Kim", at: expect.any(Number), run: "", text: "Used port 8081" } });
      await until("the note for Vic", () => steps(vic)[0]?.textContent?.includes("Used port 8081Kim, "));
      expect(vic.button(/note/)).toBeUndefined();

      await sam.press("Start over");
      await until("a fresh run-through for Kim", () => kim.root.textContent?.includes("0 of 2 done") && kim.root.textContent.includes("Started over by Sam"));
      // What the one before left, for everyone, and nothing of what a terminal printed or ran.
      await until("the record for Vic", () => vic.root.querySelector(".bookruns")?.textContent?.includes("Today, by Kim and Sam, all 2 steps, 1 note"));
      await until("last time's word for Sam", () => steps(sam)[0]?.textContent?.includes("Last time, Kim: Used port 8081"));
      expect(JSON.stringify(held.entries().filter((e) => e.id.startsWith("h~")))).not.toMatch(/echo|stopped|Stop the worker/);
      await sam.press("Stop sharing");
      await until("Vic to be told", () => vic.root.textContent?.includes("This is no longer shared"));
      await until("the Portal to hold the runbook no more", () => !JSON.stringify(held.entries()).includes("Stop the worker"));
    } finally { for (const p of pages.splice(0)) await p.leave(); watch?.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);

  it("Sam plans a runbook with his own Schedule, Kim and Vic see when, and what his Schedule has now reaches them only on his press", async () => {
    const SCHEDULE = "dev.mini.schedule", HOUR = 3_600_000;
    const t = await team({ people: PEOPLE, apps: [APP, SCHEDULE] });
    const rooms: { close(): void }[] = [];
    try {
      const [ms, mk, mv, schedule] = await Promise.all([...["Sam", "Kim", "Vic"].map((n) => t.of(n).mini(APP)), t.of("Sam").mini(SCHEDULE)]) as [Mini, Mini, Mini, Mini];
      const held = await rawRoom(mv), k = await openShareRoom(mk.collab);
      if (!k) throw new Error("no room");
      rooms.push(held, k);
      const { key } = await k.shareRunbook({ title: "Rotate the keys", steps: [{ id: "a", text: "Make a new one", command: "make key" }, { id: "b", text: "Revoke the old one", command: "" }] });
      // Schedule's window is not here: what it is handed is what Sam's own press in it would keep.
      const handed = vi.spyOn(ms.intents, "send").mockResolvedValue({ ok: true } as never);
      const sam = await pageOf(ms), vic = await pageOf(mv);
      for (const p of [sam, vic]) await p.shell();
      await sam.press(/^Shared by your team/);
      await sam.press(/^Rotate the keys/);
      await sam.press("Plan a time…");
      const box = await until("Sam's dialog", () => dialog("Plan a time"));
      expect(box.textContent).toContain("Then Schedule opens with a new event: this runbook’s name, this time and a link back to it.");
      expect(held.entries().filter((e) => e.id.startsWith("d~"))).toEqual([]);
      await sam.press("Plan it for Studio");
      const entry = await until("the plan", () => held.entries().find((e) => e.id.startsWith("d~")));
      expect(entry).toMatchObject({ by: t.of("Sam").id, value: { v: 1, kind: "plan", by: "Sam" } });
      const { when } = entry.value as { when: number };
      const sent = await until("what Schedule is handed", () => handed.mock.lastCall?.[0]) as { data: { title: string; start: number; back: object } };
      expect(sent).toEqual({ intent: "create.event", beside: true, data: { title: "Rotate the keys", start: when, back: { view: "main", params: { runbook: key, project: "" } } } });
      expect(JSON.stringify(sent)).not.toMatch(/Make a new one|make key/);
      await until("Kim to have it", () => k.runbooks()[0]?.plans[0]?.when === when);

      // As Schedule's form keeps it: the event in Sam's own calendar, and where it is from on his device.
      const events = await schedule.collab.room<{ title: string; start: number; end: number }>("schedule"), event = { title: sent.data.title, kind: "build", start: when, end: when + HOUR, host: schedule.collab.scope().self, attendees: [] };
      rooms.push(events);
      await events.update("rotate", event);
      await schedule.cap("storage.kv", "set", { key: "schedule.origins.v1", value: [["rotate", { app: APP, title: "Rotate the keys", back: sent.data.back }]] });
      const back = async () => { await rest(1100); await acting(async () => { window.dispatchEvent(new Event("focus")); }); };
      await back();
      await until("Sam's own event to be known", () => sam.button("Open it in Schedule"));
      await vic.press(/^Shared by your team/);
      await until("the plan in Vic's list", () => /Planned for .*, by Sam/.test(vic.root.textContent ?? ""));
      await vic.press(/^Rotate the keys/);
      await until("the plan on Vic's runbook", () => /Planned for .* your time, by Sam/.test(vic.root.textContent ?? ""));
      for (const words of ["Plan a time…", "Take your plan off", "Add it to your Schedule…"]) expect(vic.button(words)).toBeUndefined();

      // Moved in Schedule. The team has the old time until Sam says so.
      await events.update("rotate", { ...event, start: when + 2 * HOUR, end: when + 3 * HOUR });
      await back();
      await until("the other time", () => sam.root.textContent?.includes("Your Schedule has it for"));
      expect(k.runbooks()[0]?.plans[0]?.when).toBe(when);
      await sam.press(/^Tell Studio/);
      await until("Kim to have the new time", () => k.runbooks()[0]?.plans[0]?.when === when + 2 * HOUR);

      // Deleted there: the plan stands, and Sam can take it off.
      await events.remove("rotate");
      await back();
      await until("the offer to add it", () => sam.button("Add it to your Schedule…"));
      expect(k.runbooks()[0]?.plans).toHaveLength(1);
      await sam.press("Take your plan off");
      await until("no plan for Kim", () => k.runbooks()[0]?.plans.length === 0);
      await until("no plan for Vic", () => !vic.root.textContent?.includes("Planned for"));

      // Kim plans it too, and it stands until it was run through, by whoever.
      await k.plan(key, when);
      await until("Kim's plan for Vic", () => /by Kim/.test(vic.root.querySelector(".bookplans")?.textContent ?? ""));
      for (const s of k.runbooks()[0]?.steps ?? []) await k.tick(key, s.id, true);
      await until("it to be done with for Vic", () => !vic.root.textContent?.includes("Planned for"));
    } finally { for (const p of pages.splice(0)) await p.leave(); for (const r of rooms) r.close(); await t.end(); }
  }, 120_000);
});

// ---- the page

type Act = (f: () => Promise<void>) => Promise<unknown>;
interface Page {
  root: HTMLElement;
  button(name: string | RegExp): HTMLButtonElement | undefined;
  press(name: string | RegExp): Promise<void>;
  /** The shell has shown its prompt. */
  shell(): Promise<void>;
  type(keys: string): Promise<void>;
  session(): Promise<PtySession | undefined>;
  /** What stands in the terminal. */
  screen(): Promise<string>;
  leave(): Promise<void>;
}
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
const dialog = (title: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.textContent?.includes(title));
const field = (scope: HTMLElement, label: string) => {
  const l = [...scope.querySelectorAll("label")].find((x) => x.textContent?.startsWith(label));
  const e = document.getElementById(l?.getAttribute("for") ?? "");
  if (!(e instanceof HTMLTextAreaElement)) throw new Error(`no field ${label}`);
  return e;
};
let acting: Act = async (f) => f();
const write = (scope: HTMLElement, label: string, value: string) => acting(async () => { const e = field(scope, label); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); });

/** Terminal's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini): Promise<Page> {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  acting = act as Act;
  const root = document.createElement("div");
  root.dataset.page = "";
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  // Dialogs and menus stand beside the page; one person has one open at a time where it matters.
  const button = (want: string | RegExp) => [root, ...document.body.querySelectorAll(":scope > :not([data-page])")]
    .flatMap((at) => [...at.querySelectorAll("button")]).find((b) => (typeof want === "string" ? name(b) === want : want.test(name(b))));
  const session = async () => (await mini.pty.list())[0];
  const id = async () => { const s = await session(); if (!s) throw new Error("no session"); return s.id; };
  const page: Page = {
    root, button, session,
    press: async (want) => { const b = await until(`button ${want}`, () => { const x = button(want); return x && !x.disabled ? x : undefined; }).catch((e) => { throw new Error(`${e.message}\n${document.body.textContent?.slice(0, 3000)}`); }); await act(async () => { b.click(); }); },
    shell: async () => { await until("a shell with its prompt", async () => (await session())?.commandRunning === false, 30000); },
    type: async (keys) => mini.pty.write(await id(), keys),
    screen: async () => (await mini.pty.snapshot(await id())).text,
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
  };
  pages.push(page);
  return page;
}
