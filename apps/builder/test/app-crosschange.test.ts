// @vitest-environment happy-dom
// `mini.change` (core/app/crossChange.ts): one made app adds, changes or removes a record in another. What is offered, refused and asked, what
// the manifest names, and what the page does when the other app's records are shared with a team or the person said no.
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { CHANGE_REASON, invokeCapability, type ListedAction, MAX_CHANGES, readCatalog, reachedActions, usesLine } from "../src/core/app/crossApp";
import { addedChanges, briefedChanges, CHANGE_TOKEN_BUDGET, changeCatalog, changeProblems, changeText } from "../src/core/app/crossChange";
import { failedWords } from "../src/core/app/failedWords";
import { estimateTokens } from "../src/core/app/prompt";
import { recordManifestActions } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import type { Draft } from "../src/core/types";

// The actions that a made app's own tables give it, as the host lists them.
const TABLES = [{ name: "clients", one: "client", many: "clients", title: "name", fields: [{ name: "name", label: "Name", type: "text", required: true }, { name: "city", label: "City", type: "text" }] }];
const LISTED = recordManifestActions("local.crm", "CRM", TABLES as never).map((a) => ({ ...a, appName: "CRM" })) as unknown as ListedAction[];
const CHANGES = changeCatalog([...LISTED, { id: "notes.create.v1", title: "Create a note", appName: "Notes", sideEffect: "local", handler: "worker" }]);
const ADD = "local.crm.clients.add.v1", REMOVE = "local.crm.clients.remove.v1";
const page = (script: string, before = "") => `<!doctype html><html><head></head><body><p id="list"></p>${before}<script>${script}</script></body></html>`;
const SEND = `document.getElementById("list").onclick = async function () { try { const out = await mini.change("${ADD}", { name: "Ada" }); this.textContent = out.item.name; } catch (e) { this.textContent = e.message; } };`;
const draft = (html: string): Draft => ({ ...draftOf("focus"), app: { html, header: { name: "Visits", description: "Visits.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } });

describe("what an app may change in another", () => {
  it("offers one record at a time of apps made here, never its own and never one of Mini's apps", () => {
    expect(CHANGES.map((a) => a.id)).toEqual([ADD, "local.crm.clients.update.v1", REMOVE]);
    expect(changeCatalog(LISTED, "local.crm")).toEqual([]);
    expect(readCatalog(LISTED).map((a) => a.id)).toEqual(["local.crm.clients.list.v1"]);
  });
  it("tells the models only when the request is about it, within its room", () => {
    const text = changeText(CHANGES, "when a visit is done add the client to my CRM");
    expect(text).toContain(`- ${ADD}: Add a client to CRM. Input: name* string, city string.`);
    expect(text).toContain("Mini asks the person the first time.");
    expect(estimateTokens(text)).toBeLessThanOrEqual(CHANGE_TOKEN_BUDGET + 60);
    expect([changeText(CHANGES, "a pomodoro timer"), changeText([], "my clients"), changeText(undefined, "my clients")]).toEqual(["", "", ""]);
    expect(changeText(CHANGES, "make it blue", page(SEND))).toContain(ADD);
    expect(briefedChanges(`MINI: mini.change ${ADD} { name }`, CHANGES)).not.toContain(REMOVE);
  });
  it("is refused when built, unknown, too many or in a job, and stays when it was there before", () => {
    const codes = (script: string, before?: string) => changeProblems(page(script), CHANGES, before).map((p) => p.code);
    expect(codes(SEND)).toEqual([]);
    expect(codes("mini.change(id, {})")).toEqual(["change.dynamic"]);
    expect(codes('mini.change("notes.create.v1", {})')).toEqual(["change.unknown"]);
    expect(codes('mini.change("local.crm.clients.list.v1", {})')).toEqual(["change.unknown"]);
    const many = Array.from({ length: MAX_CHANGES + 1 }, (_, n) => `mini.change("local.a${n}.b.add.v1", {});`).join("");
    expect(codes(many, page(many))).toEqual(["change.many"]);
    expect(changeProblems(page(SEND), undefined, page(SEND))).toEqual([]);
    expect(changeProblems(page(SEND), undefined)[0]?.message).toContain("No other app made here");
    expect(failedWords(changeProblems(page("mini.change(a);"), CHANGES)[0], true)).toBe("The app wants to change something in another app that it can't.");
    const job = `<script type="text/mini-job" id="a" data-title="A" data-daily="08:30">await mini.change("${ADD}", { name: "x" }); return "ok";</script>`;
    const found = (html: string) => checkApp(html, { icon: "list" }).filter((p) => p.severity === "error").map((p) => p.code);
    expect([found(page(SEND)), found(page("x();", job)), found(page(`mini?.change("${ADD}", {});`))]).toEqual([[], ["app.job"], ["html.mini-call"]]);
  });
  it("is asked about before the app is kept, and named in the manifest with what a team's records need", () => {
    expect(usesLine(addedChanges(undefined, page(SEND), CHANGES))).toBe('It lets the app do "Add a client to CRM". Mini asks you the first time.');
    expect(addedChanges(page(SEND), page(SEND), CHANGES)).toEqual([]);
    expect(reachedActions(page(SEND))).toEqual([ADD, "local.crm.clients.change-shared.v1"]);
    expect(reachedActions(page(`mini.change("${REMOVE}", { id: "1" })`))).toEqual([REMOVE, "local.crm.clients.remove-shared.v1"]);
    expect(invokeCapability(page(SEND))[0]?.reason).toBe(CHANGE_REASON);
    expect(JSON.stringify(draftToManifest(draft(page(SEND))).capabilities)).toContain(ADD);
  });
});

describe("in the page", () => {
  async function run(cap: (capability: string, op: string, args: { action?: string; input?: unknown }) => Promise<unknown>, preview = false) {
    const win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" }), html = page(SEND);
    new Function("window", appBootSource(surfacesOf(html), html))(win);
    const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(f: (l: unknown, s: unknown, m: Record<string, (...a: unknown[]) => Promise<unknown>>) => unknown): Promise<void> } }).__mb;
    mb.kv({ cap, ...(preview ? { dump: () => ({}) } : {}) });
    let change: ((id: string, input?: unknown) => Promise<unknown>) | undefined;
    await mb.start((_l, _s, m) => { change = m.change as typeof change; });
    if (!change) throw new Error("the page has no mini.change");
    return { change, close: () => win.happyDOM.close() };
  }
  const calls = (cap: ReturnType<typeof vi.fn>) => cap.mock.calls.filter((c) => c[0] === "actions.invoke").map((c) => (c[2] as { action: string }).action);

  it("changes what the app names and nothing else", async () => {
    const cap = vi.fn(async (c: string, _op: string, _args: unknown): Promise<unknown> => (c === "actions.invoke" ? { output: { item: { id: "1", name: "Ada" } } } : { entries: [] }));
    const p = await run(cap);
    expect(await p.change(ADD, { name: "Ada" })).toEqual({ item: { id: "1", name: "Ada" } });
    expect(cap).toHaveBeenCalledWith("actions.invoke", "invoke", { action: ADD, input: { name: "Ada" } });
    await expect(p.change(REMOVE, { id: "1" })).rejects.toThrow("This app may not change that.");
    expect(calls(cap)).toEqual([ADD]);
    await p.close();
  });
  it("goes through the other app's own page when a team shares the records, and passes on a no as it is", async () => {
    const no = new Error("You did not let Visits change “Clients” in CRM.");
    const answer = { [ADD]: new Error("These clients are shared with the workspace. Open CRM to add or change them.") as unknown, "local.crm.clients.change-shared.v1": { output: { item: { id: "9" } } } as unknown };
    const cap = vi.fn(async (c: string, _op: string, args: { action?: string }): Promise<unknown> => {
      if (c !== "actions.invoke") return { entries: [] };
      const said = answer[args.action as keyof typeof answer];
      if (said instanceof Error) throw said;
      return said;
    });
    const p = await run(cap);
    expect(await p.change(ADD, { name: "Ada" })).toEqual({ item: { id: "9" } });
    answer[ADD] = no;
    cap.mockClear();
    await expect(p.change(ADD, { name: "Ada" })).rejects.toBe(no);
    expect(calls(cap)).toEqual([ADD]);
    await p.close();
  });
  it("reaches nothing in Builder's preview, and answers as the other app would", async () => {
    const cap = vi.fn(async (_c: string, _op: string, _args: unknown): Promise<unknown> => ({ entries: [] }));
    const p = await run(cap, true);
    expect(await p.change(ADD, { name: "Ada" })).toEqual({ item: { id: "sample-1", name: "Ada" } });
    expect(calls(cap)).toEqual([]);
    await p.close();
  });
});
