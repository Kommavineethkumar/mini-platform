// A picture out of the terminal: to the clipboard as a PNG, or to a file as the bytes the program sent.
import type { Shot } from "./session";
import { fileName } from "./format";

/** As a PNG, which is what other apps take from a clipboard. Something that moves gives its first picture. */
async function asPng(shot: Shot): Promise<Blob> {
  if (shot.type === "png") return shot.blob;
  const bmp = await createImageBitmap(shot.blob), c = document.createElement("canvas");
  c.width = bmp.width; c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/png"));
}

export async function copyPicture(shot: Shot): Promise<boolean> {
  // The promise goes in the item: some webviews allow a copy only while the press is being handled.
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(shot) })]); return true; } catch { return false; }
}

/** The name it was saved under, or null when downloads are refused here. */
export function savePicture(shot: Shot): string | null {
  try {
    const url = URL.createObjectURL(shot.blob), a = document.createElement("a"), name = fileName(shot.name, shot.type);
    a.href = url; a.download = name; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return name;
  } catch { return null; }
}
