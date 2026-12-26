// @vitest-environment happy-dom
// A comment on a note's text that names a teammate reaches them when Notes is closed: one message with a true mention, once the
// comment is saved, and a link that opens the note at the comment.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Stage } from "./note-people";

const stage = vi.hoisted((): Stage => ({ settings: {}, toast: vi.fn(), toastError: vi.fn(), board: null }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return stage.collab; }, get messages() { return stage.messages; }, get shared() { return stage.shared; }, get settings() { return stage.settings; },
    request: async () => ({}), kv: { get: async (k: string) => stage.kv?.get(k), list: async (p = "") => [...(stage.kv?.keys() ?? [])].filter((k) => k.startsWith(p)), set: async (k: string, v: unknown) => { stage.kv?.set(k, v); }, delete: async (k: string) => { stage.kv?.delete(k); } },
    view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    cap: async () => ({ actions: stage.board ? [{ id: "teamboard.project.people.v1" }] : [] }), invoke: async () => ({ status: "ok", output: { people: stage.board ?? [] } }),
    ui: { setTitle: vi.fn(), toast: stage.toast, toastError: stage.toastError, openView: vi.fn() },
  },
}));
import { parseItemLink } from "@mini/types/itemLink";
import { createCollabRoom } from "@mini/sdk";
import { COMMENTS_ROOM, problemWith, type Value } from "../src/comments/model";
import { useNotices } from "../src/notices/useNotices";
import { Person, Team, tick } from "./note-people";
import { noteScope, sharedNotes } from "./shared-portal";

const PLAN = "Launch plan\n\nWe leave on Friday at nine.\n\n- bread and cheese\n- the red balloon";
let team: Team;
beforeEach(() => {
  stage.kv = new Map(); stage.settings = { labsNoteComments: true }; stage.board = [{ id: "usr_asha", name: "Asha" }, { id: "usr_priya", name: "Priya" }, { id: "usr_ben", name: "Ben" }];
  team = new Team(stage, { [COMMENTS_ROOM]: problemWith }, { n_a: PLAN, n_b: "Other note" });
});
afterEach(() => { team.end(); vi.clearAllMocks(); });

/** `who` writes about `on`: `Is it paid for, @Asha?`, posted. */
async function comment(who: Person, on: string, before: string, name?: string, after = "") {
  await who.select(on);
  await who.key(who.text, "N", { code: "KeyN", altKey: true, shiftKey: true });
  await who.write("Your comment", before, name, after);
  await who.press("Post comment");
}
const link = (body: string | undefined) => parseItemLink(body?.split("\n")[1]);
const panel = (p: Person) => p.host.querySelector<HTMLElement>(".note-comments");
const opened = (p: Person) => panel(p)?.querySelector(".nc-thread[data-on] .nc-words")?.textContent ?? null;

describe("a teammate named in a comment on the text", () => {
  it("is told once, in words that say where, with a link that opens the note at the comment", async () => {
    const asha = new Person(team, "Asha");
    await asha.open();
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    const priya = new Person(team, "Priya");
    expect(priya.told).toEqual(["comments on the note “Launch plan”"]);
    const body = team.inbox.bodies()[0];
    expect(team.inbox.bodies()).toHaveLength(1);
    expect(body?.split("\n")[0]).toBe("On “the red balloon”: @{user:usr_priya} is it paid for?");
    const thread = [...team.beside(COMMENTS_ROOM).entries.keys()][0];
    expect(link(body)).toEqual({ app: "dev.mini.notes", key: `n_a#${thread}`, workspace: "ws_1" });
    expect(asha.missed).toBeNull();

    await priya.open("Other note");
    await priya.follow(link(body)?.key ?? "");
    expect(priya.text.value).toBe(PLAN);
    expect(opened(priya)).toContain("is it paid for?");
  });

  it("is told of a reply too, and not told again of anything that is no new words for them", async () => {
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await asha.open(); await priya.open();
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    await priya.press("1 comment, 1 for you");
    await priya.do(() => panel(priya)?.querySelector<HTMLElement>(".nc-head")?.click());
    await priya.write("Your reply", "Yes ", "Asha", " since Monday");
    await priya.press("Reply");
    expect(asha.told).toEqual(["comments on the note “Launch plan”"]);
    expect(link(team.inbox.bodies()[1])?.key).toBe(link(team.inbox.bodies()[0])?.key);
    await priya.press("Resolve");
    await asha.press("Reopen");
    await asha.do(() => asha.room(COMMENTS_ROOM).setStatus("live"));
    expect(team.inbox.messages).toHaveLength(2);
  });

  it("nobody is told of a comment that names nobody, a typed name, or oneself", async () => {
    stage.board = [{ id: "usr_asha", name: "Asha" }];
    const asha = new Person(team, "Asha");
    await asha.open();
    await comment(asha, "the red balloon", "@Priya and @Asha see this");
    expect(team.beside(COMMENTS_ROOM).entries.size).toBe(1);
    expect(team.inbox.messages).toEqual([]);
    expect(team.inbox.convs).toEqual([]);
  });

  it("is told of a comment written offline only when it reaches the team", async () => {
    const asha = new Person(team, "Asha");
    await asha.open();
    await comment(asha, "bread and cheese", "x");
    await asha.do(() => asha.room(COMMENTS_ROOM).setStatus("offline"));
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    expect(team.inbox.messages).toEqual([]);
    await asha.do(() => asha.room(COMMENTS_ROOM).setStatus("live"));
    expect(team.inbox.messages).toHaveLength(1);
  });

  it("is not told of a comment the team's room refused, and is once it goes through", async () => {
    const asha = new Person(team, "Asha");
    await asha.open();
    await asha.do(() => { asha.room(COMMENTS_ROOM).refuse = new Error("no"); });
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    expect(team.inbox.messages).toEqual([]);
    expect(asha.missed).toBeNull();
    await asha.do(() => { asha.room(COMMENTS_ROOM).refuse = null; });
    await asha.press("Try again");
    expect(team.inbox.messages).toHaveLength(1);
  });

  it("when the message fails the comment stays, a line says who was not told, and Try again tells them once", async () => {
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await asha.open();
    team.inbox.refuse({ status: 403, code: "policy" });
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    expect(team.beside(COMMENTS_ROOM).entries.size).toBe(1);
    expect(asha.missed).toBe("Your comment is saved, but Priya was not told about it.");
    await asha.press("Try again", asha.host.querySelector(".missed-notice") ?? undefined);
    await tick();
    expect(asha.missed).toBeNull();
    expect(priya.told).toHaveLength(1);
  });

  it("offers no Try again to someone who may not write in the workspace's messages, and the line can be put away", async () => {
    const asha = new Person(team, "Asha");
    await asha.open();
    team.inbox.refuse({ status: 403, code: "read_only" });
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    expect(asha.missed).toContain("Priya was not told");
    expect(asha.find("Try again")).toBeUndefined();
    await asha.press("Dismiss");
    expect(asha.missed).toBeNull();
  });

  it("two windows of one person tell once", async () => {
    const one = new Person(team, "Asha"), two = new Person(team, "Asha");
    await one.open(); await two.open();
    await comment(one, "the red balloon", "", "Priya", " is it paid for?");
    await tick();
    expect(team.inbox.messages).toHaveLength(1);
  });
});

describe("words changed since", () => {
  it("tells who is named now and was not before, and nobody again", async () => {
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya"), ben = new Person(team, "Ben");
    await asha.open();
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    const change = async (before: string, name?: string, after = "") => { await asha.press("Edit"); await asha.write("Your words", before, name, after); await asha.press("Save"); };
    await change("@Priya is it paid for yet?");
    expect(team.inbox.messages).toHaveLength(1);
    await change("@Priya and ", "Ben", " is it paid for yet?");
    expect(priya.told).toHaveLength(1);
    expect(ben.told).toEqual(["comments on the note “Launch plan”"]);
    expect(team.inbox.bodies()[1]).toContain("@{user:usr_ben} is it paid for yet?");
    expect(team.inbox.bodies()[1]).not.toContain("usr_priya");
    await change("@Priya and @Ben is it paid for now?");
    expect(team.inbox.messages).toHaveLength(2);
  });
});

describe("Notes closed before the message left", () => {
  /** What is on this device when Notes is closed while the comment is saved and its notice is not out. */
  const closed = async () => {
    const asha = new Person(team, "Asha");
    await asha.open();
    let kept: Map<string, unknown> | null = null;
    const set = stage.kv?.set.bind(stage.kv);
    if (stage.kv && set) stage.kv.set = (k, v) => { set(k, v); if (k.startsWith("notice-due:")) kept = new Map([...(kept ?? []), [k, v]]); return stage.kv as Map<string, unknown>; };
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    expect([...(stage.kv?.keys() ?? [])].filter((k) => k.startsWith("notice-due:"))).toEqual([]);
    const left = kept as Map<string, unknown> | null;
    if (left?.size !== 1) throw new Error("nothing was kept");
    expect(JSON.stringify([...left])).not.toContain("paid");
    // As if none of it had left.
    team.inbox.messages.length = 0; team.inbox.inbox.length = 0;
    await asha.do(() => { render(null, asha.host); });
    stage.kv = new Map(left);
    return left;
  };
  it("they are told when it is next opened, once", async () => {
    await closed();
    const again = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await again.open(); await tick(60);
    expect(priya.told).toEqual(["comments on the note “Launch plan”"]);
    expect(stage.kv?.size).toBe(0);
    await new Person(team, "Asha").open();
    expect(team.inbox.messages).toHaveLength(1);
  });
  it("not when the comment is gone, or it is more than a day ago", async () => {
    const left = await closed(), shared = team.beside(COMMENTS_ROOM), was = new Map(shared.entries);
    shared.entries.clear();
    await new Person(team, "Asha").open(); await tick(60);
    expect(stage.kv?.size).toBe(0);
    shared.entries = was;
    stage.kv = new Map([...left].map(([k, v]) => [k, { ...(v as object), at: Date.now() - 25 * 3_600_000 }]));
    await new Person(team, "Asha").open(); await tick(60);
    expect(stage.kv?.size).toBe(0);
    expect(team.inbox.messages).toEqual([]);
  });
});

describe("with the SDK's own room", () => {
  it("a comment is told about when the portal has it, not before, and not again when the room is opened anew", async () => {
    const net = sharedNotes(), device = net.device(noteScope("member", "Asha")), host = document.createElement("div");
    stage.messages = team.inbox.api("usr_asha");
    const join = async () => { const r = await createCollabRoom<Value>(device.host, COMMENTS_ROOM, { validate: problemWith, notifySetConfirmation: true, presenceMs: 0 }); team.ends.push(() => r.close()); return r; };
    function Probe({ room }: { room: Awaited<ReturnType<typeof join>> }) {
      useNotices<Value>({ room, one: "", several: "", seedOf: (e) => e.id, notice: (_e, seed) => ({ seed, people: [{ id: "usr_priya", name: "Priya" }], channel: "c", body: "@{user:usr_priya}" }) });
      return null;
    }
    const room = await join();
    await act(async () => { render(<Probe room={room} />, host); });
    team.ends.push(() => render(null, host));
    const value: Value = { t: "reply", on: "aaaaaaaa", text: "x", by: { id: "usr_asha", name: "Asha" }, at: 1 };
    device.offline();
    await act(async () => { await room.update("r.aaaaaaaa.bbbbbbbb", value).catch(() => {}); });
    await tick(60);
    expect(team.inbox.messages).toEqual([]);
    await act(async () => { device.back(); await room.update("r.aaaaaaaa.cccccccc", value).catch(() => {}); });
    await tick(100);
    expect(team.inbox.messages).toHaveLength(2);
    const again = await join();
    await act(async () => { render(<Probe room={again} />, host); });
    await tick(60);
    expect(again.entries()).toHaveLength(2);
    expect(team.inbox.messages).toHaveLength(2);
  });
});

describe("opening the notice", () => {
  const start = async () => {
    const asha = new Person(team, "Asha");
    await asha.open();
    await comment(asha, "the red balloon", "", "Priya", " is it paid for?");
    return { asha, key: link(team.inbox.bodies()[0])?.key ?? "" };
  };
  it("shows a resolved comment among the resolved ones", async () => {
    const { asha, key } = await start();
    await asha.press("Resolve");
    const priya = new Person(team, "Priya");
    await priya.start(); await priya.follow(key);
    expect(opened(priya)).toContain("is it paid for?");
  });
  it("says when the comment was deleted, and still opens the note", async () => {
    const { asha, key } = await start();
    await act(async () => { await asha.room(COMMENTS_ROOM).batch([{ op: "del", id: key.slice(4) }]); });
    const priya = new Person(team, "Priya");
    await priya.start(); await priya.follow(key);
    expect(priya.text.value).toBe(PLAN);
    expect(stage.toast).toHaveBeenCalledWith("That comment was deleted.");
  });
  it("opens the note and says which switch shows it while Comments on the text is off", async () => {
    const { key } = await start();
    stage.settings = {};
    const priya = new Person(team, "Priya");
    await priya.start(); await priya.follow(key);
    expect(priya.text.value).toBe(PLAN);
    expect(priya.asked).not.toContain(COMMENTS_ROOM);
    expect(stage.toast).toHaveBeenCalledWith("Turn on “Comments on the text” in Settings › Advanced › Labs to see the comment this is about.");
  });
  it("a link to the note alone, or to no note, works as before", async () => {
    const priya = new Person(team, "Priya");
    await priya.start(); await priya.follow("n_b");
    expect(priya.text.value).toBe("Other note");
    await priya.follow("n_gone#t.aaaaaaaa");
    expect(priya.host.textContent).toContain("That note is no longer in the team's notes.");
  });
});
