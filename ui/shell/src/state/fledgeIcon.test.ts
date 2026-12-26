// Fledge (Labs; docs/design/fledge.md, "Icons"): the launcher icon is drawn at every size the host asks for, on Apple's
// grid on macOS and full bleed elsewhere, with Mini's flower badge, and an icon that does not load becomes an initial tile.
import { describe, expect, it } from "vitest";
import { MAC_BODY, OWN_APP_ICON_SIZES, bytesToBase64, iconLookFor, initialOf, renderOwnAppIcons, sizedSvg, type IconDeps } from "./fledgeIcon";

interface Call { fn: string; args: unknown[] }

function recorder(img: CanvasImageSource | null) {
  const made: number[] = [];
  const calls = new Map<number, Call[]>();
  const deps: IconDeps = {
    canvas(size) {
      made.push(size);
      const log: Call[] = [];
      calls.set(size, log);
      const ctx = new Proxy({}, {
        get: (_t, k) => (...args: unknown[]) => {
          log.push({ fn: String(k), args });
          if (k === "getImageData") return { data: new Uint8ClampedArray(size * size * 4).fill(7) };
          if (k === "createLinearGradient") return { addColorStop() {} };
          return undefined;
        },
        set: () => true,
      });
      return { width: size, height: size, getContext: () => ctx as unknown as CanvasRenderingContext2D, toDataURL: () => `data:image/png;base64,S${size}` };
    },
    loadImage: () => Promise.resolve(img),
  };
  return { deps, made, calls };
}

const IMG = { tag: "icon" } as unknown as CanvasImageSource;

describe("the launcher icon", () => {
  it("answers PNGs at 1024, 512, 256 and 128 and the 128 px RGBA bytes", async () => {
    const r = recorder(IMG);
    const icons = await renderOwnAppIcons({ src: "/icon", name: "Notes", platform: "linux", accent: "" }, r.deps);
    expect(r.made).toEqual([...OWN_APP_ICON_SIZES]);
    expect(icons).toMatchObject({ png1024: "S1024", png512: "S512", png256: "S256", png128: "S128" });
    const raw = atob(icons.rgba128);
    expect(raw.length).toBe(128 * 128 * 4);
    expect(raw.charCodeAt(0)).toBe(7);
  });

  it("puts the icon on Apple's grid on macOS and fills the tile elsewhere", async () => {
    const mac = recorder(IMG);
    await renderOwnAppIcons({ src: "/icon", name: "Notes", platform: "macos", accent: "" }, mac.deps);
    const inset = (1024 - MAC_BODY) / 2;
    expect(mac.calls.get(1024)?.find((c) => c.fn === "drawImage")?.args).toEqual([IMG, inset, inset, MAC_BODY, MAC_BODY]);
    const win = recorder(IMG);
    await renderOwnAppIcons({ src: "/icon", name: "Notes", platform: "windows", accent: "" }, win.deps);
    expect(win.calls.get(1024)?.find((c) => c.fn === "drawImage")?.args).toEqual([IMG, 0, 0, 1024, 1024]);
    expect(iconLookFor("macos")).toBe("mac");
    expect(iconLookFor(undefined)).toBe("full");
  });

  it("draws Mini's flower badge in the bottom-right corner: a white ring, six petals, the centre and the eyes", async () => {
    const r = recorder(IMG);
    await renderOwnAppIcons({ src: "/icon", name: "Notes", platform: "linux", accent: "" }, r.deps);
    const arcs = (r.calls.get(1024) ?? []).filter((c) => c.fn === "arc");
    expect(arcs.length).toBe(1 + 6 + 1 + 2);
    const [x, y, radius] = (arcs[0]?.args ?? []) as number[];
    expect(radius).toBeCloseTo((1024 * 0.22) / 2);
    expect(x).toBeGreaterThan(1024 * 0.8);
    expect(y).toBeGreaterThan(1024 * 0.8);
  });

  it("an icon that does not load becomes a tile with the app's initial", async () => {
    const r = recorder(null);
    await renderOwnAppIcons({ src: "/icon", name: "  notes", platform: "linux", accent: "#336699" }, r.deps);
    const log = r.calls.get(1024) ?? [];
    expect(log.some((c) => c.fn === "drawImage")).toBe(false);
    expect(log.find((c) => c.fn === "fillText")?.args[0]).toBe("N");
  });

  it("an icon the canvas may not read back is drawn again as the tile", async () => {
    const r = recorder(IMG);
    let first = true;
    const deps: IconDeps = {
      ...r.deps,
      canvas(size) {
        const c = r.deps.canvas(size);
        if (size === 1024 && first) { first = false; return { ...c, toDataURL: () => { throw new Error("SecurityError"); } }; }
        return c;
      },
    };
    const icons = await renderOwnAppIcons({ src: "/icon", name: "Canvas", platform: "linux", accent: "" }, deps);
    expect(icons.png1024).toBe("S1024");
  });

  it("small helpers", () => {
    expect(initialOf("1Password")).toBe("1");
    expect(initialOf("—")).toBe("?");
    expect(bytesToBase64([77, 105, 110, 105])).toBe(btoa("Mini"));
    expect(sizedSvg('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect/></svg>'))
      .toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="1024" height="1024"><rect/></svg>');
  });
});
