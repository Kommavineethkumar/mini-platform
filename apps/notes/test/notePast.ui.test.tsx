// @vitest-environment happy-dom
// The earlier versions of a team note and the ones somebody deleted, in the real view: the SDK's rooms on one portal.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, on: {} as Record<string, (e: unknown) => void>, revisions: vi.fn(async () => []) }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: mocks.revisions }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return mocks.collab; },
    request: async () => ({}), kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    settings: {}, view: { params: {}, slot: "pane" }, on: (name: string, cb: (e: unknown) => void) => { mocks.on[name] = cb; return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { createCollabRoom, mini } from "@mini/sdk";
import { App } from "../src/App";
import { enter } from "./focus";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const rooms: { close(): void }[] = [];
afterEach(() => { render(null, host); rooms.splice(0).forEach((r) => { r.close(); }); vi.clearAllMocks(); });

const PLAN = "Plan\n\nFood\n- bread\n\nPlaces\n- park";
const tick = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const kept = (kind: "was" | "edit" | "gone", value: Note, who: string, id = `${kind === "gone" ? "g" : "v"}.aaaaaaa${kind}${who.length}`) =>
  [id, { v: 1, kind, of: value.id, value, by: { id: "usr_other", name: who }, at: 5 }] as const;

async function open({ role = "member" as CollabRole, past = [] as (readonly [string, unknown])[], text = PLAN } = {}) {
  const net = sharedNotes();
  net.portal.set("n_a", note("n_a", text));
  net.past.clock = Date.now() - 3_600_000;
  for (const [id, value] of past) net.past.set(id, value);
  const scope = noteScope(role), device = net.device(scope);
  mocks.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
  } as unknown as MiniCollab;
  await act(async () => { render(<App />, host); });
  await tick();
  await act(async () => { host.querySelector<HTMLElement>(".item")?.click(); });
  await tick();
  return { net, device };
}
const button = (name: string | RegExp, root: ParentNode = document) => {
  const said = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (typeof name === "string" ? said(x) === name : name.test(said(x))));
  if (!b) throw new Error(`no button ${name}: ${[...root.querySelectorAll("button")].map(said).join(" | ")}`);
  return b;
};
const press = async (name: string | RegExp, root?: ParentNode) => { const b = button(name, root); await act(async () => { b.focus(); b.click(); }); await tick(); };
const box = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]');
const write = async (text: string) => { const ta = box(); if (!ta) throw new Error("no text box"); await act(async () => { ta.focus(); enter(ta); ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); }); };
const step = async (key: string) => { const s = host.querySelector<HTMLElement>('#note-history [role="slider"]'); await act(async () => { s?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); }); await tick(); };
const at = () => host.querySelector('#note-history [role="slider"]')?.getAttribute("aria-valuetext") ?? "";
const summary = () => host.querySelector(".mk-rewind-sum")?.textContent ?? "";
const saved = (net: Awaited<ReturnType<typeof open>>["net"], text: string) => vi.waitFor(() => expect(net.text("n_a")).toBe(text), { timeout: 3000 }).then(() => tick());
const live = (net: Awaited<ReturnType<typeof open>>["net"]) => Object.values(net.past.entries).filter((e) => !e.tomb).map((e) => e.value as { kind: string; value: Note });

describe("the earlier versions of a team note", () => {
  it("keeps what my edit took away, and says so in History", async () => {
    const { net } = await open();
    await write("Plan\n\nPlaces\n- park");
    await saved(net, "Plan\n\nPlaces\n- park");
    await vi.waitFor(() => expect(live(net).map((v) => [v.kind, v.value.text])).toEqual([["was", PLAN]]));
    await press("History");
    await step("Home");
    expect(summary()).toContain("Before you changed it");
    expect(mocks.revisions).not.toHaveBeenCalled();
  });

  it("brings back one passage and leaves what a teammate wrote since", async () => {
    const { net } = await open({ past: [kept("was", note("n_a", PLAN), "Priya")], text: "Plan\n\nPlaces\n- park\n- river, says Asha" });
    await press("History");
    await step("Home");
    expect(summary()).toContain("Before Priya changed it");
    const rows = [...host.querySelectorAll(".past-passages .since-row")].map((r) => `${r.classList[1]}:${r.querySelector("del")?.textContent ?? r.querySelector(".since-text")?.lastChild?.textContent}`);
    expect(rows).toContain("removed:- bread");
    expect(rows).toContain("added:- river, says Asha");
    await press(/^Bring back: Food/);
    await saved(net, "Plan\n\nFood\n- bread\n\nPlaces\n- park\n- river, says Asha");
    // Only Asha's line is left as a change, with a way to take it out.
    expect(button(/^Take out/).getAttribute("aria-label")).toBe("Take out: - river, says Asha");
    expect(() => button(/^Bring back/)).toThrow();
  });

  it("restores the whole version, and keeps the text it replaced", async () => {
    const { net } = await open({ past: [kept("edit", note("n_a", PLAN), "Priya")], text: "Gone wrong" });
    await press("History");
    await step("Home");
    await press("Whole version");
    expect(host.querySelector(".rev-preview")?.textContent).toBe(PLAN);
    await press("Restore");
    await saved(net, PLAN);
    expect(box()?.value).toBe(PLAN);
    await vi.waitFor(() => expect(live(net).map((v) => v.value.text)).toContain("Gone wrong"));
    expect(at()).toContain("Current version");
  });

  it("does not write over what I typed just before", async () => {
    const { net } = await open({ past: [kept("edit", note("n_a", "Old"), "Priya")] });
    await write(`${PLAN}\n- lake`);
    await saved(net, `${PLAN}\n- lake`);
    await press("History"); await step("Home"); await press("Restore");
    await saved(net, "Old");
    await vi.waitFor(() => expect(live(net).map((v) => v.value.text)).toContain(`${PLAN}\n- lake`));
  });

  it("lets a viewer look, with nothing to press", async () => {
    await open({ role: "viewer", past: [kept("edit", note("n_a", "Old"), "Priya")] });
    await press("History"); await step("Home");
    expect(summary()).toContain("Priya");
    for (const name of ["Restore", "Clear versions", /^(Bring back|Put back|Take out)/]) expect(() => button(name)).toThrow();
  });

  it("clears the versions for everyone, after asking", async () => {
    const { net } = await open({ past: [kept("edit", note("n_a", "my secret"), "Priya"), kept("edit", note("n_b", "other"), "Ben")] });
    await press("History"); await press("Clear versions");
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("removed for everyone in Design");
    await press("Clear versions", dialog ?? undefined);
    await vi.waitFor(() => expect(live(net).map((v) => v.value.text)).toEqual(["other"]));
  });
});

describe("a team note somebody deleted", () => {
  const del = async () => { await press("More"); await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => /^Delete/.test(x.textContent ?? ""))?.click(); }); await tick(); };

  it("is kept before it goes, can be undone from the toast, and says so when asked", async () => {
    const { net } = await open();
    await del();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("For 30 days it can be brought back");
    await press("Delete");
    await vi.waitFor(() => expect(net.text("n_a")).toBeUndefined());
    expect(live(net).map((v) => [v.kind, v.value.text])).toEqual([["gone", PLAN]]);
    await tick();
    expect(mini.ui.toast).toHaveBeenLastCalledWith("Note deleted", "Undo");
    await act(async () => { mocks.on.command?.({ name: "toast.action", args: { action: "Undo" } }); });
    await saved(net, PLAN);
    await vi.waitFor(() => expect(live(net)).toEqual([]));
    expect(host.querySelectorAll(".item")).toHaveLength(1);
  });

  it("offline, Undo brings it back before its removal was ever sent, and it stays for everyone", async () => {
    const { net, device } = await open();
    device.offline();
    await del(); await press("Delete"); await tick(60);
    expect(mini.ui.toast).toHaveBeenLastCalledWith("Note deleted", "Undo");
    await act(async () => { mocks.on.command?.({ name: "toast.action", args: { action: "Undo" } }); });
    await tick(60);
    expect(host.querySelectorAll(".item")).toHaveLength(1);
    await act(async () => { device.back(); });
    await tick(100);
    expect(net.text("n_a")).toBe(PLAN);
  });

  it("is not deleted when no copy could be kept", async () => {
    const { net } = await open();
    net.past.reject = () => ({ code: "storage" });
    await del(); await press("Delete");
    await vi.waitFor(() => expect(host.textContent).toContain("nothing was deleted"));
    expect(net.text("n_a")).toBe(PLAN);
  });

  it("comes back from Recently deleted, for the whole team", async () => {
    const { net } = await open({ past: [kept("gone", note("n_z", "Trip ideas\nsea"), "Priya")] });
    await press("Recently deleted");
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Deleted by Priya, 1 h ago · 3 words");
    await press("Bring back Trip ideas");
    await vi.waitFor(() => expect(net.text("n_z")).toBe("Trip ideas\nsea"));
    await tick();
    expect(dialog?.textContent).toContain("Nothing was deleted in the last 30 days.");
    await vi.waitFor(() => expect(live(net)).toEqual([]));
  });

  const said = (net: Awaited<ReturnType<typeof open>>["net"]) => Object.values(net.comments.entries).filter((e) => !e.tomb).map((e) => (e.value as { text: string }).text);
  const comment = (net: Awaited<ReturnType<typeof open>>["net"], id: string, on: string, text: string) => net.comments.set(`t.${id}`, { t: "thread", v: 1, note: on, about: { quote: "Food", before: "", after: "", at: 6, alone: true }, text, by: { id: "usr_other", name: "Priya" }, at: 5 });

  it("keeps what was said about its words while it can be brought back, and lets go of it when it is deleted for good", async () => {
    const { net } = await open({ past: [kept("gone", note("n_z", "Trip ideas"), "Priya")] });
    net.comments.clock = Date.now() - 3_600_000;
    comment(net, "aaaaaaaa", "n_a", "On the plan"); comment(net, "bbbbbbbb", "n_z", "On the trip");
    await del(); await press("Delete");
    await vi.waitFor(() => expect(net.text("n_a")).toBeUndefined());
    await tick(60);
    expect(said(net)).toEqual(["On the plan", "On the trip"]);
    await press("Recently deleted"); await press("Delete Trip ideas for good"); await press("Delete Trip ideas for good");
    await vi.waitFor(() => expect(said(net)).toEqual(["On the plan"]));
  });

  it("without a way back what was said goes at once", async () => {
    const { net } = await open({ text: `Plan\n${"x".repeat(70 * 1024)}` });
    comment(net, "aaaaaaaa", "n_a", "On the plan");
    await del(); await press("Delete");
    await vi.waitFor(() => expect(net.text("n_a")).toBeUndefined());
    await vi.waitFor(() => expect(said(net)).toEqual([]));
  });

  it("is deleted for good only after a second press", async () => {
    const { net } = await open({ past: [kept("gone", note("n_z", "Trip ideas"), "Priya")] });
    await press("Recently deleted"); await press("Delete Trip ideas for good");
    expect(live(net)).toHaveLength(1);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Nobody can bring it back then");
    await press("Delete Trip ideas for good");
    await vi.waitFor(() => expect(live(net)).toEqual([]));
  });
});
