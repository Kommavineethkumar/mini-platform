import { describe, expect, it } from "vitest";
import { runSteps, type Driver, type PersonAsk, type StepResult } from "./replay";
import type { Step } from "./steps";
import type { Facts, Hit, Locator, Target } from "./wire";

/** A pretend page: elements that come, go, move and change with a clock that only moves when the run waits. */
interface El { name: string; role?: string; tag?: string; id?: string; css?: string; from?: number; until?: number; off?: (t: number) => boolean; over?: (t: number) => string | undefined; x?: (t: number) => number; hidden?: boolean; value?: string; secret?: boolean; text?: string; on?: boolean; rows?: number; press?: () => void; options?: string[] }
class Page {
  t = 0; url = "https://shop.example/start"; doc = 1; did: string[] = []; pictures = 0; marks: string[] = []; stop = false; person = false; dialog: { says: string } | null = null;
  asks: PersonAsk[] = []; reply: "go" | "stop" | "late" = "go"; onAsk?: (a: PersonAsk) => void; trusted = true; quiet = 10_000;
  constructor(public els: El[]) {}
  at(i: number): El { const e = this.els[i]; if (!e) throw new Error(`no element ${i}`); return e; }
  live() { return this.els.map((e, i) => ({ e, key: i + 1 })).filter(({ e }) => this.t >= (e.from ?? 0) && this.t < (e.until ?? Infinity)); }
  facts({ e, key }: { e: El; key: number }): Facts { return { key, name: e.name, role: e.role ?? "button", tag: e.tag ?? "button", box: { x: e.x?.(this.t) ?? 0, y: 0, w: 10, h: 10 }, off: e.off?.(this.t) ?? false }; }
  hits(l: Locator): Hit {
    const all = this.live().filter(({ e }) => l.by === "css" ? e.css === l.value : l.by === "id" ? e.id === l.value : l.by === "role" ? e.name === l.value && (e.role ?? "button") === l.role : l.by === "text" ? (e.text ?? e.name) === l.value : false);
    const seen = all.filter(({ e }) => !e.hidden), one = l.of > 1 ? (seen.length === l.of ? seen[l.n] : undefined) : seen.length === 1 ? seen[0] : undefined;
    return { all: all.length, seen: seen.length, at: one ? this.facts(one) : null };
  }
  get driver(): Driver {
    const el = (k: number) => this.at(k - 1);
    const act = async (what: string, k: number) => { this.did.push(what); el(k).press?.(); };
    return {
      now: () => this.t, sleep: async (ms) => { this.t += ms; }, stopped: () => this.stop,
      open: async (u) => { if (u.includes("down")) throw new Error("shop.example did not open"); this.url = u; this.doc++; this.did.push(`open ${u}`); },
      where: async () => ({ url: this.url, doc: String(this.doc), loading: false }),
      look: async (t) => { const p = this.person; this.person = false; return { ready: true, quiet: this.quiet, person: p, hits: t.locators.map((l) => this.hits(l)) }; },
      on: async <T,>(k: number, what: string, a: Record<string, unknown> = {}) => {
        const e = el(k);
        const f = this.facts({ e, key: k });
        const r = ((): unknown => {
          switch (what) {
            case "aim": { const over = e.over?.(this.t); return over ? { over, box: f.box } : { x: f.box.x + 5, y: 5, box: f.box }; }
            case "focus": return { on: true };
            case "value": return e.secret ? { secret: true, filled: !!e.value } : { v: e.value ?? "" };
            case "ticked": return { on: !!e.on };
            case "fill": e.value = String(a.v); this.did.push(`fill ${String(a.v)}`); return { ok: true };
            case "choose": { const want = a.v as string[], miss = want.find((w) => !e.options?.includes(w)); if (miss) return { missing: miss, have: e.options }; this.did.push(`choose ${want}`); return { ok: true }; }
            case "text": return { v: e.text ?? e.name };
            case "rows": return { n: e.rows ?? 0 };
            case "describe": return { t: { role: f.role, tag: f.tag, name: e.name, locators: [{ by: "role", role: f.role, value: e.name, of: 1, n: 0 }] } };
          }
          return {};
        })();
        return r as T;
      },
      press: (_p, k, twice) => act(`${twice ? "double" : "press"} ${el(k).name}`, k),
      key: (n, k) => act(`key ${n}`, k),
      typeText: async (s) => { if (!this.trusted) return false; this.did.push(`type ${s}`); const f = this.els.find((e) => e.role === "textbox"); if (f) f.value = s; return true; },
      has: async (s) => this.live().some(({ e }) => (e.text ?? e.name).includes(s)),
      near: async () => this.live().map(({ e }) => ({ role: e.role ?? "button", name: e.name })),
      mark: async (k, label, bad) => { if (k) this.marks.push(`${bad ? "bad " : ""}${label}`); },
      question: () => this.dialog, answer: async (yes) => { this.did.push(`answer ${yes}`); this.dialog = null; },
      person: async (a) => { this.asks.push(a); this.t += 60_000; this.onAsk?.(a); return this.reply; },
      picture: async () => { this.pictures++; },
    };
  }
}
const by = (b: Locator["by"], value: string, more = {}): Locator => ({ by: b, value, of: 1, n: 0, ...(b === "role" ? { role: "button" } : {}), ...(b === "text" ? { tag: "button" } : {}), ...more }) as Locator;
const btn = (name: string, ...more: Locator[]): Target => ({ role: "button", tag: "button", name, locators: [by("role", name), ...more] });
const box = (name: string): Target => ({ role: "textbox", tag: "input", name, locators: [by("role", name, { role: "textbox" })] });
let n = 0;
const step = (s: Record<string, unknown>): Step => ({ id: `s${++n}`, ...s }) as Step;
const click = (t: Target, more = {}) => step({ do: "click", target: t, ...more });
const must = (m: Record<string, unknown>) => step({ do: "check", must: m });
const run = (p: Page, steps: Step[], values = {}, onChange?: (s: readonly StepResult[]) => void) => runSteps(steps, values, p.driver, { onChange });

describe("replaying a check", () => {
  it("does every step in order and passes in one plain sentence", async () => {
    const p = new Page([{ name: "Email", role: "textbox", tag: "input" }, { name: "Create account", press: () => { p.url = "https://shop.example/welcome"; p.doc++; } }]);
    const seen: string[] = [];
    const o = await run(p, [step({ do: "open", url: "https://shop.example/signup" }), step({ do: "type", target: box("Email"), value: "{{email}}" }), click(btn("Create account"), { moves: true }), must({ is: "url", text: "/welcome" })], { email: "bob@example.com" }, (s) => seen.push(s.map((x) => x.state[0]).join("")));
    expect(p.did).toEqual(["open https://shop.example/signup", "type bob@example.com", "press Create account"]);
    expect(o).toMatchObject({ ok: true, repairs: [], kept: {} });
    expect(o.said).toMatch(/^Passed in (under a second|\d+ s), 4 steps$/);
    expect(seen).toContain("prww");
    // A value given for this run is never in the words that are kept.
    expect(JSON.stringify(o)).not.toContain("bob@example.com");
  });
  it("waits for an element that comes late, is switched off, is covered or still moves, and presses it only then", async () => {
    let at = 0;
    const p = new Page([{ name: "Save", from: 1500, off: (t) => t < 2500, over: (t) => (t < 3500 ? "Cookies" : undefined), x: (t) => Math.min(t, 4500), press: () => { at = p.t; } }]);
    const o = await run(p, [click(btn("Save"))]);
    expect(o.ok).toBe(true);
    expect(at).toBeGreaterThanOrEqual(4500);
    expect(at).toBeLessThan(5200);
  });
  it("says what stood in the way when time runs out", async () => {
    const said = async (e: El) => (await run(new Page([e]), [click(btn("Save"))])).said;
    expect(await said({ name: "Save", off: () => true })).toBe("Failed at step 1: “Save” is there but can't be used: it is switched off");
    expect(await said({ name: "Save", over: () => "Accept cookies" })).toBe("Failed at step 1: “Save” is covered by “Accept cookies”");
    expect(await said({ name: "Save", hidden: true })).toBe("Failed at step 1: “Save” is on the page but hidden");
  });
  it("fails at the step it can't do, names what is there instead, keeps a picture, and does nothing after it", async () => {
    const p = new Page([{ name: "Pay £20", css: "#f > button" }, { name: "Done" }]);
    const o = await run(p, [click(btn("Done")), click(btn("Pay now", by("css", "#f > button"))), click(btn("Done"))]);
    expect(o).toMatchObject({ ok: false, failed: 1, said: "Failed at step 2: could not find a button named “Pay now”", instead: "There is a button “Pay £20”." });
    expect(o.steps.map((s) => s.state)).toEqual(["passed", "failed", "skipped"]);
    expect(o.ms).toBeGreaterThanOrEqual(10_000);
    expect(p.did).toEqual(["press Done"]);
    expect(p.pictures).toBe(1);
    expect(p.marks.at(-1)).toBe("bad This step failed here");
    // The likely replacement is offered, never pressed.
    expect(o.repairs).toEqual([expect.objectContaining({ instead: true, say: "“Pay now” is gone. “Pay £20” is in the same place: use it from now on?", target: expect.objectContaining({ name: "Pay £20" }) })]);
  });
  it("goes on when a lower way still finds it, says so, and offers the better way", async () => {
    const p = new Page([{ name: "Continue to payment", id: "next", css: "x" }]);
    const o = await run(p, [click(btn("Next", by("id", "next")))]);
    expect(o.ok).toBe(true);
    expect(o.steps[0]?.note).toBe("The button is now called “Continue to payment”, still found by its id");
    expect(o.repairs).toHaveLength(1);
    expect(o.repairs[0]?.target.locators[0]).toMatchObject({ by: "role", value: "Continue to payment" });
  });
  it("does not press on the old page while the next one is coming", async () => {
    let go = Infinity;
    const p = new Page([{ name: "Next" }]), d = p.driver;
    // The first press starts a slow load; the page that comes has a button of the same name.
    p.at(0).press = () => { if (go === Infinity && p.doc === 1) go = p.t + 2000; else p.did.push(p.doc === 2 ? "second page" : "too early"); };
    const o = await runSteps([click(btn("Next"), { moves: true }), click(btn("Next"))], {}, { ...d, sleep: async (ms) => { p.t += ms; if (p.t >= go) { p.doc = 2; p.url = "https://shop.example/2"; } } });
    expect(o.ok).toBe(true);
    expect(p.did).toEqual(["press Next", "press Next", "second page"]);
  });
  it("a password is the person's: the run waits, and the wait is not counted", async () => {
    const p = new Page([{ name: "Password", role: "textbox", tag: "input", secret: true }]);
    p.onAsk = () => { p.at(0).value = "x"; };
    const o = await run(p, [step({ do: "secret", what: "password", target: box("Password") })]);
    expect(p.asks).toEqual([{ why: "secret", what: "password", field: "Password" }]);
    expect(o.ok).toBe(true);
    expect(o.ms).toBeLessThan(5_000);
    p.reply = "late";
    expect((await run(p, [step({ do: "secret", what: "password", target: box("Password") })])).said).toBe("Failed at step 1: nobody filled in the field that only you can fill in");
  });
  it("the person using the page pauses the run, and Stop ends it without calling it a failure", async () => {
    const p = new Page([{ name: "Save" }]);
    p.person = true;
    expect((await run(p, [click(btn("Save"))])).ok).toBe(true);
    expect(p.asks).toEqual([{ why: "took" }]);
    p.person = true; p.reply = "stop";
    const o = await run(p, [click(btn("Save")), click(btn("Save"))]);
    expect(o).toMatchObject({ ok: false, stopped: true, said: "Stopped at step 1" });
    expect(o.steps.map((s) => s.state)).toEqual(["skipped", "skipped"]);
    expect(p.pictures).toBe(0);
  });
  it("answers the page's own question the way it was answered, and hands over one it did not expect", async () => {
    const p = new Page([{ name: "Delete", press: () => { p.dialog = { says: "Delete it?" }; } }, { name: "Save" }]);
    const o = await run(p, [click(btn("Delete")), step({ do: "answer", ask: "confirm", says: "Delete it?", yes: true })]);
    expect(o.ok).toBe(true);
    expect(p.did).toEqual(["press Delete", "answer true"]);
    p.onAsk = () => { p.dialog = null; };
    expect((await run(p, [click(btn("Delete")), click(btn("Save"))])).ok).toBe(true);
    expect(p.asks.at(-1)).toEqual({ why: "question", says: "Delete it?" });
  });
  it("checks text, presence, absence, a value, a tick, rows and the address, waiting for each to become true", async () => {
    const p = new Page([{ name: "Welcome, Ada", role: "heading", tag: "h1", css: "h1", from: 900 }, { name: "Saving", until: 2000 }, { name: "Email", role: "textbox", tag: "input", value: "ada@example.com" }, { name: "News", role: "checkbox", tag: "input", on: true }, { name: "People", role: "list", tag: "ul", rows: 3 }]);
    const h: Target = { role: "heading", tag: "h1", name: "Welcome, Ada", locators: [by("role", "Welcome, Ada", { role: "heading" }), by("css", "h1")] };
    const at = (role: string, tag: string, name: string): Target => ({ role, tag, name, locators: [by("role", name, { role })] });
    const all = [must({ is: "text", target: h, text: "Welcome, Ada" }), must({ is: "visible", target: h }), must({ is: "gone", target: btn("Saving") }), must({ is: "value", target: box("Email"), text: "ada@example.com" }), must({ is: "ticked", target: at("checkbox", "input", "News"), on: true }), must({ is: "count", target: at("list", "ul", "People"), tag: "li", n: 3 }), must({ is: "url", text: "/start" })];
    expect((await run(p, all)).steps.map((s) => s.state)).toEqual(Array(7).fill("passed"));
    const said = async (m: Record<string, unknown>) => { const o = await run(p, [must(m)]); return [o.said.replace("Failed at step 1: ", ""), o.instead]; };
    p.at(0).name = "Welcome, Bob";
    expect(await said({ is: "text", target: h, text: "Welcome, Ada" })).toEqual(["the page does not show “Welcome, Ada”", "That place says “Welcome, Bob”."]);
    expect(await said({ is: "value", target: box("Email"), text: "x" })).toEqual(["“Email” does not hold “x”", "It holds “ada@example.com”."]);
    expect(await said({ is: "count", target: at("list", "ul", "People"), tag: "li", n: 5 })).toEqual(["there are 3 rows, not 5", undefined]);
    expect(await said({ is: "gone", target: at("list", "ul", "People") })).toEqual(["“People” is still there", undefined]);
    expect(await said({ is: "url", text: "/done" })).toEqual(["the page address does not contain “/done”", "The address is https://shop.example/start."]);
  });
  it("a text remembered in one step can be used in a later one; a blank with no value says so", async () => {
    const p = new Page([{ name: "Order", text: "A-1007" }, { name: "Find", role: "textbox", tag: "input" }]);
    p.trusted = false; // an engine that can't type sets the field instead
    const o = await run(p, [step({ do: "keep", target: btn("Order"), name: "order" }), step({ do: "type", target: box("Find"), value: "{{order}}" })]);
    expect(p.did).toEqual(["fill A-1007"]);
    expect(o.kept).toEqual({ order: "A-1007" });
    expect((await run(p, [step({ do: "type", target: box("Find"), value: "{{city}}" })])).said).toBe("Failed at step 1: there is no value for “city”");
  });
  it("passes over what it could never see, and says when a page or an option is not there", async () => {
    const p = new Page([{ name: "Country", role: "combobox", tag: "select", options: ["Sweden"] }]);
    const o = await run(p, [step({ do: "blind", what: "frame", host: "x" }), step({ do: "choose", target: { role: "combobox", tag: "select", name: "Country", locators: [by("role", "Country", { role: "combobox" })] }, values: ["Norway"] })]);
    expect(o.steps[0]).toMatchObject({ state: "skipped", note: "Passed over" });
    expect(o).toMatchObject({ said: "Failed at step 2: Country has no option “Norway”", instead: "It offers “Sweden”." });
    expect((await run(p, [step({ do: "open", url: "https://down.example/" })])).said).toBe("Failed at step 1: shop.example did not open");
  });
  it("no call may fail: waits for answers still on their way, names what failed, and says when an engine can't tell", async () => {
    const rule: Step = { id: "s1", do: "check", must: { is: "calls" } };
    const go = (calls: Driver["calls"], p: Page) => runSteps([rule], {}, { ...p.driver, calls });
    const late = new Page([]);
    expect((await go(async () => (late.t < 900 ? { known: true, next: 1, failed: [] } : { known: true, next: 2, failed: ["POST /orders, 500", "GET /stock, 404"] }), late))).toMatchObject({ said: "Failed at step 1: 2 calls failed: POST /orders, 500", instead: "Also GET /stock, 404." });
    const calm = new Page([]);
    expect((await go(async () => ({ known: true, next: 3, failed: [] }), calm)).ok).toBe(true);
    expect(calm.t).toBeGreaterThanOrEqual(1_500);
    expect((await go(async () => ({ known: false, next: 3, failed: [] }), new Page([]))).said).toBe("Failed at step 1: this browser engine doesn't tell whether a call failed");
    expect((await go(async () => null, new Page([]))).said).toBe("Failed at step 1: the page's calls could not be read");
  });
});
