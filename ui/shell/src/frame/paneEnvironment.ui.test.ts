// @vitest-environment happy-dom
// Flow SYN-09: a window bound to a remote environment marks every pane header "· on studio-mac" with a link glyph; a window
// on this computer shows nothing. The name comes from another computer and is drawn as text only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { PaneEnvironmentTag } from "../state/environments";
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const tag = vi.hoisted(() => ({ sig: null as unknown as { value: PaneEnvironmentTag | null } }));
vi.mock("../state/environments", async (orig) => {
  const real = await orig<typeof import("../state/environments")>();
  tag.sig = signal<PaneEnvironmentTag | null>(null);
  return { ...real, paneEnvironment: tag.sig };
});

const { paneEnvironmentTag } = await import("../state/environments");
const { PaneEnvTag } = await import("./Panes");

describe("the tag's words", () => {
  it("names the environment only for a remote one", () => {
    expect(paneEnvironmentTag({ id: "local", name: "This Mac", kind: "local" }, { state: "connected" })).toBeNull();
    expect(paneEnvironmentTag({ id: "env_1", name: "studio-mac", kind: "remote" }, { state: "connected" }))
      .toEqual({ text: "on studio-mac", title: "Runs on studio-mac (connected). This window is bound to that environment.", state: "connected" });
    expect(paneEnvironmentTag({ id: "env_1", name: "  ", kind: "remote" }, { state: "offline" })?.text).toBe("on another computer");
  });
});

describe("the pane header tag", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => render(null, root)); root.remove(); tag.sig.value = null; });

  it("shows nothing on this computer", () => {
    act(() => render(h(PaneEnvTag, { compact: false }), root));
    expect(root.querySelector('[data-testid="pane-environment"]')).toBeNull();
  });
  it("shows '· on <name>' with a link glyph and the link state, as text", () => {
    tag.sig.value = paneEnvironmentTag({ id: "env_1", name: "<b>studio-mac</b>", kind: "remote" }, { state: "offline" });
    act(() => render(h(PaneEnvTag, { compact: false }), root));
    const el = must(root.querySelector<HTMLElement>('[data-testid="pane-environment"]'), "the tag");
    expect(el.textContent).toBe("·on <b>studio-mac</b>");
    expect(el.querySelector("b")).toBeNull();
    expect(el.dataset.state).toBe("offline");
    expect(el.title).toContain("(offline)");
    expect(el.querySelector("svg")).not.toBeNull();
  });
  it("keeps the words for screen readers in a compact header", () => {
    tag.sig.value = paneEnvironmentTag({ id: "env_1", name: "studio-mac", kind: "remote" }, { state: "connected" });
    act(() => render(h(PaneEnvTag, { compact: true }), root));
    expect(root.querySelector(".sr-only")?.textContent).toBe("on studio-mac");
    expect(root.querySelector(".ph-env-t")).toBeNull();
  });
});
