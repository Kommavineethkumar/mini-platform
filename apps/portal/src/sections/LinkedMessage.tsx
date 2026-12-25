// A link to a message, in another message: who wrote it and what it says, for a reader who may read it there. The words are read as
// that reader, each time the link is shown, and again when the message is corrected or taken back. The link itself brings none, and
// whoever may not read the message sees "A message in Portal", as for one that is gone.
import { useEffect, useState } from "preact/hooks";
import type { Names } from "@mini/sdk/conversations";
import type { Address, Message } from "@mini/types";
import type { ItemLink } from "@mini/types/itemLink";
import { quoteOf, type Quote } from "../answering";
import { messageOfKey } from "../fromMessage";
import { mini, toPortalError } from "../host";
import { linkPlace } from "../itemDiscussions";
import * as api from "../portal";
import { useSession } from "../session";
import { bare } from "../util";

/** What the message a link names says to this reader, or undefined for any other link and for one that cannot be read. */
export function useLinkedMessage(link: ItemLink, names: Names, me: Address): Quote | undefined {
  const s = useSession(), account = s.account;
  const at = link.app === "dev.mini.portal" ? messageOfKey(link.key) : undefined, org = at && linkPlace(s, link)?.org;
  const { conversation, message } = at ?? {};
  const [got, setGot] = useState<Message | null>(null);
  useEffect(() => {
    setGot(null);
    if (!conversation || !message || !org) return;
    // An answer asked for earlier than the one shown is older news.
    let turn = 0;
    const read = () => {
      const mine = ++turn;
      void api.messageById(account, org, conversation, message).then(
        (m) => { if (mine === turn) setGot(m); },
        // Refused or gone: nothing of it stays. No answer at all: what is shown may still be right.
        (e) => { if (mine === turn && [403, 404, 405].includes(toPortalError(e).status ?? 0)) setGot(null); },
      );
    };
    read();
    const offs = [
      mini.on?.("portal.event", (e) => {
        if (e?.action === "message.changed" && e.account === account && bare(String(e.orgId ?? "")) === org && (e.detail as { message?: unknown } | undefined)?.message === message) read();
      }),
      mini.on?.("portal.resync", (e) => { if (!e?.account || e.account === account) read(); }),
    ];
    return () => { turn = -1; for (const off of offs) off?.(); };
  }, [account, org, conversation, message]);
  return got ? quoteOf(got, names, me) : undefined;
}
