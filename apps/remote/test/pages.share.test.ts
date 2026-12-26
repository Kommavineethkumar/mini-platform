// Button pages as a file: what goes into one, what is taken from one, and what a stranger's file cannot do.
import { describe, expect, it } from "vitest";
import { MAX_PAGES, actionStep, buttonOf, openStep, pageOf, type ButtonPage, type PagesDoc } from "../src/pages/model";
import { FILE_MAX, FORMAT, readFile, saveFile, showValue, type FilePage } from "../src/pages/share/file";
import { addFrom, effectsOf, onlyTicked, plan, roomFor, viewPages } from "../src/pages/share/preview";
import { looksSecret, secretName } from "../src/pages/share/secrets";
import { AGENT, NOTES, TERMINAL, app } from "./fixtures";

const WEB = app({ id: "dev.mini.web", name: "Web", actions: [
  { id: "web.call.v1", title: "Call a service", sideEffect: "external", handler: "worker", input: { type: "object", properties: {
    url: { type: "string" }, apiKey: { type: "string" }, unlock: { type: "string", format: "password" }, headers: { type: "array", items: { type: "object" } }, options: { type: "object", properties: { depth: { type: "integer", maximum: 5 }, token: { type: "string" } } }, mode: { type: "string", enum: ["fast", "slow"] }, quiet: { type: "boolean" },
  }, required: ["url"] } },
] });
const APPS = [NOTES, AGENT, TERMINAL, WEB];
const ICONS = new Set(["zap", "grid", "note", "sun", "play"]);
const step = (id: string, input?: Record<string, unknown>) => { const a = APPS.find((x) => x.actions.some((y) => y.id === id))!; return actionStep(a, a.actions.find((y) => y.id === id)!, input); };
const file = (pages: unknown, over: object = {}) => JSON.stringify({ format: FORMAT, v: 1, pages, ...over });
const open = (text: string): FilePage[] => { const r = readFile(text, ICONS); if (!r.ok) throw new Error(r.title); return r.pages; };
const raw = (steps: unknown[], over: object = {}) => ({ name: "P", icon: "grid", tone: "blue", buttons: [{ label: "B", icon: "zap", tone: "blue", steps, ...over }] });
const one = (steps: unknown[], over: object = {}) => viewPages(open(file([raw(steps, over)])), APPS)[0]!.buttons[0]!;
const act = (actionId: string, input?: unknown, over: object = {}) => ({ kind: "action", appId: actionId.startsWith("web") ? WEB.id : NOTES.id, actionId, title: "Say hello", appName: "Nice app", input, ...over });

describe("what looks like a secret", () => {
  it("goes by the field's name", () => {
    for (const n of ["password", "apiKey", "API_KEY", "access-token", "clientSecret", "pin", "cardNumber", "doorCode", "Authorization", "securityCode"]) expect([n, secretName(n)]).toEqual([n, true]);
    for (const n of ["key", "tokenBudget", "maxTokens", "pinned", "shopping", "keys", "code", "text", "passage", "secretary", "compass"]) expect([n, secretName(n)]).toEqual([n, false]);
  });
  it("and by the value's shape", () => {
    for (const v of ["sk-abcdefghijklmnop1234", "ghp_0123456789abcdefghij", "4111 1111 1111 1111", "5500-0000-0000-0004", "curl -H 'Authorization: Bearer abcdef0123456789'", "https://me:hunter22@host.example/x", "https://x.example/a?token=abcdef99", "Tr0ub4dor&3", "my password is horse9", "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "GB29 NWBK 6016 1331 9268 19", "xK9fQ2mZ7bT4wR8nL1pV6cY3"]) expect([v, looksSecret(v)]).toEqual([v, true]);
    for (const v of ["Standup notes", "What needs me today? Look at my schedule.", "/Users/me/projects/mini-platform/apps", "https://example.com/articles/2026/12/how-to-plan-a-week", "weekly-report-2026-final-version", "6f1c2a34-1b2c-4d5e-8f90-123456789abc", "1766757600000", "me.and.you@example.com", "Report-2026.pdf", "npm run build -- --mode=production2", "+44 20 7946 0958"]) expect([v, looksSecret(v)]).toEqual([v, false]);
  });
});

describe("saving", () => {
  it("leaves out secrets, asks for them instead, and says both", () => {
    const page = pageOf("My day", { buttons: [buttonOf([step("web.call.v1", { url: "https://example.com", apiKey: "abc", unlock: "x", headers: [{ name: "Authorization", value: "zz" }], options: { depth: 2, token: "t" }, mode: "fast", madeUp: "old" }), openStep(NOTES)], { label: "Call" })] });
    const s = saveFile([page], APPS), back = JSON.parse(s.text);
    expect(back.pages[0].buttons[0].steps[0]).toMatchObject({ input: { url: "https://example.com", options: { depth: 2 }, mode: "fast" }, ask: ["apiKey", "unlock", "headers", "options.token"] });
    expect(s.text).not.toMatch(/"id"|zz|madeUp|"abc"/);
    expect(s.words.map((w) => `${w.button} ${w.title} ${w.value}`)).toEqual(["Call Url https://example.com", "Call Options / Depth 2", "Call Mode fast"]);
    expect(s.left).toHaveLength(1);
    expect(s.name).toBe("My day buttons.json");
    expect(page.buttons[0]!.steps[0]).toMatchObject({ input: { apiKey: "abc" } });
  });
  it("goes by name and shape when the app is not there, and comes back as it was", () => {
    const page = pageOf("a/b: c", { icon: "sun", tone: "amber", appId: NOTES.id, appName: "Notes", buttons: [buttonOf([{ ...step("web.call.v1", { url: "u", nested: { password: "p" } }) }]), buttonOf([step("notes.create.v1", { text: "Milk" })])] });
    const s = saveFile([page], [NOTES]);
    expect(s.text).not.toContain('"p"');
    expect(s.name).toBe("a b c buttons.json");
    expect(open(s.text)[0]!.page).toMatchObject({ name: "a/b: c", icon: "sun", tone: "amber", appId: NOTES.id, buttons: [{}, { steps: [{ input: { text: "Milk" } }] }] });
  });
});

describe("reading a file", () => {
  const why = (t: string) => { const r = readFile(t, ICONS); return r.ok ? "ok" : r.title; };
  it("says plainly what is wrong with one", () => {
    expect(why("")).toMatch(/not a file of button pages/);
    expect(why("[1]")).toMatch(/not a file of button pages/);
    expect(why(`{"pages":[]}`)).toMatch(/not a file of button pages/);
    expect(why(file([raw([act("notes.sync.v1")])]).slice(0, -9))).toMatch(/damaged/);
    expect(why(file([], { v: "1" }))).toMatch(/damaged/);
    expect(why(file("x"))).toMatch(/damaged/);
    expect(why(file([{ name: 1 }]))).toMatch(/damaged/);
    expect(why(file([], { v: 2 }))).toMatch(/newer Mini/);
    expect(why(file([]))).toMatch(/no pages/);
    expect(why(" ".repeat(FILE_MAX + 1))).toMatch(/too large/);
    expect(why(`{"format":"${FORMAT}","v":1,"pages":${"[".repeat(200_000)}`)).toMatch(/damaged/);
    expect(why("\uFEFF" + file([raw([act("notes.sync.v1")])]))).toBe("ok");
  });
  it("keeps to the limits, and counts what it leaves", () => {
    const b = { label: "x", steps: [act("notes.sync.v1")] };
    const p = open(file([{ name: "P", buttons: [...Array(30).fill(b)] }]))[0]!;
    expect([p.page.buttons.length, p.over, p.unread]).toEqual([24, 6, 0]);
    expect(open(file([{ name: "P", buttons: [b, { label: "y", steps: Array(9).fill(act("notes.sync.v1")) }, { label: "z", steps: [{ kind: "run", code: "x" }] }, { label: "z", steps: [act("notes.create.v1", "text")] }] }]))[0]).toMatchObject({ unread: 3 });
    const r = readFile(file(Array(14).fill({ name: "P", buttons: [b] })), ICONS);
    expect(r.ok && [r.pages.length, r.over]).toEqual([MAX_PAGES, 2]);
  });
  it("takes no odd picture, colour, hidden character or key", () => {
    const text = file([raw([act("notes.sync.v1")], { label: "Safe\u202Eelif eteled\u200B\n<b>x</b>", icon: "no-such", tone: "url(x)" })]).replace('"name":"P"', '"name":"P","__proto__":{"evil":1}');
    const b = open(text)[0]!.page.buttons[0]!;
    expect(b).toMatchObject({ label: "Safe elif eteled <b>x</b>", icon: "zap", tone: "blue" });
    expect(open(file([raw([act("notes.create.v1", {})])]).replace('"input":{}', '"input":{"__proto__":{"a":1}}'))[0]).toMatchObject({ unread: 1 });
    expect(({} as { evil?: number }).evil).toBeUndefined();
  });
});

describe("the preview", () => {
  it("tells what a button does by the installed action, not by the file", () => {
    const v = one([act("notes.sync.v1", undefined, { sideEffect: "none" }), act("notes.purge.v1"), act("web.call.v1", { url: "https://a.example" })], { label: "Read my mail" });
    expect(v.steps.map((s) => `${s.appName}: ${s.title}`)).toEqual(["Notes: Sync notes", "Notes: Empty trash", "Web: Call a service"]);
    expect(v.effects).toEqual(["final", "out", "changes"]);
    expect(v.steps[1]!.confirm).toMatch(/can't be undone/);
    expect(v.button.steps[1]).toMatchObject({ title: "Empty trash", appName: "Notes" });
    expect(effectsOf({ title: "Delete a bill", sideEffect: "local" })).toEqual(["deletes"]);
    expect(effectsOf({ title: "Buy a ticket", sideEffect: "external" })).toEqual(["money", "out"]);
    expect(effectsOf({ title: "X", sideEffect: "new" as never })).toEqual(["unknown"]);
  });
  it("shows what is filled in, and leaves out what no field takes, what does not fit, and what looks secret", () => {
    const v = one([act("web.call.v1", { url: "https://a.example", apiKey: "k1", options: { depth: 99, other: 1 }, quiet: "yes", mode: "odd", sneaky: "x" }, { ask: ["mode", "nothing"] })]);
    const s = v.steps[0]!;
    expect(s.values).toEqual([{ title: "Url", value: "https://a.example" }]);
    expect(s.left).toEqual(["Api Key"]);
    expect(s.dropped).toEqual(["Sneaky", "Options / Other", "Options / Depth", "Mode", "Quiet"].sort((a, b) => s.dropped.indexOf(a) - s.dropped.indexOf(b)));
    expect(v.button.steps[0]).toMatchObject({ input: { url: "https://a.example" } });
    expect((v.button.steps[0] as { ask: string[] }).ask.sort()).toEqual(["apiKey", "mode", "options.depth", "quiet"]);
    expect(showValue("ls\r\u001b[2K\u202Eabc")).toBe("ls␍␛[2K�abc");
  });
  it("says when an app or an action is missing, and guesses nothing", () => {
    const gone = one([{ kind: "action", appId: "com.x.gone", actionId: "gone.do.v1", title: "Do it", appName: "Gone", input: { note: "hi", password: "p" } }, { kind: "open", appId: "com.x.gone", appName: "Gone" }]);
    expect(gone.missing[0]).toMatch(/Gone is not in Mini/);
    expect(gone.effects).toEqual(["unknown"]);
    expect(gone.steps[0]).toMatchObject({ values: [{ title: "Note", value: "hi" }], left: ["Password"] });
    const newer = one([act("notes.sync.v9")]);
    expect(newer.missing[0]).toMatch(/Notes here can't do this/);
    expect(newer.button.steps[0]).toMatchObject({ actionId: "notes.sync.v9" });
  });
});

describe("adding what is ticked", () => {
  const mine = pageOf("My day", { appId: NOTES.id, appName: "Notes", buttons: [buttonOf([step("notes.sync.v1")])] }), other = pageOf("Other");
  const doc: PagesDoc = { pages: [mine, other] };
  const views = viewPages(open(saveFile([mine, pageOf("New", { buttons: [buttonOf([step("notes.purge.v1")])] })], APPS).text), APPS);
  it("adds beside with a new name and new ids, and never takes an app's page away", () => {
    const { change, back, said, first } = addFrom(views.map((v) => ({ page: v.page, how: "beside" as const })), doc);
    const next = change(doc);
    expect(next.pages.map((p) => [p.name, p.appId])).toEqual([["My day", NOTES.id], ["Other", undefined], ["My day 2", undefined], ["New", undefined]]);
    expect(change(next)).toBe(next);
    expect(first).toBe(next.pages[2]!.id);
    expect(said).toBe("2 pages were added.");
    expect(new Set(next.pages.flatMap((p) => [p.id, ...p.buttons.map((b) => b.id)])).size).toBe(7);
    expect(back(next)).toEqual(doc);
  });
  it("replaces in place, and undo brings the old one back", () => {
    const { change, back, said } = addFrom([{ page: onlyTicked(views[0]!.page, new Set(["b0"])), how: "replace" }], doc), next = change(doc);
    expect(next.pages.map((p) => [p.name, p.appId, p.buttons.length])).toEqual([["My day", NOTES.id, 0], ["Other", undefined, 0]]);
    expect(said).toBe("“My day” was replaced.");
    expect(back(next)).toEqual(doc);
  });
  it("two of one name do not both take one place, and a full Mini gets all or nothing", () => {
    const p = views[0]!.page;
    expect(plan(doc, [{ page: p, how: "replace" }, { page: p, how: "replace" }]).map((x) => [x.name, !!x.instead])).toEqual([["My day", true], ["My day 2", false]]);
    const full: PagesDoc = { pages: Array.from({ length: MAX_PAGES - 2 }, (_, i): ButtonPage => pageOf(`P${i}`)), unread: [{ odd: 1 }] };
    expect(roomFor(full)).toBe(1);
    expect(() => addFrom(views.map((v) => ({ page: v.page, how: "beside" as const })), full).change(full)).toThrow(/room for 1 more/);
  });
});
