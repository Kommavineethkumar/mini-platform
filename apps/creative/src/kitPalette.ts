// Optional portable Board Kit palette discovery for Creative: checks Canvas first, then Builder,
// validating strictly and falling back cleanly to `null` (Creative's built-in palette) when neither
// app is installed, enabled, or has an active kit.
export interface ActiveKitPalette {
  id: string;
  name: string;
  source: "canvas" | "builder";
  colors: Record<string, string>;
}

const KIT_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function parseActive(raw: unknown, source: "canvas" | "builder"): ActiveKitPalette | null {
  if (!isRecord(raw) || typeof raw.using !== "string" || !KIT_ID.test(raw.using) || !Array.isArray(raw.kits)) {
    return null;
  }
  const match = raw.kits.find((k) => isRecord(k) && k.id === raw.using);
  if (!isRecord(match) || typeof match.name !== "string" || !match.name.trim()) return null;
  const colors: Record<string, string> = {};
  if (isRecord(match.colors)) {
    for (const [face, hex] of Object.entries(match.colors)) {
      if (typeof hex === "string" && HEX.test(hex)) colors[face] = hex;
    }
  }
  return {
    id: raw.using,
    name: match.name.replace(/\s+/g, " ").trim().slice(0, 40),
    source,
    colors,
  };
}

export type KitCaller = (action: string, input: Record<string, unknown>) => Promise<unknown>;

/** Discover the active portable Board Kit from Canvas or Builder, degrading cleanly to `null` when absent. */
export async function discoverKitPalette(call: KitCaller): Promise<ActiveKitPalette | null> {
  const fromCanvas = await call("canvas.kit.list.v1", { inUse: true }).catch(() => null);
  const canvasKit = parseActive(fromCanvas, "canvas");
  if (canvasKit) return canvasKit;

  const fromBuilder = await call("builder.kit.list.v1", { inUse: true }).catch(() => null);
  return parseActive(fromBuilder, "builder");
}
