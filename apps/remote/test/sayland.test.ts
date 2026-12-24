import { describe, expect, it } from "vitest";
import { normalizeSnapshot } from "../src/model";
import {
  HERE, MAX_QUEUE, RESEND_MS, SAYLAND_STATUS, buildDigest, cleanLine, contentWords, dateIn, dayLabel, digestItem, enqueue, landing,
  lineOf, mergeResults, openChips, parseDigest, parseQueue, parseWire, queueLine, scoreRooms, settle, takeDigest, toCaptureWire,
  understand, whyLine, wireCommand, type QueueItem, type SayDigest,
} from "../src/sayland";

// Wednesday, December 9 2026
const NOW = new Date(2026, 11, 9, 10, 0);

const digest = (patch: Partial<SayDigest> = {}): SayDigest => ({
  v: 1,
  rooms: [
    { id: "rm_plan0001", name: "Weekly plan", words: ["rail", "contrast", "harbour", "venue"] },
    { id: "rm_ferry001", name: "Ferry research", words: ["timetable", "fare"] },
    { id: "rm_trip0001", name: "Ferry booking", words: ["fare", "ticket"] },
  ],
  current: "rm_plan0001",
  results: [],
  ...patch,
});

describe("words", () => {
  it("keeps the words that carry meaning, stemmed, without repeats", () => {
    expect(contentWords("Add to the weekly plan: review the Dusk contrast on Friday!")).toEqual(["weekly", "plan", "review", "dusk", "contrast", "friday"]);
    expect(contentWords("fares fares FARES")).toEqual(["fare"]);
  });
  it("cleans a line: hidden characters and breaks to spaces, cut to the limit", () => {
    expect(cleanLine("  a\u0000b\n\nc‮d  ")).toBe("a b c d");
    expect(cleanLine(42)).toBe("");
    expect(cleanLine("x".repeat(500)).length).toBe(400);
  });
});

describe("the digest", () => {
  it("carries each Room's name and words from its recent items, not the name's own words or numbers", () => {
    const d = buildDigest([{ id: "rm_a0000001", name: "Ferry research", titles: ["Ferry fares 2026", "Timetable · Harbour line", "Ferry fares 2026"] }], "rm_a0000001", []);
    expect(d.rooms).toEqual([{ id: "rm_a0000001", name: "Ferry research", words: ["fare", "timetable", "harbour"] }]);
    expect(d.current).toBe("rm_a0000001");
  });
  it("leaves the words out when asked (your computer is locked) and drops a current Room it does not list", () => {
    const d = buildDigest([{ id: "rm_a0000001", name: "Plan", titles: ["Secret thing"] }], "rm_gone0001", [], { words: false });
    expect(d.rooms[0]?.words).toEqual([]);
    expect(d.current).toBeNull();
  });
  it("is read back defensively, and rides in the status items without the top bar seeing it", () => {
    expect(parseDigest({ v: 2, rooms: [] })).toBeNull();
    const parsed = parseDigest({ v: 1, rooms: [{ id: "bad id!", name: "x" }, { id: "rm_ok000001", name: "Ok", words: ["fine", "<b>", 3] }], current: "rm_nope", results: [{ id: "sl_1", state: "landed", to: "agent", roomName: "Ok" }, { id: "sl_2", state: "exploded" }] });
    expect(parsed).toEqual({ v: 1, rooms: [{ id: "rm_ok000001", name: "Ok", words: ["fine"] }], current: null, results: [{ id: "sl_1", state: "landed", to: "agent", roomName: "Ok" }] });
    const other = { appId: "dev.mini.focus", appName: "Focus", icon: "timer" };
    const { digest: d, rest } = takeDigest([other, digestItem(digest())]);
    expect(d?.rooms.length).toBe(3);
    expect(rest).toEqual([other]);
    const snap = normalizeSnapshot({ version: 1, shell: { statusItems: [other, { appId: SAYLAND_STATUS, sayland: digest() }] } });
    expect(snap.shell.statusItems).toEqual([other]);
    expect(snap.sayland?.current).toBe("rm_plan0001");
    expect(normalizeSnapshot({ version: 1, shell: { statusItems: [other] } }).sayland).toBeNull();
  });
});

describe("matching a thought to a Room", () => {
  it("is sure when the whole name is said, and says why", () => {
    const u = understand({ text: "Add to the weekly plan: review the Dusk contrast on Friday" }, digest(), NOW);
    expect(openChips(u)).toEqual([]);
    expect(u.chips.find((c) => c.key === "where")?.choices[0]?.label).toBe("Weekly plan");
    expect(u.because).toBe("because you said “weekly plan”");
    expect(landing(u)).toEqual({ line: "Review the Dusk contrast on Friday (Fri, Dec 11)", room: "rm_plan0001", roomName: "Weekly plan", to: "notes" });
    expect(whyLine(u)).toBe("Will land in Weekly plan › Notes, because you said “weekly plan”.");
  });
  it("is unsure when words fit two Rooms: the Where chip must be chosen before anything lands", () => {
    const u = understand({ text: "Compare the two ferry fares" }, digest(), NOW);
    expect(openChips(u).map((i) => u.chips[i]?.key)).toEqual(["where"]);
    expect(landing(u)).toBeNull();
    expect(whyLine(u)).toBe("Not sure about where. Choose to go on.");
    const where = u.chips.find((c) => c.key === "where");
    if (!where) throw new Error("no where chip");
    expect(where.choices.slice(0, 2).map((c) => c.label).sort()).toEqual(["Ferry booking", "Ferry research"]);
    const pick = where.choices.findIndex((c) => c.value === "rm_ferry001");
    const v = understand({ text: "Compare the two ferry fares" }, digest(), NOW, settle({}, where, pick));
    expect(landing(v)).toEqual({ line: "Compare the two ferry fares", room: "rm_ferry001", roomName: "Ferry research", to: "agent" });
    expect(whyLine(v)).toBe("Will land in Ferry research › the Agent, as a draft it will not send, because you chose it.");
  });
  it("goes to the Agent only on \"ask\" or \"compare\", and the person can turn it back to Notes", () => {
    const ask = understand({ text: "Ask Priya about the ferry research notes" }, digest(), NOW);
    expect(landing(ask)?.to).toBe("agent");
    const toChip = ask.chips.find((c) => c.key === "to");
    if (!toChip) throw new Error("no to chip");
    expect(landing(understand({ text: "Ask Priya about the ferry research notes" }, digest(), NOW, settle({}, toChip, 0)))?.to).toBe("notes");
    expect(landing(understand({ text: "Weekly plan: book the venue" }, digest(), NOW))?.to).toBe("notes");
    expect(landing(understand({ text: "Weekly plan: a task list" }, digest(), NOW))?.to).toBe("notes"); // "task" has "ask" inside, not as a word
  });
  it("a word only in a Room's recent items is a guess offered first, not taken as said", () => {
    const u = understand({ text: "check the harbour" }, digest(), NOW);
    const where = u.chips.find((c) => c.key === "where");
    expect(where?.pick).toBe(-1);
    expect(where?.choices[0]?.label).toBe("Weekly plan");
    expect(scoreRooms("check the harbour", digest().rooms)[0]?.because).toBe("“harbour” is in its recent items");
  });
  it("with nothing matched it asks, current Room first; with no Rooms at all it lands in what is on screen", () => {
    const u = understand({ text: "buy milk" }, digest({ current: "rm_trip0001" }), NOW);
    const where = u.chips.find((c) => c.key === "where");
    expect(where?.pick).toBe(-1);
    expect(where?.choices.map((c) => c.label)).toEqual(["Ferry booking", "Weekly plan", "Ferry research", "What is open on your computer"]);
    const none = understand({ text: "buy milk" }, digest({ rooms: [], current: null }), NOW);
    expect(landing(none)).toEqual({ line: "Buy milk", room: null, roomName: "what is open on your computer", to: "notes" });
    expect(none.chips.find((c) => c.key === "where")?.choices).toEqual([{ value: HERE, label: "What is open on your computer" }]);
  });
  it("words the speech engine was unsure of become a Heard chip; picking one re-reads the Room", () => {
    const input = { text: "add to the weekly plan the venue", alts: ["add to the ferry research the venue"] };
    const u = understand(input, digest(), NOW);
    expect(openChips(u).map((i) => u.chips[i]?.key)).toEqual(["heard"]);
    expect(whyLine(u)).toBe("Not sure about what was heard. Choose to go on.");
    const heard = u.chips[0];
    if (!heard) throw new Error("no heard chip");
    const v = understand(input, digest(), NOW, settle({}, heard, 1));
    expect(landing(v)?.roomName).toBe("Ferry research");
  });
  it("names the day a weekday or tomorrow means, and the date can be left off", () => {
    expect(dayLabel(dateIn("on Friday", NOW) as Date)).toBe("Fri, Dec 11");
    expect(dayLabel(dateIn("next wednesday", NOW) as Date)).toBe("Wed, Dec 16");
    expect(dayLabel(dateIn("tomorrow", NOW) as Date)).toBe("Thu, Dec 10");
    expect(dateIn("no day here", NOW)).toBeNull();
    const u = understand({ text: "Weekly plan: call the venue tomorrow" }, digest(), NOW);
    const when = u.chips.find((c) => c.key === "when");
    if (!when) throw new Error("no when chip");
    expect(landing(u)?.line).toBe("Call the venue tomorrow (Thu, Dec 10)");
    expect(landing(understand({ text: "Weekly plan: call the venue tomorrow" }, digest(), NOW, settle({}, when, 1)))?.line).toBe("Call the venue tomorrow");
  });
  it("cuts a lead-in from the line", () => {
    expect(lineOf("remind me to water the plants", null, null)).toBe("Water the plants");
    expect(lineOf("Ferry research: compare fares", "Ferry research", null)).toBe("Compare fares");
    expect(lineOf("Note: the venue is booked", null, null)).toBe("The venue is booked");
    expect(lineOf("Pick up the kids at 3:15", null, null)).toBe("Pick up the kids at 3:15");
  });
});

describe("the phone's queue", () => {
  const item = (id: string, state: QueueItem["state"], patch: Partial<QueueItem> = {}): QueueItem => ({ id, line: `line ${id}`, room: "rm_plan0001", roomName: "Weekly plan", to: "notes", at: 1, state, ...patch });

  it("never drops a capture still waiting to be sent, and drops settled ones oldest first", () => {
    let q: QueueItem[] = [];
    for (let i = 0; i < MAX_QUEUE; i++) q = enqueue(q, item(`sl_w${i}`, "waiting"));
    q = enqueue(q, item("sl_more", "waiting"));
    expect(q.filter((x) => x.state === "waiting").length).toBe(MAX_QUEUE + 1);
    let r = [item("sl_old", "landed"), ...Array.from({ length: MAX_QUEUE - 1 }, (_, i) => item(`sl_${i}`, "waiting"))];
    r = enqueue(r, item("sl_new", "waiting"));
    expect(r.map((x) => x.id)).not.toContain("sl_old");
    expect(r.length).toBe(MAX_QUEUE);
  });
  it("follows what your computer reports, and sends again one it never reported on", () => {
    const q = [item("sl_a", "sent", { sentAt: 0 }), item("sl_b", "sent", { sentAt: 0 }), item("sl_c", "sent", { sentAt: 0 }), item("sl_d", "undone")];
    const d = digest({ results: [{ id: "sl_a", state: "landed", roomName: "Weekly plan", to: "notes" }, { id: "sl_b", state: "waiting", roomName: "Weekly plan", to: "notes", reason: "It lands when Weekly plan is open on your computer." }, { id: "sl_d", state: "landed", roomName: "Weekly plan", to: "notes" }] });
    const early = mergeResults(q, d, RESEND_MS - 1);
    expect(early.map((x) => x.state)).toEqual(["landed", "parked", "sent", "undone"]);
    expect(early[1]?.reason).toBe("It lands when Weekly plan is open on your computer.");
    expect(mergeResults(q, d, RESEND_MS)[2]?.state).toBe("waiting");
    expect(mergeResults(q, null, RESEND_MS)).toEqual(q);
  });
  it("says where each capture stands", () => {
    expect(queueLine(item("sl_a", "waiting"), "your computer")).toBe("Saved on this phone. It lands in Weekly plan when your computer is reachable.");
    expect(queueLine(item("sl_a", "landed", { to: "agent" }), "your computer")).toBe("In the Agent in Weekly plan, as a draft. Nothing was sent.");
    expect(queueLine(item("sl_a", "held", { reason: "This note is view only." }), "your computer")).toBe("Not landed: This note is view only.");
  });
  it("is stored and read back, dropping what is malformed", () => {
    const q = [item("sl_a", "waiting"), { ...item("sl_b", "landed"), to: "elsewhere" }, { id: "x y", line: "a", to: "notes", state: "waiting" }];
    expect(parseQueue(JSON.parse(JSON.stringify(q)))).toEqual([item("sl_a", "waiting")]);
    expect(parseQueue("nope")).toEqual([]);
  });
});

describe("the wire", () => {
  it("goes as a core focus to the host that opens nothing, and only these shapes are read back", () => {
    const x: QueueItem = { id: "sl_a", line: "Buy milk", room: null, roomName: "what is open on your computer", to: "notes", at: 5, state: "waiting" };
    const cmd = wireCommand(toCaptureWire(x));
    expect(cmd).toEqual({ op: "focus_app", appId: "core", viewId: "sayland", openIfClosed: false, target: "host", params: { sayland: 1, kind: "capture", id: "sl_a", line: "Buy milk", room: null, roomName: "what is open on your computer", to: "notes", at: 5 } });
    expect(parseWire(cmd.params)).toEqual(cmd.params);
    expect(parseWire({ sayland: 1, kind: "undo", id: "sl_a", extra: true })).toEqual({ sayland: 1, kind: "undo", id: "sl_a" });
    expect(parseWire({ sayland: 1, kind: "capture", id: "sl_a", line: "x", to: "run", room: null })).toBeNull();
    expect(parseWire({ sayland: 1, kind: "capture", id: "sl_a", line: "   ", to: "notes", room: null })).toBeNull();
    expect(parseWire({ sayland: 1, kind: "capture", id: "sl_a", line: "x", to: "notes", room: "../etc" })).toBeNull();
    expect(parseWire({ sayland: 1, kind: "send", id: "sl_a" })).toBeNull();
    expect(parseWire({ kind: "capture", id: "sl_a", line: "x", to: "notes" })).toBeNull();
  });
});

describe("a web address lands as a web address", () => {
  const NOW = new Date(2026, 11, 9, 10, 0);
  const URL_ = "https://ferry.example/today/ask-friday/weekly-plan?q=compare";
  const d = (can: boolean): SayDigest => ({ v: 1, rooms: [{ id: "rm_plan0001", name: "Weekly plan", words: ["ferry"] }], current: null, results: [], ...(can ? { can: ["open" as const] } : {}) });

  it("offers Open on your computer first when the computer can, and says what it opens", () => {
    const u = understand({ text: ` ${URL_} ` }, d(true), NOW);
    expect(u.chips.map((c) => [c.key, c.choices.map((x) => x.value), c.pick])).toEqual([["to", ["browser", "notes", "agent"], 0]]);
    expect(landing(u)).toEqual({ line: URL_, room: null, roomName: "the Browser on your computer", to: "browser" });
    expect(whyLine(u)).toBe("Opens ferry.example in the Browser on your computer.");
  });
  it("on a computer that does not say it can, or when the person chose a line, it is kept whole: no capital, no date, no Room guessed", () => {
    for (const u of [understand({ text: URL_ }, d(false), NOW), understand({ text: URL_ }, d(true), NOW, { to: "notes" })]) {
      expect(u.date).toBeNull();
      expect(landing(u)).toEqual({ line: URL_, room: null, roomName: "what is open on your computer", to: "notes" });
    }
    const long = `https://ferry.example/${"a".repeat(1200)}`;
    expect(landing(understand({ text: long }, d(false), NOW))?.line).toBe(long);
    expect(landing(understand({ text: URL_ }, d(true), NOW, { to: "notes", where: "rm_plan0001" }))).toMatchObject({ room: "rm_plan0001", line: URL_ });
  });
  it("a thought with an address in it is still a thought", () => {
    const u = understand({ text: "read https://ferry.example/x tomorrow" }, d(true), NOW, { where: "" });
    expect(u.link).toBeUndefined();
    expect(landing(u)).toMatchObject({ to: "notes", line: "Read https://ferry.example/x tomorrow (Thu, Dec 10)" });
  });
  it("the computer opens nothing but a web address", () => {
    const wire = { sayland: 1, kind: "capture", id: "sl_1", room: "rm_plan0001", roomName: "x", to: "browser", at: 1 };
    expect(parseWire({ ...wire, line: URL_ })).toEqual({ ...wire, line: URL_, room: null, roomName: "" });
    for (const line of ["javascript:alert(1)", "file:///etc/passwd", "mini://open?app=dev.mini.agent", "https://a.example and more", "https://bank.example@elsewhere.test", "Buy milk", `https://a.example/${"x".repeat(3000)}`]) expect(parseWire({ ...wire, line })).toBeNull();
    expect(parseQueue([{ ...wire, line: "Buy milk", state: "waiting" }])).toEqual([]);
    expect(parseDigest({ ...d(true), can: ["open", "run"] })?.can).toEqual(["open"]);
    expect(parseDigest({ ...d(true), can: "open" })?.can).toBeUndefined();
  });
});
