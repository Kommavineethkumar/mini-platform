// What the first screen of a made app shows, as the smoke run measures it (smoke.ts): each line of text with its place, size and
// weight, the panels and drawings, the open fields and where it all ends. The design review reads it (designReview.ts).
// Pure: it reads and trims what the frame sent, and imports nothing, so the smoke run stays light.
/** One line of text on the first screen. */
export interface SeenText {
  text: string;
  x: number;
  y: number;
  size: number;
  weight: number;
}
export interface SeenBox {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** What the first screen shows, as measured in the frame. */
export interface Seen {
  width: number;
  height: number;
  /** In the order they are in the page. */
  texts: SeenText[];
  /** Panels, and drawings 40px or larger. */
  boxes: SeenBox[];
  /** Fields a person can type or choose in without opening anything. */
  fields: number;
  /** Panels inside another panel. */
  nested: number;
  /** Where the lowest thing on the page ends. */
  bottom: number;
}
export interface SeenScreens {
  wide?: Seen;
  narrow?: Seen;
}

export const MAX_SEEN_TEXTS = 60;
export const MAX_SEEN_BOXES = 16;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, max = 100_000) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(-max, Math.round(v))) : 0);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const rows = (v: unknown, max: number) => (Array.isArray(v) ? v.filter(isRecord).slice(0, max) : []);

/** Reads what the frame sent. It comes from the app's realm, so it is trimmed and nothing in it is trusted. */
export function readSeen(data: unknown): Seen | undefined {
  if (!isRecord(data)) return undefined;
  const seen: Seen = {
    width: num(data.width),
    height: num(data.height),
    texts: rows(data.texts, MAX_SEEN_TEXTS)
      .map((t) => ({ text: text(t.text, 40), x: num(t.x), y: num(t.y), size: num(t.size, 400), weight: num(t.weight, 1000) }))
      .filter((t) => t.text !== "" && t.size > 0),
    boxes: rows(data.boxes, MAX_SEEN_BOXES).map((b) => ({ name: text(b.name, 40), x: num(b.x), y: num(b.y), w: num(b.w), h: num(b.h) })),
    fields: Math.max(0, num(data.fields, 500)),
    nested: Math.max(0, num(data.nested, 500)),
    bottom: Math.max(0, num(data.bottom)),
  };
  return seen.width > 0 && seen.height > 0 ? seen : undefined;
}
