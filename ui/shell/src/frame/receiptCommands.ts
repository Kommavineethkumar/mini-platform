// The data receipt in the palette (labs.receipt, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab is on;
// run by name while it is off (a stale menu or shortcut), it does nothing.
import { labReceipt } from "../state/labs";
import { showReceipt } from "../state/receiptNote";

export const RECEIPT_SHOW = "receipt.show";

export const RECEIPT_COMMANDS: Record<string, () => void> = {
  [RECEIPT_SHOW]: () => { if (labReceipt.peek()) showReceipt(); },
};

export const RECEIPT_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: RECEIPT_SHOW, title: "See what Mini keeps on this device", sub: "Today's list, line by line, with a Forget for each", keywords: ["receipt", "data receipt", "show today's data receipt", "privacy", "what mini keeps", "forget", "my data", "history", "kept", "storage", "labs"], icon: "shield", available: () => labReceipt.value },
];
