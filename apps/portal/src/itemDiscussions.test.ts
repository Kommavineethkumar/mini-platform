// What a channel Mini keeps for an item is called, and what a teammate can and cannot make it say (itemDiscussions.ts).
import { describe, expect, it } from "vitest";
import type { Conversation } from "@mini/types";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { aboutChannel, aboutWords, appsIn, itemRefOf, itemsIn, linkPlace, linkWords, named, titleRefusal } from "./itemDiscussions";

const CANVAS = "dev.mini.canvas";
const channel = (title: string, o: Partial<Conversation> = {}) => ({ kind: "channel" as const, open: true, title, scope: { kind: "workspace" as const, id: "ws1" }, ...o });
const entry = (app: string, key: string, title: unknown, o: object = {}) => [discussionEntryId(app, key), { value: { v: 1, app, key, title, ...o }, seq: 1 }] as const;
const room = (...e: (readonly [string, unknown])[]) => ({ head: 1, entries: Object.fromEntries(e) });
const known = (r: unknown, apps: unknown = [{ id: CANVAS, name: "Canvas", enabled: true }]) => ({ items: itemsIn(r), apps: appsIn(apps) });

describe("which channels are an item's discussion", () => {
  it("takes an open channel of a workspace or project with Mini's own title", () => {
    expect(itemRefOf(channel("comments:dev.mini.canvas:launch"))).toMatchObject({ appId: CANVAS, key: "launch" });
    expect(itemRefOf(channel("comments:dev.mini.canvas:launch", { scope: { kind: "project", id: "p1", workspaceId: "ws1" } }))).toMatchObject({ place: { kind: "project", id: "p1" } });
  });
  it("takes no channel a person made with such a title, nor anything else", () => {
    for (const c of [
      channel("comments:dev.mini.canvas:launch", { open: undefined }), channel("design"), channel("comments: Q3"), channel("comments:a b:c"),
      channel("comments:dev.mini.canvas:launch", { kind: "mail" }), channel("comments:dev.mini.canvas:launch", { scope: { kind: "org", id: "org1" } }),
    ]) expect(itemRefOf(c)).toBeNull();
  });
});

describe("what it is called", () => {
  it("has the item's name and its app's, also when the title holds only a hash", () => {
    const long = `boards/${"x".repeat(100)}`, key = `~${long}`;
    const k = known(room(entry(CANVAS, "launch", "Launch plan"), entry(CANVAS, key, "Long one")));
    const a = aboutChannel(channel("comments:dev.mini.canvas:launch"), k);
    expect(a).toMatchObject({ key: "launch", name: "Launch plan", app: "Canvas", closed: null });
    expect(a && aboutWords(a)).toBe("Launch plan in Canvas");
    expect(aboutChannel(channel(discussionTitle(CANVAS, key)), k)).toMatchObject({ key, name: "Long one" });
  });
  it("says its app when the name is not known, and never an id", () => {
    const c = channel("comments:dev.mini.canvas:launch");
    expect(named(c, aboutChannel(c, undefined)).title).toBe("Discussion in Canvas");
    const hash = channel("comments:dev.mini.canvas:~0123abc");
    expect(aboutChannel(hash, undefined)).toMatchObject({ key: null, closed: null });
    expect(aboutChannel(hash, known(room()))?.closed).toMatch(/cannot tell which item/);
  });
  it("leaves out an entry under another id, of another version, deleted, or with no usable name", () => {
    const [, right] = entry(CANVAS, "launch", "Launch plan"), id = discussionEntryId(CANVAS, "launch");
    for (const r of [room(["other", right]), room([id, { ...right, tomb: true }]), room(entry(CANVAS, "launch", " \n ")), room(entry(CANVAS, "launch", 7)), room(entry(CANVAS, "launch", "x", { v: 2 })), null, [], { entries: 3 }]) expect(itemsIn(r).size).toBe(0);
  });
  it("cuts a name and takes hidden characters out of it", () => {
    const k = known(room(entry(CANVAS, "launch", `Pay\u202e\u200b\nroll ${"x".repeat(400)}`)));
    const name = aboutChannel(channel("comments:dev.mini.canvas:launch"), k)?.name ?? "";
    expect(name.startsWith("Pay roll x")).toBe(true);
    expect(name).toHaveLength(120);
  });
  it("does not let a name read as another of Mini's titles", () => {
    const c = channel("comments:dev.mini.canvas:launch");
    expect(named(c, aboutChannel(c, known(room(entry(CANVAS, "launch", "comments:dev.mini.vault:secret"))))).title).toBe("Discussion in Canvas");
  });
  it("shows a private channel with such a title as a channel of its own, without the id", () => {
    const own = (title: string) => named(channel(title, { open: undefined }), null).title;
    expect(own("comments:dev.mini.canvas:launch")).toBe("");
    expect(own("comments: Q3 feedback")).toBe("Q3 feedback");
    expect(own("design")).toBe("design");
  });
});

describe("whether the item can be opened", () => {
  it("says so when its app is not there or is off, and nothing while that is not known", () => {
    const c = channel("comments:dev.mini.canvas:launch");
    expect(aboutChannel(c, known(room(), []))?.closed).toBe("Canvas is not installed in this workspace, so this item cannot be opened here.");
    expect(aboutChannel(c, known(room(), [{ id: CANVAS, name: "Canvas", enabled: false }]))?.closed).toMatch(/^Canvas is turned off in this workspace/);
    expect(aboutChannel(c, { items: null, apps: null })?.closed).toBeNull();
    expect(appsIn({ error: "no" })).toBeNull();
  });
});

describe("a link to an item", () => {
  const link = { app: CANVAS, key: "launch", workspace: "ws1" };
  const org = (id: string, ws: string) => ({ id, name: id, role: "member", workspaces: [{ id: ws, name: "Studio", role: "member", projects: [{ id: "p1", name: "Launch", role: "member" }] }] });
  const s = { org: org("acct/org1", "acct/ws1"), me: { user: { id: "amy" }, orgs: [org("org1", "ws1"), org("org2", "ws2")] } } as unknown as Parameters<typeof linkPlace>[0];

  it("leads to a place of the person's, here or in another of their organisations", () => {
    expect(linkPlace(s, link)).toEqual({ org: "org1", place: { kind: "workspace", id: "ws1" } });
    expect(linkPlace(s, { ...link, workspace: "ws2", project: "p1" })).toEqual({ org: "org2", place: { kind: "project", id: "p1", workspaceId: "ws2" } });
  });
  it("leads nowhere when it is none of theirs or does not say", () => {
    for (const l of [{ ...link, workspace: "ws9" }, { ...link, project: "p9" }, { app: CANVAS, key: "launch" }]) expect(linkPlace(s, l)).toBeNull();
  });
  it("is called by the index's name, else the shelf's, else by its app", () => {
    const shelf = itemsIn(room(entry(CANVAS, "launch", "On the shelf")));
    expect(linkWords(link, { ...known(room(entry(CANVAS, "launch", "Launch plan"))), shelf }).words).toBe("Launch plan · Canvas");
    expect(linkWords(link, { ...known(room()), shelf })).toEqual({ words: "On the shelf · Canvas", label: "Open On the shelf in Canvas" });
    expect(linkWords(link, undefined)).toEqual({ words: "An item in Canvas", label: "Open an item in Canvas" });
    expect(linkWords(link, known(room(entry(CANVAS, "launch", "comments:dev.mini.vault:secret")))).words).toBe("An item in Canvas");
  });
});

describe("a title typed by hand", () => {
  it("cannot be one Mini keeps for its own", () => {
    expect(titleRefusal(" comments:dev.mini.canvas:launch")).toMatch(/“comments:”/);
    expect(titleRefusal("canvas:board")).toMatch(/“canvas:”/);
    for (const fine of ["design", "Comments and ideas", "canvas"]) expect(titleRefusal(fine)).toBeNull();
  });
});
