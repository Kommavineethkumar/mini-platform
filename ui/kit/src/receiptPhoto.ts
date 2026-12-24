// "Add from a receipt" in Spending, Belongings and Bills: the person picks a photo, it is made small enough to read and to send,
// and it goes to the Agent as a draft question (`ask.agent`, CONTRACT § 3.8). Nothing is sent or saved here: the person sends the
// question, and checks one card before anything is kept (apps/agent/src/core/receipt.ts).

/** The longest side a model reads without loss, as a photo added in the Agent itself. */
const SIDE = 1568;
const STEPS = [[SIDE, 0.85], [SIDE, 0.65], [1100, 0.6]] as const;
/** Characters of the picture as it is sent: well under what an intent may carry. */
const MOST = 2_000_000;
export const RECEIPT_PROMPT = "Sort this receipt into the right apps.";
export const RECEIPT_UNREADABLE = "This picture can't be opened here. Try a JPEG or PNG, or a screenshot of it.";

export interface ReceiptAsk { intent: "ask.agent"; data: { prompt: string; chat: string; attachments: { kind: "image"; title: string; mediaType: string; data: string }[] } }

/** The question with the photo, or null when this window can't read the file (a HEIC photo outside a Mac). */
export async function receiptAsk(file: Blob): Promise<ReceiptAsk | null> {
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
      if (data.length <= MOST && !data.startsWith("data:")) return { intent: "ask.agent", data: { prompt: RECEIPT_PROMPT, chat: "new", attachments: [{ kind: "image", title: "Receipt", mediaType: "image/jpeg", data }] } };
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Opens the system's file picker for one photo. Call it from a press. `send` is the app's `mini.intents.send`. */
export function pickReceipt(send: (ask: ReceiptAsk) => unknown, fail: (message: string) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*,.heic,.heif";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    void receiptAsk(file).then((ask) => (ask ? send(ask) : fail(RECEIPT_UNREADABLE))).catch(() => fail("The Agent could not be opened. Try again."));
  };
  input.click();
}
