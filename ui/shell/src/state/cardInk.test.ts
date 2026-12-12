// The page's colour in the card strip (state/cardInk.ts): hostile text is dropped, only colours the module wrote itself come out,
// and every ink holds 4.5:1 on the strip it is written with, on dark pages, light pages and the greys between.
import { signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import { contrastRatio, parseColor } from "@mini/kit";
import { cardInk, hostedColor, inkFor, pageColorIgnored, readPageColor, motionReduced, wireCardInk, GLIDE_MS, type CardInk } from "./cardInk";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const SAFE = /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/;
const ratio = (a: string, b: string) => contrastRatio(a, b);
const holds = (c: CardInk) => {
  expect(c.strip).toMatch(SAFE); expect(c.ink).toMatch(SAFE); expect(c.muted).toMatch(SAFE);
  expect(ratio(c.ink, c.strip)).toBeGreaterThanOrEqual(4.5);
  expect(ratio(c.muted, c.strip)).toBeGreaterThanOrEqual(4.5);
};

describe("readPageColor: untrusted text", () => {
  it.each([
    "url(https://evil.example/x.png)", "var(--x)", "red; background: url(x)", "#fff; color: red", "rgb(0,0,0); }", "rgb(0, 0, 0) } body { x: y",
    "rgb(1,2,3) url(x)", "{}", "", "   ", "red", "transparent", "currentcolor", "inherit", "expression(alert(1))", "calc(1+2)",
    "rgb(0 0 0 / 0)", "rgba(10, 20, 30, 0)", "#00000000", "#zzz", "#12", "#12345", "hsl(10, 20%, 30%)", "color-mix(in srgb, red, blue)",
    "rgb(1,2,3", "rgb(1,2)", "rgb(a,b,c)", "\u0000", "rgb(1,2,3)\n;", "<script>", "rgb(1,2,3)/*", "@import 'x'",
  ])("rejects %j", (bad) => { expect(readPageColor(bad)).toBeNull(); expect(cardInk(bad)).toBeNull(); });

  it("rejects non-strings and very long input", () => {
    for (const v of [undefined, null, 5, {}, [], ["#fff"], true]) expect(cardInk(v)).toBeNull();
    expect(cardInk(`#fff${" ".repeat(70)}`)).toBeNull();
    expect(cardInk(`rgb(1,2,3${" ".repeat(10000)})`)).toBeNull();
    expect(cardInk("a".repeat(100000))).toBeNull();
    expect(cardInk(`rgb(${"1,".repeat(5000)}1)`)).toBeNull();
  });

  it("accepts opaque hex and rgb()", () => {
    expect(readPageColor("#fff")).toEqual([1, 1, 1]);
    expect(readPageColor(" #1A2B3C ")).toEqual(readPageColor("rgb(26, 43, 60)"));
    expect(readPageColor("rgba(26, 43, 60, 1)")).toEqual(readPageColor("rgb(26 43 60)"));
    expect(readPageColor("#1a2b3cff")).toEqual(readPageColor("#1a2b3c"));
  });

  it("turns away a see-through colour instead of painting its solid hue: 5% black is not a black strip", () => {
    for (const faint of ["rgba(0, 0, 0, 0.05)", "rgba(26, 43, 60, 0.4)", "#1a2b3c80", "rgb(26 43 60 / 50%)", "rgba(0, 0, 0, 0.999)"]) {
      expect(readPageColor(faint)).toBeNull();
      expect(cardInk(faint)).toBeNull();
    }
  });

  it("never echoes the input: the output is rebuilt from numbers", () => {
    const c = cardInk("rgb(  0x10 , 20 , 30  )");
    if (c) for (const v of Object.values(c)) expect(v).toMatch(SAFE);
    const d = must(cardInk("RGB(10,20,30)"));
    expect(d.strip).toBe("rgb(10, 20, 30)");
  });
});

describe("inkFor: dark and light pages", () => {
  it("dark pages get light ink and keep their colour", () => {
    const c = must(cardInk("#121212"));
    expect(c.strip).toBe("rgb(18, 18, 18)");
    expect(must(parseColor(c.ink)).rgb[0]).toBeGreaterThan(0.9);
    holds(c);
  });
  it("light pages get dark ink and keep their colour", () => {
    const c = must(cardInk("#ffffff"));
    expect(c.strip).toBe("rgb(255, 255, 255)");
    expect(must(parseColor(c.ink)).rgb[0]).toBeLessThan(0.2);
    holds(c);
  });
  it("brand colours hold", () => {
    for (const hex of ["#ff0000", "#00ff00", "#0000ff", "#1877f2", "#ff9900", "#1db954", "#ffeb3b", "#6200ee", "#e50914", "#000000", "#4285f4"]) holds(must(cardInk(hex)));
  });
  it("muted is quieter than the ink but not the same colour as the strip", () => {
    const c = must(cardInk("#ffffff"));
    expect(c.muted).not.toBe(c.strip);
    expect(ratio(c.muted, c.strip)).toBeLessThanOrEqual(ratio(c.ink, c.strip));
  });
});

describe("inkFor: greys where neither ink reaches 4.5:1 on the raw colour", () => {
  const grey = (n: number) => `rgb(${n}, ${n}, ${n})`;
  it("every grey gets an ink that reads, and a nudged strip only where it had to", () => {
    let nudged = 0;
    for (let n = 0; n <= 255; n++) {
      const raw = must(cardInk(grey(n)));
      holds(raw);
      if (raw.strip !== grey(n)) { nudged++; expect(Math.abs(must(parseColor(raw.strip)).rgb[0] * 255 - n)).toBeLessThan(120); }
    }
    expect(nudged).toBeGreaterThan(0); // the near-black and near-white inks leave a band of mid greys short of 4.5:1
  });
  it("coloured mid tones too: a grid of hues at mid lightness", () => {
    for (let r = 60; r <= 200; r += 28) for (let g = 60; g <= 200; g += 28) for (let b = 60; b <= 200; b += 28) holds(must(cardInk(`rgb(${r}, ${g}, ${b})`)));
  });
  it("the nudge moves the strip away from the ink, not toward it", () => {
    for (let n = 90; n <= 160; n += 5) {
      const raw = must(parseColor(grey(n))).rgb[0];
      const c = must(cardInk(grey(n)));
      const ink = must(parseColor(c.ink)).rgb[0], strip = must(parseColor(c.strip)).rgb[0];
      if (ink > 0.5) expect(strip).toBeLessThanOrEqual(raw + 1e-9); else expect(strip).toBeGreaterThanOrEqual(raw - 1e-9);
    }
  });
  it("a colour that already reads is left exactly as it was", () => {
    for (const hex of ["#ffffff", "#000000", "#202124", "#f1f3f4", "#0b57d0"]) expect(inkFor(must(readPageColor(hex))).strip).toBe(must(cardInk(hex)).strip);
    expect(must(cardInk("#f1f3f4")).strip).toBe("rgb(241, 243, 244)");
  });
  it("a random sweep of the colour cube always holds", () => {
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 1500; i++) holds(must(cardInk(`rgb(${Math.floor(next() * 256)}, ${Math.floor(next() * 256)}, ${Math.floor(next() * 256)})`)));
  });
});

describe("hostedColor", () => {
  const view = (appId: string, color?: string) => ({ appId, state: { color } });
  it("is the colour only for the Browser", () => {
    expect(hostedColor(view("dev.mini.browser", "#fff"), "dev.mini.browser")).toBe("#fff");
    expect(hostedColor(view("dev.mini.notes", "#fff"), "dev.mini.browser")).toBeNull();
    expect(hostedColor(view("dev.mini.browser"), "dev.mini.browser")).toBeNull();
    expect(hostedColor(null, "dev.mini.browser")).toBeNull();
  });
});

// ---------------------------------------------------------------- writing

function fakeRoot(attrs: Record<string, string> = {}) {
  const props = new Map<string, string>();
  const root = {
    style: { setProperty: (k: string, v: string) => props.set(k, v), removeProperty: (k: string) => { props.delete(k); } },
    getAttribute: (k: string) => attrs[k] ?? null,
  } as unknown as HTMLElement;
  return { root, props };
}
const media = (on: string[]) => ({ matchMedia: (q: string) => ({ matches: on.includes(q) }) });
const ink = (hex: string) => must(cardInk(hex));

describe("pageColorIgnored and motionReduced", () => {
  it("forced colours and high contrast ignore the page", () => {
    const { root } = fakeRoot();
    expect(pageColorIgnored(root, media([]))).toBe(false);
    expect(pageColorIgnored(root, media(["(forced-colors: active)"]))).toBe(true);
    expect(pageColorIgnored(root, media(["(prefers-contrast: more)"]))).toBe(true);
    expect(pageColorIgnored(fakeRoot({ "data-contrast": "more" }).root, media([]))).toBe(true);
  });
  it("reduced motion follows the setting first, then the system", () => {
    expect(motionReduced(fakeRoot({ "data-motion": "reduced" }).root, media([]))).toBe(true);
    expect(motionReduced(fakeRoot({ "data-motion": "full" }).root, media(["(prefers-reduced-motion: reduce)"]))).toBe(false);
    expect(motionReduced(fakeRoot().root, media(["(prefers-reduced-motion: reduce)"]))).toBe(true);
    expect(motionReduced(fakeRoot().root, media([]))).toBe(false);
  });
});

describe("wireCardInk", () => {
  const names = ["--card-strip", "--card-ink", "--card-ink-muted"];
  it("writes the three variables, and only while there is a colour", () => {
    const { root, props } = fakeRoot({ "data-motion": "reduced" });
    const src = signal<CardInk | null>(null);
    const stop = wireCardInk(root, src, media([]));
    expect([...props.keys()]).toEqual([]);
    src.value = ink("#112233");
    expect([...props.keys()].sort()).toEqual([...names].sort());
    expect(props.get("--card-strip")).toBe("rgb(17, 34, 51)");
    src.value = null;
    expect(props.size).toBe(0);
    src.value = ink("#ffffff");
    expect(props.size).toBe(3);
    stop();
    expect(props.size).toBe(0);
  });
  it("writes nothing under forced colours or high contrast, and again when they end", () => {
    const { root, props } = fakeRoot({ "data-motion": "reduced" });
    const src = signal<CardInk | null>(ink("#112233"));
    let forced = true;
    let fire = () => {};
    const env = { matchMedia: (q: string) => ({ matches: q === "(forced-colors: active)" && forced, addEventListener: (_: "change", f: () => void) => { if (q === "(forced-colors: active)") fire = f; }, removeEventListener: () => {} }) };
    const stop = wireCardInk(root, src, env);
    expect(props.size).toBe(0);
    forced = false; fire();
    expect(props.size).toBe(3);
    forced = true; fire();
    expect(props.size).toBe(0);
    stop();
  });
  it("glides the strip between colours that keep the same ink, and lands exactly", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) => setTimeout(() => f(performance.now()), 16) as unknown as number);
    vi.stubGlobal("cancelAnimationFrame", (h: number) => clearTimeout(h));
    try {
      const { root, props } = fakeRoot();
      const src = signal<CardInk | null>(ink("#ffffff"));
      const stop = wireCardInk(root, src, media([]));
      const first = props.get("--card-strip");
      src.value = ink("#e0e0e0");
      expect(ink("#e0e0e0").ink).toBe(ink("#ffffff").ink);
      expect(props.get("--card-strip")).toBe(first);
      vi.advanceTimersByTime(GLIDE_MS / 2);
      const mid = must(parseColor(props.get("--card-strip") ?? "")).rgb[0];
      expect(mid).toBeLessThan(1); expect(mid).toBeGreaterThan(must(parseColor(ink("#e0e0e0").strip)).rgb[0]);
      vi.advanceTimersByTime(GLIDE_MS + 50);
      expect(props.get("--card-strip")).toBe(ink("#e0e0e0").strip);
      stop();
      expect(props.size).toBe(0);
    } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
  });
  it("keeps both inks readable between saturated colours with the same ink", () => {
    vi.useFakeTimers();
    const { root, props } = fakeRoot();
    const src = signal(ink("#ff0000"));
    const stop = wireCardInk(root, src, media([]));
    try {
      src.value = ink("#00ae00");
      for (let i = 0; i < GLIDE_MS + 32; i += 16) {
        vi.advanceTimersByTime(16);
        holds({ strip: must(props.get("--card-strip")), ink: must(props.get("--card-ink")), muted: must(props.get("--card-ink-muted")) });
      }
    } finally { stop(); vi.useRealTimers(); }
  });
  it("snaps the whole strip at once when the ink changes, so contrast never dips", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) => setTimeout(() => f(performance.now()), 16) as unknown as number);
    vi.stubGlobal("cancelAnimationFrame", (h: number) => clearTimeout(h));
    try {
      const { root, props } = fakeRoot();
      const src = signal<CardInk | null>(ink("#000000"));
      const stop = wireCardInk(root, src, media([]));
      src.value = ink("#ffffff");
      expect(props.get("--card-strip")).toBe("rgb(255, 255, 255)");
      expect(props.get("--card-ink")).toBe(ink("#ffffff").ink);
      stop();
    } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
  });
  it("does not glide under reduced motion", () => {
    const { root, props } = fakeRoot({ "data-motion": "reduced" });
    const src = signal<CardInk | null>(ink("#000000"));
    const stop = wireCardInk(root, src, media([]));
    src.value = ink("#ffffff");
    expect(props.get("--card-strip")).toBe("rgb(255, 255, 255)");
    stop();
  });
});
