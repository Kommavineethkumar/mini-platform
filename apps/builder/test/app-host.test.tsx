// @vitest-environment happy-dom
// What main.tsx hands the App (plan M1): the door to the person's model, which reports "denied" when the host
// refuses, and the pane a deep link (`?open=<pane>`) names.
import type { ModelChunk, ModelRequest } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hostModel, type SdkModel } from "../src/core/app/model";
import { REQUEST_OPTIONS } from "../src/core/app/prompt";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host, paneFrom } from "../src/ui/App";

const refused = (code: string, message: string) => Object.assign(new Error(message), { code });

function fakeSdk(catalog: () => Promise<{ models: { id: string; name?: string; default?: boolean; contextWindow?: number }[] }>) {
  const calls: { req: ModelRequest; signal?: AbortSignal }[] = [];
  const sdk: SdkModel = {
    complete(req, opts) {
      calls.push({ req, signal: opts.signal });
      return (async function* (): AsyncGenerator<ModelChunk> { yield { type: "text", text: "hi" }; yield { type: "done" }; })();
    },
    catalog,
  };
  return { sdk, calls };
}

describe("hostModel", () => {
  it("sends the system prompt apart, the rest as messages, with the engine's options and signal", async () => {
    const { sdk, calls } = fakeSdk(async () => ({ models: [] }));
    const signal = new AbortController().signal;
    const chunks: ModelChunk[] = [];
    for await (const c of hostModel(sdk).complete(
      [{ role: "system", content: "Be brief." }, { role: "user", content: "A tally" }, { role: "assistant", content: "<html>" }],
      { maxTokens: 900, signal, ...REQUEST_OPTIONS },
    )) chunks.push(c);
    expect(chunks.map((c) => c.type)).toEqual(["text", "done"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].signal).toBe(signal);
    expect(calls[0].req).toEqual({
      system: "Be brief.",
      messages: [{ role: "user", content: "A tally" }, { role: "assistant", content: "<html>" }],
      maxTokens: 900,
      temperature: 0.4,
      thinking: "off",
    });
  });

  it("is ready with the default model and its context window", async () => {
    const { sdk } = fakeSdk(async () => ({ models: [{ id: "a" }, { id: "qwen", name: "Qwen", default: true, contextWindow: 32768 }] }));
    expect(await hostModel(sdk).catalog()).toEqual({ access: "ready", model: "Qwen", contextWindow: 32768 });
  });

  it("takes the first model when none is the default, and leaves an unknown window out", async () => {
    const { sdk } = fakeSdk(async () => ({ models: [{ id: "a", contextWindow: 0 }, { id: "b" }] }));
    expect(await hostModel(sdk).catalog()).toEqual({ access: "ready", model: "a" });
  });

  it("is none when no model is set up", async () => {
    const { sdk } = fakeSdk(async () => ({ models: [] }));
    expect(await hostModel(sdk).catalog()).toEqual({ access: "none" });
  });

  it.each(["capability_not_granted", "capability_not_declared", "denied_by_rule"])("reports denied on %s, with the host's words", async (code) => {
    const { sdk } = fakeSdk(async () => { throw refused(code, "Not granted: model"); });
    expect(await hostModel(sdk).catalog()).toEqual({ access: "denied", message: "Not granted: model" });
  });

  it("is none, not denied, when the catalog fails for another reason", async () => {
    const { sdk } = fakeSdk(async () => { throw refused("upstream_error", "The host is busy."); });
    expect(await hostModel(sdk).catalog()).toEqual({ access: "none", message: "The host is busy." });
  });
});

describe("deep link to a pane", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { render(null, root); root.remove(); });

  const host = (over: Partial<Host> = {}): Host => ({
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over,
  });
  const current = () => root.querySelector('.bd-side [aria-current="page"]')?.textContent?.trim();

  it("reads only Builder's own pane names", () => {
    expect(paneFrom("ship")).toBe("ship");
    expect(paneFrom("Ship")).toBeUndefined();
    expect(paneFrom("settings")).toBeUndefined();
    expect(paneFrom(null)).toBeUndefined();
    expect(paneFrom(3)).toBeUndefined();
  });

  it("opens the named pane", async () => {
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(), forceOpen: "ship" }), root); });
    expect(current()).toMatch(/^Export a copy/);
  });

  it("opens Compose without a link, and for the Workshop when this copy has none", async () => {
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host() }), root); });
    expect(current()).toMatch(/^Set up your app/);
    render(null, root);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(), forceOpen: "workshop" }), root); });
    expect(current()).toMatch(/^Set up your app/);
  });
});
