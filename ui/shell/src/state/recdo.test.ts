// Recipes by doing (labs.recdo): what a recording keeps, how a recording becomes a draft, and the recipe a draft saves as. The
// saved recipe is checked against the Recipes app's own validation and template rendering, so it is an ordinary recipe.
import { describe, expect, it } from "vitest";
import { render, renderDeep, resolveInputs, validateRecipe } from "../../../../apps/recipes/src/core";
import {
  MAX_EVENTS, NAVIGATE_ACTION, PRIVATE_LEFT, addEvent, appStepAsks, captureAction, draftFrom, draftInputs, hasCardNumberIn, inputName, isSensitiveField, looksLikeCardNumber,
  newRecording, noteLeft, readsAsFinal, recordableUrl, removeStep, saveProblem, toRecipe, toggleParam, type Draft, type RecEvent, type Recording,
} from "./recdo";

const T0 = Date.UTC(2026, 11, 9, 9, 0);
const NOTES = { appId: "dev.mini.notes", appName: "Notes" };

function rec(events: RecEvent[]): Recording {
  return events.reduce((r, e) => addEvent(r, e), newRecording(T0));
}
const nav = (url: string, at = T0 + 10_000, pane = "b1"): RecEvent => ({ kind: "navigate", at, appId: "dev.mini.browser", appName: "Browser", pane, url });
const act = (action: string, title: string, input: Record<string, unknown>, at = T0 + 20_000, more: Partial<Extract<RecEvent, { kind: "action" }>> = {}): RecEvent =>
  ({ kind: "action", at, ...NOTES, action, title, sideEffect: "local", input, ...more });

/** The design's own example: open the vendor's invoices, then a note titled after the vendor with the amount in it. */
function vendorDraft(): Draft {
  return draftFrom(rec([
    nav("https://billing.example/vendors/Northwind/invoices"),
    act("notes.create.v1", "Create a note", { title: "Vendor check · Northwind", text: "Q3 total £8,420", tag: "invoice" }),
  ]));
}

describe("what a recording keeps", () => {
  it("never keeps a password, card, security code or one-time code field: the whole step is left out", () => {
    const seen = { appId: "dev.mini.vault", appName: "Vault", id: "vault.login.v1", title: "Sign in" };
    for (const input of [{ user: "ana", password: "hunter2" }, { pin: "1234" }, { otp: "482910" }, { cvc: "123" }, { cardNumber: "4111 1111 1111 1111" }, { apiKey: "sk-1" }]) {
      const r = captureAction(seen, input, T0);
      expect(r).toEqual({ left: "“Sign in” was left out: it has a password, card or code field, which is never recorded." });
      expect(JSON.stringify(r)).not.toMatch(/hunter2|1234|482910|4111|sk-1/);
    }
    // By the schema's own marks, even under an innocent key, and a card number under any key.
    const schema = { type: "object", properties: { word: { type: "string", format: "password" }, note: { type: "string" } } };
    expect("left" in captureAction({ ...seen, schema }, { word: "x", note: "hi" }, T0)).toBe(true);
    expect("left" in captureAction(seen, { note: "4242 4242 4242 4242" }, T0)).toBe(true);
    expect("left" in captureAction(seen, { nested: { password: "x" } }, T0)).toBe(true);
    expect("event" in captureAction(seen, { note: "Order 4242 4242" }, T0)).toBe(true);
  });

  it("tells a card number from other digits, and a secret field from an ordinary one", () => {
    expect(looksLikeCardNumber("4111-1111-1111-1111")).toBe(true);
    expect(looksLikeCardNumber("4111111111111112")).toBe(false);
    expect(looksLikeCardNumber("12345")).toBe(false);
    expect(isSensitiveField("title", undefined, "Q3 plan")).toBe(false);
    expect(isSensitiveField("passcode", undefined, "")).toBe(true);
    expect(isSensitiveField("value", { writeOnly: true }, "")).toBe(true);
    expect(isSensitiveField("value", { autocomplete: "one-time-code" }, "")).toBe(true);
  });

  it("tells a card number however its digits are separated, as one with spaces (round two hundred and fifteen)", () => {
    const seen = { ...NOTES, id: "notes.create.v1", title: "Create a note", sideEffect: "local" };
    for (const v of ["4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242", "4242 4242-4242.4242", "4242–4242–4242–4242", "４２４２．４２４２．４２４２．４２４２", "3782.822463.10005"]) {
      expect(looksLikeCardNumber(v), v).toBe(true);
      expect(isSensitiveField("note", undefined, v), v).toBe(true);
      expect("left" in captureAction(seen, { note: v }, T0), v).toBe(true);
      expect("left" in captureAction(seen, { nested: { list: [v] } }, T0), v).toBe(true);
      expect(hasCardNumberIn(`Paid with ${v} on Friday`), v).toBe(true);
    }
    // Spaces and hyphens, as always, whole and in text.
    expect(looksLikeCardNumber(" 4242 4242 4242 4242 ")).toBe(true);
    expect(hasCardNumberIn("Card 4242-4242-4242-4242 saved")).toBe(true);
    for (const v of ["10.12.2026", "2026/12/10", "192.168.1.1", "1.2.3.4", "+44 20 7946 0958", "415.555.0132", "4242.4242.4242.4241", "EUR 4242.42", "021.000.021"]) {
      expect(looksLikeCardNumber(v), v).toBe(false);
      expect(hasCardNumberIn(`Seen ${v} today`), v).toBe(false);
      expect("event" in captureAction(seen, { note: v }, T0), v).toBe(true);
    }
    expect(hasCardNumberIn("On 10/12/2026 11/12/2026 at 10.30, version 10.0.19045.4291")).toBe(false);
  });

  it("keeps an action's input, its app and its choices; Recipes' own actions are not recorded", () => {
    const schema = { type: "object", properties: { title: { type: "string" }, notify: { type: "string", enum: ["toast", "none"] } } };
    const r = captureAction({ ...NOTES, id: "notes.create.v1", title: "Create a note", sideEffect: "local", schema }, { title: "Hi", notify: "toast", fn: () => 1 }, T0);
    expect(r).toEqual({ event: { kind: "action", at: T0, ...NOTES, action: "notes.create.v1", title: "Create a note", sideEffect: "local", input: { title: "Hi", notify: "toast" }, enums: { notify: ["toast", "none"] } } });
    expect(captureAction({ appId: "dev.mini.recipes", id: "recipes.run.v1" }, { id: "x" }, T0)).toHaveProperty("left");
  });

  it("keeps a web address without its sign-in part, fragment or token-like query values", () => {
    expect(recordableUrl("https://ana:pw@shop.example/a?q=socks&token=abc&session_id=9#top")).toBe("https://shop.example/a?q=socks");
    expect(recordableUrl("file:///etc/passwd")).toBeUndefined();
    expect(recordableUrl("mini://settings")).toBeUndefined();
    expect(recordableUrl(42)).toBeUndefined();
  });

  it("tidies as it records: one step for a repeated address, a redirect, or an app opened twice; a cap on events", () => {
    const r = rec([nav("https://a.example/", T0 + 1), nav("https://a.example/", T0 + 2), nav("https://a.example/login", T0 + 3), nav("https://a.example/home", T0 + 10_000)]);
    expect(r.events.map((e) => (e.kind === "navigate" ? e.url : e.kind))).toEqual(["https://a.example/login", "https://a.example/home"]);
    const open: RecEvent = { kind: "open", at: T0, ...NOTES, viewId: "main" };
    expect(rec([open, { ...open, at: T0 + 500 }]).events).toHaveLength(1);
    let big = newRecording(T0);
    for (let i = 0; i < MAX_EVENTS + 3; i++) big = addEvent(big, act("notes.create.v1", "Create a note", { title: `n${i}` }, T0 + i * 10_000));
    expect(big.events).toHaveLength(MAX_EVENTS);
    expect(big.left).toEqual([`Only the first ${MAX_EVENTS} things you did were kept.`]);
    expect(noteLeft(noteLeft(big, PRIVATE_LEFT), PRIVATE_LEFT).left).toHaveLength(2);
  });
});

describe("the draft", () => {
  it("shows one card per step and highlights the values that look like inputs, linking a value inside a longer one", () => {
    const d = vendorDraft();
    expect(d.steps.map((s) => [s.title, s.action, s.runnable])).toEqual([
      ["Open billing.example", NAVIGATE_ACTION, true],
      ["Create a note", "notes.create.v1", true],
    ]);
    // "Northwind" is part of the address and of the note's title: one input, a word shared by two steps. Both hold it as linked text.
    const vendor = d.params.find((p) => p.value === "Northwind");
    expect(vendor).toMatchObject({ input: true, why: "used in 2 places" });
    expect(d.steps[0]?.fields[0]?.parts).toEqual([{ text: "https://billing.example/vendors/" }, { param: vendor?.id }, { text: "/invoices" }]);
    expect(d.steps[1]?.fields.find((f) => f.key === "title")?.parts).toEqual([{ text: "Vendor check · " }, { param: vendor?.id }]);
    // The tag is an ordinary word typed once: fixed. The note's text is a value of its own, fixed until tapped.
    expect(d.params.find((p) => p.value === "invoice")).toMatchObject({ input: false });
    expect(d.params.find((p) => p.value === "Q3 total £8,420")).toMatchObject({ input: false });
    expect(draftInputs(d).map((p) => [p.name, p.label])).toEqual([["repeated", "Repeated value"]]);
    expect(d.title).toBe("Open billing.example, then Create a note");
  });

  it("starts dates, amounts, addresses and names typed into a title or search field as inputs; an action's own choices stay fixed", () => {
    const d = draftFrom(rec([
      act("schedule.add.v1", "Add an event", { when: "2026-12-10", what: "standup", cost: "£40", to: "ana@example.com", mode: "busy" }, T0, { enums: { mode: ["busy", "free"] } }),
      act("browser.search.v1", "Search the web", { q: "socks" }, T0 + 20_000),
    ]));
    const by = (v: string) => d.params.find((p) => p.value === v);
    expect(by("2026-12-10")).toMatchObject({ input: true, why: "looks like a date" });
    expect(by("£40")).toMatchObject({ input: true, why: "looks like a number or amount" });
    expect(by("ana@example.com")).toMatchObject({ input: true, why: "an email address" });
    expect(by("socks")).toMatchObject({ input: true, name: "q", label: "Search" });
    expect(by("standup")).toMatchObject({ input: false });
    expect(by("busy")).toMatchObject({ input: false, type: "choice", options: ["busy", "free"] });
  });

  it("shows an app opened as a card that is not a step, and drops an open that only led to a page", () => {
    const d = draftFrom(rec([
      { kind: "open", at: T0, appId: "dev.mini.browser", appName: "Browser", viewId: "main" },
      nav("https://a.example/", T0 + 1_000),
      { kind: "open", at: T0 + 20_000, ...NOTES, viewId: "main" },
    ]));
    expect(d.steps.map((s) => [s.kind, s.runnable])).toEqual([["navigate", true], ["open", false]]);
    expect(d.steps[1]?.note).toMatch(/can't open panes yet/);
  });

  it("says when a step only runs in Full mode", () => {
    const d = draftFrom(rec([act("mail.send.v1", "Send an email", { to: "a@b.example" }, T0, { sideEffect: "external" })]));
    expect(d.steps[0]?.note).toMatch(/runs only if you set the recipe to Full/);
  });

  it("a tap switches a value between fixed and input; a card can be taken out with the values only it used", () => {
    const d = vendorDraft();
    const tag = d.params.find((p) => p.value === "invoice");
    const on = toggleParam(d, tag?.id ?? "");
    expect(on.params.find((p) => p.id === tag?.id)?.input).toBe(true);
    expect(toggleParam(on, tag?.id ?? "").params.find((p) => p.id === tag?.id)?.input).toBe(false);
    const less = removeStep(d, "s2");
    expect(less.steps.map((s) => s.id)).toEqual(["s1"]);
    expect(less.params.map((p) => p.value)).toEqual(["Northwind"]);
  });

  it("keeps a value with {{ in it as an input that defaults to itself, so it is never read as a template", () => {
    const d = draftFrom(rec([act("notes.create.v1", "Create a note", { body: "Hello {{name}}" })]));
    const p = d.params[0];
    expect(p).toMatchObject({ locked: true, input: true });
    expect(toggleParam(d, p?.id ?? "").params[0]?.input).toBe(true);
  });

  it("names inputs the way Recipes accepts them, each once", () => {
    expect(inputName("Due date", new Set())).toBe("dueDate");
    expect(inputName("url", new Set(["url"]))).toBe("url2");
    expect(inputName("2fa", new Set())).toBe("fa");
    expect(inputName("---", new Set())).toBe("value");
  });
});

describe("saving", () => {
  it("is an ordinary recipe: valid for Recipes, steps only, in Ask mode, with a new id and the recorded values as defaults", () => {
    const d = vendorDraft();
    const raw = toRecipe(d, "Vendor check", T0);
    const r = validateRecipe(raw);
    expect(r).toMatchObject({ title: "Vendor check", mode: "ask", prompt: "", category: "other", apps: ["dev.mini.browser", "dev.mini.notes"], actions: [NAVIGATE_ACTION, "notes.create.v1"] });
    expect(r.id).toMatch(/^vendor-check-[a-z0-9]{6}$/);
    expect(r.inputs).toEqual([{ name: "repeated", label: "Repeated value", type: "text", required: true, default: "Northwind" }]);
    expect(r.steps).toEqual([
      { label: "Open billing.example", action: NAVIGATE_ACTION, input: { url: "https://billing.example/vendors/{{repeated}}/invoices" } },
      { label: "Create a note", action: "notes.create.v1", input: { title: "Vendor check · {{repeated}}", text: "Q3 total £8,420", tag: "invoice" } },
    ]);
    // Run with another vendor: Recipes' own rendering fills both places.
    const values = resolveInputs(r, { repeated: "Contoso" });
    expect(renderDeep(r.steps[1]?.input, values)).toEqual({ title: "Vendor check · Contoso", text: "Q3 total £8,420", tag: "invoice" });
    expect(render(String(r.steps[0]?.input?.url), values)).toBe("https://billing.example/vendors/Contoso/invoices");
    expect(resolveInputs(r, {}).repeated).toBe("Northwind");
  });

  it("writes a fixed value as recorded and leaves a card that is not a step out", () => {
    const d = draftFrom(rec([{ kind: "open", at: T0, ...NOTES, viewId: "main" }, act("notes.create.v1", "Create a note", { title: "Daily", pinned: true }, T0 + 20_000)]));
    const fixed = d.params.reduce((x, p) => (p.input ? toggleParam(x, p.id) : x), d);
    const r = validateRecipe(toRecipe(fixed, "Daily note", T0));
    expect(r.steps).toEqual([{ label: "Create a note", action: "notes.create.v1", input: { pinned: true, title: "Daily" } }]);
    expect(r.inputs).toEqual([]);
    expect(r.category).toBe("notes");
    expect(r.description).toBe("Recorded by doing on 2026-12-09: 1 step.");
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      expect(toRecipe({ ...fixed, startedAt: Date.parse("2026-12-25T02:00:00Z") }, "Daily note", T0).description).toBe("Recorded by doing on 2026-12-24: 1 step.");
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  it("says why a draft can't be saved yet", () => {
    const d = vendorDraft();
    expect(saveProblem(d, "  ")).toBe("Give the recipe a name.");
    expect(saveProblem(d, "Vendor check")).toBeNull();
    expect(saveProblem(removeStep(removeStep(d, "s1"), "s2"), "x")).toMatch(/^Nothing here can be saved as a step yet/);
    let many = newRecording(T0);
    for (let i = 0; i < 11; i++) many = addEvent(many, act("notes.create.v1", "Create a note", { body: `b${i}` }, T0 + i * 10_000));
    expect(saveProblem(draftFrom(many), "x")).toMatch(/at most 10 steps; this one has 11/);
    let wide = newRecording(T0);
    wide = addEvent(wide, act("notes.create.v1", "Create a note", Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`d${i}`, `2026-01-0${i + 1}`]))));
    expect(saveProblem(draftFrom(wide), "x")).toMatch(/at most 8 inputs; this one has 9/);
  });

  it("a step the person confirmed when they did it is saved as one that asks again at every run, never as one that skips it", () => {
    const seen = { ...NOTES, id: "notes.tidy.v1", title: "Tidy the list", sideEffect: "local" };
    const asked = captureAction(seen, { list: "Groceries" }, T0, { ask: true });
    expect(asked).toEqual({ event: { kind: "action", at: T0, ...NOTES, action: "notes.tidy.v1", title: "Tidy the list", sideEffect: "local", input: { list: "Groceries" }, ask: true } });
    expect(captureAction(seen, { list: "Groceries" }, T0)).not.toHaveProperty("event.ask");
    // The same rules as any step: a password field leaves it out, asked or not.
    expect(captureAction(seen, { password: "x" }, T0, { ask: true })).toHaveProperty("left");
    if (!("event" in asked)) throw new Error("expected an event");
    const d = draftFrom(rec([asked.event, act("notes.create.v1", "Create a note", { title: "Daily" }, T0 + 20_000)]));
    expect(d.steps[0]).toMatchObject({ ask: true, note: expect.stringMatching(/asks you again before this step every time it runs/) });
    expect(d.steps[1]).not.toHaveProperty("ask");
    const r = validateRecipe(toRecipe(d, "Tidy", T0));
    expect(r.steps.map((x) => [x.action, x.ask])).toEqual([["notes.tidy.v1", true], ["notes.create.v1", undefined]]);
  });
});

describe("a step done inside an app's own screen (appStepAsks)", () => {
  it("asks again for one that sends out, deletes, does not say, or has a declared confirm", () => {
    expect(appStepAsks({ id: "checkin.post.v1", title: "Post a check-in", sideEffect: "external" }, false)).toBe(true);
    expect(appStepAsks({ id: "notes.tidy.v1", title: "Tidy", sideEffect: "destructive" }, false)).toBe(true);
    expect(appStepAsks({ id: "notes.tidy.v1", title: "Tidy" }, false)).toBe(true);
    expect(appStepAsks({ id: "notes.tidy.v1", title: "Tidy", sideEffect: "local" }, true)).toBe(true);
  });

  it("asks again for one whose id or title reads like it sends, posts, deletes, pays, submits or approves", () => {
    for (const [id, title] of [["notes.share.v1", "Share"], ["mail.sendDraft.v1", "Send"], ["shop.order.v1", "Order"], ["forms.go.v1", "Submit the form"], ["team.approve.v1", "Approve"], ["bills.pay.v1", "Pay"], ["board.publish.v1", "Publish"]]) {
      expect(appStepAsks({ id: id as string, title, sideEffect: "local" }, false), id).toBe(true);
    }
  });

  it("does not for a plain local action", () => {
    expect(appStepAsks({ id: "notes.create.v1", title: "Create a note", sideEffect: "local" }, false)).toBe(false);
    expect(appStepAsks({ id: "focus.session.start.v1", title: "Session Start", sideEffect: "local" }, false)).toBe(false);
    expect(readsAsFinal("Create a note")).toBe(false);
    expect(readsAsFinal(undefined)).toBe(false);
  });
});
