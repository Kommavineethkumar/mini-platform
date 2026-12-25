// Makes the picture the person chose small enough to stand on an invoice. All of it happens in this window; the file itself is
// not kept, nor what a camera writes into it.
const WIDE = 640, HIGH = 280, HEAVY = 180_000;
export const LOGO_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml";

/** A PNG keeps see-through parts; one that is too heavy becomes a JPEG on white. Null when this window cannot read the file. */
export async function readLogo(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    const read = await new Promise<boolean>((ok) => { img.onload = () => ok(true); img.onerror = () => ok(false); img.src = url; });
    // A drawing without a size of its own gets one.
    const w = img.naturalWidth || WIDE, h = img.naturalHeight || HIGH;
    if (!read) return null;
    for (const [type, scale] of [["image/png", 1], ["image/png", 0.6], ["image/jpeg", 1], ["image/jpeg", 0.5]] as const) {
      const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d"), k = Math.min(1, WIDE / w, HIGH / h) * scale;
      if (!ctx) return null;
      canvas.width = Math.max(1, Math.round(w * k));
      canvas.height = Math.max(1, Math.round(h * k));
      if (type === "image/jpeg") { ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL(type, 0.85);
      if (out.length <= HEAVY) return out;
    }
    return null;
  } finally { URL.revokeObjectURL(url); }
}
