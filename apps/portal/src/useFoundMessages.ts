// Looks in what people wrote for the words in the search field, once the typing rests.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ConversationKind } from "@mini/types";
import { askedFor, type Found } from "./foundMessages";
import { mini } from "./host";
import * as api from "./portal";
import { bare } from "./util";

/** How long the typing rests before the portal is asked. */
const REST = 250;
/** A first look, and the most one search gives. */
const FIRST = 20, MOST = 50;

export interface Finding {
  /** The words looked for; empty when nothing is. */
  asked: string;
  /** What was found for `asked`: null until the portal has answered, and on a portal that cannot search messages. */
  found: Found | null;
  busy: boolean;
  /** The portal could not be asked. */
  failed: boolean;
  again: () => void;
  /** Looks for more of them. Absent when all are here, or as many as one search gives. */
  more?: () => void;
}

export function useFoundMessages({ account, org, q, kind, on }: { account: string; org: string; q: string; kind?: ConversationKind | undefined; /** Whether messages are looked for at all. */ on: boolean }): Finding {
  const asked = on ? askedFor(q) : "", key = JSON.stringify([account, org, kind ?? "", asked]);
  const [got, setGot] = useState<{ key: string; found: Found | null; failed: boolean } | null>(null);
  const [wide, setWide] = useState(""), limit = wide === key ? MOST : FIRST;
  const [turn, setTurn] = useState(0);
  const last = useRef(key);
  useEffect(() => {
    if (!asked) { last.current = key; return; }
    let live = true;
    const typed = last.current !== key;
    last.current = key;
    const timer = setTimeout(() => {
      void api.searchMessages(account, org, asked, { kind, limit }).then((found) => ({ key, found, failed: false }), () => ({ key, found: null, failed: true }))
        // A later look at the same words that fails leaves what is there.
        .then((r) => { if (live) setGot((was) => (r.failed && was?.key === key && was.found ? was : r)); });
    }, typed ? REST : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [key, limit, turn]);

  // A message found here that is corrected or taken back is looked for again.
  const held = useRef(got);
  held.current = asked ? got : null;
  useEffect(() => mini.on?.("portal.event", (e) => {
    if (e?.action === "message.changed" && e.account === account && bare(String(e.orgId ?? "")) === org && held.current?.found?.matches.some((m) => m.conversation === e.targetId)) setTurn((n) => n + 1);
  }), [account, org]);

  const now = asked && got?.key === key ? got : null;
  return {
    asked, found: now?.found ?? null, busy: !!asked && !now, failed: now?.failed ?? false,
    again: () => { setGot(null); setTurn((n) => n + 1); },
    ...(now?.found?.more && limit < MOST ? { more: () => setWide(key) } : {}),
  };
}
