// Fledge (Labs; docs/design/fledge.md, "Icons"): the icon an app gets for its own launcher in the Dock, the taskbar or the
// app grid. Mini apps' icons are SVG and the host has no SVG renderer, so the shell draws the app's own icon on a canvas:
// on macOS on Apple's icon grid (an 824 px body centred in 1024 with a soft shadow, so it sits right beside other Dock
// icons), elsewhere full bleed, with Mini's flower as a small badge in the bottom-right corner saying where the app comes
// from. It answers PNGs at 1024, 512, 256 and 128 and raw 128×128 RGBA (the satellite's window icon, no decoder needed),
// all base64. An icon that cannot be drawn becomes a rounded tile in the theme's accent with the app's initial.
//
// The canvas and the image loader are passed in, so the tests run without a browser.

export const OWN_APP_ICON_SIZES = [1024, 512, 256, 128] as const;
/** Apple's grid: the icon body is 824 of 1024. */
export const MAC_BODY = 824;
/** The badge's width, as a share of the icon body. */
export const BADGE_SHARE = 0.22;

// Canvas paint, not page styles: Mini's flower (assets/brand/mini), the badge's ring, shadows and the fallback's ink.
const PAINT = { petalLight: "#FFE489", warm: "#FC9E3D", eyes: "#211742", ring: "#ffffff", ink: "#ffffff", tile: "#6c5ce7", badgeShadow: "rgba(0, 0, 0, 0.22)", dockShadow: "rgba(0, 0, 0, 0.28)" } as const; // style-ok: canvas paint for the launcher icon, not a page style

export interface OwnAppIcons { png1024: string; png512: string; png256: string; png128: string; rgba128: string }

/** The few canvas calls this file makes (a real `HTMLCanvasElement` has them all). */
export interface IconCanvas {
  width: number;
  height: number;
  getContext(kind: "2d"): CanvasRenderingContext2D | null;
  toDataURL(type?: string): string;
}

export interface IconDeps {
  canvas(size: number): IconCanvas;
  /** The image at `src`, ready to draw, or null when it cannot be loaded. */
  loadImage(src: string): Promise<CanvasImageSource | null>;
}

export type IconLook = "mac" | "full";
/** macOS icons sit on Apple's grid; Windows and Linux icons fill the tile. */
export const iconLookFor = (platform: unknown): IconLook => (platform === "macos" || platform === "mac" || platform === "darwin" ? "mac" : "full");

/** The data of a `data:` URL, without its header. */
export const dataOf = (url: string): string => url.slice(url.indexOf(",") + 1);

/** Bytes as base64, in chunks so a large buffer does not overflow the call stack. */
export function bytesToBase64(bytes: ArrayLike<number>): string {
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const part: number[] = [];
    const end = Math.min(bytes.length, i + CHUNK);
    for (let k = i; k < end; k++) part.push(bytes[k] ?? 0);
    s += String.fromCharCode(...part);
  }
  return btoa(s);
}

/** The app's first letter or digit, upper case, for the fallback tile. */
export function initialOf(name: string): string {
  const m = /[\p{L}\p{N}]/u.exec(name);
  return m ? m[0].toLocaleUpperCase() : "?";
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Mini's flower (assets/brand/mini: six petals of radius 14 around a centre of 18, on a 64 grid) inside a white ring. */
export function drawBadge(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  const r = size / 2;
  ctx.save();
  ctx.shadowColor = PAINT.badgeShadow;
  ctx.shadowBlur = size * 0.08;
  ctx.shadowOffsetY = size * 0.03;
  ctx.fillStyle = PAINT.ring;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // The flower spans 30 units either side of its centre; it fills the ring's inside.
  const k = (r * 0.86) / 30;
  const at = (u: number, v: number) => [cx + (u - 32) * k, cy + (v - 32) * k] as const;
  const petals: readonly (readonly [number, number])[] = [[32, 16], [45.9, 24], [45.9, 40], [32, 48], [18.1, 40], [18.1, 24]];
  for (const [u, v] of petals) {
    const [px, py] = at(u, v);
    const [ox, oy] = at(32 + (u - 32) * 1.9, 32 + (v - 32) * 1.9); // the petal's outer edge: light there, warm at the middle
    const [ix, iy] = at(32, 32);
    const g = ctx.createLinearGradient(ox, oy, ix, iy);
    g.addColorStop(0, PAINT.petalLight);
    g.addColorStop(1, PAINT.warm);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, 14 * k, 0, Math.PI * 2);
    ctx.fill();
  }
  const [mx, my] = at(32, 32);
  ctx.fillStyle = PAINT.warm;
  ctx.beginPath();
  ctx.arc(mx, my, 18 * k, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PAINT.eyes;
  for (const u of [26, 38]) {
    const [ex, ey] = at(u, 31);
    ctx.beginPath();
    ctx.arc(ex, ey, 4 * k, 0, Math.PI * 2);
    ctx.fill();
  }
}

interface Body { x: number; y: number; size: number }
const bodyFor = (look: IconLook): Body => (look === "mac" ? { x: (1024 - MAC_BODY) / 2, y: (1024 - MAC_BODY) / 2, size: MAC_BODY } : { x: 0, y: 0, size: 1024 });

function shadowFor(ctx: CanvasRenderingContext2D, look: IconLook) {
  if (look !== "mac") return;
  // Apple's Dock icons carry a soft shadow below the body.
  ctx.shadowColor = PAINT.dockShadow;
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 12;
}

/** The fallback: a rounded tile in the accent with the app's initial in white. */
function drawFallback(ctx: CanvasRenderingContext2D, b: Body, look: IconLook, name: string, accent: string) {
  ctx.save();
  shadowFor(ctx, look);
  ctx.fillStyle = PAINT.tile;
  if (accent) ctx.fillStyle = accent; // an accent the canvas cannot read leaves the default
  roundRect(ctx, b.x, b.y, b.size, b.size, b.size * 0.225);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.fillStyle = PAINT.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `600 ${Math.round(b.size * 0.5)}px -webkit-system-font, -apple-system, "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(initialOf(name), b.x + b.size / 2, b.y + b.size / 2 + b.size * 0.02);
  ctx.restore();
}

function drawIcon(c: IconCanvas, img: CanvasImageSource | null, look: IconLook, name: string, accent: string) {
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("no 2d canvas");
  ctx.clearRect(0, 0, 1024, 1024);
  const b = bodyFor(look);
  if (img) {
    ctx.save();
    shadowFor(ctx, look);
    ctx.drawImage(img, b.x, b.y, b.size, b.size);
    ctx.restore();
  } else drawFallback(ctx, b, look, name, accent);
  const badge = b.size * BADGE_SHARE;
  const inset = b.size * 0.02;
  drawBadge(ctx, b.x + b.size - badge / 2 - inset, b.y + b.size - badge / 2 - inset, badge);
}

function exportAll(master: IconCanvas, deps: IconDeps): OwnAppIcons {
  const png1024 = dataOf(master.toDataURL("image/png"));
  const out: Partial<OwnAppIcons> = { png1024 };
  // Halve step by step: each step averages four pixels, which keeps edges clean at 128.
  let prev: IconCanvas = master;
  let rgba128 = "";
  for (const size of OWN_APP_ICON_SIZES.slice(1)) {
    const c = deps.canvas(size);
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("no 2d canvas");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(prev as unknown as CanvasImageSource, 0, 0, size, size);
    (out as Record<string, string>)[`png${size}`] = dataOf(c.toDataURL("image/png"));
    if (size === 128) rgba128 = bytesToBase64(ctx.getImageData(0, 0, 128, 128).data);
    prev = c;
  }
  return { ...(out as Omit<OwnAppIcons, "rgba128">), rgba128 };
}

/**
 * The app's icon at every size the host asks for. Never fails for a drawable canvas: an icon that does not load, or one
 * the canvas may not read back (another origin), becomes the accent tile with the app's initial.
 */
export async function renderOwnAppIcons(o: { src: string; name: string; platform: unknown; accent: string }, deps: IconDeps = browserIconDeps): Promise<OwnAppIcons> {
  const look = iconLookFor(o.platform);
  const master = deps.canvas(1024);
  const img = await deps.loadImage(o.src).catch(() => null);
  if (img) {
    try {
      drawIcon(master, img, look, o.name, o.accent);
      return exportAll(master, deps);
    } catch { /* a tainted canvas or a broken image: the fallback below, on a clean canvas (a tainted one stays tainted) */ }
  }
  const clean = img ? deps.canvas(1024) : master;
  drawIcon(clean, null, look, o.name, o.accent);
  return exportAll(clean, deps);
}

/** An SVG's root element with a width and height of 1024, so every engine draws it at full size from a viewBox alone. */
export function sizedSvg(text: string): string {
  return text.replace(/<svg\b([^>]*)>/i, (_m, attrs: string) => `<svg${attrs.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, "")} width="1024" height="1024">`);
}

/** The browser's canvas and image loader. An SVG is read as text and drawn from a data URL at full size. */
export const browserIconDeps: IconDeps = {
  canvas(size) {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    return c;
  },
  async loadImage(src) {
    let url = src;
    try {
      const r = await fetch(src);
      if (r.ok) {
        const text = await r.text();
        if (/<svg[\s>]/i.test(text)) url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sizedSvg(text))}`;
      }
    } catch { /* not readable as text here: load it as it is */ }
    return await new Promise<CanvasImageSource | null>((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  },
};
