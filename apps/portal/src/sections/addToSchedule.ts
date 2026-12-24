// The press behind "Add to Schedule" on a project's dates (projectDates.ts): one send at a time, and what came of it in a toast.
import { useLayoutEffect, useRef } from "preact/hooks";
import * as api from "../portal";
import { mini } from "../host";
import { toast } from "../kitx";
import type { EventRequest } from "../projectDates";
import { useSession } from "../session";
import { SECRET_WORDS, heldBack, usedWords } from "../useShared";

/** This view's own instance, or undefined before Mini has said. */
function instance(): string | undefined {
  try { return mini.view?.instance; } catch { return undefined; }
}

export function useAddToSchedule(): (request: EventRequest | null) => Promise<void> {
  const s = useSession();
  const sending = useRef(false), live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  return async (request) => {
    const current = () => live.current && api.getAccount() === s.account;
    if (sending.current || !current()) return;
    if (!request) { toast(SECRET_WORDS, "error"); return; }
    const held = heldBack(instance());
    if (held) { toast(held, "error"); return; }
    sending.current = true;
    try {
      const sent = await mini.intents.send(request).catch(() => undefined);
      // Someone who closed the choice of apps knows, and with no app to take it Mini has said so itself, with where to get one.
      if (!current() || sent?.status === "cancelled" || sent?.status === "none") return;
      const said = usedWords("event", sent);
      toast(said.text, said.bad ? "error" : "ok");
    } finally { sending.current = false; }
  };
}
