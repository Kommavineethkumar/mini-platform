// One bot in full, for a screen that shows a bot other than (or as well as) the chat that is open.
import { useEffect, useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import type { Controller, UiState } from "../controller";

/**
 * The full bot with this id: the open chat when it is that bot (or `given`, when the caller already holds it),
 * otherwise read from the store, so the chat that is open stays open. `missing` once the store says there is no such
 * bot; until it has answered, neither `conv` nor `missing` is set. `reload` reads it again.
 */
export function useBot(c: Controller, s: UiState, id: string | undefined, given?: Conversation) {
  const [loaded, setLoaded] = useState<{ id: string; conv: Conversation | null } | undefined>(undefined);
  const [rev, setRev] = useState(0);
  const live = !id ? undefined : s.conv?.id === id && s.conv.bot ? s.conv : given?.id === id ? given : undefined;
  const updatedAt = s.convs.find((x) => x.id === id)?.updatedAt;
  useEffect(() => {
    if (!id || live) return;
    let on = true;
    const done = (conv: Conversation | null) => { if (on) setLoaded({ id, conv }); };
    void c.store.getConversation(id).then((v) => done(v?.bot ? v : null), () => done(null));
    return () => { on = false; };
  }, [id, !!live, rev, updatedAt]);
  // What was read for another bot says nothing about this one.
  const mine = loaded && loaded.id === id ? loaded.conv : undefined;
  return { conv: live ?? mine ?? undefined, missing: !!id && !live && mine === null, reload: () => setRev((n) => n + 1) };
}
