// @vitest-environment happy-dom
// Labs: Pinch to shorten (labsZoom) in the Agent. The switch, a reply's markdown as plain words with its code kept, and a
// finished reply shortening inside a pinched chat while a running one never does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ZoomRegion } from "@mini/kit";
import type { CondenseRequest, CondenseResult, ZoomLevel } from "@mini/types";
import { readSettings } from "../src/core/settings";
import { RunBody } from "../src/ui/parts";
import { useChatZoom } from "../src/ui/Zoom";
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

  it("still shortens quoted prose and keeps quoted markers inside tracked code", () => {
    expect(replyForZoom("> Check the total before checkout.")).toMatchObject({ text: "Check the total before checkout.", codeSafe: true });
    const ticks = "```";
    expect(replyForZoom([ticks + "txt", "> " + ticks + "literal", ticks].join("\n"))).toMatchObject({
      keep: ["> " + ticks + "literal"], codeSafe: true,
    });
  });

  it("keeps no code block longer than a kept passage may be, and says the reply cannot be shortened safely", () => {
    const big = "x = 1\n".repeat(200);
    const fenced = replyForZoom(`\`\`\`\n${big}\`\`\``);
    expect(fenced.keep).toEqual([]);
    expect(fenced.codeSafe).toBe(false);
    expect(replyForZoom("Use `total()`.\n\n```\nx = 1\n```").codeSafe).toBe(true);
    expect(replyForZoom("No code at all.").codeSafe).toBe(true);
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

  it("leaves a reply with code too long to keep exactly as written", async () => {
    const big = "x = 1\n".repeat(200);
    const withCode = { id: "r-code", status: "done", steps: [], sources: [], segments: [{ type: "text", text: `${long}\n\n\`\`\`\n${big}\`\`\`` }] } as never;
    await act(async () => { render(<ZoomRegion level="short" onLevel={() => undefined} condenser={condenser}><RunBody run={withCode} c={{} as never} compact /></ZoomRegion>, root); });
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(calls).toHaveLength(0);
    expect(root.querySelector(".zoom-text")).toBeNull();
    expect(root.querySelector(".msg-agent")?.textContent).toContain("x = 1");
  });

  it.each([
    { level: "short", fence: "quoted" },
    { level: "line", fence: "quoted" },
    { level: "short", fence: "nested quote" },
    { level: "line", fence: "nested quote" },
    { level: "short", fence: "unfinished" },
    { level: "line", fence: "unfinished" },
  ] as const)("leaves $fence code untouched when changing to $level", async ({ level, fence }) => {
    const code = '  const label = "**still code**";';
    const ticks = "```";
    const open = ticks + "js";
    const quote = fence === "nested quote" ? "   >  >\t> " : "> ";
    const block = fence === "unfinished" ? [open, code].join("\n") : [open, code, ticks].map((line) => quote + line).join("\n");
    const reply = { id: "fixture-code", status: "done", steps: [], sources: [], segments: [{ type: "text", text: long + "\n\n" + block }] } as never;
    const draw = (length: ZoomLevel) => act(async () => {
      render(<ZoomRegion level={length} onLevel={() => undefined} condenser={condenser}><RunBody run={reply} c={{} as never} compact /></ZoomRegion>, root);
    });
    await draw("full");
    expect(root.querySelector(".md-pre code")?.textContent).toBe(code);
    await draw(level);
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(calls).toEqual([]);
    expect(root.querySelector(".md-pre code")?.textContent).toBe(code);
  });

  it("shows the reply untouched and offers a retry when the model cannot shorten it", async () => {
    const failing = { text: async (): Promise<CondenseResult> => { throw new Error("No model is connected"); } };
    await act(async () => { render(<ZoomRegion level="short" onLevel={() => undefined} condenser={failing}><RunBody run={run("done")} c={{} as never} compact /></ZoomRegion>, root); });
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(root.querySelector(".zoom-text")).toBeNull();
    expect(root.querySelector(".msg-agent")?.textContent).toContain("the tests now pass");
    expect(root.textContent).toContain("Couldn't shorten this: No model is connected");
    expect(root.textContent).toContain("Try again");
  });

  describe("a shortened reply that arrives late", () => {
    const late = () => {
      let resolve: (r: CondenseResult) => void = () => undefined;
      const pending = new Promise<CondenseResult>((r) => { resolve = r; });
      return { condenser: { text: () => pending }, resolve: () => resolve({ text: "A late short reply.", level: "short", words: 4, sourceWords: 60, unchanged: false }) };
    };
    const draw = async (level: ZoomLevel, c: { text: () => Promise<CondenseResult> } | null) => {
      await act(async () => { render(<ZoomRegion level={level} onLevel={() => undefined} condenser={c}><RunBody run={run("done")} c={{} as never} compact /></ZoomRegion>, root); });
    };
    const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

    it("does not replace the full reply after the person spread back out", async () => {
      const l = late();
      await draw("short", l.condenser);
      expect(root.textContent).toContain("Shortening");
      await draw("full", l.condenser);
      l.resolve();
      await settle();
      expect(root.textContent).not.toContain("A late short reply.");
      expect(root.querySelector(".msg-agent")?.textContent).toContain("the tests now pass");
    });

    it("does not show after the lab was turned off", async () => {
      const l = late();
      await draw("short", l.condenser);
      await draw("short", null);
      l.resolve();
      await settle();
      expect(root.textContent).not.toContain("A late short reply.");
      expect(root.textContent).not.toContain("Shortening");
      expect(root.querySelector(".msg-agent")?.textContent).toContain("the tests now pass");
    });
  });
});

describe("Pinch to shorten: the chat's switch and level", () => {
  type Settings = Record<string, unknown>;
  const fakeMini = (settings: Settings) => {
    const handlers = new Set<(v: unknown) => void>();
    const mini = {
      settings,
      condense: { text: async (): Promise<CondenseResult> => ({ text: "x", level: "short", words: 1, sourceWords: 9, unchanged: false }) },
      on: (_ev: string, fn: (v: unknown) => void) => { handlers.add(fn); return () => { handlers.delete(fn); }; },
    };
    return { mini, handlers, emit: (v: Settings) => { mini.settings = v; for (const h of handlers) h(v); } };
  };
  let root: HTMLElement;
  let seen: ReturnType<typeof useChatZoom>;
  const Probe = ({ c, chat }: { c: unknown; chat: string }) => { seen = useChatZoom(c as never, chat); return null; };
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  it("offers no condenser while the lab is off, follows the setting live, and drops the level when it goes off", async () => {
    const m = fakeMini({});
    const c = { mini: m.mini };
    await act(async () => { render(<Probe c={c} chat="a" />, root); });
    expect(seen.condenser).toBeNull();
    await act(async () => { m.emit({ labsZoom: true }); });
    expect(seen.condenser).not.toBeNull();
    await act(async () => { seen.setLevel("short"); });
    expect(seen.level).toBe("short");
    await act(async () => { m.emit({ labsZoom: false }); });
    expect(seen.condenser).toBeNull();
    expect(seen.level).toBe("full");
    await act(async () => { m.emit({ labsZoom: true }); });
    expect(seen.level).toBe("full");
  });

  it("starts at full length after Off and On arrive before the chat repaints", async () => {
    const m = fakeMini({ labsZoom: true });
    const shorten = vi.spyOn(m.mini.condense, "text");
    const c = { mini: m.mini };
    await act(() => { render(<Probe c={c} chat="a" />, root); });
    await act(() => { seen.setLevel("short"); });
    await act(() => { m.emit({ labsZoom: true, unrelated: true }); });
    expect(seen.level).toBe("short");
    await act(() => {
      m.emit({ labsZoom: false });
      m.emit({ labsZoom: true });
    });
    expect(seen.level).toBe("full");
    expect(seen.condenser).toBe(m.mini.condense);
    await act(() => { seen.setLevel("line"); });
    expect(seen.level).toBe("line");
    expect(shorten).not.toHaveBeenCalled();
  });

  it("starts in full for every conversation that is opened, and hears nothing after the chat is closed", async () => {
    const m = fakeMini({ labsZoom: true });
    const c = { mini: m.mini };
    await act(async () => { render(<Probe c={c} chat="a" />, root); });
    await act(async () => { seen.setLevel("line"); });
    expect(seen.level).toBe("line");
    await act(async () => { render(<Probe c={c} chat="b" />, root); });
    expect(seen.level).toBe("full");
    await act(async () => { render(null, root); });
    expect(m.handlers.size).toBe(0);
  });

  it("renders every new chat at full length before effects or shortening can run", async () => {
    const m = fakeMini({ labsZoom: true });
    const c = { mini: m.mini };
    const renders: ZoomLevel[] = [];
    const Watch = ({ chat }: { chat: string }) => {
      seen = useChatZoom(c as never, chat);
      renders.push(seen.level);
      return null;
    };
    const draw = (chat: string) => act(async () => { render(<Watch chat={chat} />, root); });
    await draw("a");
    await act(async () => { seen.setLevel("line"); });
    renders.length = 0;
    await draw("b");
    expect(renders[0]).toBe("full");
    await draw("a");
    expect(seen.level).toBe("full");
  });

  it("is absent with an SDK that has no condense", async () => {
    const m = fakeMini({ labsZoom: true });
    const c = { mini: { settings: m.mini.settings, on: m.mini.on } };
    await act(async () => { render(<Probe c={c} chat="a" />, root); });
    expect(seen.condenser).toBeNull();
  });
});
