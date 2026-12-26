// The Snoozed group of the inbox (frame/Inbox.tsx): what is away and until when, and a way to have it back now.
import { useRef } from "preact/hooks";
import { Button, Disclosure, ListRow } from "@mini/kit";
import { useRowMotion } from "../pages/common/hooks";
import { inboxSnoozed, openInboxItem } from "../state/inbox";
import { view } from "../state/inboxLogic";
import { snoozeKey } from "../state/inboxSnoozeLogic";
import { snoozeNow, unsnooze } from "../state/inboxSnoozes";
import { noteWords } from "../state/itemDiscussions";
import { contexts } from "../state/store";
import { snoozeLabel } from "../state/sidebarModel";
import { showFold, useFoldCame } from "./inboxFold";

/** `back` puts the keyboard in the rows when the last one goes and this group with it. */
export function SnoozedGroup({ back }: { back: () => void }) {
  const list = inboxSnoozed.value, rowsRef = useRef<HTMLUListElement>(null);
  useRowMotion(rowsRef, list.map(({ snooze: s }) => snoozeKey(s)), { selector: ":scope > li" });
  const came = useFoldCame(!list.length);
  if (!list.length) return null;
  const end = async (key: string) => { const last = list.length === 1; if (await unsnooze(key) && last) requestAnimationFrame(back); };
  return (
    <Disclosure id="inbox-snoozed" class={`inbox-aside${came}`} title={`Snoozed · ${list.length}`} onToggle={showFold("inbox-snoozed")}>
      <p class="inbox-aside-note">Back at its time, or when something new arrives.</p>
      <ul ref={rowsRef} class="inbox-list" aria-label="Snoozed">
        {list.map(({ snooze: s, rows }) => {
          const v = view(contexts.value, [...rows].sort((a, b) => b.note.createdAt - a.note.createdAt), snoozeNow.value, noteWords), key = snoozeKey(s);
          return (
            <li key={key} data-flip-key={key}>
              <ListRow title={v.title} sub={`${snoozeLabel(s.until, snoozeNow.value)} · ${v.by} ${v.what}`} onClick={() => openInboxItem(v.item.key)}
                actions={<Button size="sm" kind="ghost" label={`Bring back ${v.title}`} onClick={() => { void end(key); }}>Bring back</Button>} />
            </li>
          );
        })}
      </ul>
    </Disclosure>
  );
}
