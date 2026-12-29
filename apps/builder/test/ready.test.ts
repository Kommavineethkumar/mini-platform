/// <reference types="vite/client" />
// Ready-made apps (docs/design/builder-ready.md): each spec writes a whole app in the format a model writes, that passes every check a
// written app has to pass, comes out of the sanitiser as it went in, and gives Mini a package with its widget, tables and reminders.
import { describe, expect, it } from "vitest";
import { isGlyph } from "../src/core/appIcon";
import { checkApp } from "../src/core/app/check";
import { parseReply } from "../src/core/app/format";
import { readStyle } from "../src/core/app/look";
import { deriveCaps } from "../src/core/app/permissions";
import { appNow, doneWhen, planForPeople } from "../src/core/app/plan";
import { viewsOf } from "../src/core/app/planread";
import { sanitize } from "../src/core/app/sanitize";
import { surfacesOf } from "../src/core/app/surfaces";
import { WORK_STARTERS } from "../src/core/examples";
import { composeApp, partsOf, planOf } from "../src/core/ready/compose";
import type { ReadyPage } from "../src/core/ready/made";
import { makeReady, READY, READY_CARDS, readyAsk, readyFrom } from "../src/core/ready";
import { SPECS } from "../src/core/ready/specs";
import { basicIdeas, readApp } from "../src/core/ideas";

const ALL = SPECS;
const script = (html: string) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");

describe("the list of ready-made apps", () => {
  it("names the same apps as the specs, and every picture on Start has one", () => {
    const made = [...ALL, ...Object.values(import.meta.glob<{ default: ReadyPage }>("../src/core/ready/pages/*.ts", { eager: true })).map((m) => m.default)];
    expect(READY.map((r) => [r.id, r.name, r.icon]).sort()).toEqual(made.map((s) => [s.id, s.name, s.icon]).sort());
    // A symbol nobody draws falls back to the first letter of the name.
    expect(READY.filter((r) => !isGlyph(r.icon)).map((r) => r.id)).toEqual([]);
    expect(Object.keys(READY_CARDS).sort()).toEqual(WORK_STARTERS.map((s) => s.picture).sort());
    for (const s of WORK_STARTERS) expect(READY.find((r) => r.id === READY_CARDS[s.picture])?.name).toBe(s.label);
  });
  it("keeps a board card's second line in the flow: laid out as a grid, WebKit drew it over a name of two lines", () => {
    const board = ALL.filter((s) => Object.values(s.views).some((v) => v.kind === "board"));
    expect(board.length).toBeGreaterThan(0);
    for (const s of board) {
      const css = composeApp(s).html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
      expect(css, s.id).toContain(".lane .mk-card[data-move] .mk-open");
      expect(css, s.id).not.toMatch(/\.lane \.mk-foot \{[^}]*contents/);
    }
  });
  it("has words for the box, what is in each and three asks for later", () => {
    for (const r of READY) {
      expect(r.text.length, r.id).toBeGreaterThan(30);
      expect(r.has, r.id).toHaveLength(3);
      expect(r.next, r.id).toHaveLength(3);
      expect(`${r.text}${r.has.join("")}${r.next.join("")}`).not.toMatch(/!|\bCRM\b/);
    }
  });
  it("knows an app that began as one", () => {
    expect(readyFrom([{ ask: readyAsk("Team leave") }, { ask: "Add half days" }])?.id).toBe("leave");
    expect(readyFrom([{ ask: "A team leave calendar" }])).toBeUndefined();
    expect(readyFrom([])).toBeUndefined();
  });
  it("says so in plain words when an app is not there", async () => {
    await expect(makeReady("nothing")).rejects.toThrow("not here any more");
  });
  it("writes every one of them out, with its plan", async () => {
    for (const r of READY) expect((await makeReady(r.id)).header.name, r.id).toBe(r.name);
  });
});

describe.each(ALL.map((s) => [s.id, s] as const))("%s", (_id, spec) => {
  const { html, header } = composeApp(spec);

  it("passes every check with nothing to say", () => {
    expect(checkApp(html, header)).toEqual([]);
    expect(() => new Function("mini", "localStorage", script(html))).not.toThrow();
  });
  it("is already clean: the sanitiser changes nothing", () => {
    expect(sanitize(html)).toEqual({ html, notes: [] });
  });
  it("is a usual size, with only the parts it uses", () => {
    expect(new TextEncoder().encode(html).length).toBeGreaterThan(18 * 1024);
    expect(new TextEncoder().encode(html).length).toBeLessThan(58 * 1024);
    expect(html).not.toMatch(/\/\/#|\/\*#|: undefined|\[object Object\]/);
  });
  it("needs nothing the person is asked for, and gives Mini its widget and tables", () => {
    expect(deriveCaps(html, [], [])).toMatchObject({ caps: spec.reminders ? ["storage.kv", "notify"] : ["storage.kv"], sites: [] });
    expect(header.permissions).toEqual(deriveCaps(html, [], []).caps);
    const s = surfacesOf(html);
    expect(s.widget).toBe(true);
    expect(s.reminders).toBe(!!spec.reminders);
    expect(s.tables?.map((t) => t.name)).toEqual(Object.keys(spec.tables));
  });
  it("has a header, a style and a symbol of its own", () => {
    expect(isGlyph(header.icon)).toBe(true);
    expect(header.description.length).toBeLessThanOrEqual(120);
    expect(readStyle(html)).not.toBeNull();
    expect(html).toContain(`<h1>${spec.name}</h1>`);
  });
  it("reads back as a reply of the model would", () => {
    expect(parseReply(`@@APP\n${JSON.stringify(header)}\n@@END\n${html}`)).toMatchObject({ kind: "full", header, fixes: [] });
  });
  it("keeps a plan that says what it is, names its views and can be read by a person", () => {
    const plan = planOf(spec);
    expect(planForPeople(plan).map((p) => p.label)).toEqual(["The app", "Who it is for", "What you can do", "How to tell it works"]);
    if (Object.keys(spec.views).length > 1) expect(viewsOf(plan).map((v) => v.name)).toEqual(Object.values(spec.views).map((v) => v.label));
    expect(doneWhen(plan).length).toBeGreaterThan(0);
    expect(plan.length).toBeLessThan(6000);
    expect(appNow(html)).toContain(`Table ${spec.main}`);
  });
  it("is offered no idea that it already does", () => {
    expect(basicIdeas(readApp(html)).map((i) => i.id).filter((id) => id !== "reminders" || spec.reminders)).toEqual([]);
  });
});

it("keeps only the parts asked for", () => {
  const text = "a\n//#one\nb\n//#end\nc /*#two*/, d/*#end*/ e\n";
  expect(partsOf(text, new Set(["one"]))).toBe("a\nb\nc  e\n");
  expect(partsOf(text, new Set(["two"]))).toBe("a\nc , d e\n");
});
