// The press that hands something of a project to another app ("Add to Schedule", "Write it up…"): one send at a time, and what
// came of it in a toast. What is handed over is made by the pure modules (projectDates.ts, projectDigest.ts).
import { useLayoutEffect, useRef } from "preact/hooks";
import type { IntentDataMap } from "@mini/types";
import * as api from "../portal";
import { mini } from "../host";
import { toast } from "../kitx";
import { useSession } from "../session";
import { SECRET_WORDS, heldBack, usedWords } from "../useShared";

type Request<K extends keyof IntentDataMap> = { intent: K; data: IntentDataMap[K] };
/** What each use sends. */
interface Uses { event: Request<"create.event">; note: Request<"create.note">; agent: Request<"ask.agent"> }

/** This view's own instance, or undefined before Mini has said. */
function instance(): string | undefined {
  try { return mini.view?.instance; } catch { return undefined; }
}

/** `make` runs once the press may go on, so what it still has to read is read only then. Null from it: the words seem to hold a password or a key. */
export function useSendOut(): <U extends keyof Uses>(use: U, make: () => Uses[U] | null | Promise<Uses[U] | null>) => Promise<void> {
  const s = useSession();
  const sending = useRef(false), live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  return async (use, make) => {
    const current = () => live.current && api.getAccount() === s.account;
    if (sending.current || !current()) return;
    const held = heldBack(instance());
    if (held) { toast(held, "error"); return; }
    sending.current = true;
    try {
      const request = await make();
      if (!current()) return;
      if (!request) { toast(SECRET_WORDS, "error"); return; }
      const sent = await mini.intents.send(request).catch(() => undefined);
      // Someone who closed the choice of apps knows, and with no app to take it Mini has said so itself, with where to get one.
      if (!current() || sent?.status === "cancelled" || sent?.status === "none") return;
      const said = usedWords(use, sent);
      toast(said.text, said.bad ? "error" : "ok");
    } finally { sending.current = false; }
  };
}
