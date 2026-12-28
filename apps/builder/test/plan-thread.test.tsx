// @vitest-environment happy-dom
// Plan first in the chat: the plan behind one quiet control, and the one or two questions Builder may ask before it makes an app.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { reviewSystemPrompt } from "../src/core/app/plan";
import { briefSystemPrompt, type PromptMessage } from "../src/core/app/prompt";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { asksForDrawing } from "./drawings";

const BRIEF = `APP: Tally - Count things as they happen.
FOR: Anyone counting visitors at a door.
DATA: count (number, default 0), saved under "app:count".
FEATURES:
1. Add one to the count.
2. Reset to zero.
MINI: localStorage; permission "storage.kv".
SWAPPED: Nothing
DONE WHEN:
- Pressing Add raises the count by one.`;
const APP = `@@SAY Made a tally.
@@APP
{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}
@@END
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tally</title>
</head>
<body>
<main>
<h1>Tally</h1>
<button id="add">Add</button>
</main>
<script>
document.getElementById("add").addEventListener("click", () => localStorage.setItem("app:count", "1"));
</script>
</body>
</html>`;
const QUESTION = "Is this for one person or a team?";

/** A fake model that answers each kind of turn: the plans in order, then the app, then "all holds" for the review. */
function fakeModel(plans: readonly string[]) {
  const seen = { plans: [] as string[], builds: [] as string[], reviews: 0 };
  const model: HostModel = {
    complete: async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
      if (asksForDrawing(messages)) { yield { type: "done" }; return; }
      const system = messages[0]?.content;
      const user = messages[1]?.content ?? "";
      let text = APP;
      if (system === briefSystemPrompt()) { text = plans[seen.plans.length] ?? BRIEF; seen.plans.push(user); }
      else if (system === reviewSystemPrompt()) { text = "@@OK"; seen.reviews += 1; }
      else seen.builds.push(user);
      yield { type: "text", text };
      yield { type: "done" };
    },
    catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
  };
  return { model, seen };
}

const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const host = (over: Partial<Host> = {}): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  smoke: async () => smokePassed(),
  ...over,
});
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await wait(20);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const srcdoc = () => root.querySelector<HTMLIFrameElement>('iframe[title="Your app"]')?.getAttribute("srcdoc") ?? "";
const log = () => root.querySelector('[role="log"]');
const button = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);

async function type(label: string, text: string, press: string) {
  const box = root.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
  if (!box) throw new Error(`No box called ${label}`);
  await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button(press)?.click(); });
}

describe("Plan first in the chat", () => {
  it("keeps the plan behind See the plan, closed, in plain words, and builds without waiting", async () => {
    const { model, seen } = fakeModel([BRIEF]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await type("Describe your app", "A tally counter", "Make it");
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app in the preview");

    // No approval step: one plan, one build, one check against the plan.
    expect(seen.plans).toHaveLength(1);
    expect(seen.builds).toHaveLength(1);
    expect(seen.builds[0]).toContain(BRIEF);
    expect(seen.reviews).toBe(1);

    const plans = log()?.querySelectorAll("details.bd-turn-plan") ?? [];
    expect(plans).toHaveLength(1);
    const plan = plans[0] as HTMLDetailsElement;
    expect(plan.open).toBe(false);
    expect(plan.querySelector("summary")?.textContent).toBe("See the plan");
    const words = plan.textContent ?? "";
    for (const shown of ["The app", "Who it is for", "What you can do", "Add one to the count.", "How to tell it works"]) expect(words).toContain(shown);
    for (const hidden of ["app:", "storage.kv", "localStorage", "DATA", "MINI", "DONE WHEN", "Nothing"]) expect(words).not.toContain(hidden);
  });

  it("shows no plan control for an app made without a plan", async () => {
    // "Sure!" is no plan, and neither is the one retry without thinking.
    const { model } = fakeModel(["Sure!", "Sure!"]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await type("Describe your app", "A tally counter", "Make it");
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app in the preview");
    expect(log()?.querySelector("details")).toBeNull();
  });

  it("shows the planner's question in the chat, and sends the answer with the first ask, with no second question", async () => {
    // The planner would ask again; it is told it may not, and a second question is not a plan, so the app is made anyway.
    // The third is the one retry without thinking after a reply that held no plan.
    const { model, seen } = fakeModel([`@@ASK ${QUESTION}`, `@@ASK ${QUESTION}`, `@@ASK ${QUESTION}`]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await type("Describe your app", "An inventory", "Make it");
    await until(() => (log()?.textContent ?? "").includes(QUESTION), "the question");

    expect(seen.builds).toHaveLength(0);
    expect(log()?.textContent).toContain("An inventory");
    expect(seen.plans[0]).not.toContain("may not ask");

    await type("Your answer", "Just me", "Send");
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app in the preview");
    expect(seen.plans).toHaveLength(3);
    expect(seen.plans[2]).toBe(seen.plans[1]);
    expect(seen.plans[1]).toContain("An inventory\nJust me");
    expect(seen.plans[1]).toContain(`You asked the person: "${QUESTION}"`);
    expect(seen.plans[1]).toContain("You may not ask another question");
    // The build gets the person's words and the default page structure, and no plan.
    expect(seen.builds).toHaveLength(1);
    expect(seen.builds[0].startsWith("An inventory\nJust me\n\nPAGE")).toBe(true);
    expect(seen.builds[0]).not.toContain("BUILD BRIEF");
    expect(seen.builds[0]).not.toContain("APP:");
    expect(log()?.textContent).not.toContain(QUESTION);
    expect(root.querySelector('textarea[aria-label="Ask for a change"]')).toBeTruthy();
  });

  it("Choose for me builds from the first ask and forbids a question", async () => {
    const { model, seen } = fakeModel([`@@ASK ${QUESTION}`, BRIEF]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await type("Describe your app", "An inventory", "Make it");
    await until(() => Boolean(button("Choose for me")), "the question");
    await act(async () => { button("Choose for me")?.click(); });
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app in the preview");
    expect(seen.plans[1]).toContain("You may not ask a question");
    expect(seen.builds[0].startsWith("An inventory\n\nBUILD BRIEF")).toBe(true);
  });

  const TWO = "@@ASK What do you keep track of? | Stock I sell | Tools people borrow | Things at home\n@@ASK Who will use it? | Just me | My team";
  const start = async (plans: readonly string[]) => {
    const { model, seen } = fakeModel(plans);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await type("Describe your app", "An inventory", "Make it");
    await until(() => Boolean(button("Choose for me")), "the question");
    return seen;
  };
  const press = (name: string) => act(async () => { button(name)?.click(); });
  const made = () => until(() => srcdoc().includes("<h1>Tally</h1>"), "the app in the preview");

  it("one question: a tap on an answer makes the app", async () => {
    const seen = await start(["@@ASK Who will use it? | Just me | My team", BRIEF]);
    const group = [...root.querySelectorAll('[role="log"] [role="group"]')].find((g) => g.textContent?.includes("My team"));
    expect(root.querySelector(`[id="${group?.getAttribute("aria-labelledby")}"]`)?.textContent).toBe("Who will use it?");
    expect(root.textContent).toContain("Builder has one question first.");
    await press("My team");
    await made();
    expect(seen.builds[0].startsWith("An inventory\nMy team\n\nBUILD BRIEF")).toBe(true);
    expect(seen.plans[1]).toContain('You asked the person: "Who will use it?"');
  });

  it("two questions: the first answer stays and can be changed, the second makes the app", async () => {
    const seen = await start([TWO, BRIEF]);
    expect(root.textContent).toContain("Builder has two questions first.");
    await press("Stock I sell");
    expect(button("Stock I sell")?.getAttribute("aria-pressed")).toBe("true");
    await press("Tools people borrow");
    expect(button("Stock I sell")?.getAttribute("aria-pressed")).toBe("false");
    expect(seen.plans).toHaveLength(1);
    await press("My team");
    await made();
    expect(seen.builds[0].startsWith("An inventory\nWhat do you keep track of? Tools people borrow\nWho will use it? My team\n\nBUILD BRIEF")).toBe(true);
    expect(seen.plans[1]).toContain('You asked the person: "What do you keep track of? Who will use it?"');
  });

  it("two questions: one tapped, the other typed", async () => {
    const seen = await start([TWO, BRIEF]);
    await press("Just me");
    await type("Your answer", "My record collection", "Send");
    await made();
    expect(seen.builds[0]).toContain("An inventory\nWhat do you keep track of? My record collection\nWho will use it? Just me\n");
  });

  it("two questions: one tapped, the other left to Builder", async () => {
    const seen = await start([TWO, BRIEF]);
    await press("Just me");
    await press("Choose the rest for me");
    await made();
    expect(seen.builds[0].startsWith("An inventory\nWho will use it? Just me\n\nBUILD BRIEF")).toBe(true);
    expect(seen.plans[1]).toContain("You may not ask another question");
  });
});
