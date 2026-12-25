// Two people writing in one shared note at once, each with a room of their own on one portal: what either of them typed is
// in the note when both stop, whatever the order the saves, the answers and the connection come in.
import { afterEach, describe, expect, it } from "vitest";
import { CollabConflictError, createCollabRoom } from "@mini/sdk";
import { NOTE_ENTRY_BYTES, roomStore, type NotesArrangement, type NotesRoom } from "../src/collab";
import type { Note } from "../src/core";
import { createNoteSync } from "../src/noteSync";
import type { NoteConflict } from "../src/ui/types";
import { note, noteScope, sharedNotes } from "./shared-portal";

const wait = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));
const closing: (() => void)[] = [];
afterEach(() => { closing.splice(0).forEach((c) => { c(); }); });

/** The editor's half of a save, as App.tsx does it, without a screen. */
async function editor(net: ReturnType<typeof sharedNotes>, name: string, device = net.device(noteScope("member", name))) {
  const room = await createCollabRoom<Note, NotesArrangement>(device.host, "notes", { maxEntryBytes: NOTE_ENTRY_BYTES, presenceMs: 0 }) as NotesRoom;
  closing.push(() => room.close());
  let pending: string | null = null, saving = false, failures = 0;
  const e = {
    room, device, id: null as string | null, text: "", conflict: null as NoteConflict | null, notices: [] as string[],
    get failures() { return failures; }, get unsaved() { return pending !== null || saving; },
    open(id: string) {
      e.id = id; e.text = room.get(id)?.value.text ?? ""; pending = null; e.conflict = null;
      const aside = sync.opened(id, e.text);
      if (aside !== undefined) { e.conflict = { id, mine: aside, theirs: e.text, deleted: false, sentence: "" }; e.text = aside; pending = aside; }
    },
    close() { e.id = null; },
    remove: (id: string) => store.remove(id),
    type(change: (t: string) => string) { e.text = change(e.text); pending = e.text; },
    async save(): Promise<void> {
      if (saving || e.conflict || pending === null || !e.id) return;
      const id = e.id;
      let text = pending;
      pending = null; saving = true;
      try {
        const now = sync.follow(id, { mine: text });
        if (now === "conflict") { pending ??= text; return; }
        if (now === "merge") { if (pending === null) return; text = pending; pending = null; }
        sync.sending(id, text);
        await store.update(id, { text });
        sync.sent(id, text);
      } catch (err) {
        if (sync.failed(id, text) && err instanceof CollabConflictError) return;
        pending ??= text; failures++;
      } finally { saving = false; }
    },
    /** Save until nothing is left to save. */
    async settle() { for (let n = 0; n < 40; n++) { await e.save(); await wait(); if (pending === null && !saving) return; if (e.conflict) return; } },
  };
  const sync = createNoteSync({
    open: () => e.id, mine: () => pending ?? e.text, composing: () => false, conflict: () => e.conflict, by: () => undefined,
    unsynced: (id) => pending !== null || saving || !!room.get(id)?.pending,
    showConflict: (c) => { e.conflict = c; }, show: (t) => { e.text = t; }, queue: (t) => { pending = t; }, notice: (t) => { e.notices.push(t); },
  });
  const store = roomStore(room, (id) => { const x = room.get(id); return !x ? undefined : x.pending ? sync.baseFor(id)?.seq : x.seq; });
  sync.attach(room);
  room.subscribe("change", (c) => { if (c.origin !== "local" && e.id && c.entries.some((x) => x.id === e.id)) sync.follow(e.id); });
  return e;
}
const PLAN = "Plan\n\nFood\n- bread\n\nPlaces\n- park";
const start = (text = PLAN) => { const net = sharedNotes(); net.portal.set("n_a", note("n_a", text)); return net; };

describe("two people in one shared note", () => {
  it("saves that cross are both kept, and both end on the same text", async () => {
    const net = start();
    const me = await editor(net, "Me"), asha = await editor(net, "Asha");
    me.open("n_a"); asha.open("n_a");
    me.type((t) => t.replace("- bread", "- bread\n- cheese"));
    asha.type((t) => t.replace("- park", "- park\n- lake"));
    await Promise.all([me.save(), asha.save()]);
    await me.settle(); await asha.settle(); await wait(5);
    const both = "Plan\n\nFood\n- bread\n- cheese\n\nPlaces\n- park\n- lake";
    expect(net.text("n_a")).toBe(both);
    expect([me.text, asha.text]).toEqual([both, both]);
    expect(me.conflict ?? asha.conflict).toBeNull();
    expect(me.failures + asha.failures).toBe(0);
  });

  it("a teammate's next edit that arrives before the answer to my save is laid in, and what I typed since stays", async () => {
    const net = start();
    const me = await editor(net, "Me");
    me.open("n_a");
    let answer = () => {};
    me.device.answers = () => new Promise<void>((r) => { answer = r; });
    me.type((t) => t.replace("- bread", "- bread, two loaves"));
    const saving = me.save();
    await wait(5);
    net.teammate("n_a", (t) => t.replace("- park", "- park at ten"));
    me.type((t) => t.replace("two loaves", "two loaves, and jam"));
    me.device.answers = null;
    answer(); await saving; await me.settle();
    expect(net.text("n_a")).toBe("Plan\n\nFood\n- bread, two loaves, and jam\n\nPlaces\n- park at ten");
    expect(me.text).toBe(net.text("n_a"));
    expect(me.conflict).toBeNull();
  });

  it("a delete made offline leaves a note that a teammate wrote in since, and says so", async () => {
    const net = start();
    net.portal.set("n_b", note("n_b", "Old list"));
    const me = await editor(net, "Me");
    me.device.offline();
    await me.remove("n_a"); await me.remove("n_b");
    expect(me.room.get("n_a")).toBeUndefined();
    net.teammate("n_a", (t) => `${t}\n- museum`);
    me.device.back(); await wait(20);
    expect(net.text("n_a")).toBe(`${PLAN}\n- museum`);
    expect(me.room.get("n_a")?.value.text).toBe(`${PLAN}\n- museum`);
    expect(me.notices).toEqual(["“Plan” was not deleted, because it was changed after you deleted it. Look at it, and delete it again if you still want to."]);
    // Nobody touched this one.
    expect(me.room.get("n_b")).toBeUndefined();
    expect(net.text("n_b")).toBeUndefined();
  });

  it("a write whose answer was lost is not taken for someone else's", async () => {
    const net = start();
    const me = await editor(net, "Me");
    me.open("n_a");
    me.device.answers = async () => { me.device.offline(); };
    me.type((t) => `${t}\n- museum`);
    await me.save();
    me.device.answers = null;
    me.type((t) => `${t} at noon`);
    await me.save();
    me.device.back(); await wait(20); await me.settle();
    expect(net.text("n_a")).toBe(`${PLAN}\n- museum at noon`);
    expect(me.text).toBe(net.text("n_a"));
    expect(me.conflict).toBeNull();
  });

  it("offline edits meet what changed meanwhile once the connection is back", async () => {
    const net = start();
    const me = await editor(net, "Me");
    me.open("n_a");
    me.device.offline();
    me.type((t) => t.replace("- bread", "- bread\n- olives")); await me.save();
    me.type((t) => t.replace("- olives", "- olives and figs")); await me.save();
    net.teammate("n_a", (t) => t.replace("- park", "- park\n- pier"));
    me.device.back(); await wait(20); await me.settle();
    expect(net.text("n_a")).toBe("Plan\n\nFood\n- bread\n- olives and figs\n\nPlaces\n- park\n- pier");
    expect(me.text).toBe(net.text("n_a"));
    expect(me.conflict).toBeNull();
  });

  it("an offline edit of a note that is closed when it goes out is laid together too", async () => {
    const net = start();
    net.portal.set("n_b", note("n_b", "Other"));
    const me = await editor(net, "Me");
    me.open("n_a");
    me.device.offline();
    me.type((t) => t.replace("- bread", "- rice")); await me.save();
    me.open("n_b");
    net.teammate("n_a", (t) => t.replace("- park", "- beach"));
    me.device.back(); await wait(30);
    expect(net.text("n_a")).toBe("Plan\n\nFood\n- rice\n\nPlaces\n- beach");
    expect(me.text).toBe("Other");
    expect(me.notices).toEqual([]);
  });

  it("when that cannot be done, my version is put aside, said, and there to choose when the note is opened, even after a restart", async () => {
    const net = start();
    const me = await editor(net, "Me");
    me.open("n_a");
    me.device.offline();
    me.type((t) => t.replace("- bread", "- rice")); await me.save();
    me.close();
    net.teammate("n_a", (t) => t.replace("- bread", "- noodles"));
    me.device.back(); await wait(30);
    expect(net.text("n_a")).toContain("- noodles");
    expect(me.notices).toEqual(["“Plan” was changed here and by someone else while you were offline. Open it to choose which version to keep."]);
    me.room.close();
    const later = await editor(net, "Me", net.device(noteScope("member"), me.device.h.kv));
    later.open("n_a");
    expect(later.conflict).toMatchObject({ mine: PLAN.replace("- bread", "- rice"), theirs: PLAN.replace("- bread", "- noodles") });
  });

  it("an offline edit from before Mini was closed is never merged from a guess", async () => {
    const net = start();
    const me = await editor(net, "Me");
    me.open("n_a");
    me.device.offline();
    me.type((t) => t.replace("- bread", "- rice")); await me.save();
    me.room.close();
    const again = net.device(noteScope("member"), me.device.h.kv);
    again.offline();
    const later = await editor(net, "Me", again);
    later.open("n_a");
    expect(later.text).toContain("- rice");
    later.type((t) => `${t}\n- castle`); await later.save();
    net.teammate("n_a", (t) => t.replace("Plan", "Our plan"));
    again.back(); await wait(30);
    // Not overwritten, not dropped: both versions are shown.
    expect(net.text("n_a")).toBe(PLAN.replace("Plan", "Our plan"));
    expect(later.conflict).toMatchObject({ mine: `${PLAN.replace("- bread", "- rice")}\n- castle`, theirs: PLAN.replace("Plan", "Our plan") });
  });

  it("a note deleted while my offline edit waited comes back as a note of its own", async () => {
    const net = start();
    const me = await editor(net, "Me"), asha = await editor(net, "Asha");
    me.open("n_a");
    me.device.offline();
    me.type((t) => `${t}\n- mine`); await me.save();
    me.close();
    await asha.room.remove("n_a");
    me.device.back(); await wait(30);
    const kept = me.room.entries().map((x) => x.value);
    expect(kept.map((n) => n.text)).toEqual([`${PLAN}\n- mine`]);
    expect(kept[0]?.id).not.toBe("n_a");
    expect(me.notices[0]).toContain("Your version was kept as a new note.");
  });

  it("a teammate's pin that crosses my save does not stop it", async () => {
    const net = start();
    const me = await editor(net, "Me");
    me.open("n_a");
    let go = () => {};
    me.device.sends = () => new Promise<void>((r) => { go = r; });
    me.type((t) => `${t}\n- late`);
    const saving = me.save();
    await wait(2);
    net.portal.set("n_a", { ...note("n_a", PLAN), pinned: true });
    me.device.sends = null;
    go(); await saving; await me.settle();
    expect(net.portal.entries.n_a.value).toMatchObject({ text: `${PLAN}\n- late`, pinned: true });
    expect(me.failures).toBe(0);
  });

  it("a write that is refused for good is not sent over and over, and the text stays", async () => {
    const net = start();
    const me = await editor(net, "Me");
    me.open("n_a");
    net.portal.reject = () => ({ code: "forbidden" });
    me.type((t) => `${t}\n- mine`);
    await me.save();
    expect(me.failures).toBe(1);
    expect(net.portal.opsPosted()).toHaveLength(1);
    expect(me.text).toBe(`${PLAN}\n- mine`);
    expect(me.unsaved).toBe(true);
  });

  it("a long sitting: random edits, crossing saves, late answers and lost connections lose no word and end the same", async () => {
    let seed = 41;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    for (let round = 0; round < 12; round++) {
      // Each keeps to lines of their own, between lines nobody touches; both also add lines of their own at the end.
      const net = start(["Title", "me:", "--", "asha:", "--", "end"].join("\n"));
      const people = [await editor(net, "Me"), await editor(net, "Asha")];
      const own = ["me:", "asha:"], typed: string[] = [];
      for (const p of people) {
        p.open("n_a");
        const slow = () => wait(rnd(4));
        p.device.answers = slow; p.device.sends = slow;
      }
      for (let n = 0; n < 60; n++) {
        const who = rnd(2), p = people[who] as (typeof people)[number], mark = own[who] ?? "";
        const what = rnd(10);
        if (what < 6) {
          const word = `w${round}_${n}`;
          typed.push(word);
          if (rnd(4)) p.type((t) => t.split("\n").map((l) => (l.startsWith(mark) ? `${l} ${word}` : l)).join("\n"));
          else p.type((t) => `${t}\n${word}`);
        } else if (what < 9) void p.save();
        else if (p.device.online) p.device.offline(); else p.device.back();
        if (!rnd(3)) await wait(rnd(5));
      }
      for (const p of people) if (!p.device.online) p.device.back();
      for (let n = 0; n < 60; n++) {
        await Promise.all(people.map((p) => p.settle())); await wait(8);
        if (people.every((p) => !p.unsaved && p.text === net.text("n_a") && !p.room.get("n_a")?.pending)) break;
      }
      expect(people.map((p) => p.conflict)).toEqual([null, null]);
      expect(people.map((p) => p.text)).toEqual([net.text("n_a"), net.text("n_a")]);
      const words = net.text("n_a")?.match(/w\d+_\d+/g) ?? [];
      expect([...words].sort()).toEqual([...typed].sort());
      people.forEach((p) => { p.room.close(); });
    }
  }, 30_000);
});
