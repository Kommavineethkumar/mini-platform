// The small pieces an Inbox screen is drawn from, shared by the plain list and thread (Inbox.tsx) and the brief ones (@mini/briefs).
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Avatar, Icon } from "@mini/kit";
import { Words as BriefWords } from "@mini/briefs";
import type { Address, ConversationKind } from "@mini/types";
import type { Names } from "@mini/sdk/conversations";

export { MailHistoryTime, exactMailTime, when } from "@mini/briefs";

const KIND_ICON: Record<ConversationKind, string> = { channel: "users", dm: "user", mail: "mail" };

/** Says how many a search or a filter left, once the typing has paused; nothing is shown. It is there before it has words, so that the first are heard. */
export function SaysFound({ text }: { text: string }) {
  const [said, setSaid] = useState(text);
  useEffect(() => { const t = setTimeout(() => setSaid(text), 600); return () => clearTimeout(t); }, [text]);
  return <span class="sr-only" role="status">{said}</span>;
}

/** A direct message shows the person; a channel and mail show what they are. */
export function ConversationMark({ kind, title }: { kind: ConversationKind; title: string }) {
  return kind === "dm" && title.trim()
    ? <span class="tb-in-face" aria-hidden="true"><Avatar name={title} size={26} /></span>
    : <span class="tb-in-icon" aria-hidden="true"><Icon name={KIND_ICON[kind]} size={14} /></span>;
}

/** Words with the people named in them, in the plain Inbox's own look. */
export function Words(p: { text: string; names: Names; me: Address; onDm?: (a: Address) => void }): ComponentChildren {
  return <BriefWords mention="tb-in-mention" {...p} />;
}
