/** @vitest-environment happy-dom */
// What is typed or pressed while the last thing is still on its way to the computer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import type { RemoteCommand, RemoteCommandResult, RemotePendingRequest } from "../src/protocol";
import { FocusedApp } from "../src/ui/Deck";
import { Kept, KeptWords } from "../src/ui/kept";
import { LiveOutput } from "../src/ui/LiveOutput";
import { NeedsList } from "../src/ui/Requests";
import type { RemoteCtl } from "../src/ui/state";
import { AGENT, NOTES, snapshot } from "./fixtures";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); });
const draw = (what: ComponentChildren) => act(async () => { render(what, root); });

/** A link whose answers come when the test says so. */
function slow(over: Partial<RemoteCtl> = {}) {
  const sent: { cmd: RemoteCommand; answer(r?: RemoteCommandResult): Promise<void> }[] = [];
  const send = vi.fn((cmd: RemoteCommand) => new Promise<RemoteCommandResult>((done) => { sent.push({ cmd, answer: (r = { ok: true }) => act(async () => { done(r); await Promise.resolve(); await Promise.resolve(); }) }); }));
  const ctl = {
    via: "direct", snapshot: snapshot({ apps: [NOTES, AGENT] }), target: { app: AGENT, following: true, source: "host" }, pins: {}, feedback: {}, settings: { hapticFeedback: false, requestDetails: true }, commandLifecycle: "", visible: true, source: { send: async () => ({ ok: false }) },
    send, say: vi.fn(), haptic: vi.fn(), patchSnapshot: vi.fn(), confirmPerson: async () => true, isPinned: () => false, ...over,
  } as unknown as RemoteCtl;
  return { ctl, sent, send };
}
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const press = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const named = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === label)!;

describe("typed while the last is on its way", () => {
  it("the next note is still in the box when the first was kept", async () => {
    const { ctl, sent } = slow(), box = () => root.querySelector("textarea")!;
    await draw(<LiveOutput ctl={ctl} />);
    await type(box(), "Buy milk");
    await press(named("Keep as a note"));
    await type(box(), "Call the bank");
    await sent[0].answer({ ok: true, output: { id: "n1" } });
    expect(box().value).toBe("Call the bank");
  });

  it("and so is the next question to the Agent; the one that went is cleared", async () => {
    const { ctl, sent } = slow({ snapshot: snapshot({ apps: [AGENT] }) }), box = () => root.querySelector("textarea")!;
    await draw(<LiveOutput ctl={ctl} />);
    const ask = () => sent.filter((s) => s.cmd.op === "invoke_action");
    await type(box(), "What is on today?");
    await press(named("Send to desktop"));
    await type(box(), "And tomorrow?");
    await ask()[0].answer();
    expect(box().value).toBe("And tomorrow?");
    await press(named("Send to desktop"));
    await ask()[1].answer();
    expect(box().value).toBe("");
  });

  it("a quick ask goes once however often Enter is pressed, and leaves what was typed since", async () => {
    const { ctl, sent } = slow();
    await draw(<FocusedApp ctl={ctl} />);
    const box = root.querySelector<HTMLInputElement>('[aria-label="Ask the Agent"]')!, form = box.closest("form")!;
    const enter = () => act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await type(box, "Sum up my day");
    await enter(); await enter();
    expect(sent).toHaveLength(1);
    await type(box, "Plan tomorrow");
    await sent[0].answer();
    expect(box.value).toBe("Plan tomorrow");
    await enter();
    expect(sent).toHaveLength(2);
  });
});

describe("a request that is being answered", () => {
  const asks: RemotePendingRequest = { id: "q1", kind: "question", summary: "Which branch?", prompt: "Which branch?", choices: [{ id: "main", label: "main" }], allowText: true, risk: "low", actor: { kind: "agent" }, createdAt: Date.now(), expiresAt: Date.now() + 60_000 };

  it("is answered once, however often it is pressed, and can be tried again when that did not go through", async () => {
    const { ctl, sent } = slow({ snapshot: snapshot({ requests: [asks] }) });
    await draw(<NeedsList ctl={ctl} />);
    await press(named("main")); await press(named("main"));
    expect(sent).toHaveLength(1);
    await sent[0].answer({ ok: false, error: { code: "error", message: "No." } });
    await press(named("main"));
    expect(sent).toHaveLength(2);
  });

  it("keeps a half-typed answer while another tab is looked at", async () => {
    const { ctl } = slow({ snapshot: snapshot({ requests: [asks] }) }), kept = new KeptWords();
    const list = <Kept.Provider value={kept}><NeedsList ctl={ctl} /></Kept.Provider>, box = () => root.querySelector<HTMLInputElement>('[aria-label="Your answer"]')!;
    await draw(list);
    await type(box(), "the release one");
    await draw(<p>Apps</p>);
    await draw(list);
    expect(box().value).toBe("the release one");
  });
});
