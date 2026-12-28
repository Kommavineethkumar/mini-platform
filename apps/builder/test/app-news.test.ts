// @vitest-environment happy-dom
// What is new in a version (core/app/news.ts, docs/design/builder-updates.md): its maker's words go with the package, and the
// installed page shows them once to someone who used an earlier version.
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { MAX_NEWS, NEWS_KEY, newsLine, newsStart, newsText, notesFor, reviveNotes } from "../src/core/app/news";
import { draftOf } from "../src/core/blueprints";
import { givenVersion, newsToTell, putBack, reviveSent } from "../src/core/published";
import { sendingOf } from "../src/core/sending";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { openInstalledPage } from "./installedPage";

const page = (fields: string, more = "") => `<!doctype html><html lang="en"><head><title>Chores</title><script type="application/json" data-mini-tables>{"chores":{"one":"chore","title":"title","fields":{"title":"text!",${fields}}}}</script></head><body><main class="page"><h1>Chores</h1>${more}</main><script>mini.table("chores").all();</script></body></html>`;
const ONE = page('"done":"yesno"'), TWO = page('"done":"yesno","dueDate":"date"');
const LS = ["ls:", "tb:"];
const cfg = { version: "1.0.3", key: NEWS_KEY, own: LS, notes: [{ version: "1.0.3", text: "Due dates." }, { version: "1.0.2", text: "Export." }] };

describe("the words", () => {
  it("are one paragraph of a fair length, and what is not a note is left out", () => {
    expect(newsText(" a\n\nb\u0000c ")).toBe("a b c");
    expect(newsText("x".repeat(900))).toHaveLength(MAX_NEWS);
    expect(newsText(7)).toBe("");
    expect(reviveNotes([{ version: "1.0.1", text: " a " }, { version: 1, text: "b" }, null, { version: "1.0.0", text: "" }])).toEqual([{ version: "1.0.1", text: "a" }]);
    expect(reviveNotes("no")).toBeUndefined();
  });
  it("go with those of the versions before, and an empty one says nothing", () => {
    const old = [{ version: "1.0.2", text: "b" }, { version: "1.0.1", text: "a" }];
    expect(notesFor("1.0.3", "c", old).map((n) => n.version)).toEqual(["1.0.3", "1.0.2", "1.0.1"]);
    expect(notesFor("1.0.3", " ", old)).toEqual(old);
    expect(notesFor("1.0.4", "d", notesFor("1.0.3", "c", old))).toHaveLength(3);
  });
  it("start from what the app keeps now, or from what is new on its page", () => {
    expect(newsStart(ONE, TWO)).toBe("New for each chore: due date.");
    expect(newsStart(ONE, page('"done":"yesno"', "<button>Export</button>"))).toBe("New: “Export”.");
    expect(newsStart(ONE, ONE)).toBe("");
    expect(newsStart(ONE, page('"done":"yesno"', "<!-- x -->"))).toBe("");
  });
});

/** The page of someone who has `kept` in the app's storage. */
async function opened(kept: Record<string, unknown>, over: Partial<typeof cfg> = {}) {
  const win = new Window();
  win.document.body.innerHTML = '<main class="page"><h1>Chores</h1></main>';
  const cap = async (op: string, a: Record<string, unknown>) => {
    if (op === "get") return { value: kept[String(a.key)] ?? null };
    if (op === "set") { kept[String(a.key)] = a.value; return { ok: true }; }
    if (op !== "getPrefix") throw new Error(`no ${op}`);
    return { entries: Object.entries(kept).filter(([k]) => k.startsWith(String(a.prefix))).map(([key, value]) => ({ key, value })) };
  };
  // As in the package: nothing outside its own body.
  await (new Function(`return (${newsLine.toString()})`)() as typeof newsLine)(win as never, { ...cfg, ...over }, cap);
  const line = () => win.document.querySelector("mini-news")?.shadowRoot;
  return { win, line, said: () => [...line()?.querySelectorAll("div, li") ?? []].map((e) => e.textContent), ok: () => line()?.querySelector("button")?.click() };
}

describe("the line in the app", () => {
  it("shows what came since the version the person read of, until they press Got it", async () => {
    const kept: Record<string, unknown> = { [NEWS_KEY]: "1.0.2", "ls:app": "x" };
    const a = await opened(kept);
    expect(a.said()).toEqual(["New since you were last here Due dates."]);
    expect(a.win.document.querySelector(".page")?.firstElementChild?.tagName).toBe("MINI-NEWS");
    expect((await opened(kept)).said()).toHaveLength(1);
    a.ok();
    expect(a.line()).toBeUndefined();
    expect(kept[NEWS_KEY]).toBe("1.0.3");
    expect((await opened(kept)).line()).toBeUndefined();
  });
  it("leaves the keyboard on the app's page when it goes", async () => {
    const a = await opened({ [NEWS_KEY]: "1.0.2" }), page = a.win.document.querySelector(".page");
    (a.line()?.querySelector("button") as unknown as HTMLElement | undefined)?.focus();
    a.ok();
    expect(a.win.document.activeElement).toBe(page);
    (page as unknown as HTMLElement).blur();
    expect(page?.hasAttribute("tabindex")).toBe(false);
  });
  it("lists more than one for who missed a version", async () => {
    expect((await opened({ [NEWS_KEY]: "1.0.0" })).said().slice(1)).toEqual(["Due dates.", "Export."]);
  });
  it("tells a person who is new to the app nothing, and them the next time", async () => {
    const kept: Record<string, unknown> = {};
    expect((await opened(kept)).line()).toBeUndefined();
    expect(kept[NEWS_KEY]).toBe("1.0.3");
    const next = await opened(kept, { version: "1.0.10", notes: [{ version: "1.0.10", text: "Sort." }, ...cfg.notes] });
    expect(next.said()).toEqual(["New since you were last here Sort."]);
  });
  it("tells someone who has things in the app, and read of no version, of them all", async () => {
    expect((await opened({ "tb:chores:1": {} })).said().slice(1)).toEqual(["Due dates.", "Export."]);
  });
  it("comes back when the app writes its page again", async () => {
    const a = await opened({ [NEWS_KEY]: "1.0.2" });
    a.win.document.body.innerHTML = '<main class="page"></main>';
    await a.win.happyDOM.waitUntilComplete();
    expect(a.said()).toHaveLength(1);
    a.ok();
    a.win.document.body.innerHTML = "";
    await a.win.happyDOM.waitUntilComplete();
    expect(a.line()).toBeUndefined();
  });
  it("shows words as words", async () => {
    const a = await opened({ [NEWS_KEY]: "1.0.2" }, { notes: [{ version: "1.0.3", text: "<img src=x>" }] });
    expect(a.said()[0]).toContain("<img src=x>");
    expect(a.line()?.querySelector("img")).toBeNull();
  });
});

const html = (base64: string) => unzipStored(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))["ui/index.html"] ?? "";
async function made(): Promise<Draft> {
  const header = { name: "Chores", description: "Chores.", icon: "check", permissions: [] };
  const app = await commit(undefined, { html: ONE, header, ask: "Chores", status: "done", at: 1 });
  return { ...withApp(draftOf("focus"), app), id: "com.acme.chores-abc123", name: "Chores", version: "1.0.0", surfaces: ["main"] };
}
const out = (d: Draft): Draft => ({ ...d, sent: d.sent?.map((x, i) => (i ? x : { ...x, out: ["shared"] })) } as Draft);
async function changed(d: Draft, to: string, ask: string): Promise<Draft> {
  const app = d.app;
  if (!app) throw new Error("no app");
  return withApp(d, await commit(app, { html: to, ask, status: "done", at: 2 }));
}

describe("a version that is shared", () => {
  it("says what is new where Mini offers the update, and only of the version itself", async () => {
    const listing = (base64: string) => JSON.parse(unzipStored(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))["listing/listing.json"] ?? "null") as { summary: string; whatsNew: string } | null;
    const first = await sendingOf(await made(), { ...await made(), version: "1.0.1" });
    expect(listing(first.base64)).toBeNull();
    let d = out(first.draft);
    d = await changed(d, TWO, "Add a due date");
    d = { ...d, description: `Chores ${"for the whole house ".repeat(20)}` };
    const next = await sendingOf(d, { ...d, version: "1.0.2" }, true, { text: "Due dates.", before: [] });
    const says = listing(next.base64);
    expect(says?.whatsNew).toBe("Due dates.");
    expect(says?.summary.length).toBeLessThanOrEqual(140);
    expect(says?.summary).toMatch(/^Chores for .*…$/);
  });
  it("carries its note, keeps the version it was added here with, and stays the same package when it is shared again", async () => {
    const start = await made(), first = await sendingOf(start, { ...start, version: "1.0.1" });
    expect(newsToTell(first.draft, undefined)).toBeNull();
    let d = out(first.draft);
    expect(newsToTell(d, d.sent?.[0])).toBeNull();
    d = await changed(d, TWO, "Add a due date");
    // Added to this Mini first: no note yet.
    const mine = await sendingOf(d, { ...d, version: "1.0.2" });
    const tell = newsToTell(mine.draft, mine.draft.sent?.[1]);
    expect(tell).toMatchObject({ text: "New for each chore: due date.", asked: ["Add a due date"], before: [] });
    const sent = await sendingOf(mine.draft, { ...mine.draft, version: "1.0.3" }, true, { text: "Give each chore a due date.", before: tell?.before ?? [] });
    expect(sent.draft.version).toBe("1.0.2");
    expect(html(mine.base64)).not.toContain("Give each chore a due date.");
    expect(html(sent.base64)).toContain('"notes":[{"version":"1.0.2","text":"Give each chore a due date."}]');
    // The same words again, and adding it here: the very same package.
    expect((await sendingOf(sent.draft, { ...sent.draft, version: "1.0.3" }, true, { text: "Give each chore a due date.", before: [] })).base64).toBe(sent.base64);
    expect((await sendingOf(sent.draft, { ...sent.draft, version: "1.0.3" })).base64).toBe(sent.base64);
    expect(newsToTell(sent.draft, sent.draft.sent?.[1])?.text).toBe("Give each chore a due date.");
    // Other words: people may have it with the first ones already.
    expect((await sendingOf(sent.draft, { ...sent.draft, version: "1.0.3" }, true, { text: "Due dates!", before: [] })).draft.version).toBe("1.0.3");
    expect(reviveSent(JSON.parse(JSON.stringify(sent.draft.sent)))).toEqual(sent.draft.sent);
  });

  it("never changes once it was given to someone or waits for an admin", async () => {
    const start = await made(), first = await sendingOf(start, { ...start, version: "1.0.1" });
    const asked = { ...first.draft, sent: first.draft.sent?.map((x) => ({ ...x, out: ["asked" as const] })) };
    expect((await sendingOf(asked, { ...asked, version: "1.0.2" })).base64).toBe(first.base64);
    expect((await sendingOf(asked, { ...asked, version: "1.0.2" }, true, { text: "Hello.", before: [] })).draft.version).toBe("1.0.2");
  });

  it("keeps its words when it gets a new number to be added here again", async () => {
    const start = await made(), before = await changed(out((await sendingOf(start, { ...start, version: "1.0.1" })).draft), TWO, "Add a due date");
    const told = await sendingOf(before, { ...before, version: "1.0.2" }, true, { text: "Due dates.", before: [] });
    // Not given to anyone yet: the words are the new number's. Given: whoever read them is not told twice.
    expect((await sendingOf(told.draft, { ...told.draft, version: "1.0.3" }, false)).draft.sent?.[0]?.news).toEqual([{ version: "1.0.3", text: "Due dates." }]);
    expect((await sendingOf(out(told.draft), { ...told.draft, version: "1.0.3" }, false)).draft.sent?.[0]?.news).toEqual([{ version: "1.0.2", text: "Due dates." }]);
  });

  it("does not tell of what was taken out again by going back", async () => {
    const start = await made(), first = out((await sendingOf(start, { ...start, version: "1.0.1" })).draft);
    const next = await changed(first, TWO, "Add a due date");
    const second = out((await sendingOf(next, { ...next, version: "1.0.2" }, true, { text: "Due dates.", before: [] })).draft);
    expect(newsToTell(await changed(second, page('"done":"yesno","dueDate":"date","who":"text"'), "Add who"), givenVersion(second))?.before).toEqual([{ version: "1.0.2", text: "Due dates." }]);
    const back = await putBack(second, "1.0.1");
    expect(newsToTell(back, givenVersion(back))).toMatchObject({ before: [], text: "" });
    expect(newsToTell(await changed(back, page('"done":"yesno","who":"text"'), "Add who"), givenVersion(back))?.before).toEqual([]);
  });
});

it("the installed page asks its own storage, tells the person, and keeps that they read it", async () => {
  const start = await made(), d = out((await sendingOf(start, { ...start, version: "1.0.1" })).draft), now = await changed(d, TWO, "Add a due date");
  const { base64 } = await sendingOf(now, { ...now, version: "1.0.2" }, true, { text: "Due dates.", before: [] });
  const kept: Record<string, unknown> = { [NEWS_KEY]: "1.0.1" };
  const app = openInstalledPage(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), "http://127.0.0.1:7561/apps/x/ui/index.html", { postMessage() {} }, async (url, init) => {
    const op = String(url).split("/cap/storage.kv/")[1], a = JSON.parse(String(init?.body ?? "{}")) as { key?: string; value?: unknown };
    if (op === "set" && a.key === NEWS_KEY) kept[NEWS_KEY] = a.value;
    return new Response(JSON.stringify(op === "get" ? { value: kept[String(a.key)] ?? null } : { entries: [], keys: [] }));
  });
  app.hear({ mini: 1, type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1" });
  const line = () => app.find("mini-news")?.shadowRoot;
  await vi.waitFor(() => expect(line()?.textContent).toContain("Due dates."));
  (line()?.querySelector("button") as HTMLButtonElement | null)?.click();
  await vi.waitFor(() => expect(kept[NEWS_KEY]).toBe("1.0.2"));
  await app.close();
});
