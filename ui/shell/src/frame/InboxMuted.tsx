// The Muted group at the end of the inbox, which says what is muted, holds what was kept back and takes a mute away. Muting from a
// row is InboxMore.tsx; the rules are in state/inboxMuteLogic.ts.
import { useRef } from "preact/hooks";
import { Button, Disclosure, ListRow } from "@mini/kit";
import { useRowMotion } from "../pages/common/hooks";
import { heldAppWords, inboxAppsOff, inboxHeld, inboxHeldApps, inboxMutes, inboxOpen, openInboxItem } from "../state/inbox";
import { chooseApp } from "../state/inboxApps";
import { choiceKey } from "../state/inboxAppsLogic";
import { flatten, group, type InboxItem } from "../state/inboxLogic";
import { heldWords, listed, muteKey, type Mute } from "../state/inboxMuteLogic";
import { unmute } from "../state/inboxMutes";
import { noteWords } from "../state/itemDiscussions";
import { contexts } from "../state/store";
import { showFold, useFoldCame } from "./inboxFold";

const KIND: Record<Mute["kind"], string> = { task: "Task", conversation: "Conversation", project: "Project", workspace: "Workspace" };

/** `back` puts the keyboard in the rows when the last mute goes and this group with it. */
export function MutedGroup({ back }: { back: () => void }) {
  const list = inboxMutes.value, held = inboxHeld.value, off = inboxAppsOff.value, kept = inboxHeldApps.value, rowsRef = useRef<HTMLUListElement>(null);
  useRowMotion(rowsRef, [...off.map(choiceKey), ...list.map(muteKey)], { selector: ":scope > li" });
  const came = useFoldCame(!list.length && !off.length);
  if (!list.length && !off.length) return null;
  const rowsOf = (items: readonly InboxItem[] = []) => flatten(group(contexts.value, [...items], Date.now(), noteWords))
    .map((v) => <ListRow key={v.id} class="inbox-held" level={1} title={`${v.by} ${v.what} ${v.title}`} sub={v.said ?? v.where} onClick={() => openInboxItem(v.item.key)} />);
  const waiting = [...held.values(), ...kept.values()].reduce((n, items) => n + items.length, 0);
  const end = async (m: Mute) => { const last = list.length === 1 && !off.length; if (await unmute(muteKey(m)) && last) requestAnimationFrame(back); };
  return (
    <Disclosure id="inbox-muted" class={`inbox-aside${came}`} onToggle={showFold("inbox-muted")} title={waiting ? `Muted · ${heldWords(waiting)}` : "Muted"}>
      <p class="inbox-aside-note">On this computer.{list.length > 0 && ` What is given to you still shows${off.length ? ", except from an app that sends you nothing" : ""}.`}</p>
      <ul ref={rowsRef} class="inbox-list" aria-label="Muted">
        {off.map((c) => { const k = choiceKey(c), name = noteWords.app?.(c.app) ?? c.name; return (
          <li key={k} data-flip-key={k}>
            <ListRow title={name} sub={`App · ${heldAppWords(k)}`}
              actions={<Button size="sm" kind="ghost" label={`Change what ${name} sends you`} onClick={() => { inboxOpen.value = false; chooseApp({ account: c.account, org: c.org, app: c.app, name }); }}>Change</Button>} />
            {rowsOf(kept.get(k))}
          </li>
        ); })}
        {list.map((m) => (
          <li key={muteKey(m)} data-flip-key={muteKey(m)}>
            <ListRow title={listed(m.title)} sub={`${KIND[m.kind]} · ${heldWords(held.get(muteKey(m))?.length ?? 0)}`}
              actions={<Button size="sm" kind="ghost" label={`Unmute ${m.title}`} onClick={() => { void end(m); }}>Unmute</Button>} />
            {rowsOf(held.get(muteKey(m)))}
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
