// @vitest-environment happy-dom
// What the person puts into an app while trying it stays when the app is changed: the page says what it holds after each save that
// follows a press of theirs (core/preview.ts), and the next version opens with it (ui/usePreview.ts), until it is started again.
import { Window } from "happy-dom";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { AppStage } from "../src/ui/PreviewPane";

const page = (words: string) => `<!doctype html><html><head><title>Loans</title></head><body><p>${words}</p><script>localStorage.getItem("loans")</script></body></html>`;

describe("the page of an app that is tried", () => {
  const scripts = (doc: string) => [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
  /** The page in a window of its own, with its storage and what it tells Builder. */
  async function open(o: Partial<Parameters<typeof buildAppDoc>[1]> = {}) {
    const doc = buildAppDoc(page("One"), { theme: "light", ...o }, "c"), win = new Window({ url: "http://localhost:7561/" }), told: Record<string, unknown>[] = [];
    win.document.write(doc.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    (win as unknown as { postMessage: unknown }).postMessage = (m: { payload?: string }) => { if (m.payload) told.push(JSON.parse(m.payload)); };
    new Function("window", scripts(doc)[0] ?? "")(win);
    let storage!: Storage;
    await (win as unknown as { __mb: { start(fn: (s: Storage) => void): unknown } }).__mb.start((s) => { storage = s; });
    await vi.waitFor(() => expect(storage).toBeTruthy());
    return { win, storage, tried: () => told.filter((m) => m.type === "tried") };
  }
  const press = (win: Window) => win.document.body.dispatchEvent(new win.Event("pointerdown", { bubbles: true }));

  it("tells what it holds once the person has pressed something, and nothing of what it fills itself with", async () => {
    const { win, storage, tried } = await open({ tried: true });
    storage.setItem("loans", "[\"an example\"]");
    await new Promise((r) => setTimeout(r, 400));
    expect(tried()).toEqual([]);
    press(win);
    storage.setItem("loans", "[\"Dune\"]");
    await vi.waitFor(() => expect(tried()).toEqual([{ type: "tried", kv: { loans: "[\"Dune\"]" } }]));
  });

  it("lets go of more than fits, and an app tried together says nothing", async () => {
    const big = await open({ tried: true });
    press(big.win);
    for (let i = 0; i < 6; i++) big.storage.setItem(`loans${i}`, "x".repeat(900_000));
    await vi.waitFor(() => expect(big.tried().at(-1)).toEqual({ type: "tried" }));
    for (const o of [{}, { tried: true, together: { id: "ub", name: "Ben" } }, { tried: true, real: true }]) expect(buildAppDoc(page("One"), { theme: "light", ...o }, "c")).toContain('"tried":0');
  });
});

describe("the stage, when the app is changed", () => {
  let root: HTMLElement;
  beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });

  const base = draftOf("focus");
  const frame = () => root.querySelector("iframe.bd-stage-frame") as HTMLIFrameElement;
  const doc = () => frame().getAttribute("srcdoc") ?? frame().srcdoc ?? "";
  const show = async (html: string, data: "empty" | "sample" = "empty", sample: Record<string, unknown> = { loans: "[\"sample\"]" }) => {
    act(() => {
      render(h(AppStage, {
        draft: { ...base, app: { html, header: { name: "Loans" }, turns: [], head: -1, snapshots: {} } as unknown as AppDraft } as Draft,
        theme: "light", data, onData: vi.fn(), width: "wide", onWidth: vi.fn(), sample: sample as Record<string, string>,
      }), root);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  };
  const put = async (kv?: unknown) => { await act(async () => {
    const channel = /"channel":"([^"]+)"/.exec(doc())?.[1] ?? "";
    window.dispatchEvent(new MessageEvent("message", { data: { miniPreview: 1, channel, payload: JSON.stringify({ type: "tried", ...(kv ? { kv } : {}) }) }, source: frame().contentWindow, origin: "null" }));
  }); };

  it("opens the next version, and the one after an undo, with what was put in", async () => {
    await show(page("One"));
    await put({ loans: "[\"Dune\"]" });
    await show(page("Two"));
    expect(doc()).toContain("<p>Two</p>");
    expect(doc()).toContain("Dune");
    await show(page("One"));
    expect(doc()).toContain("Dune");
  });

  it("starts without it on Reload, on other data to start with, and when the page let go of it", async () => {
    await show(page("One"));
    await put({ loans: "[\"Dune\"]" });
    await show(page("One"), "sample");
    expect(doc()).toContain("sample");
    expect(doc()).not.toContain("Dune");
    await put({ loans: "[\"sample\",\"Emma\"]" });
    await show(page("Two"), "sample");
    expect(doc()).toContain("Emma");
    await put();
    await show(page("Three"), "sample");
    expect(doc()).not.toContain("Emma");
    await show(page("Three"));
    await put({ loans: "[\"Persuasion\"]" });
    const reload = root.querySelector<HTMLButtonElement>('button[aria-label="Reload the app"]');
    await act(async () => { reload!.click(); await vi.advanceTimersByTimeAsync(300); });
    expect(doc()).not.toContain("Persuasion");
  });

  it("keeps it with the rows of a spreadsheet, which are the same rows after a field was added", async () => {
    const rows = (more: object) => ({ "tb:plants:row0": { id: "row0", name: "Fern", createdAt: 5, ...more } });
    await show(page("One"), "sample", rows({}));
    await put({ ...rows({}), "tb:plants:a1": { id: "a1", name: "Mint", createdAt: 9 } });
    await show(page("Two"), "sample", rows({ note: "" }));
    expect(doc()).toContain("Mint");
    await show(page("Two"), "sample", { "tb:plants:row0": { id: "row0", name: "Oak", createdAt: 6 } });
    expect(doc()).not.toContain("Mint");
  });

  it("says that it is for trying, once something was put in and until it is started again", async () => {
    const said = () => root.textContent?.includes("only for trying the app") ?? false;
    await show(page("One"));
    expect(said()).toBe(false);
    await put({ loans: "[\"Dune\"]" });
    expect(said()).toBe(true);
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="Reload the app"]')?.click(); await vi.advanceTimersByTimeAsync(300); });
    expect(said()).toBe(false);
  });
});
