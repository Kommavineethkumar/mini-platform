// "Add from a receipt" in Spending, Belongings and Bills: the person picks a photo or a PDF, and it goes to the Agent as a draft
// question (`ask.agent`, CONTRACT § 3.8). A photo is made small enough to read and to send; a PDF goes as it is, and the Agent reads
// its words. Nothing is sent or saved here: the person sends the question, and checks one card before anything is kept
// (apps/agent/src/core/receipt.ts).

/** The longest side a model reads without loss, as a photo added in the Agent itself. */
const SIDE = 1568;
const STEPS = [[SIDE, 0.85], [SIDE, 0.65], [1100, 0.6]] as const;
/** Characters of the picture as it is sent: well under what an intent may carry. */
const MOST = 2_000_000;
export const RECEIPT_PROMPT = "Sort this receipt into the right apps.";
export const RECEIPT_UNREADABLE = "This picture can't be opened here. Try a JPEG or PNG, or a screenshot of it.";
export const RECEIPT_TOO_BIG = "This PDF is too large to hand over. Open the Agent and drop the PDF into its message box instead.";

export interface ReceiptAsk { intent: "ask.agent"; data: { prompt: string; chat: string; attachments: { kind: "image" | "file"; title: string; mediaType: string; data: string }[] } }

const ask = (kind: "image" | "file", title: string, mediaType: string, data: string): ReceiptAsk => ({ intent: "ask.agent", data: { prompt: RECEIPT_PROMPT, chat: "new", attachments: [{ kind, title, mediaType, data }] } });
const isPdf = (f: { name?: string; type: string }) => f.type === "application/pdf" || /\.pdf$/i.test(f.name ?? "");
class TooBig extends Error {}
async function pdfAsk(file: Blob & { name?: string }): Promise<ReceiptAsk> {
  if (file.size > MOST * 0.75) throw new TooBig();
  const url = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(file); });
  return ask("file", file.name || "Receipt.pdf", "application/pdf", url.slice(url.indexOf(",") + 1));
}

/** The question with the photo or the PDF, or null when this window can't read the file (a HEIC photo outside a Mac). */
export async function receiptAsk(file: Blob & { name?: string }): Promise<ReceiptAsk | null> {
  if (isPdf(file)) return pdfAsk(file);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    if (!(await new Promise<boolean>((ok) => { img.onload = () => ok(true); img.onerror = () => ok(false); img.src = url; })) || !img.naturalWidth || !img.naturalHeight) return null;
    for (const [side, quality] of STEPS) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)), canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      if (!ctx) return null;
      ctx.fillStyle = "white"; // JPEG has no transparency
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", quality).replace(/^data:image\/jpeg;base64,/, "");
      if (data.length <= MOST && !data.startsWith("data:")) return ask("image", "Receipt", "image/jpeg", data);
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Opens the system's file picker for one photo or PDF. Call it from a press. `send` is the app's `mini.intents.send`. */
export function pickReceipt(send: (ask: ReceiptAsk) => unknown, fail: (message: string) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*,.heic,.heif,.pdf,application/pdf";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    void receiptAsk(file).then((q) => (q ? send(q) : fail(RECEIPT_UNREADABLE))).catch((e) => fail(e instanceof TooBig ? RECEIPT_TOO_BIG : "The Agent could not be opened. Try again."));
  };
  input.click();
}
