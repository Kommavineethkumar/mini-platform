// @vitest-environment happy-dom
// Writing round (Labs) on the screen: while a round is on, other people's new cards wait face down in a pile at the foot of
// their lane, the round's line says the time and how full it is, and when it ends the cards turn over and the session hears
// it once. Off by default: every card shows as before and the menu offers no round.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUND_ID } from "../src/round";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[] }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: (event: string, cb: (s: Record<string, unknown>) => void) => { if (event === "settings") fx.heard.push(cb); return () => {}; },
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };
const ben = { id: "ben", name: "Ben" };
const cardRow = (id: string, text: string, at: number, who = by): Row => ({ id, value: { t: "card", text, lane: "ideas", by: who, at } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.heard = [];
  vi.restoreAllMocks();
});
const texts = () => [...root.querySelectorAll(".card .card-text")].map((p) => p.textContent);
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
function roundRows(starts: number, ends: number): Row[] {
  return [
    cardRow("c0", "Written before", starts - 5000, ben),
    cardRow("c1", "Ben's quiet idea", starts + 1000, ben),
    cardRow("c2", "My own idea", starts + 2000),
    { id: ROUND_ID, value: { t: "round", starts, ends, by, at: starts } },
  ];
}

describe("writing round", () => {
  it("shows every card and offers no round while the switch is off", async () => {
    const now = Date.now();
    await open({}, roundRows(now - 10_000, now + 60_000));
    expect(texts()).toContain("Ben's quiet idea");
    expect(root.querySelector(".round-bar")).toBeNull();
    expect(root.querySelector(".face-pile")).toBeNull();
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes("Writing round"))).toBe(false);
  });

  it("keeps them out of a template made of the session meanwhile, which the whole workspace would read", async () => {
    const now = Date.now();
    await open({ labsRound: true, labsTemplates: true }, roundRows(now - 10_000, now + 60_000));
    const press = async (find: () => HTMLElement | undefined) => { const el = find(); if (!el) throw new Error(`Not in the menu: ${items().map((i) => i.textContent).join(", ")}`); await act(() => { el.click(); }); };
    await press(() => root.querySelector<HTMLElement>('button[aria-label="More"]') ?? undefined);
    await press(() => items().find((i) => i.textContent?.includes("More for this session")));
    await press(() => items().find((i) => i.textContent?.includes("Save as a template")));
    const sheet = [...document.body.querySelectorAll('[role="dialog"]')].map((d) => d.textContent).join("");
    expect(sheet).toContain("Save template");
    expect([sheet.includes("Written before"), sheet.includes("My own idea"), sheet.includes("Ben's quiet idea")]).toEqual([true, true, false]);
  });

  it("keeps other people's new cards face down in a pile, and shows your own and older ones", async () => {
    const now = Date.now();
    await open({ labsRound: true }, roundRows(now - 10_000, now + 60_000));
    expect(texts()).toEqual(expect.arrayContaining(["Written before", "My own idea"]));
    expect(texts()).not.toContain("Ben's quiet idea");
    expect(root.textContent).not.toContain("Ben's quiet idea");
    const pile = root.querySelector(".face-pile");
    expect(pile?.getAttribute("aria-label")).toBe("1 card face down, from Ben. They turn over when the round ends.");
    expect(root.querySelector("main")?.classList.contains("round-on")).toBe(true);
    const bar = root.querySelector(".round-bar");
    expect(bar?.textContent).toContain("2 cards from 2 people so far");
    expect(bar?.querySelector('[role="timer"]')?.getAttribute("aria-label")).toMatch(/min left$/);
  });

  it("finishes the round early from its line, for whoever runs the session", async () => {
    const now = Date.now();
    const room = await open({ labsRound: true }, roundRows(now - 10_000, now + 60_000));
    const finish = [...root.querySelectorAll<HTMLElement>(".round-bar button")].find((b) => b.textContent === "Finish now");
    await act(() => { finish?.click(); });
    expect(room.update).toHaveBeenCalledWith(ROUND_ID, expect.objectContaining({ t: "round", starts: now - 10_000 }));
    const sent = (room.update.mock.calls.at(-1) as unknown as [string, { ends: number }])[1];
    expect(sent.ends).toBeLessThanOrEqual(Date.now());
  });

  it("turns the cards over when the round ends, and says so once", async () => {
    const now = Date.now();
    const list = roundRows(now - 10_000, now + 60_000);
    const room = await open({ labsRound: true }, list);
    await settle();
    list[3] = { id: ROUND_ID, value: { t: "round", starts: now - 10_000, ends: Date.now(), by, at: Date.now() } };
    await act(() => { room.change(); });
    await settle();
    expect(texts()).toContain("Ben's quiet idea");
    expect(root.querySelector(".face-pile")).toBeNull();
    expect(root.querySelector(".round-bar")).toBeNull();
    expect(said()).toBe("The round is over. 2 cards from 2 people turned over.");
  });

  it("does not announce a shared start or finish when someone only changes their local round display", async () => {
    const now = Date.now();
    const list = roundRows(now - 10_000, now + 60_000);
    const room = await open({ labsRound: true }, list);
    const display = async (on: boolean) => {
      await act(() => {
        fx.settings = { labsRound: on };
        for (const receive of fx.heard) receive(fx.settings);
      });
      await settle();
    };

    await display(false);
    expect(texts()).toContain("Ben's quiet idea");
    expect(root.querySelector(".round-bar")).toBeNull();
    expect(said() ?? "").not.toContain("The round is over.");

    await display(true);
    await vi.waitFor(() => {
      expect(root.querySelector(".round-bar")).not.toBeNull();
      expect(texts()).not.toContain("Ben's quiet idea");
    });
    await settle();
    expect(said() ?? "").not.toContain("A writing round has started");
    expect(room.update).not.toHaveBeenCalled();

    list[3] = { id: ROUND_ID, value: { t: "round", starts: now - 10_000, ends: Date.now(), by, at: Date.now() } };
    await act(() => { room.change(); });
    await settle();
    expect(said()).toBe("The round is over. 2 cards from 2 people turned over.");
    expect(texts()).toContain("Ben's quiet idea");
  });

  it("starts a round of the chosen length from the More menu", async () => {
    const room = await open({ labsRound: true }, [cardRow("c1", "Hack week", 10)]);
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    await act(() => { items().find((i) => i.textContent?.trim() === "Writing round")?.click(); });
    await act(() => { items().find((i) => i.textContent?.trim() === "Write for 5 minutes")?.click(); });
    const sent = room.update.mock.calls.at(-1) as unknown as [string, { t: string; starts: number; ends: number }];
    expect(sent[0]).toBe(ROUND_ID);
    expect(sent[1].t).toBe("round");
    expect(sent[1].ends - sent[1].starts).toBe(300_000);
  });
});
