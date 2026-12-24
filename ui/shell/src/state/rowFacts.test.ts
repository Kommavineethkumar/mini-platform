// The row fact model (state/rowFacts.ts): one closed record per entry, the person's show toggles as a flat record, and the drawn
// row and its spoken name as pure functions of the two. With the default toggles both must equal what rows drew and said before.
import { describe, expect, it } from "vitest";
import { askingOf } from "./askPulse";
import { glanceRow } from "./glanceSafe";
import { DEFAULT_ROW_SHOW, otherMarks, parseRowShow, primaryMark, ROW_FACTS_VERSION, ROW_PROPS, rowFacts, rowLabel, rowView, sameRowShow, usesTwoEngines, type RowProp, type RowShow, type RowView } from "./rowFacts";
import { domainOf, keyOf, type SbEntry } from "./sidebarModel";

const tab = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Watch", url: "https://www.News.example/live?x=1", subtitle: "a subtitle a tab never shows", ...extra });
const session = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.terminal", id: "s1", kind: "session", title: "zsh", subtitle: "~/code/mini", ...extra });
const ASK = "news.example is asking to use your camera";
const asking = (extra: Partial<SbEntry> = {}): SbEntry => tab({ subtitle: ASK, ...extra, state: { badge: "asking", ...extra.state } });
const facts = (e: SbEntry, children = 0) => rowFacts(e, { asking: askingOf(e), children });
/** The same row while the open tabs use two engines. */
const mixed = (e: SbEntry) => rowFacts(e, { asking: askingOf(e), enginesMixed: true });
const without = (...off: RowProp[]): RowShow => ({ ...DEFAULT_ROW_SHOW, ...Object.fromEntries(off.map((p) => [p, false])) });
const ALL_OFF = without(...ROW_PROPS.map((p) => p.id));
const SPARK = { values: [1, 2, 3] };

describe("the show toggles", () => {
  it("every property is on by default except the detail and the live chart", () => {
    // Stored choices are kept: the version did not move when the live chart went off by default.
    expect(ROW_FACTS_VERSION).toBe(1);
    for (const p of ROW_PROPS) expect(DEFAULT_ROW_SHOW[p.id], p.id).toBe(!["detail", "spark"].includes(p.id));
    expect(Object.keys(DEFAULT_ROW_SHOW).sort()).toEqual(ROW_PROPS.map((p) => p.id).sort());
    expect(new Set(ROW_PROPS.map((p) => p.id)).size).toBe(ROW_PROPS.length);
  });

  it("anything that is not a plain object reads as the defaults", () => {
    for (const raw of [null, undefined, "detail", 7, true, ["unread"], [{ unread: false }]]) expect(parseRowShow(raw)).toEqual(DEFAULT_ROW_SHOW);
  });

  it("a stored toggle is kept, a missing one reads as its default, and anything unknown or not a boolean is dropped", () => {
    expect(parseRowShow({ unread: false })).toEqual({ ...DEFAULT_ROW_SHOW, unread: false });
    expect(parseRowShow({ detail: true, pane: false })).toEqual({ ...DEFAULT_ROW_SHOW, detail: true, pane: false });
    const odd = parseRowShow({ unread: "no", badge: 0, detail: 1, engineDot: null, nope: true });
    expect(odd).toEqual(DEFAULT_ROW_SHOW);
    expect(Object.keys(odd).sort()).toEqual(ROW_PROPS.map((p) => p.id).sort());
    expect(Object.keys(parseRowShow({ unread: false })).sort()).toEqual(ROW_PROPS.map((p) => p.id).sort());
  });

  it("two choices are the same when every property agrees", () => {
    expect(sameRowShow(DEFAULT_ROW_SHOW, parseRowShow({}))).toBe(true);
    expect(sameRowShow(DEFAULT_ROW_SHOW, parseRowShow({ spark: true }))).toBe(false);
    for (const p of ROW_PROPS) expect(sameRowShow(DEFAULT_ROW_SHOW, { ...DEFAULT_ROW_SHOW, [p.id]: !p.default }), p.id).toBe(false);
  });
});

describe("rowFacts", () => {
  it("is a closed record: every field is present for the barest entry", () => {
    const e: SbEntry = { appId: "a", id: "1", kind: "item", title: "Bare" };
    expect(rowFacts(e)).toEqual({
      key: keyOf(e), appId: "a", kind: "item", title: "Bare", detail: "", engine: null, enginesMixed: false, agent: false, loading: false, audible: false, sharing: false,
      unread: false, pinned: false, badge: null, asking: null, spark: null, children: 0, selected: false, redacted: false,
    });
  });

  it("a tab's detail is its site and never its subtitle; a tab with no address has none", () => {
    expect(rowFacts(tab()).detail).toBe("news.example");
    expect(rowFacts(tab({ url: undefined })).detail).toBe("");
  });

  it("any other row's detail is its subtitle", () => {
    expect(rowFacts(session()).detail).toBe("~/code/mini");
    expect(rowFacts(session({ subtitle: undefined, url: "https://ignored.example/" })).detail).toBe("");
  });

  it("a redacted row has no detail", () => {
    expect(rowFacts(session({ redacted: true })).detail).toBe("");
    expect(rowFacts(tab({ redacted: true })).detail).toBe("");
    expect(rowFacts(tab({ redacted: true })).redacted).toBe(true);
  });

  it("a badge that rows never drew (none, 0, empty) is no badge; a count or a word is kept", () => {
    for (const badge of [undefined, 0, ""]) expect(rowFacts(session({ state: { badge } })).badge).toBeNull();
    expect(rowFacts(session({ state: { badge: null as never } })).badge).toBeNull();
    expect(rowFacts(session({ state: { badge: 3 } })).badge).toBe(3);
    expect(rowFacts(session({ state: { badge: "new" } })).badge).toBe("new");
  });

  it("carries the engine, the state flags, the chart and what the caller knows", () => {
    const e = tab({ badge: "Chromium", selected: true, spark: SPARK, state: { agent: true, loading: true, audible: true, unread: true } });
    expect(rowFacts(e, { asking: ASK, children: 2, enginesMixed: true })).toMatchObject({ engine: "Chromium", enginesMixed: true, agent: true, loading: true, audible: true, unread: true, spark: SPARK, asking: ASK, children: 2, selected: true });
    expect(rowFacts(tab({ badge: "" })).engine).toBeNull();
    // Only a Browser tab has an engine, and a hidden row does not say its own.
    expect(rowFacts(session({ badge: "Chromium" })).engine).toBeNull();
    expect(rowFacts(tab({ badge: "Chromium", redacted: true })).engine).toBeNull();
  });

  it("Glance-safe: a shielded session has no detail, a shielded tab keeps its site", () => {
    expect(rowFacts(glanceRow(session(), "beside")).detail).toBe("");
    expect(rowFacts(glanceRow(tab(), "beside")).detail).toBe("news.example");
  });
});

describe("rowView with the default toggles draws what rows always drew", () => {
  it("unread with a badge: the badge, no dot", () => {
    const v = rowView(facts(session({ state: { unread: true, badge: 3 } })), DEFAULT_ROW_SHOW);
    expect(v.badge).toBe(3);
    expect(v.unreadDot).toBe(false);
  });

  it("unread without a badge: the dot", () => {
    const v = rowView(facts(session({ state: { unread: true } })), DEFAULT_ROW_SHOW);
    expect(v.badge).toBeNull();
    expect(v.unreadDot).toBe(true);
  });

  it("asking with a badge: the Ask mark, no badge, no dot", () => {
    const v = rowView(facts(asking({ state: { unread: true } })), DEFAULT_ROW_SHOW);
    expect(v).toMatchObject({ ask: ASK, badge: null, unreadDot: false });
  });

  it("asking, unread and no badge: the Ask mark and the dot", () => {
    const v = rowView(rowFacts(tab({ state: { unread: true } }), { asking: ASK }), DEFAULT_ROW_SHOW);
    expect(v).toMatchObject({ ask: ASK, badge: null, unreadDot: true });
  });

  it("the tab in front has no Ask mark: its card is in view", () => {
    expect(rowView(facts(asking({ selected: true })), DEFAULT_ROW_SHOW).ask).toBeNull();
  });

  it("announces a loading Browser tab without adding a second activity indicator", () => {
    const loading = facts(tab({ state: { loading: true } }));
    expect(rowView(loading, DEFAULT_ROW_SHOW).spinner).toBe(false);
    expect(rowLabel(loading, DEFAULT_ROW_SHOW)).toContain("loading");
    expect(rowView({ ...loading, appId: "another.app" }, DEFAULT_ROW_SHOW).spinner).toBe(true);
  });

  it("everything else is drawn but the live chart, and the engine only while two are open, the spinner in the Agent's colour only on an Agent row", () => {
    const e = tab({ badge: "Chromium", spark: SPARK, state: { agent: true, loading: true, audible: true } });
    expect(rowView(facts(e), DEFAULT_ROW_SHOW, "left")).toEqual({
      detail: "", engine: null, agentMark: true, spinner: true, spinnerAgent: true, audible: true, sharing: false, ask: null, badge: null, unreadDot: false, pin: false, spark: null, pane: "left",
    });
    expect(rowView(mixed(e), { ...DEFAULT_ROW_SHOW, spark: true }, "left")).toEqual({
      detail: "", engine: "Chromium", agentMark: true, spinner: true, spinnerAgent: true, audible: true, sharing: false, ask: null, badge: null, unreadDot: false, pin: false, spark: SPARK, pane: "left",
    });
    expect(rowView(facts(session({ state: { loading: true } })), DEFAULT_ROW_SHOW)).toMatchObject({ spinner: true, spinnerAgent: false, agentMark: false, pane: null });
    expect(rowView(facts(tab()), DEFAULT_ROW_SHOW, null).pane).toBeNull();
  });
});

describe("rowView toggles", () => {
  const full = mixed(tab({ badge: "Chromium", spark: SPARK, state: { agent: true, loading: true, audible: true, badge: 3 } }));
  const dotted = facts(session({ state: { unread: true } }));
  // Every slot on (the live chart is off by default), so each toggle has something to remove.
  const ALL_ON: RowShow = { ...DEFAULT_ROW_SHOW, spark: true };
  const on = rowView(full, ALL_ON, "right");

  it.each([
    ["engineDot", { engine: null }],
    ["agent", { agentMark: false }],
    ["activity", { spinner: false }],
    ["audio", { audible: false }],
    ["badge", { badge: null }],
    ["spark", { spark: null }],
    ["pane", { pane: null }],
  ] as const)("%s off removes exactly its slot", (prop, gone) => {
    expect(on[Object.keys(gone)[0] as keyof typeof on]).not.toEqual(Object.values(gone)[0]);
    expect(rowView(full, { ...ALL_ON, [prop]: false }, "right")).toEqual({ ...on, ...gone });
  });

  it("unread off removes exactly the dot", () => {
    expect(rowView(dotted, DEFAULT_ROW_SHOW).unreadDot).toBe(true);
    expect(rowView(dotted, without("unread"))).toEqual({ ...rowView(dotted, DEFAULT_ROW_SHOW), unreadDot: false });
  });

  it("the Agent mark off leaves the spinner in the Agent's colour: the colour follows the fact", () => {
    expect(rowView(full, without("agent"))).toMatchObject({ agentMark: false, spinner: true, spinnerAgent: true });
  });

  it("badge off on an unread row that has a badge: the dot instead of nothing", () => {
    const f = facts(session({ state: { unread: true, badge: 3 } }));
    expect(rowView(f, without("badge"))).toMatchObject({ badge: null, unreadDot: true });
    expect(rowView(f, without("badge", "unread"))).toMatchObject({ badge: null, unreadDot: false });
  });

  it("badge off on an asking row: the Ask mark speaks for it, no dot", () => {
    expect(rowView(facts(asking({ state: { unread: true } })), without("badge"))).toMatchObject({ ask: ASK, badge: null, unreadDot: false });
  });

  it("no toggle hides a waiting permission", () => {
    expect(rowView(facts(asking()), ALL_OFF)).toEqual({
      detail: "", engine: null, agentMark: false, spinner: false, spinnerAgent: false, audible: false, sharing: false, ask: ASK, badge: null, unreadDot: false, pin: false, spark: null, pane: null,
    });
  });
});

describe("rowView.detail", () => {
  const shown: RowShow = { ...DEFAULT_ROW_SHOW, detail: true };

  it("is off by default", () => {
    expect(rowView(facts(session()), DEFAULT_ROW_SHOW).detail).toBe("");
  });

  it("on, it is the subtitle, or a tab's site", () => {
    expect(rowView(facts(session()), shown).detail).toBe("~/code/mini");
    expect(rowView(facts(tab()), shown).detail).toBe("news.example");
  });

  it("on, a redacted row still has none", () => {
    expect(rowView(facts(session({ redacted: true })), shown).detail).toBe("");
    expect(rowView({ ...facts(session()), redacted: true }, shown).detail).toBe("");
  });

  it("on, a detail that repeats the title is not drawn twice", () => {
    expect(rowView(facts(tab({ title: "News.Example" })), shown).detail).toBe("");
    expect(rowView(facts(session({ title: "~/code/mini" })), shown).detail).toBe("");
  });
});

describe("usesTwoEngines", () => {
  const usual = tab({ id: "u" });
  const chromium = tab({ id: "c", badge: "Chromium" });
  it("needs two open Browser tabs in different engines", () => {
    expect(usesTwoEngines([])).toBe(false);
    expect(usesTwoEngines([chromium])).toBe(false);
    expect(usesTwoEngines([usual, tab({ id: "u2" })])).toBe(false);
    expect(usesTwoEngines([chromium, tab({ id: "c2", badge: "Chromium" })])).toBe(false);
    expect(usesTwoEngines([usual, chromium])).toBe(true);
    expect(usesTwoEngines([chromium, tab({ id: "w", badge: "WebKit" })])).toBe(true);
  });
  it("counts no snoozed tab, hidden row, other kind of row or other app's tab", () => {
    for (const other of [tab({ snoozedUntil: 5 }), tab({ redacted: true }), session(), tab({ appId: "another.app" })]) expect(usesTwoEngines([chromium, other])).toBe(false);
  });
});

describe("primaryMark", () => {
  const none: RowView = { detail: "", engine: null, agentMark: false, spinner: false, spinnerAgent: false, audible: false, sharing: false, ask: null, badge: null, unreadDot: false, pin: false, spark: null, pane: null };
  const all: RowView = { ...none, ask: ASK, spinner: true, unreadDot: true, audible: true, badge: 3, engine: "Chromium" };

  it("draws one mark at rest: needs, then activity, then unread, then audio, then the badge, then the engine", () => {
    expect(primaryMark(none)).toBeNull();
    expect(primaryMark(all)).toBe("needs");
    expect(primaryMark({ ...all, ask: null })).toBe("activity");
    expect(primaryMark({ ...all, ask: null, spinner: false })).toBe("unread");
    expect(primaryMark({ ...all, ask: null, spinner: false, unreadDot: false })).toBe("audio");
    expect(primaryMark({ ...none, badge: 0 })).toBe("badge");
    expect(primaryMark({ ...none, engine: "Chromium" })).toBe("engine");
  });

  it("the marks it does not draw are named for the tooltip, most important first", () => {
    expect(otherMarks(none)).toEqual([]);
    expect(otherMarks({ ...none, unreadDot: true })).toEqual([]);
    expect(otherMarks(all)).toEqual(["Working", "Unread", "Playing audio", "Badge 3"]);
    expect(otherMarks({ ...all, ask: null })).toEqual(["Unread", "Playing audio", "Badge 3"]);
  });

  it("follows the toggles: a mark turned off is neither drawn nor named", () => {
    const v = rowView(facts(tab({ state: { loading: true, audible: true, agent: true } })), without("activity"));
    expect(primaryMark(v)).toBe("audio");
    expect(otherMarks(v)).toEqual([]);
  });
});

describe("rowLabel", () => {
  /** The expression EntryRow built its accessible name with before the fact model, kept here word for word. */
  const before = (e: SbEntry, pane?: string, metaLabel?: string): string => {
    const sub = e.kind === "tab" ? domainOf(e.url) : e.subtitle;
    const ask = askingOf(e);
    return [e.title, sub, e.badge && `opened in ${e.badge}`, ask && !e.selected ? ask : "", e.state?.agent ? "agent" : "", e.state?.audible ? "playing audio" : "", e.state?.loading ? "loading" : "", e.state?.unread ? "unread" : "", e.state?.badge && !ask ? `badge ${e.state.badge}` : "", pane ?? "", metaLabel].filter(Boolean).join(", ");
  };
  /** The toggles rows always had: everything on but the detail. The live chart is now off by default. */
  const SHOWN: RowShow = { ...DEFAULT_ROW_SHOW, spark: true };
  const off = (p: RowProp): RowShow => ({ ...SHOWN, [p]: false });

  const table: [string, SbEntry, string?, string?][] = [
    ["a bare row", { appId: "a", id: "1", kind: "item", title: "Bare" }],
    ["a tab with a site", tab()],
    ["a tab with no address", tab({ url: undefined })],
    ["a session with a subtitle", session()],
    ["an engine beside another", tab({ badge: "Chromium" })],
    ["an Agent row", tab({ state: { agent: true } })],
    ["audible", tab({ state: { audible: true } })],
    ["loading", session({ state: { loading: true } })],
    ["unread", session({ state: { unread: true } })],
    ["a numeric badge", session({ state: { badge: 3 } })],
    ["a word badge with unread", session({ state: { badge: "new", unread: true } })],
    ["a zero badge", session({ state: { badge: 0, unread: true } })],
    ["an empty badge", session({ state: { badge: "" } })],
    ["asking", asking()],
    ["asking and unread", asking({ state: { unread: true } })],
    ["selected and asking", asking({ selected: true })],
    ["asking with no sentence", asking({ subtitle: undefined })],
    ["a pane", session(), "left pane"],
    ["a meta word", session(), undefined, "heavy"],
    ["everything at once", tab({ badge: "Chromium", state: { agent: true, audible: true, loading: true, unread: true, badge: 12 } }), "dock", "kin of Notes"],
    ["a redacted placeholder", { appId: "a", id: "2", kind: "chat", title: "Private chat", redacted: true, state: { unread: true } }],
  ];

  it.each(table)("with every mark shown says what the row said before: %s", (_name, e, pane, meta) => {
    expect(rowLabel(mixed(e), SHOWN, { pane, meta })).toBe(before(e, pane, meta));
  });

  it("while the open tabs use one engine, it is neither drawn nor said", () => {
    expect(rowLabel(facts(tab({ badge: "Chromium" })), DEFAULT_ROW_SHOW)).toBe("Watch, news.example");
  });

  it("says the parts in the order rows always did", () => {
    const e = tab({ badge: "Chromium", state: { agent: true, audible: true, loading: true, unread: true, badge: 12 } });
    expect(rowLabel(mixed(e), SHOWN, { pane: "dock", meta: "kin of Notes" })).toBe("Watch, news.example, opened in Chromium, agent, playing audio, loading, unread, badge 12, dock, kin of Notes");
    expect(rowLabel(facts(asking()), DEFAULT_ROW_SHOW)).toBe(`Watch, news.example, ${ASK}`);
  });

  it("a property that is turned off is not said either", () => {
    const e = tab({ badge: "Chromium", state: { agent: true, audible: true, loading: true, unread: true, badge: 12 } });
    const extra = { pane: "dock", meta: "kin of Notes" };
    expect(rowLabel(mixed(e), off("unread"), extra)).toBe("Watch, news.example, opened in Chromium, agent, playing audio, loading, badge 12, dock, kin of Notes");
    expect(rowLabel(mixed(e), off("engineDot"), extra)).not.toContain("Chromium");
    expect(rowLabel(mixed(e), off("agent"), extra)).not.toContain("agent");
    expect(rowLabel(mixed(e), off("audio"), extra)).not.toContain("playing audio");
    expect(rowLabel(mixed(e), off("activity"), extra)).not.toContain("loading");
    expect(rowLabel(mixed(e), off("badge"), extra)).not.toContain("badge 12");
    expect(rowLabel(mixed(e), off("pane"), extra)).not.toContain("dock");
    expect(rowLabel(facts(e), ALL_OFF, extra)).toBe("Watch, news.example, kin of Notes");
  });

  it("the detail is always said, shown or not: it tells same-titled rows apart", () => {
    expect(rowLabel(facts(session()), DEFAULT_ROW_SHOW)).toBe("zsh, ~/code/mini");
    expect(rowLabel(facts(session()), { ...DEFAULT_ROW_SHOW, detail: true })).toBe("zsh, ~/code/mini");
  });

  it("a waiting permission is said whatever the toggles, except on the tab in front", () => {
    expect(rowLabel(facts(asking()), ALL_OFF)).toBe(`Watch, news.example, ${ASK}`);
    expect(rowLabel(facts(asking({ selected: true })), ALL_OFF)).toBe("Watch, news.example");
  });
});

describe("a row whose page shares the screen", () => {
  const sharer = () => tab({ state: { sharing: true } });
  it("says so in its facts, its drawn row and its spoken name, whatever the Row details say", () => {
    expect(facts(tab()).sharing).toBe(false);
    expect(facts(sharer()).sharing).toBe(true);
    expect(rowView(facts(sharer()), ALL_OFF).sharing).toBe(true);
    expect(rowView(facts(sharer()), DEFAULT_ROW_SHOW).sharing).toBe(true);
    expect(rowLabel(facts(sharer()), ALL_OFF)).toContain("sharing your screen");
    expect(rowLabel(facts(tab()), DEFAULT_ROW_SHOW)).not.toContain("sharing");
  });

  it("leaves every other mark as it was, and the facts version at one", () => {
    const a = rowView(facts(tab({ state: { audible: true, loading: true } })), DEFAULT_ROW_SHOW);
    const b = rowView(facts(tab({ state: { audible: true, loading: true, sharing: true } })), DEFAULT_ROW_SHOW);
    expect({ ...b, sharing: false }).toEqual(a);
    expect(ROW_FACTS_VERSION).toBe(1);
  });
});

describe("the pin of a row the person pinned in its app", () => {
  const UNPIN = [{ id: "unpin", label: "Unpin" }];
  const note = (o: Partial<SbEntry> = {}) => rowFacts({ appId: "notes", id: "n", kind: "item", title: "Reading list", actions: UNPIN, ...o });
  it("is drawn when nothing else needs the place, and always said", () => {
    expect(primaryMark(rowView(note(), DEFAULT_ROW_SHOW))).toBe("pin");
    expect(rowLabel(note(), DEFAULT_ROW_SHOW)).toBe("Reading list, pinned");
    const news = rowView(note({ state: { unread: true } }), DEFAULT_ROW_SHOW);
    expect(primaryMark(news)).toBe("unread");
    expect(otherMarks(news)).toEqual(["Pinned"]);
  });
  it("is not on a row that is not pinned, or one hidden from view", () => {
    expect(primaryMark(rowView(note({ actions: [{ id: "pin", label: "Pin" }] }), DEFAULT_ROW_SHOW))).toBeNull();
    expect(note({ redacted: true }).pinned).toBe(false);
  });
});
