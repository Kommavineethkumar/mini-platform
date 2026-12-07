// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "../components";
import { Banner, type BannerTone } from "./banner";

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => render(null, root));
const mount = (v: VNode) => act(() => { render(v, root); });
const q = <T extends Element>(s: string) => root.querySelector(s) as T;
const key = (k: string, target: EventTarget) => { const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); act(() => { target.dispatchEvent(ev); }); return ev; };

const here = dirname(fileURLToPath(import.meta.url));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const css = strip(readFileSync(join(here, "banner.css"), "utf8"));
const tokens = strip(readFileSync(join(here, "..", "tokens.css"), "utf8"));

describe("Banner", () => {
  it("renders the title, body and an info glyph by default, with the text as a polite live region", () => {
    mount(<Banner title="Two versions disagree.">You and Dev edited this note at the same time.</Banner>);
    const b = q<HTMLDivElement>(".mini-banner");
    expect(b.hasAttribute("role")).toBe(false);
    expect(q(".mini-banner-text").getAttribute("aria-live")).toBe("polite");
    expect(q(".mini-banner-text").getAttribute("aria-atomic")).toBe("true");
    expect(b.dataset.tone).toBe("info");
    expect(b.dataset.layout).toBe("inline");
    expect(b.hasAttribute("data-controls")).toBe(false);
    expect(q(".mini-banner-title").textContent).toBe("Two versions disagree.");
    expect(q(".mini-banner-body").textContent).toBe("You and Dev edited this note at the same time.");
    expect(q(".mini-banner-glyph svg").getAttribute("aria-hidden")).toBe("true");
    expect(q(".mini-banner .sr-only")).toBeNull();
    expect(q(".mini-banner-dismiss")).toBeNull();
    expect(q(".mini-banner-actions")).toBeNull();
  });

  const cases: [BannerTone, string, string][] = [["info", "polite", ""], ["ok", "polite", ""], ["warn", "polite", "Warning: "], ["danger", "assertive", "Error: "]];
  it.each(cases)("tone %s is %s and says its tone in words when it is not good news", (tone, live, word) => {
    mount(<Banner tone={tone}>Text</Banner>);
    const b = q<HTMLDivElement>(".mini-banner");
    expect(b.dataset.tone).toBe(tone);
    expect(b.hasAttribute("role")).toBe(false);
    expect(q(".mini-banner-text").getAttribute("aria-live")).toBe(live);
    expect(q(".mini-banner .sr-only")?.textContent ?? "").toBe(word);
  });

  it("gives every tone a glyph of its own shape", () => {
    const shapes = (["info", "ok", "warn", "danger"] as BannerTone[]).map((tone) => {
      mount(<Banner tone={tone}>Text</Banner>);
      const svg = q(".mini-banner-glyph svg");
      expect(svg).toBeTruthy();
      return svg.innerHTML;
    });
    expect(new Set(shapes).size).toBe(4);
  });

  it("takes a glyph and a role from the caller", () => {
    mount(<Banner icon="clock" role="note" toneLabel="">Pausing.</Banner>);
    expect(q(".mini-banner").getAttribute("role")).toBe("note");
    expect(q(".mini-banner-text").hasAttribute("aria-live")).toBe(false);
    mount(<Banner role="alert">Now.</Banner>);
    expect(q(".mini-banner-text").getAttribute("aria-live")).toBe("assertive");
    mount(<Banner tone="danger" icon="lock" toneLabel="Locked">Mini is locked.</Banner>);
    expect(q(".mini-banner .sr-only").textContent).toBe("Locked: ");
    mount(<Banner tone="warn" toneLabel="">Quiet.</Banner>);
    expect(q(".mini-banner .sr-only")).toBeNull();
  });

  it("lays out inline or full bleed", () => {
    mount(<Banner layout="bleed" title="Offline.">2 edits waiting.</Banner>);
    expect(q<HTMLDivElement>(".mini-banner").dataset.layout).toBe("bleed");
  });

  it("renders an action slot and marks the banner as having controls", () => {
    const retry = vi.fn();
    mount(<Banner tone="danger" title="Could not save." action={<Button size="sm" onClick={retry}>Retry</Button>}>The disk is full.</Banner>);
    expect(q(".mini-banner").hasAttribute("data-controls")).toBe(true);
    const btn = q<HTMLButtonElement>(".mini-banner-actions button");
    expect(btn.textContent).toBe("Retry");
    act(() => { btn.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("dismisses from its button, which has an accessible name", () => {
    const off = vi.fn();
    mount(<Banner onDismiss={off} dismissLabel="Dismiss notice">Saved.</Banner>);
    const x = q<HTMLButtonElement>(".mini-banner-dismiss button");
    expect(x.getAttribute("aria-label")).toBe("Dismiss notice");
    expect(x.getAttribute("type")).toBe("button");
    expect(q(".mini-banner").hasAttribute("data-controls")).toBe(true);
    act(() => { x.click(); });
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("dismisses on Escape from inside, and leaves Escape alone when it cannot be dismissed", () => {
    const off = vi.fn();
    mount(<Banner onDismiss={off} action={<Button size="sm">Undo</Button>}>Moved.</Banner>);
    const undo = q<HTMLButtonElement>(".mini-banner-actions button");
    undo.focus();
    expect(key("Escape", undo).defaultPrevented).toBe(true);
    expect(off).toHaveBeenCalledTimes(1);
    expect(key("Enter", undo).defaultPrevented).toBe(false);
    expect(off).toHaveBeenCalledTimes(1);

    mount(<Banner action={<Button size="sm">Undo</Button>}>Moved.</Banner>);
    expect(key("Escape", q(".mini-banner-actions button")).defaultPrevented).toBe(false);
  });

  it("does not dismiss on an Escape a control inside already handled", () => {
    const off = vi.fn();
    mount(<Banner onDismiss={off} action={<button type="button" onKeyDown={(e) => e.preventDefault()}>Menu</button>}>Text</Banner>);
    key("Escape", q(".mini-banner-actions button"));
    expect(off).not.toHaveBeenCalled();
  });

  it("forwards id, class, label and extra attributes", () => {
    mount(<Banner id="b1" class="mine" label="Sync" attrs={{ "data-pb": "problems" }}>Text</Banner>);
    const b = q<HTMLDivElement>(".mini-banner");
    expect(b.id).toBe("b1");
    expect(b.className).toBe("mini-banner mine");
    expect(b.getAttribute("aria-label")).toBe("Sync");
    expect(b.getAttribute("role")).toBe("group");
    expect(b.getAttribute("data-pb")).toBe("problems");
  });

  it("merges attrs instead of overwriting them: class, onKeyDown, id, aria-label, role and ref", () => {
    const mine = vi.fn();
    const ref = { current: null as HTMLDivElement | null };
    const bannerRef = vi.fn();
    mount(<Banner class="own" bannerRef={bannerRef} attrs={{ class: "extra", onKeyDown: mine, id: "n1", "aria-label": "Notice", role: "region", tabIndex: -1, ref }}>Text</Banner>);
    const b = q<HTMLDivElement>(".mini-banner");
    expect(b.className).toBe("mini-banner own extra");
    expect(b.id).toBe("n1");
    expect(b.getAttribute("aria-label")).toBe("Notice");
    expect(b.getAttribute("role")).toBe("region");
    expect(b.getAttribute("tabindex")).toBe("-1");
    expect(ref.current).toBe(b);
    expect(bannerRef).toHaveBeenLastCalledWith(b);
    key("k", b);
    expect(mine).toHaveBeenCalledTimes(1);
    // The props win over attrs when both are set; a note keeps its role.
    mount(<Banner id="p" label="Prop" role="note" attrs={{ id: "a", "aria-label": "Attr", role: "region" }}>Text</Banner>);
    expect(q(".mini-banner").id).toBe("p");
    expect(q(".mini-banner").getAttribute("aria-label")).toBe("Prop");
    expect(q(".mini-banner").getAttribute("role")).toBe("note");
  });

  it("runs the caller's onKeyDown before Escape, and lets it keep the banner", () => {
    const off = vi.fn();
    mount(<Banner onDismiss={off} attrs={{ onKeyDown: (e: KeyboardEvent) => e.preventDefault() }} action={<Button size="sm">Undo</Button>}>Text</Banner>);
    key("Escape", q(".mini-banner-actions button"));
    expect(off).not.toHaveBeenCalled();
  });

  it("mounts its live region empty and fills it after the first paint, so the text is announced", async () => {
    render(<Banner tone="warn" title="Offline.">2 edits waiting.</Banner>, root);
    const region = q<HTMLDivElement>(".mini-banner-text");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    expect(q(".mini-banner-text")).toBe(region);
    expect(region.textContent).toBe("Warning: Offline.2 edits waiting.");
    // The glyph and the buttons are outside the live region.
    render(null, root);
    mount(<Banner onDismiss={() => {}} action={<Button size="sm">Retry</Button>}>Text</Banner>);
    expect(q(".mini-banner-text button")).toBeNull();
    expect(q(".mini-banner-text svg")).toBeNull();
    // A static note is filled at once: it is not news.
    render(null, root);
    render(<Banner role="note">Snapshot.</Banner>, root);
    expect(q(".mini-banner-text").textContent).toBe("Snapshot.");
  });

  it("keeps one live element when the tone changes, changing its politeness rather than its role", () => {
    mount(<Banner tone="warn">Reconnecting.</Banner>);
    const region = q<HTMLDivElement>(".mini-banner-text");
    mount(<Banner tone="danger">Offline.</Banner>);
    expect(q(".mini-banner-text")).toBe(region);
    expect(region.getAttribute("aria-live")).toBe("assertive");
    expect(region.hasAttribute("role")).toBe(false);
    expect(q(".mini-banner").hasAttribute("role")).toBe(false);
    expect(region.textContent).toBe("Error: Offline.");
  });

  describe("moves focus out before it is dismissed", () => {
    // The caller removes the banner in onDismiss, as call sites do.
    const Page = ({ show, onDismiss, returnFocus, after = true }: { show: boolean; onDismiss: () => void; returnFocus?: () => HTMLElement | null; after?: boolean }) => (
      <div id="page">
        <button type="button" id="before">Before</button>
        <div id="host">{show && <Banner onDismiss={onDismiss} returnFocus={returnFocus} action={<Button size="sm">Retry</Button>}>Offline.</Banner>}</div>
        {after && <button type="button" id="after">After</button>}
      </div>
    );
    const page = (p: Omit<Parameters<typeof Page>[0], "show" | "onDismiss">) => {
      const off = () => mount(<Page {...p} show={false} onDismiss={off} />);
      mount(<Page {...p} show onDismiss={off} />);
    };

    it("from the dismiss button, to the next focusable thing after the banner", () => {
      page({});
      const x = q<HTMLButtonElement>(".mini-banner-dismiss button");
      x.focus();
      act(() => { x.click(); });
      expect(q(".mini-banner")).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.id).toBe("after");
    });

    it("on Escape from an action, to the previous one when nothing follows", () => {
      page({ after: false });
      const retry = q<HTMLButtonElement>(".mini-banner-actions button");
      retry.focus();
      key("Escape", retry);
      expect(q(".mini-banner")).toBeNull();
      expect(document.activeElement?.id).toBe("before");
    });

    it("to the caller's returnFocus target when there is one", () => {
      page({ returnFocus: () => root.querySelector<HTMLElement>("#before") });
      const x = q<HTMLButtonElement>(".mini-banner-dismiss button");
      x.focus();
      act(() => { x.click(); });
      expect(document.activeElement?.id).toBe("before");
    });

    it("to its parent, made focusable from script, when nothing else can take focus", () => {
      let shown = true;
      const off = () => { shown = false; mount(<div id="lone">{shown && <Banner onDismiss={off}>Alone.</Banner>}</div>); };
      mount(<div id="lone">{shown && <Banner onDismiss={off}>Alone.</Banner>}</div>);
      const x = q<HTMLButtonElement>(".mini-banner-dismiss button");
      x.focus();
      act(() => { x.click(); });
      expect(q(".mini-banner")).toBeNull();
      expect(document.activeElement?.id).toBe("lone");
      expect(q("#lone").getAttribute("tabindex")).toBe("-1");
    });

    it("leaves focus alone when it was not inside the banner", () => {
      page({});
      const before = q<HTMLButtonElement>("#before");
      before.focus();
      act(() => { q<HTMLButtonElement>(".mini-banner-dismiss button").click(); });
      expect(document.activeElement).toBe(before);
    });
  });

  it("renders a list body and skips empty title and body", () => {
    mount(<Banner tone="warn" title="This playbook cannot start yet"><ul><li>One</li><li>Two</li></ul></Banner>);
    expect(root.querySelectorAll(".mini-banner-body li").length).toBe(2);
    mount(<Banner tone="ok" title="Saved." />);
    expect(q(".mini-banner-body")).toBeNull();
    mount(<Banner>Only body</Banner>);
    expect(q(".mini-banner-title")).toBeNull();
  });
});

describe("banner.css", () => {
  const decls = [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map((m) => ({ prop: m[1], value: m[2].trim() }));
  const declared = new Set([...tokens.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));

  it("has no colour literals", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i);
  });

  it("takes every colour, size, weight, radius, spacing, shadow and duration from a token", () => {
    const tokenOnly = /^(?:color|background|font-size|font-weight|line-height|border-radius|gap|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|box-shadow|height)$/;
    // Literals allowed: 0, 100%, 50% (a layout share), 1px hairlines, keywords, system colours, and unitless factors in calc().
    const allowed = /^(?:0|100%|50%|1px|-?1|2|auto|none|inherit|start|inline|block|solid|CanvasText)$/;
    for (const { prop, value } of decls) {
      const rest = value.replace(/var\(--[a-z0-9-]+\)/g, "").replace(/calc|[()*/+\-,]/g, " ").split(/\s+/).filter(Boolean);
      for (const word of rest) {
        if (/\d/.test(word) || tokenOnly.test(prop)) expect(allowed.test(word) || /^[a-z-]+$/i.test(word), `${prop}: ${value}`).toBe(true);
      }
      if (prop === "animation" && value !== "none") expect(value).toMatch(/var\(--dur-[a-z-]+\)/);
    }
    expect(decls.length).toBeGreaterThan(20);
  });

  it("only uses tokens that tokens.css declares", () => {
    const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]));
    for (const t of used) expect(declared.has(t), t).toBe(true);
  });

  it("colours the glyph with the tone's ink, the shade tuned (and pulled under Liquid Glass) for contrast on the wash", () => {
    expect(css).toMatch(/\.mini-banner-glyph\s*\{[^}]*color:\s*var\(--info-ink\)/);
    for (const tone of ["ok", "warn", "danger"]) expect(css).toContain(`.mini-banner[data-tone="${tone}"] .mini-banner-glyph { color: var(--${tone}-ink); }`);
    expect(css).not.toMatch(/color:\s*var\(--(?:info|ok|warn|danger)\)/);
  });

  it("covers every tone and both layouts, reduced motion and forced colours", () => {
    for (const tone of ["ok", "warn", "danger"]) expect(css).toContain(`[data-tone="${tone}"]`);
    expect(css).toContain('[data-layout="bleed"]');
    expect(css).toContain(':root[data-motion="reduced"] .mini-banner');
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("forced-colors: active");
  });
});
