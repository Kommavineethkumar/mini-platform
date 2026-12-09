// Recipes by doing (the shell's labs.recdo, ui/shell/src/state/recdo.ts): a recipe made from a recording is saved by this app's own
// recipes.save.v1 and run by its own recipes.run.v1, like any other. It runs only when run, in Ask mode: changes inside Mini go
// ahead with the inputs given, and a step that sends something out is skipped (the run says so) unless the person sets it to Full.
import { describe, expect, it } from "vitest";
import { addEvent, draftFrom, newRecording, toRecipe, type RecEvent } from "../../../ui/shell/src/state/recdo";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const T0 = Date.UTC(2026, 11, 9, 9, 0);
const ACTIONS = [
  { id: "browser.navigate.v1", appId: "dev.mini.browser", sideEffect: "local" },
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" },
  { id: "mail.send.v1", appId: "dev.mini.mail", sideEffect: "external" },
];

function recorded() {
  const events: RecEvent[] = [
    { kind: "navigate", at: T0, appId: "dev.mini.browser", appName: "Browser", pane: "b1", url: "https://billing.example/vendors/Northwind" },
    { kind: "action", at: T0 + 20_000, appId: "dev.mini.notes", appName: "Notes", action: "notes.create.v1", title: "Create a note", sideEffect: "local", input: { title: "Vendor check · Northwind", text: "ok" } },
    { kind: "action", at: T0 + 40_000, appId: "dev.mini.mail", appName: "Mail", action: "mail.send.v1", title: "Send an email", sideEffect: "external", input: { to: "ap@example.com", subject: "Northwind checked" } },
  ];
  const rec = events.reduce((r, e) => addEvent(r, e), newRecording(T0));
  return toRecipe(draftFrom(rec), "Vendor check", T0);
}

describe("a recipe recorded by doing", () => {
  it("saves through recipes.save.v1 and runs through recipes.run.v1, nothing before", async () => {
    const calls: { action: string; input: unknown }[] = [];
    const { ctx, invoked } = fakeCtx({ actions: ACTIONS, invoke: (action, input) => { calls.push({ action, input }); return { ok: true }; } });
    const saved = (await worker["recipes.save.v1"]({ recipe: recorded() as never }, ctx)).recipe;
    expect(invoked).toEqual([]); // saving runs nothing
    expect(saved).toMatchObject({ title: "Vendor check", mode: "ask", prompt: "" });
    expect(saved.inputs.map((i) => [i.name, i.default])).toEqual([["repeated", "Northwind"], ["to", "ap@example.com"]]);
    expect((await worker["recipes.list.v1"]({ category: "mine" }, ctx)).recipes.map((r) => r.id)).toEqual([saved.id]);

    const out = await worker["recipes.run.v1"]({ id: saved.id, inputs: { repeated: "Contoso", to: "ap@example.com" } }, ctx);
    expect(calls).toEqual([
      { action: "browser.navigate.v1", input: { url: "https://billing.example/vendors/Contoso" } },
      { action: "notes.create.v1", input: { title: "Vendor check · Contoso", text: "ok" } },
    ]);
    // Ask mode: the email is not sent; the run says why instead of reporting ok.
    expect(out.status).toBe("partial");
    expect(out.steps.map((s) => s.status)).toEqual(["ok", "ok", "skipped"]);
    expect(out.steps[2]?.error).toBe("external steps need Full mode");
  });

  it("a second recording with the same name is a new recipe, never a replacement", async () => {
    const { ctx } = fakeCtx({ actions: ACTIONS });
    const a = (await worker["recipes.save.v1"]({ recipe: recorded() as never }, ctx)).recipe;
    const b = (await worker["recipes.save.v1"]({ recipe: { ...recorded(), id: toRecipe(draftFrom(newRecording(T0)), "Vendor check", T0 + 1000).id } as never }, ctx)).recipe;
    expect(a.id).not.toBe(b.id);
    expect((await worker["recipes.list.v1"]({ category: "mine" }, ctx)).recipes).toHaveLength(2);
  });
});
