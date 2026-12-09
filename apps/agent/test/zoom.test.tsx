// @vitest-environment happy-dom
// Labs: Pinch to shorten (labsZoom) in the Agent. The switch, a reply's markdown as plain words with its code kept, and a
// finished reply shortening inside a pinched chat while a running one never does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZoomRegion } from "@mini/kit";
import type { CondenseRequest, CondenseResult, ZoomLevel } from "@mini/types";
import { readSettings } from "../src/core/settings";
import { RunBody } from "../src/ui/parts";
import { replyForZoom, zoomOn } from "../src/ui/zoomModel";

describe("Pinch to shorten: the switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(zoomOn(undefined)).toBe(false);
    expect(zoomOn({ labsZoom: "true" })).toBe(false);
    expect(zoomOn({ labsZoom: true })).toBe(true);
    expect(readSettings({}).labsZoom).toBe(false);
    expect(readSettings({ labsZoom: true }).labsZoom).toBe(true);
  });

  it("is a boolean app setting, off by default, and asks only for condense beside what the Agent had", () => {
    const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../manifest.json"), "utf8")) as { settings: { key: string }[]; capabilities: { id: string }[] };
    expect(manifest.settings.find((s) => s.key === "labsZoom")).toMatchObject({ type: "boolean", default: false });
    expect(manifest.capabilities.filter((c) => c.id === "condense")).toHaveLength(1);
  });
});

describe("Pinch to shorten: a reply as words", () => {
  it("drops markdown marks and keeps code as passages to keep", () => {
    const md = "## Fix\n\nThe **bug** is in [cart](https://x.test/cart) and `total()` adds tax twice.\n\n- first\n- second\n\n```ts\nconst t = total(cart);\n```\n";
    const { text, keep } = replyForZoom(md);
    expect(text).toBe("Fix\n\nThe bug is in cart and total() adds tax twice.\n\nfirst\nsecond\n\nconst t = total(cart);");
    expect(keep).toEqual(["const t = total(cart);", "total()"]);
  });

  it("keeps no code block longer than a kept passage may be", () => {
    const big = "x = 1\n".repeat(200);
    expect(replyForZoom("```\n" + big + "```").keep).toEqual([]);
  });
});

describe("Pinch to shorten: replies in a pinched chat", () => {
  const long = "I looked through the cart module and found that the total is computed twice, once when an item is added and once at checkout, so the tax ends up applied two times. The fix is to compute it once at checkout and keep the running number free of tax. I changed the function and the tests now pass.";
  const calls: CondenseRequest[] = [];
  const condenser = {
    text: async (req: CondenseRequest): Promise<CondenseResult> => {
      calls.push(req);
      const text = "The tax was applied twice; it is now computed once at checkout and the tests pass.";
      return { text, level: req.level, words: 16, sourceWords: 60, unchanged: false };
    },
  };
  let root: HTMLElement;
  beforeEach(() => { calls.length = 0; root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const run = (status: string) => ({ id: `r-${status}`, status, steps: [], sources: [], segments: [{ type: "text", text: long }] }) as never;
  const show = async (level: ZoomLevel, status: string, on = true) => {
    await act(async () => {
      render(<ZoomRegion level={level} onLevel={() => undefined} condenser={on ? condenser : null}><RunBody run={run(status)} c={{} as never} compact /></ZoomRegion>, root);
    });
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  it("shortens a finished reply as a reply, and shows the short words", async () => {
    await show("short", "done");
    expect(calls).toEqual([expect.objectContaining({ level: "short", kind: "reply", text: long })]);
    expect(root.querySelector(".msg-agent .zoom-text .zoom-sr")?.textContent).toContain("computed once at checkout");
  });

  it("never shortens a reply that is still running", async () => {
    await show("short", "running");
    expect(calls).toHaveLength(0);
    expect(root.querySelector(".msg-agent")?.textContent).toContain("the tests now pass");
  });

  it("leaves replies as they are in full or with the switch off", async () => {
    await show("full", "done");
    await show("short", "done", false);
    expect(calls).toHaveLength(0);
    expect(root.querySelector(".zoom-text")).toBeNull();
  });
});
