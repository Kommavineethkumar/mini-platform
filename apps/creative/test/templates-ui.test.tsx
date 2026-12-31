// @vitest-environment happy-dom
// Session templates (Labs): the Templates button on Home, the gallery, its setup page, and the step line in a session.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { GuideLine, GUIDE_LANE_ATTR } from "../src/GuideLine";
import { GUIDE_ID, moveTo, newGuide, type Guide } from "../src/guide";
import type { Item, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";
import { SaveTemplate } from "../src/SaveTemplate";
import { NOT_PLANTED, stepsOf, templateById } from "../src/templates";

const settings: Record<string, unknown> = { labsTemplates: true };
const written: { op: string; id: string; value: Item }[] = [];
/** The workspace's templates room: what people saved, kept between renders of one test. */
const saved = new Map<string, unknown>();
const heard = new Set<(e: unknown) => void>();
const refuse = vi.hoisted(() => ({ board: false }));
const told = () => { for (const f of heard) f({ type: "change" }); };
const fakeRoom = (name: string) => ({
  name, readOnly: false, status: "live", scope: { key: "k", self: { id: "me", name: "Rico" } },
  entries: () => (name === "templates" ? [...saved].map(([id, value]) => ({ id, value, seq: 1 })) : []),
  arrangement: () => ({}), presence: () => [],
  subscribe: (_type: string, cb: (e: unknown) => void) => { heard.add(cb); return () => { heard.delete(cb); }; },
  get: (id: string) => (saved.has(id) ? { id, value: saved.get(id), seq: 1 } : undefined),
  update: async (id: string, value: unknown) => { saved.set(id, value); told(); return { id, value, seq: 1 }; },
  remove: async (id: string) => { saved.delete(id); told(); },
  batch: async (ops: typeof written) => { if (refuse.board && name !== "templates") throw new Error("offline"); written.push(...ops); },
  close: () => undefined,
});
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    ui: {},
    get settings() { return settings; },
    on: () => () => undefined,
    collab: { scope: () => ({ key: "k" }), onScope: () => () => undefined, room: async (name: string) => fakeRoom(name) },
  },
}));

/** The value, or a failed test when it is missing. */
const need = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error("missing");
  return v;
};

let root: HTMLElement | null = null;
afterEach(async () => {
  if (root) { const r = root; await act(() => render(null, r)); r.remove(); root = null; }
  written.length = 0;
  saved.clear();
  settings.labsTemplates = true;
});

const home = async (readOnly = false) => {
  root = document.body.appendChild(document.createElement("div"));
  const update = vi.fn(async (id: string, value: unknown) => ({ id, value }));
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: { id: "me", name: "Rico" } }, status: "live", update } as unknown as Room<SessionInfo>;
  const state = { entries: [], arrangement: {}, peers: [], status: "live", readOnly } as unknown as CollabRoomState<SessionInfo, unknown>;
  const onOpen = vi.fn();
  const r = root;
  await act(() => render(<Home room={room} state={state} error={null} now={Date.UTC(2026, 11, 18, 12)} onOpen={onOpen} />, r));
  return { root: r, update, onOpen };
};
const findButton = (r: HTMLElement, text: string) => [...r.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const button = (r: HTMLElement, text: string) => need(findButton(r, text));

describe("session templates on Home", () => {
  it("shows no Templates button with the lab off, or to someone who can only view", async () => {
    settings.labsTemplates = false;
    const off = await home();
    expect(findButton(off.root, "Templates")).toBeUndefined();
    await act(() => render(null, off.root)); off.root.remove(); root = null;
    settings.labsTemplates = true;
    const viewer = await home(true);
    expect(findButton(viewer.root, "Templates")).toBeUndefined();
  });

  it("opens the gallery, narrows it, sets up a retro and starts it with its cards and steps", async () => {
    const { root: r, update, onOpen } = await home();
    await act(() => button(r, "Templates").click());
    const dialog = need(r.querySelector(".creative-templates"));
    expect(dialog.getAttribute("aria-label")).toBe("Start from a template");
    const tiles = () => [...dialog.querySelectorAll<HTMLButtonElement>(".tpl-tile")];
    expect(tiles().length).toBe(15);
    await act(() => button(r, "Look back").click());
    expect(tiles().map((t) => t.dataset.template)).toEqual(["retro", "premortem", "debrief"]);
    expect(need(tiles()[0]).getAttribute("aria-label")).toContain("Retro.");
    await act(() => need(tiles()[0]).click());
    const title = need(dialog.querySelector<HTMLInputElement>(".tpl-setup input"));
    expect(title.value).toBe("Retro · Dec 18");
    expect(dialog.querySelectorAll(".tpl-step")).toHaveLength(5);
    // Leave one starting card out.
    const boxes = dialog.querySelectorAll<HTMLInputElement>(".tpl-cards input[type=checkbox]");
    expect(boxes).toHaveLength(3);
    await act(() => need(boxes[1]).click());
    await act(async () => { button(r, "Start session").click(); });
    await act(async () => { await Promise.resolve(); });
    expect(update).toHaveBeenCalledTimes(1);
    expect(need(update.mock.calls[0])[1]).toMatchObject({ title: "Retro · Dec 18", kind: "review" });
    expect(written.filter((o) => o.value.t === "card")).toHaveLength(2);
    expect(written.find((o) => o.id === GUIDE_ID)?.value).toMatchObject({ t: "guide", name: "Retro", now: -1 });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: "Retro · Dec 18", kind: "review" }));
    expect(r.querySelector(".creative-templates")).toBeNull();
  });

  it("says in the new session that the template's cards and steps did not get there", async () => {
    refuse.board = true;
    try {
      const { root: r, onOpen } = await home();
      await act(() => button(r, "Templates").click());
      await act(() => need(r.querySelector<HTMLButtonElement>('[data-template="retro"]')).click());
      await act(async () => { button(r, "Start session").click(); });
      await act(async () => { await Promise.resolve(); });
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "review" }), undefined, undefined, NOT_PLANTED);
    } finally { refuse.board = false; }
  });

  it("goes back to all templates and refits the steps to a shorter length", async () => {
    const { root: r } = await home();
    await act(() => button(r, "Templates").click());
    await act(() => need(r.querySelector<HTMLButtonElement>('.tpl-tile[data-template="hackday"]')).click());
    const total = () => need(r.querySelector(".tpl-setup-foot .muted")).textContent;
    const before = total();
    const shorter = need([...r.querySelectorAll<HTMLButtonElement>(".tpl-length button")].find((b) => b.textContent?.startsWith("Shorter")));
    await act(() => shorter.click());
    expect(total()).not.toBe(before);
    await act(() => button(r, "All templates").click());
    expect(r.querySelectorAll(".tpl-tile").length).toBe(15);
  });
});

describe("the step line in a session", () => {
  const guide: Guide = newGuide("Retro", stepsOf(need(templateById("retro"))), { id: "me", name: "Rico" }, Date.now());
  const line = async (g: Guide, canRun: boolean) => {
    root = document.body.appendChild(document.createElement("div"));
    const onMove = vi.fn();
    const r = root;
    await act(() => render(
      <main class="creative-app session review">
        <section class="lane" aria-label="Works well" />
        <section class="lane" aria-label="To change" />
        <GuideLine guide={g} kind="review" canRun={canRun} me={{ id: "me", name: "Rico" }} onMove={onMove} />
      </main>, r));
    return { r, onMove };
  };

  it("offers Start before the first step to whoever runs the session, and nothing to others", async () => {
    const { r, onMove } = await line(guide, true);
    expect(r.querySelector(".guide-line")?.textContent).toContain("Retro");
    await act(() => button(r, "Start").click());
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ now: 0 }));
    await act(() => render(null, r)); r.remove(); root = null;
    const other = await line(guide, false);
    expect(findButton(other.r, "Start")).toBeUndefined();
  });

  it("names the step on now, lights its lane and moves on with Next", async () => {
    const on = moveTo(guide, 1, { id: "me", name: "Rico" }, Date.now());
    const { r, onMove } = await line(on, true);
    expect(r.querySelector(".guide-line")?.textContent).toContain("2 of 5");
    expect(r.querySelector(".guide-line")?.textContent).toContain("What went well");
    const lanes = r.querySelectorAll("section.lane");
    expect(need(lanes[0]).getAttribute("aria-label")).toBe("Works well");
    expect(r.querySelector(`[${GUIDE_LANE_ATTR}]`)?.getAttribute("aria-label")).toBe(need(lanes[0]).getAttribute("aria-label"));
    await act(() => button(r, "Next: What to change").click());
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ now: 2 }));
  });
});

describe("saving a session as a template", () => {
  const guide: Guide = moveTo(newGuide("Retro", stepsOf(need(templateById("retro"))), { id: "me", name: "Rico" }, Date.now()), 1, { id: "me", name: "Rico" }, Date.now());
  const cards = [
    { lane: "good", text: "Shipped on time" },
    { lane: "change", text: "Fewer meetings" },
    { lane: "good", text: "Shipped on time" },
    { lane: "nowhere", text: "Lost card" },
  ];
  const sheet = async () => {
    root = document.body.appendChild(document.createElement("div"));
    const onSaved = vi.fn(), onClose = vi.fn();
    const r = root;
    await act(() => render(<SaveTemplate title="Sprint 12 retro" kind="review" cards={cards} guide={guide} me={{ id: "me", name: "Rico" }} onClose={onClose} onSaved={onSaved} />, r));
    return { r, onSaved, onClose };
  };

  it("fills itself in from the session and saves the cards kept, the steps and who made it", async () => {
    const { r, onSaved } = await sheet();
    const name = need(r.querySelector<HTMLInputElement>(".tpl-setup-form input"));
    expect(name.value).toBe("Sprint 12 retro");
    // The same card twice, and a card in no lane of a review, are left out.
    const boxes = [...r.querySelectorAll<HTMLInputElement>(".tpl-cards input[type=checkbox]")];
    expect(boxes).toHaveLength(2);
    expect(r.querySelectorAll(".tpl-steps li")).toHaveLength(5);
    await act(() => need(boxes[1]).click());
    await act(async () => { button(r, "Save template").click(); await new Promise((done) => setTimeout(done, 0)); });
    const [[, value]] = [...saved];
    expect(value).toMatchObject({ t: "template", name: "Sprint 12 retro", kind: "review", moment: "back", by: { id: "me", name: "Rico" },
      cards: [{ lane: "good", text: "Shipped on time" }], warmup: { name: "Weather check" } });
    expect((value as { steps: unknown[] }).steps).toHaveLength(4);
    expect(onSaved).toHaveBeenCalledWith("Sprint 12 retro");
    expect(r.querySelector(".tpl-saved")?.textContent).toContain("Made here");
  });

  it("gives one step for each lane when the session's steps are not kept", async () => {
    const { r } = await sheet();
    await act(() => need([...r.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find((b) => b.closest("label")?.textContent?.includes("Keep this session's steps"))).click());
    const names = [...r.querySelectorAll(".tpl-steps .tpl-step-name")].map((n) => n.textContent);
    expect(names).toEqual(["Warm-up: Hello round", "Works well", "Questions", "To change"]);
  });

  it("puts templates people made on a Made here shelf, with Remove and Undo on your own, and starts one", async () => {
    saved.set("a", { t: "template", name: "Our retro", line: "How we look back.", kind: "review", moment: "back", warmup: { name: "Hi", say: "Say hi.", minutes: 2 },
      cards: [{ lane: "good", text: "A win" }], steps: [{ name: "Wins", minutes: 5, lane: "good" }], by: { id: "me", name: "Rico" }, at: 2 });
    saved.set("b", { t: "template", name: "Ana's crit", line: "Look at a design.", kind: "review", moment: "feedback", warmup: { name: "Hi", say: "Say hi.", minutes: 2 },
      cards: [], steps: [{ name: "Look", minutes: 5 }], by: { id: "ana", name: "Ana" }, at: 1 });
    const h = await home();
    await act(() => button(h.root, "Templates").click());
    await act(async () => { await Promise.resolve(); });
    const shelf = need(h.root.querySelector<HTMLElement>("ul.tpl-made"));
    const tiles = [...shelf.querySelectorAll<HTMLButtonElement>(".tpl-tile")];
    expect(tiles.map((t) => t.querySelector(".tpl-facts")?.textContent)).toEqual(["Review · 7 min · 2 steps · by you", "Review · 7 min · 2 steps · by Ana"]);
    expect(shelf.querySelectorAll('[aria-label^="Remove"]')).toHaveLength(1);
    await act(async () => { need(shelf.querySelector<HTMLButtonElement>('[aria-label="Remove Our retro"]')).click(); });
    expect(saved.has("a")).toBe(false);
    expect(h.root.querySelector(".tpl-removed")?.textContent).toContain("Removed “Our retro”.");
    await act(async () => { button(h.root, "Undo").click(); });
    expect(saved.has("a")).toBe(true);
    await act(() => need(h.root.querySelector<HTMLButtonElement>('ul.tpl-made .tpl-tile[data-template="a"]')).click());
    await act(async () => { button(h.root, "Start session").click(); });
    expect(written.map((o) => (o.value as { t: string }).t)).toEqual(["card", "guide"]);
  });
});
