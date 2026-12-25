// @vitest-environment happy-dom
// A team's first steps, in the shell against a small stand-in for the Portal: on whose Home the list is, what a tick writes, and
// writing the list. state/firstSteps.e2e.test.ts does the same with two people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { LIST_ID, doneId, doneValue, listValue, type Step } from "../state/firstSteps";
import { openSteps, resetStepsForTests, stepsChanged, stepsSheet } from "../state/firstStepsStore";
import { SEEN_ID, missingId, missingValue } from "../state/stepsMissing";
import { resetMissingForTests } from "../state/stepsMissingStore";
import { gotIt, resetNewHereForTests } from "../state/newHereStore";
import { apps, contexts, layout, status, toasts } from "../state/store";
import { resetShelfForTests } from "../state/teamShelf";
import { firstPos, shelfValue } from "../state/teamShelfLogic";
import { paletteCommands } from "./commands";
import { FirstStepsCard } from "./FirstStepsCard";
import { FirstStepsDialog } from "./FirstStepsDialog";
import { MissingStepDialog } from "./MissingStepDialog";
import { NewHereCard } from "./NewHereCard";

const NOTES = "dev.mini.notes";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, rooms: {} as Record<string, Record<string, Entry>>, seq: 0, writes: 0, down: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  // A room, by its name, that takes ops as the Portal does.
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    const name = /\/([a-z-]+)(?:\/ops)?(?:\?|$)/.exec(path)?.[1] ?? "";
    portal.rooms[name] ??= {};
    const room = portal.rooms[name];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    portal.writes++;
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, portal: async (_a: string, _m: string, path: string) => { await Promise.resolve(); return structuredClone(portal.answers[path.split("?")[0]] ?? {}); } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const card = () => root.querySelector<HTMLElement>(".first-steps");
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const boxes = () => [...must(card()).querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
const fields = () => [...must(dialog()).querySelectorAll<HTMLInputElement>(".steps-write input")];
const type = async (el: HTMLInputElement, v: string) => { await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(NewHereCard, { quiet }), h(FirstStepsCard, { quiet }), h(FirstStepsDialog, {}), h(MissingStepDialog, {})), root); }); await flush(); };
/** The next time: what this computer remembers stays, what the window held goes. */
const again = async () => { await act(async () => { render(null, root); }); resetStepsForTests(); resetNewHereForTests(); await show(); };
const STEPS: Step[] = [{ id: "a", text: "Read the brief", item: { app: NOTES, key: "n1", title: "Atlas brief" } }, { id: "b", text: "Say hello to Asha" }];
const put = (id: string, value: unknown, by = "u_asha") => { portal.rooms.starters ??= {}; portal.rooms.starters[id] = { value, seq: ++portal.seq, by, at: Date.now() }; };
const heard = () => act(async () => { stepsChanged({ type: "portal.collab.ops", target: { id: "core/starters" }, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" } } as never); });
const joined = (days: number) => { portal.answers["orgs/org/members"] = { members: [{ userId: "u_me", name: "Ben", joinedAt: Date.now() - days * 864e5 }] }; };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetStepsForTests(); resetMissingForTests(); resetNewHereForTests(); resetShelfForTests();
  Object.assign(portal, { rooms: {}, seq: 0, writes: 0, down: false });
  portal.answers = {
    "workspaces/ws": { workspace: { id: "ws", createdBy: "u_asha", description: "" } },
    "workspaces/ws/members": { members: [{ userId: "u_me", name: "Ben", role: "member" }, { userId: "u_asha", name: "Asha", role: "admin" }] },
  };
  joined(1);
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never;
  apps.value = [NOTES].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: "Notes", views: [{ id: "main", title: "Main", slots: ["pane"] }] } })) as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("on Home", () => {
  it("is for somebody being welcomed, and stays after the welcome has gone", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show();
    expect(must(card()).querySelector("h2")?.textContent).toBe("First steps in Design");
    expect(must(card()).querySelector(".first-steps-count")?.textContent).toBe("None done yet");
    expect(must(card()).querySelector(".first-steps-foot p")?.textContent).toBe("Asha wrote them. Your team can see what you tick.");
    await act(async () => { gotIt(); });
    await again();
    expect(root.querySelector(".new-here:not(.first-steps)")).toBeNull();
    expect(boxes().length).toBe(2);
    expect(portal.writes).toBe(0);
  });
  it("is not for somebody who has been here for long, nor for whoever wrote it, nor where there is no list", async () => {
    await show();
    expect(card()).toBeNull();
    put(LIST_ID, listValue(STEPS, "Ben"), "u_me");
    await again();
    expect(card()).toBeNull();
    localStorage.clear(); joined(100);
    put(LIST_ID, listValue(STEPS, "Asha"));
    await again();
    expect(card()).toBeNull();
  });
  it("is held back while titles are", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show(true);
    expect(card()).toBeNull();
  });
  it("a tick is kept for the team, a step opens its item, and with the last one it says so and is over", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show();
    await click(button("Open Atlas brief", card()));
    expect(layout.value.items.map((i) => i.appId)).toEqual([NOTES]);
    await click(boxes()[0]);
    expect(portal.rooms.starters[doneId("u_me")].value).toEqual(doneValue(["a"], "Ben"));
    await click(boxes()[1]);
    expect(must(card()).querySelector("h2")?.textContent).toBe("You have done the first steps in Design");
    expect(portal.rooms.starters[doneId("u_me")].value).toEqual(doneValue(["a", "b"], "Ben"));
    await again();
    expect(card()).toBeNull();
  });
  it("a tick that could not be kept goes back, and the person is told", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show();
    portal.down = true;
    await click(boxes()[0]);
    expect(boxes()[0].checked).toBe(false);
    expect(toasts.value.map((t) => t.text)).toEqual(["Mini cannot reach your team right now. Try again when you are connected."]);
  });
  it("somebody who may only look keeps their ticks to this computer, and is told so", async () => {
    contexts.value = tree("viewer");
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show();
    expect(must(card()).querySelector(".first-steps-foot p")?.textContent).toBe("Asha wrote them. Only you see what you tick.");
    await click(boxes()[1]);
    expect(portal.writes).toBe(0);
    await again();
    expect(boxes().map((b) => b.checked)).toEqual([false, true]);
  });
  it("goes when it is put away, and comes back when asked for", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show();
    await click(button("Put away", card()));
    expect(card()).toBeNull();
    await again();
    expect(card()).toBeNull();
    await act(async () => { openSteps(); }); await flush();
    await click(button("Show them on my Home"));
    expect(card()).not.toBeNull();
  });
  it("a list that is written while they look appears", async () => {
    await show();
    expect(card()).toBeNull();
    put(LIST_ID, listValue(STEPS, "Asha"));
    await heard(); await flush();
    expect(boxes().length).toBe(2);
  });
});

describe("writing it", () => {
  const open = async () => { joined(100); await show(); await act(async () => { openSteps(); }); await flush(); };
  it("starts with three empty lines, keeps what was written with what it opens, and takes it back", async () => {
    portal.rooms.shelf = { [discussionEntryId(NOTES, "n1")]: { value: shelfValue({ id: "", app: NOTES, key: "n1", title: "Atlas brief", pos: firstPos([]), by: { id: "u_asha", name: "Asha" }, at: 5, seq: 0 }), seq: 1, by: "u_asha", at: 5 } };
    await open();
    expect(fields().map((f) => f.placeholder)).toEqual(["Read the brief", "Say hello to whoever leads it", "Pick a task that nobody has"]);
    expect(must(button("Save first steps")).disabled).toBe(true);
    await type(fields()[0], "Read the brief");
    const pick = must(must(dialog()).querySelector("select"));
    expect([...pick.options].map((o) => o.textContent)).toEqual(["Opens nothing", "Atlas brief (Notes)"]);
    await act(async () => { pick.value = pick.options[1].value; pick.dispatchEvent(new Event("change", { bubbles: true })); });
    await type(fields()[2], "Say hello");
    await click(button("Save first steps"));
    expect(dialog()).toBeNull();
    expect(portal.rooms.starters[LIST_ID].value).toMatchObject({ byName: "Ben", steps: [{ text: "Read the brief", item: { app: NOTES, key: "n1", title: "Atlas brief" } }, { text: "Say hello" }] });
    const t = toasts.value[toasts.value.length - 1];
    expect([t.text, t.action]).toEqual(["Everyone new to Design finds these 2 steps on Home", "Undo"]);
    await act(async () => { t.onAction?.(); }); await flush();
    expect(portal.rooms.starters[LIST_ID]).toBeUndefined();
  });
  it("moves, adds and takes out lines, and a step keeps its ticks when its words change", async () => {
    put(LIST_ID, listValue(STEPS, "Asha")); put(doneId("u_cy"), doneValue(["b"], "Cy"), "u_cy");
    await open();
    expect(must(dialog()).querySelector(".steps-who li")?.textContent).toMatch(/Cy1 of 2 done, /);
    await click(button("Move step 2 up"));
    await type(fields()[0], "Say hello to everybody");
    await click(button("Add a step"));
    expect(document.activeElement).toBe(fields()[2]);
    await click(button("Take out step 2"));
    expect(document.activeElement).toBe(fields()[1]);
    await click(button("Save first steps"));
    expect(portal.rooms.starters[LIST_ID].value).toMatchObject({ steps: [{ id: "b", text: "Say hello to everybody" }] });
  });
  it("says when a teammate was first, keeps what was typed, and then may be saved over it", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await open();
    await type(fields()[0], "Mine");
    put(LIST_ID, listValue([{ id: "z", text: "Theirs" }], "Cy"), "u_cy");
    await click(button("Save first steps"));
    expect(must(dialog()).textContent).toContain("A teammate changed this list while you had it open.");
    expect(fields()[0].value).toBe("Mine");
    await click(button("Save first steps"));
    expect(portal.rooms.starters[LIST_ID].value).toMatchObject({ steps: [{ id: "a", text: "Mine" }, { id: "b" }] });
  });
  it("with no lines left takes the list away", async () => {
    put(LIST_ID, listValue([STEPS[1]], "Asha"));
    await open();
    await click(button("Take out step 1"));
    await click(button("Take the list away"));
    expect(portal.rooms.starters[LIST_ID]).toBeUndefined();
  });
  it("a viewer reads it and is offered no change, and the command is there for them", async () => {
    contexts.value = tree("viewer");
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show();
    const cmd = must(paletteCommands().find((c) => c.name === "firstSteps"));
    expect(cmd.available?.()).toBe(true);
    await act(async () => { openSteps(); }); await flush();
    expect([...must(dialog()).querySelectorAll(".steps-read li")].map((l) => l.textContent)).toEqual(["Read the brief", "Say hello to Asha"]);
    expect(button("Save first steps")).toBeUndefined();
    await click(button("Close"));
    expect(stepsSheet.value).toBeNull();
  });
});

describe("what was missing in them", () => {
  const missing = () => Object.entries(must(portal.rooms.starters)).filter(([id]) => id.startsWith("missing-") && id !== SEEN_ID).map(([, e]) => (e.value as { text: string }).text);
  const seen = () => (portal.rooms.starters[SEEN_ID]?.value as { ids: string[] } | undefined)?.ids;
  const home = () => root.querySelector<HTMLElement>(".steps-missed");
  it("is told to whoever wrote them, and can be taken back", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show();
    await click(button("Something missing?", card()));
    expect(button("Tell Asha")?.disabled).toBe(true);
    await type(must(must(dialog()).querySelector("input")), "  Where the logo files are ");
    await click(button("Tell Asha"));
    expect([missing(), dialog(), toasts.value.at(-1)?.text]).toEqual([["Where the logo files are"], null, "Asha finds it on Home, and can add it for whoever comes next"]);
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush();
    expect(missing()).toEqual([]);
  });
  it("is not said to be taken back once it was looked at, or changed", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show();
    const tell = async () => { await click(button("Something missing?", card())); await type(must(must(dialog()).querySelector("input")), "Where the logo files are"); await click(button("Tell Asha")); return Object.keys(portal.rooms.starters).filter((id) => id.startsWith("missing-") && id !== SEEN_ID).at(-1) as string; };
    const undo = async () => { await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(); return toasts.value.at(-1)?.text; };
    put(SEEN_ID, { v: 1, ids: [await tell()] }, "u_asha");
    expect(await undo()).toBe("It was looked at already, so it was not taken back");
    expect(missing()).toEqual(["Where the logo files are"]);
    put(await tell(), missingValue("Where the font files are", "Ben"));
    expect(await undo()).toBe("It was changed since, so it was not taken back");
  });
  it("keeps what was typed when it did not go through", async () => {
    put(LIST_ID, listValue(STEPS, "Asha"));
    await show(); await click(button("Something missing?", card()));
    await type(must(must(dialog()).querySelector("input")), "The VPN"); portal.down = true; await click(button("Tell Asha"));
    expect([must(dialog()).querySelector("[role=alert]")?.textContent, must(must(dialog()).querySelector("input")).value]).toEqual([expect.stringContaining("cannot reach your team"), "The VPN"]);
  });
  it("is on the Home of whoever wrote them, goes into the list from there, and Undo has it wait again", async () => {
    joined(400); put(LIST_ID, listValue(STEPS, "Ben"), "u_me"); put(missingId("a"), missingValue("Where the logo files are", "Cal"), "u_cal");
    await show();
    expect([card(), home()?.textContent]).toEqual([null, expect.stringMatching(/^Cal missed something in your first steps“Where the logo files are”/)]);
    await click(button("Add it to the steps…", home()));
    expect([fields().map((f) => f.value), document.activeElement === fields()[2]]).toEqual([["Read the brief", "Say hello to Asha", "Where the logo files are"], true]);
    await click(button("Save first steps"));
    expect([(portal.rooms.starters[LIST_ID].value as { steps: Step[] }).steps.map((s) => s.text).at(-1), seen(), home()]).toEqual(["Where the logo files are", ["missing-a"], null]);
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(); await flush();
    expect([(portal.rooms.starters[LIST_ID].value as { steps: Step[] }).steps.length, seen(), !!home()]).toEqual([2, [], true]);
  });
  it("can be put away from Home and from the list, and is not shown to anybody else", async () => {
    joined(400); put(LIST_ID, listValue(STEPS, "Ben"), "u_me"); put(missingId("a"), missingValue("Logo", "Cal"), "u_cal"); put(missingId("b"), missingValue("VPN", "Dee"), "u_dee");
    await show();
    expect(home()?.textContent).toContain("2 new teammates missed something");
    await click(button("Put “Logo” away", home()));
    expect([seen(), home()?.textContent]).toEqual([["missing-a"], expect.stringContaining("“VPN”")]);
    await act(async () => { openSteps(); }); await flush();
    expect(must(dialog()).querySelector("[aria-labelledby=steps-missing]")?.textContent).toMatch(/VPN.*Dee/);
    await click(button("Put “VPN” away"));
    expect([seen(), must(dialog()).querySelector("[aria-labelledby=steps-missing]")]).toEqual([["missing-a", "missing-b"], null]);
    await act(async () => { render(null, root); });
    portal.rooms.starters = {}; put(LIST_ID, listValue(STEPS, "Asha")); put(missingId("a"), missingValue("Logo", "Cal"), "u_cal");
    await again(); expect(home()).toBeNull();
  });
});
