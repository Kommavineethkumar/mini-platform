// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { ActionInfo } from "@mini/types";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { labBar } from "../state/labs";
import { markReady, registerFrame } from "./bridge";
import { Palette } from "./Palette";

const APP = "dev.test.survey";
const ACTION: ActionInfo = {
  id: "survey.fictional-review.v1", title: "Review a sample", sideEffect: "none", handler: "worker", appId: APP, appName: "Fictional Survey",
  input: { type: "object", properties: { subject: { type: "string" }, description: { type: "string" }, keep: { type: "string" }, blank: { type: "string" }, withDefault: { type: "string", default: "Fictional default" } }, required: ["subject"] },
};
const SECOND: ActionInfo = { ...ACTION, id: "survey.fictional-summary.v1", title: "Summarize a sample" };
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => { throw new Error("Unexpected synthetic action"); }) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [ACTION, SECOND], coreSettings: async () => ({}), usage: async () => ({ enabled: false, proactive: false, windowDays: 7, apps: [] }), iconUrl: () => "", invoke } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

function must<T>(x: T | null | undefined, label: string): T { if (x == null) throw new Error(`missing ${label}`); return x; }
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

it("retires untouched pane autofill when the same form follows focus to another pane of its app", async () => {
  const root = document.createElement("div");
  const area = document.createElement("div");
  area.className = "panes";
  area.getBoundingClientRect = () => rect(100, 50, 1200, 800);
  document.body.append(root, area);
  const dispose: (() => void)[] = [];
  const fetchGuard = vi.spyOn(globalThis, "fetch");
  const fakePane = (id: string, left: number) => {
    const section = document.createElement("section");
    section.className = "pane";
    section.dataset.pane = id;
    section.getBoundingClientRect = () => rect(left, 50, 600, 800);
    const body = document.createElement("div");
    body.className = "pbody";
    body.getBoundingClientRect = () => rect(left, 84, 600, 766);
    section.append(body);
    area.append(section);
    const postMessage = vi.fn();
    const win = { postMessage } as unknown as Window;
    const f = registerFrame({ itemId: id, appId: APP, win, hostOrigin: "https://fixture.invalid", handler: vi.fn() });
    markReady(f.ctx);
    dispose.push(f.unregister);
    return {
      lastAsk: () => must(postMessage.mock.calls.map(([m]) => m as { type: string; seq: number; action: string }).filter((m) => m.type === "bar.fill").at(-1), "fill ask"),
      reply: (seq: number, values: Record<string, string>, labels: Record<string, string>) => act(() => {
        window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "bar.fill.shown", seq, values, labels }, source: win, origin: "null" }));
      }),
    };
  };
  const active = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true'] .a");
  const field = (id: string) => must(root.querySelector<HTMLInputElement>(`#pf_${id}`), id);
  const line = () => root.querySelector<HTMLElement>("[data-pane-fill='shown']");
  const prior = { apps: apps.value, layout: layout.value, focus: focusedId.value, open: paletteOpen.value, bar: labBar.value, w: winW.value, h: winH.value };
  try {
    apps.value = [{ id: APP, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: ACTION.appName, views: [{ id: "main", title: "Main" }], actions: [] } }] as never;
    layout.value = { mode: 2, items: ["fiction-a", "fiction-b"].map((id) => ({ id, appId: APP, viewId: "main", slot: "pane" })) };
    focusedId.value = "fiction-a";
    winW.value = 1400; winH.value = 900;
    labBar.value = true; paletteOpen.value = true;
    const a = fakePane("fiction-a", 100), b = fakePane("fiction-b", 700);
    act(() => render(h(Palette, {}), root));
    await flush();
    const search = must(root.querySelector<HTMLInputElement>(".pal-head input"), "bar search");
    const select = async (title: string) => {
      const rows = [...root.querySelectorAll(".pal-item .a")];
      const target = rows.findIndex((row) => row.textContent === title);
      expect(target).toBeGreaterThanOrEqual(0);
      const selected = active();
      const current = selected ? rows.indexOf(selected) : -1;
      const key = target < current ? "ArrowUp" : "ArrowDown";
      for (let i = 0; i < rows.length && active()?.textContent !== title; i++) {
        act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
        await flush();
      }
      expect(active()?.textContent).toBe(title);
    };
    const type = (id: string, value: string) => act(() => {
      const input = field(id);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await select(ACTION.title);
    const fromA = a.lastAsk();
    expect(fromA.action).toBe(ACTION.id);
    a.reply(fromA.seq, { subject: "subject-a", keep: "kept-a", blank: "blank-a", withDefault: "not the default" }, { subject: "Fictional item A", keep: "Fictional Keep A" });
    await flush();
    expect(field("subject").value).toBe("subject-a");
    expect(field("keep").value).toBe("kept-a");
    expect(field("blank").value).toBe("blank-a");
    expect(field("withDefault").value).toBe("Fictional default");
    expect(line()?.textContent).toContain("Fictional item A");
    type("description", "A deliberately typed description");
    type("keep", "temporary");
    type("keep", "kept-a"); // Identical text entered by the person is not pane-owned.
    type("blank", ""); // An explicit empty value belongs to the person too.
    await flush();
    expect(field("subject").value).toBe("subject-a");
    expect(line()?.textContent).toContain("Fictional item A");
    expect.soft(line()?.textContent ?? "").not.toContain("Fictional Keep A");

    act(() => { focusedId.value = "fiction-b"; });
    await flush();
    expect(active()?.textContent).toBe(ACTION.title);
    const fromB = b.lastAsk();
    expect(fromB.action).toBe(ACTION.id);
    expect(fromB.seq).not.toBe(fromA.seq);
    expect.soft(field("subject").value).toBe("");
    expect(line()).toBeNull();
    expect(field("description").value).toBe("A deliberately typed description");

    a.reply(fromA.seq, { subject: "subject-a-late" }, { subject: "Late A" });
    await flush();
    expect.soft(field("subject").value).toBe("");
    expect(line()).toBeNull();

    b.reply(fromB.seq, { subject: "subject-b", keep: "kept-b", blank: "blank-b" }, { subject: "Fictional item B" });
    await flush();
    expect.soft(field("subject").value).toBe("subject-b");
    expect.soft(line()?.textContent ?? "").toContain("Fictional item B");
    expect(field("description").value).toBe("A deliberately typed description");
    expect(field("keep").value).toBe("kept-a");
    expect.soft(field("blank").value).toBe("");
    expect(field("withDefault").value).toBe("Fictional default");

    await select(SECOND.title);
    expect(field("description").value).toBe("");
    expect(field("keep").value).toBe("");
    expect(line()).toBeNull();
    const secondAsk = b.lastAsk();
    expect(secondAsk.action).toBe(SECOND.id);
    b.reply(secondAsk.seq, { subject: "fresh-row", keep: "new-row-fill", blank: "new-row-blank" }, { subject: "Fictional second row" });
    await flush();
    expect(field("subject").value).toBe("fresh-row");
    expect(field("keep").value).toBe("new-row-fill");
    expect(field("blank").value).toBe("new-row-blank");
    expect(invoke).not.toHaveBeenCalled();
    expect(fetchGuard).not.toHaveBeenCalled();
  } finally {
    act(() => render(null, root));
    dispose.forEach((off) => { off(); });
    area.remove(); root.remove();
    apps.value = prior.apps; layout.value = prior.layout; focusedId.value = prior.focus;
    paletteOpen.value = prior.open; labBar.value = prior.bar; winW.value = prior.w; winH.value = prior.h;
    fetchGuard.mockRestore();
  }
});
