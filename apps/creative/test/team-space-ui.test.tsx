// @vitest-environment happy-dom
// Team space (Labs) on the screen: Home's header offers a Team button only with the lab on and only in a workspace
// shared with others. It opens the team's page over Home, which reads each recent session with presence off (never
// showing the viewer inside a session), shows what is going and who is adding to it, and opens a session with Join.
// Escape and Back return to Home, with the keyboard on the Team button.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import type { SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  heard: [] as ((s: Record<string, unknown>) => void)[],
  opened: [] as { name: string; opts: { presenceMs?: number } }[],
  rooms: new Map<string, { id: string; value: unknown }[]>(),
}));

const TEAM = {
  kind: "workspace", key: "w:acc/org/ws", label: { workspace: "Product Guild" }, role: "member", self: { id: "me", name: "Rico" },
  capabilities: { isPersonal: false, canWrite: true, canRead: true, canArrange: true },
};

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      ui: {},
      get settings() { return fx.settings; },
      on: (event: string, cb: (s: Record<string, unknown>) => void) => { if (event === "settings") fx.heard.push(cb); return () => {}; },
      activeInterval: (fn: () => void) => { fn(); return () => {}; },
      collab: {
        scope: () => TEAM,
        onScope: () => () => {},
        room: async (name: string, opts: { presenceMs?: number }) => {
          fx.opened.push({ name, opts });
          const entries = fx.rooms.get(name) ?? [];
          return { scope: TEAM, status: "live", entries: () => entries, subscribe: () => () => {}, close: vi.fn() };
        },
      },
    },
  };
});

let root: HTMLDivElement;
beforeEach(() => {
  fx.settings = {}; fx.heard = []; fx.opened = []; fx.rooms = new Map();
  localStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const NOW = Date.now();
const ana = { id: "ana", name: "Ana" };

function show(scope: object = TEAM) {
  const onOpen = vi.fn();
  const room = { scope, status: "live", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  const entries = [
    { id: "plan", value: { title: "Spring planning", kind: "brainstorm", by: ana, at: NOW - 60 * 60_000 } },
    { id: "retro", value: { title: "Retro", kind: "review", by: ana, at: NOW - 3 * 86_400_000 } },
  ];
  const peers = [{ id: "lu", session: "x", name: "Lu", role: "member", hue: 3, at: NOW }];
  const state = { entries, peers, status: "live", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  fx.rooms.set("s.plan", [{ id: "c1", value: { t: "card", text: "Idea", lane: "ideas", by: ana, at: NOW - 2 * 60_000 } }]);
  return act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={onOpen} />, root)).then(() => onOpen);
}

const teamButton = () => [...root.querySelectorAll<HTMLButtonElement>("button.team-open")][0];
const page = () => document.querySelector<HTMLElement>(".team-space");
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });

it("is not offered while the lab is off", async () => {
  await show();
  expect(teamButton()).toBeUndefined();
});

it("is not offered in a personal space, which has no team", async () => {
  fx.settings = { labsTeamSpace: true };
  await show({ kind: "personal", key: "p:me", label: { workspace: "Mine" } });
  expect(teamButton()).toBeUndefined();
});

it("follows the switch in Settings while Creative is open", async () => {
  await show();
  expect(teamButton()).toBeUndefined();
  await act(() => { for (const cb of fx.heard) cb({ labsTeamSpace: true }); });
  expect(teamButton()?.textContent).toContain("Team");
});

it("opens the team's page, reads sessions quietly and shows who is adding to what", async () => {
  fx.settings = { labsTeamSpace: true };
  await show();
  await act(() => { teamButton()!.click(); });
  await settle();
  const p = page()!;
  expect(p.getAttribute("role")).toBe("dialog");
  expect(p.querySelector("h1")?.textContent).toBe("Product Guild");
  expect(root.querySelector("main.home")?.hasAttribute("inert")).toBe(true);
  // Every read keeps presence off, so looking never shows me inside a session.
  expect(fx.opened.length).toBeGreaterThan(0);
  expect(fx.opened.every((o) => o.opts.presenceMs === 0)).toBe(true);
  expect(fx.opened.map((o) => o.name)).toEqual(expect.arrayContaining(["s.plan", "s.retro"]));
  // Going now, in words, with who is adding.
  const going = p.querySelector(".team-going")!;
  expect(going.textContent).toContain("Spring planning");
  expect(going.textContent).toContain("Ana is adding ideas");
  // Who is around, here now first, said in words and not only by a dot.
  const people = [...p.querySelectorAll(".team-people > li")].map((li) => li.textContent);
  expect(people[0]).toContain("Lu");
  expect(people[0]).toContain("Here now");
  expect(p.textContent).toContain("Team pulse");
  expect(p.textContent).toContain("Made together lately");
});

it("opens a session with Join, and goes back to Home with Escape", async () => {
  fx.settings = { labsTeamSpace: true };
  const onOpen = await show();
  await act(() => { teamButton()!.click(); });
  await settle();
  const join = [...page()!.querySelectorAll<HTMLButtonElement>(".team-going button")].find((b) => b.textContent === "Join")!;
  await act(() => { join.click(); });
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ session: "plan", title: "Spring planning" }));
  expect(page()).toBeNull();

  await act(() => { teamButton()!.click(); });
  expect(page()).not.toBeNull();
  await act(() => { page()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(page()).toBeNull();
  expect(root.querySelector("main.home")?.hasAttribute("inert")).toBe(false);
});
