// @vitest-environment node
import { signal } from "@preact/signals";
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  toast: vi.fn(),
  command: undefined as undefined | ((cmd: { name: string; args?: unknown }) => void),
}));
const teamGroupAsk = signal<unknown>(null);
vi.mock("./mini", () => ({ mini: { ui: { toast: h.toast }, on: (name: string, fn: NonNullable<typeof h.command>) => {
  expect(name).toBe("command");
  h.command = fn;
  return () => { h.command = undefined; };
} } }));
vi.mock("./state", () => ({ uid: () => "fixture-group" }));
vi.mock("./teamPages", () => ({
  askOfTeam: () => signal(null),
  teamPagesStatus: signal("ready"),
  teamPlace: signal({ readOnly: false }),
}));
vi.mock("./walkthroughCall", () => ({ canCall: () => true }));
vi.mock("./teamGroups", () => ({ teamGroupAsk }));
const { askKeepWalk, showedPage, walkOver, walkToKeep, KEEP_WALK } = await import("./walkthroughShown");

function show(room: string, site: string, seq = 1) {
  showedPage({ room, title: `Walk ${room}`, scopeKey: "fixture" }, { seq, url: `https://${site}.example/`, title: site, at: 1 });
}
function press() { h.command?.({ name: "toast.action", args: { action: KEEP_WALK } }); }
beforeEach(() => { h.toast.mockClear(); teamGroupAsk.value = null; });

it("an old toast cannot open a newer walkthrough", () => {
  show("a", "first");
  walkOver("a");
  expect(h.toast).toHaveBeenCalledExactlyOnceWith("The walkthrough is over. You showed 1 page.", KEEP_WALK);
  show("b", "second");
  press();
  expect(teamGroupAsk.value).toBeNull();
  expect(walkToKeep.value).toEqual({ title: "Walk b", pages: 1 });
  askKeepWalk();
  expect(teamGroupAsk.value).toMatchObject({ shown: { name: "Walk b", offers: [{ url: "https://second.example/" }] } });
});

it("an old toast cannot open changed pages of the same walkthrough", () => {
  show("c", "first");
  walkOver("c");
  show("c", "second", 2);
  press();
  expect(teamGroupAsk.value).toBeNull();
  expect(walkToKeep.value).toEqual({ title: "Walk c", pages: 2 });
});

it("the current notice opens only its reviewed pages, once", () => {
  show("d", "current");
  walkOver("d");
  press();
  expect(teamGroupAsk.value).toMatchObject({ shown: { name: "Walk d", offers: [{ url: "https://current.example/" }] } });
  teamGroupAsk.value = null;
  press();
  expect(teamGroupAsk.value).toBeNull();
});
