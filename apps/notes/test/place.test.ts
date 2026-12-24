import { describe, expect, it } from "vitest";
import { type Note, placeActions, sidebarEntries } from "../src/core";
import { headingsOf, isSpot, placeStateOf, resolveSpot, slugOf, spotAt, spotKey, spotNote } from "../src/place";
import { lineOf, lineStart } from "../src/placeView";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOTE = [
  "# Queue notes",
  "Intro line.",
  "",
  "## Ring buffers",
  "A ring buffer drops the oldest entry when full.",
  "Writers never block.",
  "",
  "## Durable queues",
  "Fsync every batch of 64 entries.",
  "```",
  "## Not a heading",
  "```",
  "## Notes",
  "first notes section",
  "## Notes",
  "second notes section",
].join("\n");

const at = (text: string, words: string) => { const i = text.indexOf(words); expect(i).toBeGreaterThanOrEqual(0); return i; };

describe("heading anchors (place.ts)", () => {
  it("lists headings outside code with slugs and which one of a slug each is", () => {
    expect(slugOf("Bulk API: *the* [[Plan|plan]] & [docs](https://x.y)")).toBe("bulk-api-the-plan-docs");
    expect(slugOf("Café über")).toBe("café-über");
    const hs = headingsOf(NOTE);
    expect(hs.map((h) => [h.text, h.slug, h.nth, h.level])).toEqual([
      ["Queue notes", "queue-notes", 0, 1], ["Ring buffers", "ring-buffers", 0, 2], ["Durable queues", "durable-queues", 0, 2], ["Notes", "notes", 0, 2], ["Notes", "notes", 1, 2],
    ]);
    for (const h of hs) expect(NOTE.slice(h.start).startsWith("#")).toBe(true);
    // Windows line ends keep the offsets true.
    const crlf = "Top\r\n## Two\r\nbody";
    expect(crlf.slice(headingsOf(crlf)[0]!.start).startsWith("## Two")).toBe(true);
  });

  it("keeps the nearest heading and a few words around the spot, inside the section", () => {
    const pos = at(NOTE, "drops the oldest");
    const s = spotAt(NOTE, pos, pos, 7);
    expect(s).toMatchObject({ v: 1, heading: { slug: "ring-buffers", nth: 0, text: "Ring buffers" }, sel: 0, at: 7 });
    expect(NOTE.slice(pos - s.before.length, pos)).toBe(s.before);
    expect(s.after.startsWith("drops the oldest")).toBe(true);
    expect(s.before.length).toBeLessThanOrEqual(32);
    expect(s.after.length).toBeLessThanOrEqual(48);
    // Words never reach across into the next section.
    const end = at(NOTE, "Writers never block.") + "Writers never block.".length;
    expect(spotAt(NOTE, end).after).not.toContain("Durable");
    expect(isSpot(s)).toBe(true);
    expect(spotKey("n_a1")).toBe("spot:n_a1");
  });

  it("finds the spot again after edits above it and inside its section", () => {
    const pos = at(NOTE, "drops the oldest");
    const s = spotAt(NOTE, pos, pos + "drops the oldest".length);
    expect(s.sel).toBe("drops the oldest".length);
    const edited = NOTE.replace("Intro line.", "A much longer introduction, written later.\n\nWith a new paragraph.").replace("## Ring buffers\n", "## Ring buffers\nAdded first.\n");
    const r = resolveSpot(edited, s);
    expect(r.found).toBe("exact");
    expect(edited.slice(r.pos, r.end)).toBe("drops the oldest");
    expect(spotNote(r, s)).toBe("");
  });

  it("follows a uniquely moved passage even when its previous heading is still present", () => {
    const passage = "Keep the whole passage here so that the saved words can find their way back.";
    const original = `# First section
${passage}

# New section
`;
    const moved = `# First section
Different paragraph.

# New section
${passage}

# End
`;
    const selected = "saved words";
    const start = original.indexOf(selected);
    const spot = spotAt(original, start, start + selected.length);
    const result = resolveSpot(moved, spot);
    expect(result).toMatchObject({ found: "near", pos: moved.indexOf(selected), heading: { text: "New section" } });
    expect(moved.slice(result.pos, result.end)).toBe(selected);
    expect(spotNote(result, spot)).not.toContain("is gone");
    const duplicate = `${moved}${passage}\n\n`;
    expect(resolveSpot(duplicate, spot)).toMatchObject({ found: "heading", heading: { text: "First section" } });
  });

  it("falls back to the heading when the words under it are gone", () => {
    const s = spotAt(NOTE, at(NOTE, "Writers never"));
    const edited = NOTE.replace("A ring buffer drops the oldest entry when full.\nWriters never block.", "Rewritten from scratch.");
    const r = resolveSpot(edited, s);
    expect(r.found).toBe("heading");
    expect(edited.slice(r.pos).startsWith("## Ring buffers")).toBe(true);
    expect(spotNote(r, s)).toBe("The words you were at under “Ring buffers” changed, so the note opens at that heading.");
  });

  it("follows the words when the heading is renamed, and opens at the top with a quiet note when both are gone", () => {
    const s = spotAt(NOTE, at(NOTE, "Fsync every"));
    const renamed = NOTE.replace("## Durable queues", "## Write-ahead log");
    const r = resolveSpot(renamed, s);
    expect(r.found).toBe("near");
    expect(renamed.slice(r.pos).startsWith("Fsync every")).toBe(true);
    expect(r.heading?.text).toBe("Write-ahead log");
    expect(spotNote(r, s)).toBe("The saved words moved from “Durable queues”, so the note opens where they are now.");
    const gone = NOTE.replace("## Durable queues\nFsync every batch of 64 entries.\n", "");
    const g = resolveSpot(gone, s);
    expect(g).toEqual({ pos: 0, end: 0, found: "moved" });
    expect(spotNote(g, s)).toBe("The heading “Durable queues” is gone, so the note opens at the top.");
    expect(placeStateOf(gone, s)).toBe("moved");
    expect(placeStateOf(renamed, s)).toBe("kept");
    expect(placeStateOf(NOTE, null)).toBeNull();
  });

  it("keeps two headings with one name as two places", () => {
    const second = spotAt(NOTE, at(NOTE, "second notes"));
    expect(second.heading).toMatchObject({ slug: "notes", nth: 1 });
    const r = resolveSpot(NOTE, second);
    expect(NOTE.slice(r.pos).startsWith("second notes")).toBe(true);
    // A heading in a code block is not a heading.
    expect(headingsOf(NOTE).some((h) => h.text === "Not a heading")).toBe(false);
  });

  it("a spot above every heading stays there, and a lone snippet must be long and found once to count elsewhere", () => {
    const top = spotAt(NOTE, 0);
    expect(top.heading).toMatchObject({ slug: "queue-notes" });
    const plain = "Shopping\nmilk\neggs";
    const s = spotAt(plain, at(plain, "eggs"));
    expect(s.heading).toBeUndefined();
    expect(resolveSpot("Shopping\nbread\nmilk\neggs", s).found).toBe("exact");
    expect(resolveSpot("Totally different", spotAt(plain, 0))).toMatchObject({ pos: 0, found: "exact" });
    const short = spotAt("# A\nok\n# B\nok", at("# A\nok\n# B\nok", "ok"));
    // "ok" is too short to be looked for outside its heading, so a removed heading is a moved spot.
    expect(resolveSpot("# C\nok\nok", short).found).toBe("moved");
  });

  it("ignores anything read back from storage that is not a spot it wrote", () => {
    for (const v of [null, 1, "x", {}, { v: 2, before: "", after: "", sel: 0, at: 1 }, { v: 1, before: "x".repeat(99), after: "", sel: 0, at: 1 }, { v: 1, before: "", after: "", sel: -1, at: 1 }, { v: 1, before: "", after: "", sel: 0, at: 1, heading: { slug: 3 } }]) {
      expect(isSpot(v)).toBe(false);
      expect(placeStateOf(NOTE, v)).toBeNull();
    }
  });

  it("maps lines and offsets for the view", () => {
    expect(lineStart(NOTE, 3)).toBe(at(NOTE, "## Ring"));
    expect(lineOf(NOTE, at(NOTE, "## Ring"))).toBe(3);
    expect(lineStart("a", 9)).toBe(1);
  });
});

const n = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: true, createdAt: 1, updatedAt: 1, ...over });

describe("pinned notes as places in the sidebar", () => {
  it("uses the Browser's place action ids, and says when the kept spot moved", () => {
    expect(placeActions(null).map((a) => a.id)).toEqual(["unpin", "rename", "spot"]);
    expect(placeActions("kept")).toEqual([{ id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "rename", label: "Rename…" }, { id: "spot", label: "Remember this spot" }, { id: "addPlace", label: "Keep another place in this note" }]);
    expect(placeActions("moved").map((a) => a.id)).toEqual(["unpin", "rename", "spot", "forgetSpot"]);
    const [kept, moved] = sidebarEntries([n("n_k", "Kept\nbody", { updatedAt: 2 }), n("n_m", "Moved\nbody")], (x) => (x.id === "n_k" ? "kept" : "moved"));
    expect(kept!.subtitle).toBe("body");
    expect(moved!.subtitle).toBe("Your spot here moved · body");
    expect(sidebarEntries([n("n_m", "Only")], () => "moved")[0]!.subtitle).toBe("Your spot here moved");
  });

  it("the worker reads each pinned note's spot when it publishes, and drops it when the pin or the note goes", async () => {
    const f = fakeCtx();
    const published: any[] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args: any) => {
      if (capability === "shell.sidebar") { published.push(args.entries); return { count: args.entries.length }; }
      return base(capability, op, args);
    }) as any;
    const w = worker as any;
    const { id } = await w["notes.create.v1"]({ text: NOTE }, f.ctx);
    // The view keeps the spot (storage.kv, `spot:<id>`) before it pins.
    f.store.set(spotKey(id), spotAt(NOTE, at(NOTE, "Fsync every")));
    await w["notes.update.v1"]({ id, pinned: true }, f.ctx);
    expect(published.at(-1)[0].actions.map((a: { id: string }) => a.id)).toEqual(["place", "unpin", "rename", "spot", "addPlace"]);
    // An edit that removes the heading and its words: the entry now says the spot moved.
    await w["notes.update.v1"]({ id, text: NOTE.replace("## Durable queues\nFsync every batch of 64 entries.\n", "") }, f.ctx);
    expect(published.at(-1)[0].actions.map((a: any) => a.id)).toEqual(["unpin", "rename", "spot", "forgetSpot"]);
    expect(published.at(-1)[0].subtitle).toMatch(/^Your spot here moved/);
    // The spot never reaches the entry itself.
    expect(JSON.stringify(published.at(-1))).not.toContain("Fsync");
    await w["notes.update.v1"]({ id, pinned: false }, f.ctx);
    expect(f.store.has(spotKey(id))).toBe(false);
    // Notes listings never see spots.
    expect((await w["notes.list.v1"]({}, f.ctx)).notes.map((x: any) => x.id)).toEqual([id]);
    f.store.set(spotKey(id), spotAt(NOTE, 0));
    await w["notes.delete.v1"]({ id }, f.ctx);
    await w["notes.delete.v1"]({ id, permanent: true }, f.ctx);
    expect(f.store.has(spotKey(id))).toBe(false);
  });
});
