// @vitest-environment happy-dom
// The line above an app that shares its records, and all it opens, in the app's own language: every text there is in every language, an
// app carries only its own, and nothing a person sees stays in English. The words are app/teamWords.ts, the line is the SDK's.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { barView, mountTeamBar } from "../../../sdk/js/src/teamBar";
import { mountMeetings, type MeetTeam } from "../../../sdk/js/src/teamMeetView";
import type { PastChange } from "../../../sdk/js/src/teamPast";
import { pastWindow, type PastTeam } from "../../../sdk/js/src/teamPastView";
import type { TeamChange, TeamRecords, TeamState } from "../../../sdk/js/src/teamRecords";
import { speak, why } from "../../../sdk/js/src/teamSay";
import { languageBoot } from "../src/core/app/language";
import { TEAM_WHYS, TEAM_WORDS, teamWords } from "../src/core/app/teamWords";
import { WORD_LANGUAGES } from "../src/core/app/words";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { expectWhole, spoken } from "./said";

const SDK = "../../sdk/js/src/", source = (name: string) => readFileSync(`${SDK}${name}.ts`, "utf8");
const DRAWN = ["teamBar", "teamJoinView", "teamPastView", "teamMeetView", "teamMeet", "teamRecordsPage", "atNames", "teamShown", "teamSay", "ownDevicesView", "approvalView", "fieldWords"];

describe("the words", () => {
  it("are whole in every language", () => { expectWhole(TEAM_WORDS); expectWhole(TEAM_WHYS); });
  it("are the ones that the line says", () => {
    expect(spoken(DRAWN.map(source).join("\n"), TEAM_WORDS)).toEqual({ missing: [], unused: [] });
  });
  it("of what can go wrong are the ones that the SDK has", () => {
    const all = readdirSync(SDK).filter((f) => /^(team|collab|ownDevices)/.test(f) && f !== "teamSay.ts").map((f) => readFileSync(SDK + f, "utf8")).join("\n");
    // Put together in the SDK from pieces, each given here as the code has it.
    const made: Record<string, string[]> = {
      "{0} changed this first, so your change was not saved.": [" changed this first, so your change was not saved."],
      "These records are not shared with you any more, so your change was not sent. It goes out if you can see them again.": ["so your ${what} was not sent. It goes out if you can see them again.", 'say("change")'],
      "These records are not shared with you any more, so your comment was not sent. It goes out if you can see them again.": ["so your ${what} was not sent. It goes out if you can see them again.", 'say("comment")'],
      "Sharing is on, but not all of your records went along: {0} They are still on this device.": ['"Sharing is on"', ", but not all of your records went along: "],
      "The shared records are open, but not all of your records went along: {0} They are still on this device.": ['"The shared records are open"', ", but not all of your records went along: "],
      "You look after this app, so that stays as it is.": ['"You look"', " after this app, so that stays as it is."],
      "{0} records you removed here were changed on your other computer, so they are back.": ["${n} ${many}", '"records you removed here were changed on your other computer, so they are back."'],
      "{0} records you changed here were removed on your other computer. They are kept.": ["${n} ${many}", '"records you changed here were removed on your other computer. They are kept."'],
      "{0} looks after this app, so that stays as it is.": ["} looks`", " after this app, so that stays as it is."],
      "1 change was not sent, because someone changed the same record since.": ['"1 change was"', " not sent, because someone changed the same record since."],
      "{0} changes were not sent, because someone changed the same record since.": ["} changes were`", " not sent, because someone changed the same record since."],
      "You can use this view but not change it.": ["You can use this ${one} but not change it.", 'one: "view"'],
      "There is room for {0} shared views. Remove one nobody needs.": ["shared ${many}. Remove one nobody needs.", 'many: "views"'],
      "This view holds too much to share.": ["This ${one} holds too much to share."],
      "Someone else changed this view first, so yours was not saved. Look at theirs, then change it again.": ["Someone else changed this ${one} first, so yours was not saved. Look at theirs, then change it again."],
      "You can use this template but not change it.": ["You can use this ${one} but not change it.", 'one: "template"'],
      "There is room for {0} shared templates. Remove one nobody needs.": ["shared ${many}. Remove one nobody needs.", 'many: "templates"'],
      "This template holds too much to share.": ["This ${one} holds too much to share."],
      "Someone else changed this template first, so yours was not saved. Look at theirs, then change it again.": ["Someone else changed this ${one} first, so yours was not saved. Look at theirs, then change it again."],
    };
    const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const there = (text: string) => (made[text] ? made[text].every((p) => all.includes(p)) : new RegExp(text.split(/\{\d\}/).map(plain).join("\\$\\{[^`]*?\\}")).test(all));
    // Mini's own answer to a page that asks for Builder (ui/shell/src/frame/AppAsksDialog.tsx).
    expect(TEAM_WHYS.english.filter((t) => !there(t))).toEqual(["Builder did not open. Try again."]);
  });
  it("are none for an English page, or for a language without a list", () => {
    expect([teamWords(""), teamWords("en"), teamWords("xx")]).toEqual([null, null, null]);
    for (const code of WORD_LANGUAGES) expect([code, Object.keys(teamWords(code)?.words ?? {}).length > 300]).toEqual([code, true]);
  });
  it("go into the file of an app in that language only", async () => {
    const tables = { deals: { one: "deal", title: "name", fields: { name: "text!", stage: "text" } } };
    const page = (lang: string) => `<!doctype html><html lang="${lang}"><head><title>Shop</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>const deals = mini.table("deals");</script></body></html>`;
    const app = (lang: string) => ({ ...draftOf("live"), id: "com.acme.shop", name: "Shop", teamKey: "k3y9k3y9", app: { html: page(lang), header: { name: "Shop", description: "Customers", icon: "users", permissions: [] }, turns: [], head: 0 } }) as unknown as Draft;
    const all = (d: Draft) => Object.values(unzipStored(installPackage(d))).join("\n");
    const [en, de, alone] = [all(app("en")), all(app("de")), all({ ...app("de"), teamKey: undefined })];
    expect(de).toContain("Mit {0} geteilt"); expect(de).not.toContain("Partagé avec {0}");
    expect(en).not.toContain("Mit {0} geteilt"); expect(alone).not.toContain("Mit {0} geteilt");
  });
});

/** Everything of a page that people read or hear. */
const seen = (root: ParentNode | null | undefined): string[] => {
  if (!root) return [];
  const own = [...root.querySelectorAll("*")].filter((e) => !/^(STYLE|SCRIPT|svg|path)$/i.test(e.tagName));
  return own.flatMap((e) => [...["aria-label", "title", "placeholder"].map((a) => e.getAttribute(a) ?? ""), ...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? "")]).filter((t) => t.trim());
};
/** What people typed in these tests, and the names that stay as they are, with the initials (Tamil writes AM and PM, too). In a script of its own the rest has no Latin letter. */
const OURS = /Mini|Board|AM|PM|KP|Design|Hiring|Acme|Beta|Kim Park|Kim|Ben Ode|Ben|Asha|Sam Lee|Sam|Projector|Chairs|Ring them|Won|Lost|\bA\b/g;
const english = (texts: readonly (string | undefined)[]): string[] => texts.filter((t): t is string => !!t && /[A-Za-z]{2}/.test(t.replace(OURS, "")));

const BASE: TeamState = { available: true, workspace: "Design", shared: false, using: "mine", undecided: false, readOnly: false, offline: false, removed: false, opening: false, canShare: true, canStop: false, canDelete: false, kept: false, unsent: 0, news: 0, here: [], talk: false, can: "manage", there: "edit", canSetRoles: false, barred: false, past: false };
const NOW = Date.now();
const WORDS = { deals: { one: "விற்பனை", many: "விற்பனைகள்", title: "name", fields: [{ name: "name", label: "பெயர்", type: "text" }, { name: "stage", label: "நிலை", type: "text" }] } };
const change = (o: Partial<TeamChange> = {}): TeamChange => ({ table: "deals", id: "a", by: "Ben", at: NOW - 3 * 3_600_000, added: false, value: { name: "Acme", stage: "Won" }, ...o });

function fakeTeam(first: Partial<TeamState> = {}, more: object = {}) {
  let state: TeamState = { ...BASE, ...first };
  const subs = new Set<() => void>(), to = (next: Partial<TeamState>) => { state = { ...state, ...next }; for (const cb of subs) cb(); }, none = async () => {};
  const team = {
    state: () => state, onState: (cb: () => void) => { subs.add(cb); return () => subs.delete(cb); }, countMine: async () => 3, news: () => [], comments: () => [], waiting: () => [], clashes: () => [],
    records: () => [{ table: "deals", id: "a", value: { name: "Acme", stage: "Won" }, at: 1 }, { table: "deals", id: "b", value: { name: "Beta" }, at: 2 }],
    people: () => [{ id: "me", name: "Kim Park" }, { id: "b", name: "Ben Ode" }], links: () => ({ task: null, approval: null }), approvals: () => [], abroad: () => false, me: () => ({ id: "me", name: "Kim Park" }), roles: () => null, may: () => !state.readOnly,
    share: none, join: none, leave: none, stop: none, resend: none, letGo: none, deleteKept: none, readNews: none, putBack: none, putAllBack: none, comment: none, uncomment: none, takeBack: none, settleClash: none, dismiss: () => {}, ...more,
  } as unknown as TeamRecords;
  return { team, to };
}

const bar = () => document.querySelector<HTMLElement>("[data-mini-team-bar]");
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r)); };
const press = async (at: number | string, root: ParentNode | null = bar()) => {
  const all = [...(root?.querySelectorAll("button") ?? [])], b = typeof at === "number" ? all[at] : all.find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").includes(at));
  if (!b) throw new Error(`No ${at} among ${all.map((x) => x.textContent).join(", ")}`);
  const e = new MouseEvent("click", { bubbles: true }); Object.defineProperty(e, "isTrusted", { value: true }); b.dispatchEvent(e); await tick();
};

const attach = Element.prototype.attachShadow;
let roots: ShadowRoot[] = [], off: (() => void)[] = [];
beforeEach(() => { Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) { const r = attach.call(this, { ...init, mode: "open" }); roots.push(r); return r; }; });
afterEach(() => { for (const f of off) f(); off = []; roots = []; Element.prototype.attachShadow = attach; document.body.replaceChildren(); speak(null); });

describe("no English is left for a person whose app is in Tamil", () => {
  // As in an installed app: its page writes in its language before anything of the app's runs.
  beforeAll(() => { new Function("window", languageBoot('<html lang="ta">', null))(globalThis); });
  beforeEach(() => speak(teamWords("ta")));
  const clash = (o: object = {}) => ({ key: "deals/a/stage", table: "deals", id: "a", kind: "field", field: "stage", mine: "Won", theirs: "Lost", value: { name: "Acme" }, by: "Sam Lee", at: NOW, ...o });
  const on = { shared: true, using: "team" as const, sharedBy: "Sam", talk: true };
  const roles = (all: string, people = {}) => ({ roles: () => ({ all, owner: { id: "sam", name: "Sam" }, people }) });
  const asked = (id: string, approval: object) => ({ table: "deals", id, value: { name: "Acme" }, at: NOW, approval: { state: "asked", by: "Sam Lee", from: "sam", ...approval } });
  const ASKED = [asked("a", { any: true, note: "Won", people: [{ id: "me", name: "Kim Park" }, { id: "b", name: "Ben Ode", said: "changes", note: "Ring them", via: "Mini" }] }),
    asked("b", { by: "Kim Park", from: "me", people: [{ id: "b", name: "Ben Ode", said: "good", at: NOW }, { id: "sam", name: "Sam Lee" }] })];
  const STATES: [string, Partial<TeamState>, Parameters<typeof barView>[1], object?][] = [
    ["own records", {}, "none"], ["the question before sharing", { kept: true, canDelete: true, project: "Hiring", canSetRoles: true }, "share"], ["the same for some", { canSetRoles: true }, "share", roles("none")], ["the same, to add only", {}, "share", roles("add")], ["the same, to look only", {}, "share", roles("view")],
    ["asked to open them", { shared: true, undecided: true, sharedBy: "Sam" }, "none"], ["asked, and may only look", { shared: true, undecided: true, there: "view" }, "none"], ["kept out", { shared: true, barred: true, can: "none" }, "none"], ["own while others share", { shared: true }, "none"],
    ["shared at rest", { ...on, here: ["Ben Ode"], past: true }, "none"], ["shared with some", { ...on, here: ["Ben Ode", "Asha", "Sam Lee", "Kim"] }, "none", roles("none")], ["news on the line", { ...on, news: 2 }, "none", { news: () => [change(), change({ said: { key: "1", text: "@kim, Ring them" } })] }],
    ["may add only", { ...on, can: "add" }, "none", roles("add")], ["read only", { ...on, readOnly: true, can: "view" }, "none", roles("view")], ["opening", { ...on, opening: true }, "none"],
    ["offline", { ...on, offline: true }, "none"], ["offline with changes", { ...on, offline: true, waiting: 2 }, "none"], ["one waits", { ...on, offline: true, waiting: 1 }, "none"], ["back again", { ...on, back: { sent: 3, came: 2 } }, "none"], ["back, sent", { ...on, back: { sent: 1, came: 0 } }, "none"],
    ["times of a teammate elsewhere", { ...on }, "none", { abroad: () => true }], ["approvals open", { ...on }, "none", { approvals: () => ASKED.slice(1) }], ["to approve", { ...on }, "none", { approvals: () => ASKED }], ["approvals", { ...on }, "asks", { approvals: () => ASKED }], ["approvals of others", { ...on }, "asks", { approvals: () => ASKED.slice(1) }],
    ["what waits", { ...on, offline: true, waiting: 3 }, "waiting", { waiting: () => ["added", "changed", "removed"].map((what) => ({ table: "deals", id: "a", what, value: { name: "Acme", stage: "Won" }, was: { name: "Acme", stage: "Lost" }, at: NOW })) }],
    ["two versions, on the line", { ...on, clashes: 1 }, "none", { clashes: () => [clash()] }], ["two versions", { ...on, clashes: 3 }, "clash", { clashes: () => [clash(), clash({ key: "k2", id: "b", kind: "gone", field: undefined, changed: ["stage"] }), clash({ key: "k3", id: "c", kind: "removed", field: undefined, changed: ["stage"] })] }],
    ["not sent", { ...on, unsent: 2 }, "none"], ["not sent, said", { ...on, unsent: 2, notice: "2 changes were not sent, because someone changed the same record since." }, "none"], ["said", { ...on, notice: "Someone else changed this first, so your change was not saved." }, "none"],
    ["no longer shared with them", { using: "mine", removed: true }, "none"], ["manage", { ...on, canStop: true, canSetRoles: true, past: true }, "manage"], ["manage, some", { ...on }, "manage", roles("none", { b: { can: "edit", name: "Ben Ode" } })], ["manage, add", { ...on }, "manage", roles("add")], ["stop", { ...on, canStop: true, canDelete: true }, "stop"], ["stop, no admin", { ...on, canStop: true }, "stop"],
    ["comments", { ...on }, "talks"], ["comments, none", { ...on }, "talks", { records: () => [] }], ["comments, read only", { ...on, readOnly: true }, "talks"],
    ["files", { ...on }, "files", { files: { held: () => 2, going: () => 0 } }], ["files on the way", { ...on }, "none", { files: { held: () => 0, going: () => 2 } }],
    ["news", { ...on, news: 6 }, "news", { news: () => [change({ added: true }), change(), change({ was: { name: "Acme", stage: "Lost" } } as object), change({ gone: true } as object), change({ said: { key: "1", text: "Ring them" } }), change({ by: "" })] }],
  ];
  it.each(STATES)("%s", (_name, state, panel, more) => {
    const { team } = fakeTeam(state, more), nothing = async () => {};
    const v = barView({ ...BASE, ...state }, panel, 3, team, { words: WORDS, version: "1.0.0", roles: nothing, suggest: nothing, history: () => {}, open: () => {} } as never, NOW);
    if (!v) throw new Error("no line");
    const texts = [v.text, v.more, v.box?.label, ...v.choices.map((c) => c.label), ...(v.rows ?? []).flatMap((r) => [r.text, r.more, r.when, ...[r.act, ...(r.acts ?? [])].flatMap((a) => [a?.label, a?.about])])];
    expect(texts.join("")).toMatch(/[\u0B80-\u0BFF]/);
    expect(english(texts)).toEqual([]);
  });
  it("as it is drawn: the line, a record's comments, and what goes wrong", async () => {
    const said = [{ key: "1", table: "deals", id: "a", by: "Ben", mine: false, text: "Ring them", at: NOW - 60_000 }, { key: "2", table: "deals", id: "a", by: "Kim Park", mine: true, text: "Won", at: NOW, meet: "m" }];
    const { team } = fakeTeam({ ...on, past: true }, { comments: () => said, comment: async () => { throw new Error("Write your comment first."); } });
    off.push(mountTeamBar(team, document, undefined, { words: WORDS, open: () => {}, history: () => {}, hand: async () => {}, ask: async () => {}, can: () => true } as never)); await tick();
    expect(english(seen(bar()))).toEqual([]);
    await press("2"); await press("Acme");
    expect(bar()?.textContent).toContain("Ring them");
    expect(english(seen(bar()))).toEqual([]);
    const first = bar()?.querySelector(".mt-do button"); await press([...(bar()?.querySelectorAll("button") ?? [])].indexOf(first as HTMLButtonElement));
    expect(bar()?.querySelector(".mt-error")?.textContent).toBe(teamWords("ta")?.words["Write your comment first."]);
  });
  it("the button that opens the shared records goes by the same name for the tour, which waits for it (core/app/tour.ts)", async () => {
    const { team } = fakeTeam({ shared: true, undecided: true, sharedBy: "Sam" });
    off.push(mountTeamBar(team, document)); await tick();
    expect(bar()?.querySelector("[data-key='Open the shared records']")?.textContent).toBe(teamWords("ta")?.words["Open the shared records"]);
  });
  it("the window with who changed what", async () => {
    const row = (seq: number, o: Partial<PastChange> = {}): PastChange => ({ table: "deals", id: "a", seq, kind: "edit", mine: false, by: { id: "ben", name: "Ben" }, began: NOW - seq * 1000, at: NOW - seq * 1000, before: { name: "Acme", stage: "Lost" }, after: { name: "Acme", stage: "Won" }, ...o });
    const rows = [row(3), row(2, { mine: true, by: { id: "me", name: "Kim Park" } }), row(1, { kind: "add" as never, before: null }), row(4, { id: "z", kind: "gone", after: null })];
    const { team } = fakeTeam({ ...on, past: true }, { past: { read: async (q: { id?: string; gone?: boolean }) => ({ days: 90, changes: rows.filter((r) => (!q.id || r.id === q.id) && (!q.gone || r.kind === "gone")) }), putBack: async () => ({ done: ["a"], left: [] }), forget: async () => {} }, store: () => ({ subscribe: () => () => {} }) });
    const win = pastWindow(document, team as unknown as PastTeam, { words: WORDS as never, tables: ["deals"], did: () => {} });
    for (const at of [undefined, { table: "deals", id: "a" }]) {
      win.open(at as never); await tick();
      const root = roots.at(-1)?.querySelector("dialog");
      expect(seen(root).join("")).toMatch(/[\u0B80-\u0BFF]/);
      expect(english(seen(root))).toEqual([]);
    }
  });
  it("a meeting over the list", async () => {
    let kept: { id: string; value: unknown; by: string; mine: boolean; rev: number }[] = [];
    const meets = { list: async () => kept, may: () => true, save: async (id: string, value: object, rev = 0) => { kept = [{ id, value: JSON.parse(JSON.stringify(value)), by: "", mine: true, rev: rev + 1 }]; }, remove: async () => { kept = []; }, onChange: () => () => {}, there: () => [{ id: "b", name: "Ben Ode" }], be: () => {}, came: () => {}, reset: () => {} };
    const { team } = fakeTeam(on, { meets, decide: async () => {} });
    const view = mountMeetings(team as unknown as MeetTeam, document, { words: WORDS, tables: ["deals"], open: () => {} } as never), root = roots.at(-1); off.push(() => view.close());
    await tick();
    const offer = view.offer(); expect(english([offer?.label])).toEqual([]);
    offer?.run(); await tick();
    expect(english(seen(root))).toEqual([]);
    await press(teamWords("ta")?.words.Start ?? "Start", root?.querySelector("dialog")); await tick();
    expect(kept).toHaveLength(1);
    expect(seen(root).join("")).toContain("Acme"); expect(english(seen(root))).toEqual([]);
  });
});

describe("what people wrote stays theirs", () => {
  it("a record called like one of the texts is not translated, nor is a comment or a name", () => {
    speak(teamWords("de"));
    const { team } = fakeTeam({ shared: true, using: "team", talk: true, news: 2 }, { news: () => [change({ value: { name: "Comments" } }), change({ by: "Someone else", said: { key: "1", text: "Not now" }, value: { name: "Share {1}" } })], records: () => [{ table: "deals", id: "a", value: { name: "Close" }, at: 1 }] });
    const news = barView({ ...BASE, ...team.state() }, "news", 0, team, { words: WORDS }, NOW);
    expect(news?.rows?.map((r) => r.text).join(" ")).toContain("Comments"); expect(news?.rows?.map((r) => r.text).join(" ")).toContain("Share {1}");
    expect(news?.rows?.some((r) => r.more === "Not now")).toBe(true);
    expect(barView({ ...BASE, ...team.state() }, "talks", 0, team, { words: WORDS }, NOW)?.rows?.[0]?.text).toBe("Close");
  });
  it("what went wrong is said with the name in it, and sentence by sentence", () => {
    speak(teamWords("de"));
    const de = teamWords("de")?.words ?? {};
    expect(why("Ben Ode changed this first, so your change was not saved.")).toMatch(/^(?!.*changed).*Ben Ode/);
    expect(why("Someone else changed this first, so your change was not saved.")).not.toMatch(/Someone|changed/);
    expect(why("Write your comment first. These records are not shared.")).toBe(`${de["Write your comment first."]} ${de["These records are not shared."]}`);
    // Half of it in another language would be worse than what Mini said.
    expect(why("Write your comment first. The dog ate it.")).toBe("Write your comment first. The dog ate it.");
    speak(null);
    expect(why("Write your comment first.")).toBe("Write your comment first.");
  });
});

it("Arabic: the line runs from the right, so its styles name no side", () => {
  for (const name of ["teamBar", "teamPastView", "teamMeetView", "atNames"]) expect([name, ...(source(name).match(/(?:margin|padding|border)-(?:left|right)|text-align:(?:left|right)/g) ?? [])]).toEqual([name]);
  speak(teamWords("ar"));
  const v = barView({ ...BASE, shared: true, using: "team", here: ["Ben Ode"] }, "none", 0, fakeTeam().team);
  expect(v?.text).toMatch(/[\u0600-\u06FF].*Design/); expect(english([v?.text, v?.more])).toEqual([]);
});
