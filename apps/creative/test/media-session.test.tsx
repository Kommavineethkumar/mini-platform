// @vitest-environment happy-dom
// Pictures, links and files on the board (Labs): a paste makes a card everyone sees, and a card that carries one shows it
// for everyone, switch or not. With the switch off a paste is left alone.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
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
const ben = { id: "ben", name: "Ben" };
const pic = { k: "picture", src: "data:image/webp;base64,UklGRg==", w: 320, h: 200, tone: "#a0b0c0" };
const entries = () => [
  { id: "c1", value: { t: "card", text: "Venue", lane: "ideas", by: ben, at: 10, media: pic } },
  { id: "c2", value: { t: "card", text: "The plan", lane: "ideas", by: ben, at: 20, media: { k: "link", url: "https://www.example.com/plan", host: "www.example.com" } } },
  { id: "c3", value: { t: "card", text: "notes.md", lane: "ideas", by: ben, at: 30, media: { k: "file", name: "notes.md", type: "text/markdown", size: 2048, peek: "# Ideas" } } },
];

function fakeRoom(list: { id: string; value: unknown }[], readOnly = false) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

type FakeRoom = ReturnType<typeof fakeRoom>;
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>, readOnly = false) {
  fx.settings = settings;
  fx.room = fakeRoom(entries(), readOnly);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as FakeRoom;
}
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
function paste(data: Record<string, string>) {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(e, "clipboardData", { value: { files: [], types: Object.keys(data), getData: (t: string) => data[t] ?? "" } });
  document.body.dispatchEvent(e);
  return e;
}

describe("pictures, links and files on the board", () => {
  it("shows what a card carries to everyone, with the switch off", async () => {
    await open({});
    const img = root.querySelector<HTMLImageElement>(".media-pic img");
    expect(img?.getAttribute("src")).toBe(pic.src);
    const link = root.querySelector<HTMLAnchorElement>("a.media-link");
    expect(link?.getAttribute("href")).toBe("https://www.example.com/plan");
    expect(link?.textContent).toContain("example.com");
    expect(root.querySelector(".media-file")?.textContent).toContain("Markdown · 2 KB");
    expect(root.querySelector(".media-peek")?.textContent).toBe("# Ideas");
  });

  it("leaves a paste alone while the switch is off", async () => {
    const room = await open({});
    const e = paste({ "text/plain": "https://example.com/new" });
    await settle();
    expect(e.defaultPrevented).toBe(false);
    expect(room.update).not.toHaveBeenCalled();
  });

  it("makes a pasted link a card, without visiting it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const room = await open({ labsMediaCards: true });
    const e = paste({ "text/plain": "https://github.com/acme/mini/pull/474" });
    await settle();
    expect(e.defaultPrevented).toBe(true);
    expect(room.update).toHaveBeenCalledTimes(1);
    const [, value] = room.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(value).toMatchObject({ t: "card", text: "github.com › mini › pull › 474", lane: "ideas", media: { k: "link", host: "github.com" } });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("leaves ordinary text and read-only sessions alone", async () => {
    const room = await open({ labsMediaCards: true });
    paste({ "text/plain": "just some words" });
    await settle();
    expect(room.update).not.toHaveBeenCalled();
    await act(() => render(null, root));
    const ro = await open({ labsMediaCards: true }, true);
    paste({ "text/plain": "https://example.com" });
    await settle();
    expect(ro.update).not.toHaveBeenCalled();
  });
});
