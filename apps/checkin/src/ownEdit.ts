// Changing one of your own check-ins after it is posted. Only in a workspace that is the person's own, where the list is kept
// by this app on this device and nobody else reads it; what is posted to a shared project stays as the others read it.
import { markdown, personal, type Context, type Health, type Update } from "./core";
import { writtenParts } from "./checkinBody";
import type { Words } from "./draftStep";
import { putAway } from "./pastOwn";
import { atHand, key, savedHistory, type Client } from "./service";

/** What a posted check-in says, as the three boxes had it, or null when it is not one this form wrote (then it is not offered). */
export function boxesOf(body: string): Words | null {
  const parts = writtenParts(body);
  if (!parts) return null;
  const text = (part: string[]) => { const t = part.join("\n").trim(); return t === "None" ? "" : t; };
  const words = { done: text(parts.done), next: text(parts.next), blockers: text(parts.blockers) };
  return markdown(words) === body ? words : null;
}

/** Save the change over the check-in as it was read. One changed or gone since is left alone. */
export async function changeOwn(client: Client, c: Context, was: Update, words: Words, health: Health): Promise<Update> {
  const k = key(c, "updates"), expectedWorkspace = c.workspace;
  if (!personal(c) || !client.history || !expectedWorkspace) throw new Error("Only your own check-ins on this device can be changed.");
  // Another window can post between the read and the write; only a confirmed conflict is tried again.
  for (let attempt = 0; attempt < 5; attempt++) {
    const read = await client.history("getMany", { keys: [k], expectedWorkspace }).catch(() => null);
    const list = read?.values && Object.hasOwn(read.values, k) ? savedHistory(read.values[k]) : null;
    if (!list) throw new Error("Could not read your check-ins. Nothing was changed.");
    const now = list.find(u => u.id === was.id);
    if (!now || now.body !== was.body || now.health !== was.health) throw new Error("This check-in was changed somewhere else. Copy your words, then open it again.");
    const next: Update = { ...now, body: markdown(words), health }, all = list.map(u => (u.id === was.id ? next : u)), stay = atHand(all);
    // With more words in this one the oldest may have to make room, as they do for a new check-in.
    if (stay.length < all.length) await putAway(client, c, all.slice(stay.length));
    const result = await client.history("compareExchange", {
      key: k, expectedWorkspace, expected: { present: true, value: list }, replacement: { present: true, value: stay },
    }).catch(() => null);
    if (result?.swapped === true) return next;
    if (result?.swapped !== false) throw new Error("Could not confirm the change. Check the list before trying again.");
  }
  throw new Error("Your check-ins kept changing. Try again.");
}
