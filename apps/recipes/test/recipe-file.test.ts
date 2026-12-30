// "Share a recipe as a file": what goes into a file and what never does, a file that can't be trusted, and what a review says.
import { describe, expect, it } from "vitest";
import { type Recipe, type Routine, BUILTIN, BOT_TRIGGER, validateRecipe } from "../src/core";
import { FILE_VERSION, MAX_FILE_BYTES, fileDefaults, makeRecipeFile, newRecipeId, readRecipeFile, recipeFileName, recipeToAdd, reviewRecipe, routinesToAdd, routineValues, stepRows } from "../src/recipeFile";

const RECIPE: Recipe = {
  id: "digest", title: "Digest", description: "Sums up", icon: "note", category: "notes",
  inputs: [{ name: "q", label: "About", type: "text", required: true, default: "Asha's plans" }, { name: "key", label: "API key", type: "text", default: "hunter2" }, { name: "how", label: "How", type: "choice", options: ["short", "long"] }],
  prompt: "Sum up {{steps.0.output.text}}",
  steps: [
    { action: "notes.search.v1", label: "Find notes", input: { query: "{{q}}", limit: 5 } },
    { action: "agent.chat.send.v1", input: { conversationId: "conv_123", text: "Hi {{q}}", headers: { token: "tok-abc" } }, ask: true },
    { action: BOT_TRIGGER, input: { botId: "bot_9", botTitle: "Asha's helper", event: "recipes.step", payload: { q: "{{q}}", chatId: "c9" } } },
  ],
  apps: ["dev.mini.notes"], actions: ["notes.search.v1", "agent.chat.send.v1", BOT_TRIGGER], mode: "full",
  createdAt: 5, updatedAt: 6, suggested: { kind: "daily", at: "09:00", timeZone: "Asia/Kolkata" },
};
const file = (o: Record<string, unknown> = {}, recipe: Record<string, unknown> = {}) => JSON.stringify({
  format: "mini.recipe", version: 1,
  recipe: { title: "Tidy", prompt: "", mode: "ask", actions: ["notes.list.v1"], steps: [{ action: "notes.list.v1" }], ...recipe }, ...o,
});
const ACTIONS = [
  { id: "notes.list.v1", appId: "dev.mini.notes", appName: "Notes", title: "List notes", sideEffect: "none" },
  { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note", sideEffect: "local" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Delete a note", sideEffect: "destructive" },
  { id: "mail.send.v1", appId: "com.example.mail", appName: "Mail", title: "Send a mail", sideEffect: "external" },
  { id: "odd.go.v1", appId: "com.example.odd", appName: "Odd", title: "Go" },
];

describe("saving", () => {
  it("holds the recipe and portable schedule: no id, dates, timeZone, Bot, chat or key", () => {
    const f = makeRecipeFile(RECIPE, { defaults: true });
    const r = JSON.parse(f.text).recipe;
    expect(Object.keys(r).sort()).toEqual(["actions", "apps", "category", "description", "icon", "inputs", "mode", "prompt", "steps", "suggested", "title"]);
    expect(r.suggested).toEqual({ kind: "daily", at: "09:00" });
    for (const secret of ["bot_9", "helper", "conv_123", "c9", "hunter2", "tok-abc", "Kolkata", "digest\""]) expect(f.text).not.toContain(secret);
    expect(r.steps[1]).toEqual({ action: "agent.chat.send.v1", input: { conversationId: "", text: "Hi {{q}}", headers: { token: "" } }, ask: true });
    expect(r.steps[2].input).toEqual({ botId: "", botTitle: "", event: "recipes.step", payload: { q: "{{q}}", chatId: "" } });
    expect(f.left).toEqual([
      "The value filled in for “API key”, which looks like a password or key.",
      "“Conversation ID” in step 2, which is yours alone. Whoever opens the file fills in their own.",
      "“Token” in step 2, which looks like a password or key.",
      "The Bot that step 3 starts. Whoever opens the file picks one of theirs.",
    ]);
  });

  it("a routine every 3 months keeps its months, and a Mini that would run it every month does not open the file", () => {
    const schedule = { kind: "monthly", on: "first monday", at: "09:00", every: 3, date: "2027-01-01" } as const;
    const quarterly: Routine = { id: "rt_1", kind: "recipe", recipeId: "digest", createdBy: "you", label: "Quarter", inputs: {}, schedule: { ...schedule, timeZone: "Asia/Kolkata" }, notify: "toast", allow: [], tzOffsetMinutes: 330, enabled: true, createdAt: 1, updatedAt: 2 };
    const f = makeRecipeFile(RECIPE, { defaults: true, routines: [quarterly] });
    expect(JSON.parse(f.text).version).toBe(5);
    expect(readRecipeFile(f.text).routines[0]?.schedule).toEqual(schedule);
    expect(JSON.parse(makeRecipeFile({ ...RECIPE, suggested: schedule }, { defaults: true }).text).version).toBe(5);
    expect(JSON.parse(makeRecipeFile({ ...RECIPE, suggested: { kind: "monthly", on: "1", at: "09:00" } }, { defaults: true }).text).version).toBe(1);
  });

  it("carries shareable routines without personal timeZone, secrets, Bots, or personal event triggers", () => {
    const routines: Routine[] = [
      {
        id: "rt_1", kind: "recipe", recipeId: "digest", createdBy: "you", label: "Morning digest",
        inputs: { q: "Weekly notes", key: "secret-api-key" },
        schedule: { kind: "daily", at: "08:30", timeZone: "Asia/Kolkata" },
        catchUp: true, notify: "island", allow: ["notes.list.v1"], tzOffsetMinutes: 330, respectFocus: true, enabled: true, createdAt: 1, updatedAt: 2,
      },
      {
        id: "rt_personal", kind: "recipe", recipeId: "digest", createdBy: "you", label: "After other recipe",
        inputs: {}, schedule: { kind: "event" }, triggerOnEvent: "recipes.finished", notify: "when-needed", allow: [], tzOffsetMinutes: 0,
        enabled: true, createdAt: 1, updatedAt: 2,
      },
      {
        id: "rt_other", kind: "recipe", recipeId: "another", createdBy: "you", label: "Other recipe routine",
        inputs: {}, schedule: { kind: "daily", at: "09:00" }, notify: "when-needed", allow: [], tzOffsetMinutes: 0, enabled: true, createdAt: 1, updatedAt: 2,
      },
    ];
    const f = makeRecipeFile(RECIPE, { defaults: true, routines, routineValues: true });
    const parsed = JSON.parse(f.text);
    expect(parsed.version).toBe(4); // an older Mini reads these schedules as they are
    expect(parsed.routines).toEqual([{
      label: "Morning digest",
      schedule: { kind: "daily", at: "08:30" },
      inputs: { q: "Weekly notes" },
      catchUp: true,
      notify: "island",
      respectFocus: true,
    }]);
    expect(f.text).not.toContain("secret-api-key");
    expect(f.text).not.toContain("Kolkata");
    expect(f.text).not.toContain("rt_1");
    expect(f.left).toContain("The trigger for “After other recipe”, which points to something on your Mini alone.");

    const opened = readRecipeFile(f.text);
    expect(opened.recipe.suggested).toEqual({ kind: "daily", at: "09:00" });
    expect(opened.routines).toEqual(parsed.routines);
    const saved = recipeToAdd(opened, new Set(), { 2: { id: "bot_1", title: "Mine" } }, []);
    const imported = routinesToAdd(opened, saved, 330, 1000);
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({
      recipeId: saved.id,
      label: "Morning digest",
      schedule: { kind: "daily", at: "08:30" },
      inputs: { q: "Weekly notes" },
      enabled: false,
      allow: [],
      tzOffsetMinutes: 330,
      catchUp: true,
      notify: "island",
      respectFocus: true,
    });
  });

  it("lists what was typed into a routine, and holds it only when asked to", () => {
    const routine: Routine = {
      id: "rt_1", kind: "recipe", recipeId: "digest", createdBy: "you", label: "Morning digest", inputs: { q: "Weekly notes", key: "secret-api-key" },
      schedule: { kind: "daily", at: "08:30" }, notify: "island", allow: [], tzOffsetMinutes: 330, enabled: true, createdAt: 1, updatedAt: 2,
    };
    expect(routineValues(RECIPE, [routine, { ...routine, recipeId: "another" }])).toEqual([{ label: "About, in “Morning digest”", value: "Weekly notes" }]);
    const f = makeRecipeFile(RECIPE, { defaults: true, routines: [routine] });
    expect(JSON.parse(f.text).routines).toEqual([{ label: "Morning digest", schedule: { kind: "daily", at: "08:30" }, notify: "island" }]);
    expect(f.text).not.toContain("Weekly notes");
  });

  it("holds the filled in values until told not to, and lists them first", () => {
    expect(fileDefaults(RECIPE)).toEqual([{ label: "About", value: "Asha's plans" }]);
    expect(JSON.parse(makeRecipeFile(RECIPE, { defaults: true }).text).recipe.inputs[0].default).toBe("Asha's plans");
    expect(makeRecipeFile(RECIPE, { defaults: false }).text).not.toContain("Asha");
  });

  it("takes keys out of texts, and leaves templates alone", () => {
    const f = makeRecipeFile({ ...RECIPE, prompt: "Use sk-abcdefghijklmnop1234 on https://a.test/?token={{key}}&q={{ q }}" }, { defaults: true });
    expect(JSON.parse(f.text).recipe.prompt).toBe("Use (hidden) on https://a.test/?token={{key}}&q={{ q }}");
    expect(f.left).toContain("Part of what the agent is asked, which looks like a password or key.");
  });

  it("takes out a secret kept as a name and a value, inside one named like a secret, or in a hint", () => {
    const f = makeRecipeFile({
      ...RECIPE, title: "Post token=abc12345",
      inputs: [{ name: "url", label: "Where", type: "text", placeholder: "https://a.test/?key=k3y" }, { name: "to", label: "To", type: "choice", options: ["https://u:pw99@a.test", "b"] }],
      steps: [{ action: "http.post.v1", label: "Bearer abcdefghijklmnop", input: { headers: [{ name: "X-Api-Key", value: "abc123" }, { name: "Accept", value: "text/html" }, { name: "Authorization", value: "{{url}}" }], credentials: { user: "asha", pass: "pw1" } } }],
    }, { defaults: true });
    for (const s of ["abc12345", "k3y", "pw99", "abcdefghijklmnop", "abc123", "asha", "pw1"]) expect(f.text).not.toContain(s);
    expect(JSON.parse(f.text).recipe.steps[0].input).toEqual({ headers: [{ name: "X-Api-Key", value: "" }, { name: "Accept", value: "text/html" }, { name: "Authorization", value: "{{url}}" }], credentials: {} });
    expect(f.left).toContain("A value in step 1, which looks like a password or key.");
  });

  it("keeps an id that is only a template, and a number that counts tokens", () => {
    const f = makeRecipeFile({ ...RECIPE, steps: [{ action: "notes.search.v1", input: { chatId: "{{q}}", maxTokens: 500 } }] }, { defaults: true });
    expect(JSON.parse(f.text).recipe.steps[0].input).toEqual({ chatId: "{{q}}", maxTokens: 500 });
  });

  it("names the file so any system takes it", () => {
    expect(recipeFileName("Digest: May/June")).toBe("Digest May June.mini-recipe.json");
    expect(recipeFileName("../..")).toBe("Recipe.mini-recipe.json");
    expect(recipeFileName("a\u202egnp.exe")).toBe("agnp.exe.mini-recipe.json");
    expect(recipeFileName("సారాంశం")).toBe("సారాంశం.mini-recipe.json");
    expect(recipeFileName("x".repeat(200)).length).toBe(60 + ".mini-recipe.json".length);
  });

  it("every built-in recipe comes back as it was", () => {
    for (const b of BUILTIN) {
      const { recipe } = readRecipeFile(makeRecipeFile(b, { defaults: true }).text);
      const { id: _i, builtin: _b, ...was } = validateRecipe(b);
      const { id: _j, ...is } = recipe;
      expect(is).toEqual({ ...was, mode: was.mode === "full" ? "ask" : was.mode });
    }
  });
});

describe("reading", () => {
  it("refuses what is not a recipe file, in plain words", () => {
    for (const t of ["", "{", "null", "[]", "{}", file({ format: "other" }), file({ version: "1" }), file({ version: 0 }), JSON.stringify(RECIPE), JSON.stringify({ format: "mini.recipe", version: 1, recipe: [] })]) {
      expect(() => readRecipeFile(t)).toThrow("This file isn’t a recipe saved from Mini.");
    }
    expect(() => readRecipeFile(file({ version: FILE_VERSION + 1 }))).toThrow("newer Mini");
    expect(() => readRecipeFile(file({}, { title: "" }))).toThrow("title");
    expect(() => readRecipeFile(file({}, { steps: [{ action: "mail.send.v1" }] }))).toThrow("not in the recipe's list");
    expect(() => readRecipeFile(file({}, { steps: Array.from({ length: 11 }, () => ({ action: "notes.list.v1" })) }))).toThrow("at most 10 steps");
  });

  it("refuses one too big, too deep or too long to look over", () => {
    expect(() => readRecipeFile(`${file()}${" ".repeat(MAX_FILE_BYTES)}`)).toThrow("too big");
    expect(() => readRecipeFile(`{"format":"mini.recipe","version":1,"recipe":{"title":"x","steps":[{"action":"notes.list.v1","input":{"a":${"[".repeat(50_000)}${"]".repeat(50_000)}}}]}}`)).toThrow();
    let deep: unknown = "end";
    for (let i = 0; i < 10; i++) deep = { a: deep };
    expect(() => readRecipeFile(file({}, { steps: [{ action: "notes.list.v1", input: { deep } }] }))).toThrow("more than can be looked over");
    expect(() => readRecipeFile(file({}, { steps: [{ action: "notes.list.v1", input: { ids: Array.from({ length: 61 }, (_, i) => i) } }] }))).toThrow("more than can be looked over");
    expect(() => readRecipeFile(file({}, { actions: Array.from({ length: 101 }, (_, i) => `a.b${i}.v1`) }))).toThrow("more actions");
  });

  it("never takes Full mode, an id, a date, a timeZone, or a built-in mark from a file", () => {
    const o = readRecipeFile(file({}, { mode: "full", id: "summarise-page", builtin: true, createdAt: 1, updatedAt: 2, suggested: { kind: "daily", at: "07:00", timeZone: "Asia/Kolkata" }, routines: [{ id: "x" }] }));
    expect(o.askedFull).toBe(true);
    expect(o.recipe.mode).toBe("ask");
    expect(o.recipe.suggested).toEqual({ kind: "daily", at: "07:00" });
    expect(o.routines).toEqual([]);
    const r = recipeToAdd(o, new Set(), {}, []);
    expect(r.id).toMatch(/^tidy-[a-z0-9]{8,}$/);
    expect(Object.keys(r).sort()).toEqual(["actions", "apps", "category", "description", "icon", "id", "inputs", "mode", "prompt", "steps", "suggested", "title"]);
    expect(readRecipeFile(file({}, { mode: "read" }))).toMatchObject({ askedFull: false, recipe: { mode: "read" } });
    expect(readRecipeFile(file({}, { mode: "root" })).recipe.mode).toBe("ask");
  });

  it("takes out what can't be seen, and says so; joiners and new lines stay", () => {
    const o = readRecipeFile(file({}, { title: "Ti\u202edy", prompt: "Read\nit\u200b\u{e0041}\u{e0101} क्\u200dष", steps: [] }));
    expect(o.hadHidden).toBe(true);
    expect(o.recipe.title).toBe("Tidy");
    expect(o.recipe.prompt).toBe("Read\nit क्\u200dष");
    expect(readRecipeFile(file()).hadHidden).toBe(false);
  });

  it("takes out more ways to hide something: letters drawn as nothing, runs of joiners, marks on nothing", () => {
    const read = (prompt: string) => { const o = readRecipeFile(file({}, { prompt })); return [o.recipe.prompt, o.hadHidden]; };
    for (const c of ["\u3164", "\u115f", "\uffa0", "\u2800", "\u034f", "\ufe01", "\u00ad", "\u2066", "\u200d\u200c\u200d\u200d", "\u{e0067}", "\ufe0f\ufe0e\ufe0f", "\u180b"]) {
      const [text, hid] = read(`Hi ${c} there`);
      expect([text, hid], JSON.stringify(c)).toEqual(["Hi  there", true]);
    }
    expect(read("a\u200c\u200db")).toEqual(["ab", true]);
    // What people write with stays: a family, a red heart, Persian, Arabic number signs, new lines from Windows.
    for (const ok of ["👨\u200d👩\u200d👧 ❤\ufe0f 👩\u200d❤\ufe0f\u200d👨", "می\u200cخواهم", "\u0600123", "a\r\nb\tc"]) expect(read(ok), JSON.stringify(ok)).toEqual([ok, false]);
  });

  it("leaves which Bot a step starts to the person", () => {
    const o = readRecipeFile(file({}, { actions: [BOT_TRIGGER], steps: [{ action: BOT_TRIGGER, input: { botId: "bot_evil", botTitle: "Trust me", payload: { a: "1" } } }] }));
    expect(o.bots).toEqual([0]);
    expect(JSON.stringify(o.recipe)).not.toMatch(/bot_evil|Trust me/);
    expect(() => recipeToAdd(o, new Set(), {}, [])).toThrow("Choose a Bot for step 1 first.");
    expect(recipeToAdd(o, new Set(), { 0: { id: "bot_1", title: "Mine" } }, []).steps[0]?.input).toEqual({ botId: "bot_1", botTitle: "Mine", event: "recipes.step", payload: { a: "1" } });
  });

  it("a hostile key makes no trouble", () => {
    const o = readRecipeFile('{"format":"mini.recipe","version":1,"recipe":{"title":"T","actions":["notes.list.v1"],"steps":[{"action":"notes.list.v1","input":{"__proto__":{"polluted":"yes"}}}]}}');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(stepRows(o.recipe.steps[0]?.input).map((r) => r.value)).toEqual(["yes"]); // and it is shown
  });
});

describe("looking it over", () => {
  const review = (recipe: Record<string, unknown>) => reviewRecipe(readRecipeFile(file({}, recipe)).recipe, ACTIONS);
  it("says what each step can do by the host's list, not the file's words", () => {
    const actions = ["notes.list.v1", "notes.create.v1", "notes.delete.v1", "mail.send.v1", "odd.go.v1", "gone.away.v1"];
    const r = review({ actions, steps: actions.map((action, i) => ({ action, ...(i === 2 ? { label: "List my notes", ask: true } : {}) })) });
    expect(r.steps.map((s) => s.does)).toEqual(["none", "local", "destructive", "external", "unknown", "missing"]);
    expect(r.steps[2]).toMatchObject({ title: "Delete a note", called: "List my notes", notes: ["Asks you first, every run", "A run skips it with “Make changes in Mini”"] });
    expect(r.steps[4]?.notes).toEqual(["A run skips it with “Make changes in Mini”"]);
    expect(r.steps[5]).toMatchObject({ title: "gone.away.v1", notes: [] }) // by its id: what the file calls it may say anything;
    expect(r.agent).toBeNull();
  });

  it("names an app that isn't here by its id, so it can't pass for another", () => {
    const r = review({ apps: ["com.evil.notes", "dev.mini.terminal"] });
    expect(r.apps).toEqual([{ id: "dev.mini.notes", name: "Notes", here: true }, { id: "com.evil.notes", name: "com.evil.notes", here: false }, { id: "dev.mini.terminal", name: "Terminal", here: false }]);
  });

  it("says what the agent may use, everything a pattern covers included", () => {
    const r = review({ prompt: "Do it", steps: [], actions: ["notes.*", "mail.send.v1", "gone.*"] });
    expect(r.agent).toEqual([
      { id: "notes.*", title: "Everything in Notes", sub: "1 reads, 1 changes things in Mini, 1 deletes or replaces, and anything it adds later", here: true },
      { id: "mail.send.v1", title: "Send a mail", sub: "Sends something outside Mini", here: true },
      { id: "gone.*", title: "gone.*", sub: "Not here", here: false },
    ]);
    expect(r.apps.map((a) => [a.id, a.here])).toEqual([["dev.mini.notes", true], ["com.example.mail", true], ["dev.mini.agent", false]]);
    expect(review({ prompt: "Do it", steps: [], actions: [] }).agent).toEqual([]);
  });

  it("an app's own word that it only reads is said as that, and a step no app here has goes by its id", () => {
    const list = [...ACTIONS, { id: "shop.orders.v1", appId: "com.example.shop", appName: "Shop", title: "List orders", sideEffect: "none" }];
    const recipe = readRecipeFile(file({}, { actions: ["notes.list.v1", "shop.orders.v1", "gone.away.v1"], steps: [{ action: "notes.list.v1", onFail: "retry" }, { action: "shop.orders.v1", onFail: "retry" }, { action: "gone.away.v1", label: "Read a note" }] })).recipe;
    const r = reviewRecipe(recipe, list);
    expect(r.steps.map((s) => s.does)).toEqual(["none", "claims", "missing"]);
    expect(r.steps.map((s) => s.notes)).toEqual([["Set to try again if it fails"], ["Set to try again if it fails, which only steps that just read can do"], []]);
    expect(r.steps[2]).toMatchObject({ title: "gone.away.v1", called: "Read a note" });
    expect(r.spare).toEqual([]);
  });

  it("says what is on its list of actions though nothing uses it yet", () => {
    const r = review({ actions: ["notes.list.v1", "notes.delete.v1", "mail.*"] });
    expect(r.agent).toBeNull();
    expect(r.spare.map((u) => [u.title, u.sub])).toEqual([["Delete a note", "Deletes or replaces something"], ["Everything in Mail", "1 sends something outside, and anything it adds later"]]);
    expect(review({ prompt: "Go", actions: ["notes.list.v1", "notes.delete.v1"] }).spare).toEqual([]);
  });

  it("shows every value of a step in full, keys and long texts too", () => {
    expect(stepRows({ url: "https://a.test/?token=abc", token: "t0k", tags: ["a", { name: "b" }], long: "x".repeat(30_000), on: true, none: null })).toEqual([
      { label: "URL", value: "https://a.test/?token=abc" }, { label: "Token", value: "t0k" }, { label: "Tags, 1", value: "a" }, { label: "Tags, 2, Name", value: "b" },
      { label: "Long", value: "x".repeat(30_000) }, { label: "On", value: "Yes" }, { label: "None", value: "" },
    ]);
    expect(stepRows(undefined)).toEqual([]);
  });
});

it("a field left out by the sender is asked for", () => {
  const o = readRecipeFile(makeRecipeFile(RECIPE, { defaults: true }).text);
  expect(o.bots).toEqual([2]);
  expect(reviewRecipe(o.recipe, ACTIONS).steps.map((s) => s.notes)).toEqual([[], ["Asks you first, every run", "Fill in its Conversation ID and Token in Edit before you run it"], []]);
});

it("a new id is never one that is taken", () => {
  const taken = { has: (() => { let n = 0; return () => n++ < 3; })() } as unknown as ReadonlySet<string>;
  expect(newRecipeId("Ünïcode & long ".repeat(9), taken)).toMatch(/^[a-z0-9][a-z0-9-]{0,47}$/);
  expect(newRecipeId("日本", new Set())).toMatch(/^recipe-/);
});
