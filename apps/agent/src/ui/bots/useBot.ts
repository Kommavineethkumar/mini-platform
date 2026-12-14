// One bot in full, for a screen that shows a bot other than (or as well as) the chat that is open.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import type { Controller, UiState } from "../controller";

type LoadedBot = { opening: object; conv: Conversation | null | undefined };

const scopeOf = (c: Controller) => {
  const context = c.mini?.context;
  return JSON.stringify([context?.account, context?.org, context?.workspace, context?.project]);
};

/**
 * The full bot with this id: the open chat when it is that bot (or `given`, when the caller already holds it),
 * otherwise read from the store, so the chat that is open stays open. `missing` once the store says there is no such
 * bot; `unavailable` when the read failed. Only the current failed read is eligible for `retry`.
 */
export function useBot(c: Controller, s: UiState, id: string | undefined, given?: Conversation) {
  const scope = scopeOf(c);
  const opening = useMemo(() => ({}), [c, id, scope]);
  const [loaded, setLoaded] = useState<LoadedBot>();
  const [rev, setRev] = useState(0);
  const live = !id ? undefined : s.conv?.id === id && s.conv.bot ? s.conv : given?.id === id ? given : undefined;
  const updatedAt = s.convs.find((x) => x.id === id)?.updatedAt;
  useEffect(() => {
    if (!id || live) return;
    let on = true;
    const done = (conv: LoadedBot["conv"]) => {
      if (on && scopeOf(c) === scope) setLoaded({ opening, conv });
    };
    void c.store.getConversation(id).then((v) => done(v?.bot ? v : null), () => done(undefined));
    return () => { on = false; };
  }, [opening, !!live, rev, updatedAt]);
  const mine = loaded?.opening === opening ? loaded : undefined;
  const failure = !live && mine && mine.conv === undefined ? mine : undefined;
  const retryTarget = useRef<LoadedBot>();
  useLayoutEffect(() => {
    retryTarget.current = failure;
    return () => { retryTarget.current = undefined; };
  }, [failure]);
  const reload = () => setRev((n) => n + 1);
  const retry = () => {
    if (!failure || retryTarget.current !== failure || scopeOf(c) !== scope) return;
    retryTarget.current = undefined;
    setLoaded(undefined);
    reload();
  };
  return { conv: live ?? mine?.conv ?? undefined, missing: !live && mine?.conv === null, unavailable: !!failure, reload, retry };
}
