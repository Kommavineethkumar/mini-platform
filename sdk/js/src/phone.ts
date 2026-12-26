// A pad on the paired phone: a few buttons, and words only the person sees, for what this view is doing now (CONTRACT § 5, "A pad
// on the phone").
//
//   mini.phone.onPress((id) => { if (id === "next") go(1); if (id === "back") go(-1); });
//   mini.phone.show({ title: deck.name, step: { at: 3, of: 12 }, back: true, next: true, notes });   // while presenting
//   mini.phone.show(null);                                                                           // when it ends
//
// The pad shows on the person's own phone, in Remote, while one is paired; nothing of it is drawn on the computer. A press is the
// person's own, and only one the pad offers right now arrives.
import { parsePadPress, parsePhonePad, type PhonePad } from "@mini/types/phonePad";

export { PAD_BUTTONS_MAX, PAD_NOTES_MAX, type PhonePad, type PhonePadButton } from "@mini/types/phonePad";

export interface MiniPhone {
  /** Put this pad on the phone, or take it away (`null`). Safe to call on every render: it is sent only when it changed. */
  show(pad: PhonePad | null): void;
  /** `fn(id)` for each press: `back`, `next` or the id of one of the pad's buttons. Returns the stop function. */
  onPress(fn: (id: string) => unknown): () => void;
}

export interface PhoneHost {
  /** Posts to the shell; false while there is no shell to hear it yet. */
  post(type: string, payload: Record<string, unknown>): boolean;
}

export interface PhoneRuntime {
  api: MiniPhone;
  /** `phone.press` from the shell. */
  heard(raw: unknown): void;
  /** The shell answered `hello`: it knows nothing of this document yet. */
  connected(): void;
}

export function makePhone(host: PhoneHost): PhoneRuntime {
  let pad: PhonePad | null = null;
  let sent = "null";
  const subs = new Set<(id: string) => unknown>();
  const say = () => {
    const next = JSON.stringify(pad);
    if (next !== sent && host.post("phone.show", { pad })) sent = next;
  };
  return {
    api: {
      show(next) {
        const clean = next === null ? null : parsePhonePad(next);
        if (next !== null && !clean) console.warn("[mini] phone.show: left out (needs a title)");
        pad = clean;
        say();
      },
      onPress(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    },
    heard(raw) {
      const id = parsePadPress((raw as { press?: unknown } | null)?.press);
      if (!id || !pad) return;
      for (const fn of [...subs]) void (async () => fn(id))().catch((e) => console.error("[mini] phone.onPress listener failed", e));
    },
    connected() { sent = "null"; say(); },
  };
}
