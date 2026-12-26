// @vitest-environment happy-dom
// Your Creative profile (Labs) on the screen: off, the list's bar has no avatar; on, the avatar opens a sheet that
// reads the session rooms (without joining them), counts what this person made, and can hop to a co-maker's profile.
import type { CollabRoomState } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Home } from "../src/Home";
import { roomOf, type Entry, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({ rooms: {} as Record<string, unknown[]>, asked: [] as { name: string; opts: unknown }[], settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  const fake = (list: unknown[]) => ({
    status: "live", entries: () => [...list], subscribe: () => () => {}, close: vi.fn(), presence: () => [], setPresence: () => {},
  });
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {},
        room: async (name: string, opts: unknown) => { fx.asked.push({ name, opts }); return fake(fx.rooms[name] ?? []); },
      },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
  };
});

// Waiting for you (WaitingLine.tsx) reads the newest sessions' rooms for the list's rows. It is left out here, so that
// every room asked for in these tests is one the profile asked for.
vi.mock("../src/WaitingLine", async original => ({ ...(await original<typeof import("../src/WaitingLine")>()), useWaitingFor: () => new Map() }));

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const me = { id: "me", name: "Rico" };
const ana = { id: "ana", name: "Ana" };
const listRoom = { scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: me }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
const entry = (id: string, title: string, by = me, at = NOW - DAY): Entry<SessionInfo> => ({ id, value: { title, kind: "brainstorm", by, at } });
const state = (entries: Entry<SessionInfo>[]) => ({ entries, peers: [], status: "ready", readOnly: false }) as unknown as CollabRoomState<SessionInfo, unknown>;
const card = (id: string, by: { id: string; name: string }) => ({ id, value: { t: "card", text: id, lane: "ideas", by, at: NOW - DAY } });

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.rooms = {};
  fx.asked = [];
  vi.restoreAllMocks();
});
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 10)); });
const home = (entries: Entry<SessionInfo>[]) => act(() => render(<Home room={listRoom} state={state(entries)} error={null} now={NOW} onOpen={() => {}} />, root));
const avatar = () => document.querySelector<HTMLButtonElement>("button.profile-open");
const sheet = () => document.querySelector(".creative-profile");

describe("your Creative profile", () => {
  const sessions = [entry("a", "Offsite ideas"), entry("b", "Roadmap", ana), entry("c", "Not mine", ana)];

  it("is not on the list's bar while the switch is off", async () => {
    await home(sessions);
    expect(avatar()).toBeNull();
    expect(fx.asked).toHaveLength(0);
  });

  it("opens from the avatar and shows the sessions this person made something in", async () => {
    fx.settings = { labsProfile: true };
    fx.rooms = { [roomOf("a")]: [card("c1", ana)], [roomOf("b")]: [card("c1", me), card("c2", me), card("c3", ana)], [roomOf("c")]: [card("c1", ana)] };
    await home(sessions);
    expect(avatar()?.getAttribute("aria-label")).toBe("Your profile");
    await act(() => { avatar()!.click(); });
    await settle();
    expect(sheet()).not.toBeNull();
    expect(fx.asked.every((a) => (a.opts as { presenceMs?: number }).presenceMs === 0)).toBe(true);
    const titles = [...document.querySelectorAll(".profile-list .profile-row-title")].map((e) => e.textContent);
    expect(titles).toEqual(["Offsite ideas", "Roadmap"]);
    expect(document.querySelector(".profile-row[data-session='b'] .profile-row-sub")?.textContent).toContain("2 cards");
    expect(document.querySelectorAll(".sky-star")).toHaveLength(2);
  });

  it("opens a co-maker's profile from Made with, and Back returns to yours", async () => {
    fx.settings = { labsProfile: true };
    fx.rooms = { [roomOf("a")]: [card("c1", me), card("c2", ana)], [roomOf("b")]: [card("c1", ana)], [roomOf("c")]: [card("c1", ana)] };
    await home(sessions);
    await act(() => { avatar()!.click(); });
    await settle();
    const tabs = [...document.querySelectorAll<HTMLElement>("[role='tab']")];
    await act(() => { tabs.find((t) => t.textContent?.includes("Made with"))!.click(); });
    const person = document.querySelector<HTMLButtonElement>(".profile-person");
    expect(person?.textContent).toContain("Ana");
    await act(() => { person!.click(); });
    await settle();
    expect(document.querySelector(".profile-name h2")?.textContent).toBe("Ana");
    expect([...document.querySelectorAll(".profile-list .profile-row-title")].map((e) => e.textContent)).toEqual(["Offsite ideas", "Roadmap", "Not mine"]);
    const back = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Back to your profile"));
    await act(() => { back!.click(); });
    expect(document.querySelector(".profile-name h2")?.textContent).toBe("You");
  });
});
