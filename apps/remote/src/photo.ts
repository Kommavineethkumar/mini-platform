// A photo from the phone, kept in Pictures on the computer by the Files app's own action. The picture travels inside the command,
// and a command is at most 1 MB on every kind of link, so a large one is drawn smaller first.
export const PICTURE_KEEP = "files.picture.keep.v1";
/** The most base64 a command carries, with room for the rest of it. */
export const MOST_BASE64 = 950_000;
/** Tried in turn: the longest side in pixels, and the JPEG quality. */
export const STEPS: readonly (readonly [side: number, quality: number])[] = [[2560, 0.85], [2048, 0.82], [2048, 0.7], [1600, 0.7], [1280, 0.65], [1024, 0.5]];
const KEPT = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** At once. More are a job for a cable or a shared folder. */
export const PHOTOS_MAX = 20;

export interface ReadyPhoto { mediaType: string; data: string; smaller: boolean }
export const base64Length = (bytes: number): number => Math.ceil(bytes / 3) * 4;

/** The size to draw at: the longest side no more than `side`, and never larger than it is. */
export function fitWithin(width: number, height: number, side: number): [number, number] {
  const k = Math.min(1, side / Math.max(width, height, 1));
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}

const two = (n: number) => String(n).padStart(2, "0");
/** "Phone photo 2026-03-01 10.05", with a number when several go together. Files adds the ending. */
export function photoName(at: Date, i: number, of: number): string {
  return `Phone photo ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}.${two(at.getMinutes())}${of > 1 ? ` (${i + 1})` : ""}`;
}

/** What the phone says once they are all through. */
export function photosSaid(kept: number, failed: number, smaller: boolean, why = "", what = "photo", folder = "Pictures"): string {
  const n = (x: number) => (x === 1 ? `1 ${what}` : `${x} ${what}s`);
  if (!kept) return why || `The ${what} did not go through. Try again.`;
  const done = `${kept === 1 ? "It is" : `${n(kept)} are`} in ${folder} on your computer${smaller ? ", made smaller to send" : ""}.`;
  return failed ? `${done} ${n(failed)} did not go through.` : done;
}

/** Why the computer did not keep it, in words for someone holding a phone. */
export const photoProblem = (message = ""): string =>
  (/no folder is available/i.test(message) ? "This workspace has no folder on your computer to keep photos in. Open Files there and choose one, then send it again." : message);

export const base64Of = (blob: Blob): Promise<string> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => { const url = String(r.result); ok(url.slice(url.indexOf(",") + 1)); };
  r.onerror = () => no(new Error("This phone could not read it."));
  r.readAsDataURL(blob);
});

/** The photo as it goes: untouched when it is small enough and of a kind Files keeps, otherwise a smaller JPEG. */
export async function readyPhoto(file: Blob, most = MOST_BASE64): Promise<ReadyPhoto> {
  if (KEPT.includes(file.type) && base64Length(file.size) <= most) return { mediaType: file.type, data: await base64Of(file), smaller: false };
  let full: ImageBitmap;
  try { full = await createImageBitmap(file); } catch { throw new Error("This phone could not open that picture."); }
  try {
    for (const [side, quality] of STEPS) {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = fitWithin(full.width, full.height, side);
      const g = canvas.getContext("2d");
      if (!g) break;
      // A JPEG has no see-through parts: they come out white, not black.
      g.fillStyle = "#fff"; // style-ok: paint in a picture, not on the screen
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(full, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", quality));
      if (blob && base64Length(blob.size) <= most) return { mediaType: "image/jpeg", data: await base64Of(blob), smaller: true };
    }
  } finally { full.close(); }
  throw new Error("This picture is too large to send from here.");
}
