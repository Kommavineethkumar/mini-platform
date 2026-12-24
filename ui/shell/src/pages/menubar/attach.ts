// Turns what the person copied into something the menu bar's box can send: a picture is drawn no larger than a model looks at and made
// light enough to travel (state/glanceFiles.ts has the limits); text becomes a small text file. Nothing is read until the person
// pastes, drops or presses the button.
import { base64Of, GLANCE_IMAGE_BYTES, isGlanceImage, textFile, type GlanceFile } from "../../state/glanceFiles";

/** A file waiting in the box, with what its chip says. */
export interface Attachment { file: GlanceFile; id: string; /** Under the name: a size in words. */ note?: string; /** A picture's own small view. */ src?: string; /** Draw it large enough to check: the person has not seen this picture before. */ look?: true }

export const ATTACH_WORDS = {
  type: "Only text and pictures (PNG, JPEG, WebP or GIF) can be sent from here.",
  big: "That picture is too large to send from here. Open Mini to send it.",
  unreadable: "That picture could not be read.",
  nothing: "There is no text or picture to add. Copy one first.",
  tooMany: "That is as much as one message can carry from here.",
  gone: "What you added to this message is gone. Add it again.",
  screen: "Mini could not take that picture. Try again.",
} as const;

/** The longest side a vision model looks at; larger is only heavier. The same figure as the Agent's composer. */
const SIDE = 1568;
const LADDER: readonly { side: number; as?: string; quality?: number }[] = [
  { side: SIDE }, { side: SIDE, as: "image/jpeg", quality: 0.85 }, { side: 1280, as: "image/jpeg", quality: 0.78 }, { side: 1024, as: "image/jpeg", quality: 0.68 }, { side: 768, as: "image/jpeg", quality: 0.6 },
];
let seq = 0;
const nextId = () => { seq += 1; return `f${seq}`; };
const bytesOfBlob = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

async function encode(bmp: ImageBitmap, type: string, step: (typeof LADDER)[number]): Promise<Blob | null> {
  const scale = Math.min(1, step.side / Math.max(bmp.width, bmp.height, 1));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  if (step.as === "image/jpeg") { ctx.fillStyle = "white"; ctx.fillRect(0, 0, c.width, c.height); } // a JPEG has no see-through parts: they must not turn black
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, step.as ?? type, step.quality));
}

/** A picture, ready to send. Throws a sentence for the person when it cannot be. */
export async function attachPicture(blob: Blob, name = "Copied picture"): Promise<Attachment> {
  if (!isGlanceImage(blob.type)) throw new Error(ATTACH_WORDS.type);
  const made = async (b: Blob): Promise<Attachment> => {
    const file: GlanceFile = { name, mimeType: b.type, data: base64Of(await bytesOfBlob(b)) };
    return { id: nextId(), file, src: `data:${b.type};base64,${file.data}` };
  };
  const bmp = typeof createImageBitmap === "function" ? await createImageBitmap(blob).catch(() => null) : null;
  if (!bmp) {
    if (!blob.size) throw new Error(ATTACH_WORDS.unreadable);
    if (blob.size > GLANCE_IMAGE_BYTES) throw new Error(ATTACH_WORDS.big);
    return made(blob);
  }
  try {
    // Sent as it is when it is small already: a GIF keeps moving and a screenshot keeps its sharp letters.
    if (blob.size <= GLANCE_IMAGE_BYTES && (blob.type === "image/gif" || Math.max(bmp.width, bmp.height) <= SIDE)) return await made(blob);
    for (const step of LADDER) {
      const out = await encode(bmp, blob.type === "image/gif" ? "image/png" : blob.type, step).catch(() => null);
      if (out?.size && out.size <= GLANCE_IMAGE_BYTES && isGlanceImage(out.type)) return await made(out);
    }
    throw new Error(ATTACH_WORDS.big);
  } finally { bmp.close(); }
}

/** A picture of the screen the person just asked for (state/screenPicture.ts). */
export const attachScreen = async (blob: Blob): Promise<Attachment> => ({ ...(await attachPicture(blob, "Your screen")), look: true });

/** Text, as a file beside the words. */
export function attachText(text: string): Attachment {
  const f = textFile(text);
  if (!f) throw new Error(ATTACH_WORDS.nothing);
  const { chars, cut, ...file } = f;
  const n = chars.toLocaleString();
  return { id: nextId(), file, note: cut ? `First ${n} characters` : `${n} character${chars === 1 ? "" : "s"}` };
}

/** The pictures a paste or a drop carries. */
export const picturesIn = (d: DataTransfer | null): File[] => [...(d?.files ?? [])].filter((f) => f.type.startsWith("image/"));

/** What was last copied, read because the person pressed the button. */
export async function attachCopied(clipboard: Pick<Clipboard, "read" | "readText"> | undefined = navigator.clipboard): Promise<Attachment> {
  if (typeof clipboard?.read === "function") {
    for (const item of await clipboard.read()) {
      const image = item.types.find(isGlanceImage);
      if (image) return attachPicture(await item.getType(image));
      if (item.types.includes("text/plain")) return attachText(await (await item.getType("text/plain")).text());
    }
    throw new Error(ATTACH_WORDS.nothing);
  }
  if (typeof clipboard?.readText !== "function") throw new Error(ATTACH_WORDS.nothing);
  return attachText(await clipboard.readText());
}
