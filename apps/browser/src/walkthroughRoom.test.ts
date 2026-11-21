import { describe, expect, it } from "vitest";
import { capabilitiesFor, type CollabEntry, type CollabPeer, type CollabScope, type CollabScopeKind } from "@mini/types";
import { followPhase, followTarget, walkthroughProblem, type WalkthroughEntry } from "./core/walkthrough";
import {
  follow, identityFor, inviteCode, newWalkthroughRoomName, parseInviteCode, present, type WalkthroughRoom,
} from "./walkthroughRoom";

type Room = Parameters<typeof follow>[0];
type Listener = (e: unknown) => void;

/** One walkthrough room as several people see it: entries stamped with the writer's id (as the Portal does), presence per handle. */
function fakeSpace() {
  const entries = new Map<string, CollabEntry<WalkthroughEntry>>();
  const handles = new Set<{ peer: CollabPeer; listeners: Map<string, Set<Listener>> }>();
  let seq = 0, sessions = 0;
  const emit = (type: string, e: unknown) => handles.forEach((h) => h.listeners.get(type)?.forEach((cb) => cb(e)));
  const peers = () => [...handles].map((h) => h.peer);

  function join(id: string, kind: CollabScopeKind = "project"): Room {
    const role = "member";
    const scope: CollabScope = {
      kind, key: "j:acc/org/ws/prj", workspaceId: "ws", projectId: "prj", label: { workspace: "Team" }, role,
      capabilities: capabilitiesFor(role, kind), ...(kind === "personal" ? {} : { self: { id, name: id.toUpperCase() } }),
    };
    const h = { peer: { id, name: id.toUpperCase(), role, session: `s${++sessions}`, hue: 0, at: sessions } as CollabPeer, listeners: new Map<string, Set<Listener>>() };
    handles.add(h);
    emit("presence", { peers: peers(), joined: [h.peer], left: [] });
    return {
      scope,
      get: (key) => entries.get(key),
      async update(key, value, o) {
        const problem = walkthroughProblem(key, value);
        if (problem) throw new Error(problem);
        if (o?.ifSeq !== undefined && (entries.get(key)?.seq ?? 0) !== o.ifSeq) throw new Error("conflict");
        const e: CollabEntry<WalkthroughEntry> = { id: key, value: structuredClone(value), seq: ++seq, by: id, at: seq };
        entries.set(key, e);
        emit("change", { entries: [e], removed: [], origin: "remote" });
        return e;
      },
      presence: peers,
      setPresence(p) {
        const { live: _was, ...rest } = h.peer;
        h.peer = p.live ? { ...rest, live: p.live } : rest;
        emit("presence", { peers: peers(), joined: [], left: [] });
      },
      subscribe: ((type: string, cb: Listener) => {
        const set = h.listeners.get(type) ?? new Set<Listener>();
        h.listeners.set(type, set.add(cb));
        return () => { set.delete(cb); };
      }) as WalkthroughRoom["subscribe"],
      close() {
        handles.delete(h);
        emit("presence", { peers: peers(), joined: [], left: [h.peer] });
      },
    };
  }
  return { join, entries, peers };
}

const page = (n: number, extra: { private?: boolean; url?: string } = {}) => ({ url: extra.url ?? `https://site.test/page${n}`, title: `Page ${n}`, private: extra.private ?? false });

async function walkthrough() {
  const space = fakeSpace();
  const asha = await present(space.join("asha"), "Onboarding", () => 1000);
  await asha.invite([{ id: "ben", name: "Ben" }]);
  const ben = follow(space.join("ben"), "asha");
  return { space, asha, ben };
}

describe("a walkthrough room", () => {
  it("lets an invited teammate follow each shared step in their own Browser, and tells the presenter where they are", async () => {
    const { asha, ben } = await walkthrough();
    expect(followPhase(ben.state())).toBe("waiting");
    expect(await asha.share(page(1), "  the pricing table ")).toBeNull();
    expect(followTarget(ben.state())).toMatchObject({ seq: 1, url: "https://site.test/page1", highlight: "the pricing table" });
    ben.opened(1);
    expect(followTarget(ben.state())).toBeNull();
    expect(asha.followers()).toEqual([{ id: "ben", name: "BEN", signal: { mode: "following", on: 1 } }]);
    await asha.share(page(2));
    expect(followTarget(ben.state())?.seq).toBe(2);
  });

  it("never publishes a private tab, a non-web page or the credentials in an address", async () => {
    const { space, asha, ben } = await walkthrough();
    expect(await asha.share(page(1, { private: true }))).toMatch(/Private tabs/);
    expect(await asha.share(page(1, { url: "file:///etc/hosts" }))).toMatch(/Only web pages/);
    expect(space.entries.has("step")).toBe(false);
    await asha.share(page(1, { url: "https://me:pw@site.test/doc?token=abc&id=7#access_token=x" }));
    expect(followTarget(ben.state())?.url).toBe("https://site.test/doc?id=7");
  });

  it("does not steer a project member who was not invited", async () => {
    const { space, asha } = await walkthrough();
    const cara = follow(space.join("cara"), "asha");
    await asha.share(page(1));
    expect(followPhase(cara.state())).toBe("notInvited");
    expect(followTarget(cara.state())).toBeNull();
    expect(space.peers().find((p) => p.id === "cara")?.live).toBeUndefined();
  });

  it("pauses to explore while steps queue up, then rejoins at the presenter's latest", async () => {
    const { asha, ben } = await walkthrough();
    await asha.share(page(1));
    ben.opened(1);
    ben.explore();
    await asha.share(page(2));
    await asha.share(page(3));
    expect(followTarget(ben.state())).toBeNull();
    expect(asha.followers()[0]?.signal).toEqual({ mode: "exploring" });
    ben.rejoin();
    expect(followTarget(ben.state())?.seq).toBe(3);
  });

  it("shows a page the teammate cannot open instead of retrying it, and the presenter sees which step", async () => {
    const { asha, ben } = await walkthrough();
    await asha.share(page(1, { url: "https://intranet.test/hr" }));
    ben.failed(1, "403 Forbidden");
    expect(ben.state().blocked).toEqual({ seq: 1, url: "https://intranet.test/hr", reason: "403 Forbidden" });
    expect(followTarget(ben.state())).toBeNull();
    expect(asha.followers()[0]?.signal).toEqual({ mode: "following", blocked: 1 });
    await asha.share(page(2));
    expect(followTarget(ben.state())?.seq).toBe(2);
  });

  it("notices the presenter leaving and coming back", async () => {
    const { space, asha, ben } = await walkthrough();
    await asha.share(page(1));
    asha.close();
    expect(followPhase(ben.state())).toBe("presenterAway");
    const again = await present(space.join("asha"), "ignored");
    expect(followPhase(ben.state())).toBe("live");
    expect(again.guests()).toEqual([{ id: "ben", name: "Ben" }]);
  });

  it("stops following at once when revoked, takes no later step and withdraws the teammate's signal", async () => {
    const { space, asha, ben } = await walkthrough();
    await asha.share(page(1));
    ben.opened(1);
    await asha.revoke("ben");
    expect(followPhase(ben.state())).toBe("revoked");
    await asha.share(page(2));
    expect(followTarget(ben.state())).toBeNull();
    expect(space.peers().find((p) => p.id === "ben")?.live).toBeUndefined();
    expect(asha.followers()).toEqual([]);
  });

  it("ends for everyone, and cannot be presented again", async () => {
    const { space, asha, ben } = await walkthrough();
    await asha.share(page(1));
    await asha.end();
    expect(followPhase(ben.state())).toBe("ended");
    await expect(present(space.join("asha"), "again")).rejects.toThrow(/has ended/);
  });

  it("ignores entries written by anyone but the presenter", async () => {
    const { space, asha, ben } = await walkthrough();
    await asha.share(page(1));
    await expect(present(space.join("mallory"), "Mine")).rejects.toThrow(/Someone else/);
    const mallory = space.join("mallory");
    await mallory.update("step", { seq: 9, url: "https://evil.test/", title: "Evil", at: 1 });
    await mallory.update("access", { guests: [] });
    await mallory.update("meta", { title: "Mine", started: 1, ended: 2 });
    expect(followPhase(ben.state())).toBe("live");
    expect(ben.state().step?.seq).toBe(1);
    expect(space.entries.get("step")?.by).toBe("asha");
    const late = follow(space.join("ben"), "asha");
    expect(followTarget(late.state())?.url).toBe("https://site.test/page1");
    await asha.share(page(2));
    expect(followTarget(ben.state())?.seq).toBe(2);
  });

  it("tells the presenter step numbers only, never an address", async () => {
    const { space, asha, ben } = await walkthrough();
    await asha.share(page(1));
    ben.opened(1);
    expect(JSON.stringify(space.peers().map((p) => p.live ?? null))).not.toMatch(/site\.test|https?:/);
  });

  it("needs a team workspace or project", () => {
    expect(() => follow(fakeSpace().join("ben", "personal"), "asha")).toThrow(/team workspace or project/);
  });

  it("lists people who opened the room but are not invited, and lets them follow once invited", async () => {
    const { space, asha } = await walkthrough();
    const cara = follow(space.join("cara"), "asha");
    space.join("cara");
    await asha.share(page(1));
    expect(asha.waiting()).toEqual([{ id: "cara", name: "CARA" }]);
    expect(followTarget(cara.state())).toBeNull();
    await asha.invite(asha.waiting());
    expect(asha.waiting()).toEqual([]);
    expect(followTarget(cara.state())?.seq).toBe(1);
  });
});

describe("an invite code", () => {
  it("names the room and the presenter, and nothing else", () => {
    const room = newWalkthroughRoomName();
    expect(room).toMatch(/^walkthrough-[0-9a-f]{8}-[0-9a-f]{4}$/);
    expect(newWalkthroughRoomName()).not.toBe(room);
    const code = inviteCode({ room, presenter: "acc/1 2" });
    expect(parseInviteCode(`  ${code}\n`)).toEqual({ room, presenter: "acc/1 2" });
  });

  it("refuses text that is not an invite code", () => {
    for (const text of ["", "walkthrough:", "walkthrough:room/", "walkthrough:Room/asha", "walkthrough:room/asha/x",
      "walkthrough:room/%E0%A4%A", `walkthrough:room/${"a".repeat(129)}`, "https://site.test/walkthrough:room/asha"]) {
      expect(parseInviteCode(text)).toBeNull();
    }
  });

  it("opens steps in the teammate's own, non-private identity", () => {
    expect(identityFor(fakeSpace().join("ben").scope)).toEqual({ private: false });
  });
});
