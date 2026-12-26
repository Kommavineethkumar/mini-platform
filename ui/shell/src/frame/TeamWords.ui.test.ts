// @vitest-environment happy-dom
// A team's own words, in the shell against a small stand-in for the Portal: looking one up, asking, explaining, pasting a list, and
// what the command bar and the welcome say. state/teamWords.e2e.test.ts does the same with two people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { connection, contexts, eventTaps, paletteOpen, status, toasts } from "../state/store";
import { wordId, wordValue } from "../state/teamWords";
import { keepWord, lookWords, openWords, resetWordsForTests, teamWords, wireWords, wordsIn, wordsScope, wordsSheet } from "../state/teamWordsStore";
import { must } from "../testSupport";
import { paletteCommands, runCommand } from "./commands";
import { TeamWordsDialog } from "./TeamWordsDialog";

type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ room: {} as Record<string, Entry>, seq: 0, posts: [] as number[], down: false, before: null as (() => void) | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "no" } as never);
    if (!/\/collab\/workspace\/acc%2Fws\/words(\/ops)?\?/.test(path)) return { head: 0, entries: {} };
    if (method === "GET") return { head: portal.seq, entries: structuredClone(portal.room) };
    portal.before?.(); portal.before = null;
    portal.posts.push(body?.ops.length ?? 0);
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (portal.room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") portal.room[op.id] = { value: structuredClone(op.value), seq: portal.seq, by: "u_me", at: Date.now() }; else delete portal.room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, portal: async () => ({}) } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => must(document.querySelector<HTMLElement>("[role=dialog]"), "dialog");
const button = (name: string) => [...dialog().querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (name: string) => { await act(async () => { must(button(name), name).click(); }); await flush(); };
const field = (label: string) => must(dialog().querySelector<HTMLInputElement>(`[aria-label="${label}"]`) ?? [...dialog().querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.parentElement?.querySelector<HTMLInputElement>("input, textarea"), label);
const type = async (label: string, v: string) => { const el = field(label); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const listed = () => [...dialog().querySelectorAll(".team-words-entry strong")].map((x) => x.textContent);
const alert = () => dialog().querySelector("[role=alert]")?.textContent ?? "";
const put = (id: string, word: string, means?: string, asked?: { id: string; name: string }, by = "u_asha", name = "Asha") => { portal.room[`word:${id}`] = { value: wordValue({ word, means, asked }, name), seq: ++portal.seq, by, at: Date.now() }; };
const kept = () => Object.values(portal.room).map((e) => e.value as { word: string; means?: string; asked?: object });
const texts = () => toasts.value.map((t) => t.text);
const start = async () => { await act(async () => { wireWords(); render(h(TeamWordsDialog, {}), root); }); await flush(); };
const open = async (at = {}) => { await act(async () => { openWords(undefined, at); }); await flush(); };
const changed = async () => { await act(async () => { for (const tap of eventTaps) tap({ type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { id: "core/words" } } as never); }); await flush(450); };
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", project: "acc/p" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [{ id: "acc/p", name: "Launch", role }] }] }] }],
}) as never;

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetWordsForTests(); Object.assign(portal, { room: {}, seq: 0, posts: [], down: false, before: null });
  status.value = "online" as never; connection.value = "online"; toasts.value = []; paletteOpen.value = false; contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); resetWordsForTests(); });

describe("looking a word up", () => {
  it("is done by typing it in the command bar, also from a project, and the row says what it means", async () => {
    put("a", "NPI", "New product\nintroduction"); put("b", "GTM", "Go to market"); put("c", "Zed", undefined, { id: "u_asha", name: "Asha" });
    await start();
    const rows = paletteCommands().filter((c) => c.name.startsWith("starter.word:"));
    expect(rows.map((r) => [r.title, r.sub])).toEqual([["GTM", "Go to market"], ["NPI", "New product introduction"]]);
    await act(async () => { runCommand(rows[1].name); }); await flush();
    expect([field("Look up a word").value, listed()]).toEqual(["NPI", ["NPI"]]);
    expect(dialog().querySelector(".team-words-entry p")?.textContent).toBe("New product\nintroduction");
    await type("Look up a word", "market");
    expect(listed()).toEqual(["GTM"]);
    await type("Look up a word", "");
    // What waits for an answer stands first.
    expect(listed()).toEqual(["Zed", "GTM", "NPI"]);
  });

  it("marks them where they are used until that is switched off, which this computer remembers", async () => {
    await start(); await open();
    const box = () => dialog().querySelector<HTMLInputElement>("input[type=checkbox]");
    // Nothing to mark yet.
    expect(box()).toBeNull();
    put("a", "NPI", "New product introduction"); await changed();
    const here = must(wordsSheet.value).scope;
    expect([must(box()).checked, wordsIn(here)?.length, wordsIn({ ...here, workspaceId: "acc/other" }), wordsIn({ ...here, workspaceId: "ws" })?.length]).toEqual([true, 1, null, 1]);
    await act(async () => { must(box()).click(); });
    expect([must(box()).checked, wordsIn(here), localStorage.getItem("mini.words.mark.v1")]).toEqual([false, null, "off"]);
    await act(async () => { must(box()).click(); });
    expect([wordsIn(here)?.length, localStorage.getItem("mini.words.mark.v1")]).toEqual([1, null]);
  });

  it("reads only, for somebody who may not write here", async () => {
    contexts.value = tree("viewer"); put("a", "NPI", "New product introduction"); put("c", "Zed", undefined, { id: "u_asha", name: "Asha" });
    await start(); await open({ find: "xyz" });
    expect([...dialog().querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent).filter((t) => t !== "Close")).toEqual([]);
    expect(dialog().querySelector(".team-words-none")?.textContent).toBe("Nothing here is about “xyz”.");
    await vi.waitFor(() => expect(dialog().querySelector("[role=status]")?.textContent).toBe("Nothing here is about “xyz”."), { timeout: 2000 });
    expect(texts()).toEqual([]);
  });

  it("says when the list cannot be read, and reads it again", async () => {
    portal.down = true;
    await start(); await open();
    expect(dialog().textContent).toContain("Mini could not read this list");
    portal.down = false; put("a", "NPI", "New product introduction");
    await click("Try again");
    expect(listed()).toEqual(["NPI"]);
  });
});

describe("asking and explaining", () => {
  it("asks for a word that is not there, and tells the one who asked when it is explained", async () => {
    await start(); await open({ find: "NPI" });
    await click("Ask your team what “NPI” means");
    expect(kept()).toEqual([{ v: 1, word: "NPI", asked: { id: "u_me", name: "Ben" }, byName: "Ben" }]);
    expect(dialog().textContent).toContain("You asked");
    expect(button("Ask your team what “NPI” means")).toBeUndefined();
    toasts.value = [];
    const id = Object.keys(portal.room)[0];
    put(id.slice(5), "NPI", "New product introduction", { id: "u_me", name: "Ben" });
    await changed(); await changed();
    expect(texts()).toEqual(["Asha explained “NPI”"]);
    // Not again in a new window either.
    resetWordsForTests(); toasts.value = []; await start();
    expect([teamWords.value?.length, texts()]).toEqual([1, []]);
  });

  it("tells the others of a question once, and one press brings up the form for it", async () => {
    put("c", "Zed", undefined, { id: "u_cal", name: "Cal" }, "u_cal", "Cal");
    await start();
    expect(texts()).toEqual(["Cal asks what “Zed” means"]);
    await act(async () => { must(toasts.value[0].onAction)(); }); await flush();
    expect(dialog().textContent).toContain("What does “Zed” mean?");
    expect(document.activeElement).toBe(field("What it means"));
    await click("Explain it");
    expect(alert()).toContain("Write what “Zed” means.");
    await type("What it means", "The last letter");
    await click("Explain it");
    expect(kept()).toEqual([{ v: 1, word: "Zed", means: "The last letter", asked: { id: "u_cal", name: "Cal" }, byName: "Ben" }]);
    expect(texts().at(-1)).toBe("Cal is told what “Zed” means");
    // Undo asks again.
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(kept()[0]).not.toHaveProperty("means");
  });

  it("counts several questions in one line", async () => {
    for (const w of ["A1", "B2", "C3"]) put(w, w, undefined, { id: "u_cal", name: "Cal" }, "u_cal", "Cal");
    await start();
    expect(texts()).toEqual(["3 words wait for somebody to explain them"]);
  });
});

describe("the list", () => {
  it("adds a word, refuses one that is there, changes it, and takes it out with a way back", async () => {
    await start(); await open();
    await click("Add a word");
    await click("Add the word");
    expect(alert()).toContain("Write the word first.");
    await type("The word", "NPI"); await type("What it means", "New product introduction");
    await click("Add the word");
    expect(listed()).toEqual(["NPI"]);
    await click("Add a word"); await type("The word", "npi"); await type("What it means", "Another"); await click("Add the word");
    expect(alert()).toContain("“NPI” is in the list already. Change that one instead.");
    await click("Back to the list");
    await click("Change what NPI means");
    expect(must(button("Save the change")).disabled).toBe(true);
    await click("Take it out");
    expect([kept(), texts().at(-1)]).toEqual([[], "“NPI” is out of the list"]);
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(listed()).toEqual(["NPI"]);
  });

  it("adds a word once when two people do at the same moment, and says whose came first", async () => {
    const id = wordId([], "npi", () => "x"), scope = () => must(wordsScope.value);
    await start();
    portal.before = () => { put(id.slice(5), "NPI", "New product introduction"); };
    await expect(keepWord(scope(), "npi", "Something else", null)).rejects.toThrow("“NPI” is in the list already. Change that one instead.");
    expect(kept().map((w) => w.means)).toEqual(["New product introduction"]);
    // It says something else since, so the word is free again.
    put(id.slice(5), "NPD", "New product development");
    await lookWords(true);
    await keepWord(scope(), "NPI", "New product introduction", null);
    expect(kept().map((w) => w.word)).toEqual(["NPD", "NPI"]);
  });
  it("shows what a teammate wrote meanwhile, and the next save goes over that", async () => {
    put("a", "NPI", "Old");
    await start(); await open(); await click("Change what NPI means");
    await type("What it means", "Mine");
    portal.before = () => put("a", "NPI", "Theirs");
    await click("Save the change");
    expect(alert()).toContain("A teammate changed this word");
    expect(dialog().textContent).toContain("Asha has just written: “Theirs”");
    await click("Save the change");
    expect(kept().map((w) => w.means)).toEqual(["Mine"]);
  });

  it("takes a list in one go, in parts the Portal takes, and leaves what the team has", async () => {
    put("a", "NPI", "Ours");
    await start(); await open(); await click("Add a list…");
    expect(must(button("Add the words")).disabled).toBe(true);
    await type("Your list", `NPI: Theirs\nnothing here\n${Array.from({ length: 60 }, (_, i) => `W${i}: Word ${i}`).join("\n")}`);
    expect(dialog().querySelector("[role=status]")?.textContent).toBe("And 54 more. “NPI” is in the list already and stays as it is. This line has no meaning: “nothing here”.");
    await click("Add 60 words");
    expect([portal.posts, kept().length, kept().find((w) => w.word === "NPI")?.means]).toEqual([[50, 10], 61, "Ours"]);
    expect(texts().at(-1)).toBe("60 words added");
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(kept().map((w) => w.word)).toEqual(["NPI"]);
  });

  it("closes, and belongs to nobody without a team", async () => {
    await start(); await open(); await click("Close");
    expect(wordsSheet.value).toBeNull();
    contexts.value = { ...(tree() as object), active: { workspace: "local:me" } } as never;
    expect([teamWords.value, paletteCommands().find((c) => c.name === "teamWords")?.available()]).toEqual([null, false]);
  });
});
