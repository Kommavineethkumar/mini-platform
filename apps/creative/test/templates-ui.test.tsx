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
import { stepsOf, templateById } from "../src/templates";

const settings: Record<string, unknown> = { labsTemplates: true };
const written: { op: string; id: string; value: Item }[] = [];
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    ui: {},
    get settings() { return settings; },
    on: () => () => undefined,
    collab: { room: async () => ({ readOnly: false, batch: async (ops: typeof written) => { written.push(...ops); }, close: () => undefined }) },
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
