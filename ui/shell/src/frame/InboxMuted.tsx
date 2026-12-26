// The Muted group at the end of the inbox, which says what is muted, holds what was kept back and takes a mute away. Muting from a
// row is InboxMore.tsx; the rules are in state/inboxMuteLogic.ts.
import { useRef } from "preact/hooks";
import { Button, Disclosure, ListRow } from "@mini/kit";
import { useRowMotion } from "../pages/common/hooks";
import { inboxHeld, inboxMutes, openInboxItem } from "../state/inbox";
import { flatten, group } from "../state/inboxLogic";
import { heldWords, listed, muteKey, type Mute } from "../state/inboxMuteLogic";
import { unmute } from "../state/inboxMutes";
import { noteWords } from "../state/itemDiscussions";
import { contexts } from "../state/store";
import { showFold, useFoldCame } from "./inboxFold";

const KIND: Record<Mute["kind"], string> = { task: "Task", conversation: "Conversation", project: "Project", workspace: "Workspace" };

/** `back` puts the keyboard in the rows when the last mute goes and this group with it. */
export function MutedGroup({ back }: { back: () => void }) {
  const list = inboxMutes.value, held = inboxHeld.value, rowsRef = useRef<HTMLUListElement>(null);
  useRowMotion(rowsRef, list.map(muteKey), { selector: ":scope > li" });
  const came = useFoldCame(!list.length);
  if (!list.length) return null;
  const rowsOf = (m: Mute) => flatten(group(contexts.value, held.get(muteKey(m)) ?? [], Date.now(), noteWords));
  const waiting = list.reduce((n, m) => n + (held.get(muteKey(m))?.length ?? 0), 0);
  const end = async (m: Mute) => { const last = list.length === 1; if (await unmute(muteKey(m)) && last) requestAnimationFrame(back); };
  return (
    <Disclosure id="inbox-muted" class={`inbox-aside${came}`} onToggle={showFold("inbox-muted")} title={waiting ? `Muted · ${heldWords(waiting)}` : "Muted"}>
      <p class="inbox-aside-note">On this computer. What is given to you still shows.</p>
      <ul ref={rowsRef} class="inbox-list" aria-label="Muted">
        {list.map((m) => (
          <li key={muteKey(m)} data-flip-key={muteKey(m)}>
            <ListRow title={listed(m.title)} sub={`${KIND[m.kind]} · ${heldWords(held.get(muteKey(m))?.length ?? 0)}`}
              actions={<Button size="sm" kind="ghost" label={`Unmute ${m.title}`} onClick={() => { void end(m); }}>Unmute</Button>} />
            {rowsOf(m).map((v) => <ListRow key={v.id} class="inbox-held" level={1} title={`${v.by} ${v.what} ${v.title}`} sub={v.said ?? v.where} onClick={() => openInboxItem(v.item.key)} />)}
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
