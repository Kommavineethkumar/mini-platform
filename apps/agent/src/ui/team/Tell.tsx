// "Tell someone…": who should hear of a shared chat or a question in Mini's inbox. Sharing and asking tell nobody by themselves, so
// the person picks. The notice holds none of the words. docs/design/agent-shared-chats.md
import { Banner, Button, Chip, ChipGroup, Dialog, Field, LinkButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { shareWords } from "../../core/team/jobs";
import type { Person, SharedChat } from "../../core/team/shared";
import type { Mate } from "../../core/team/wants";
import { MAX_PICKED } from "./told";
import type { TeamHost } from "./useTeamChats";

/** More names than this get a box to find one. */
const FEW = 12;

export interface TellPickProps {
  team: string;
  mates: () => Promise<readonly Mate[]>;
  chosen: readonly Person[];
  onChange: (people: readonly Person[]) => void;
  disabled?: boolean;
  /** Told already, or the one it is from. */
  without?: readonly string[];
}

/** The names, asked for when this shows, so it is the team as it is now. */
export function TellPick({ team, mates, chosen, onChange, disabled, without = [] }: TellPickProps) {
  const [all, setAll] = useState<readonly Mate[]>(), [failed, setFailed] = useState(""), [turn, setTurn] = useState(0), [find, setFind] = useState("");
  const get = useRef(mates);
  get.current = mates;
  useEffect(() => {
    let live = true;
    setFailed("");
    get.current().then((now) => { if (live) setAll(now); }, (e) => { if (live) setFailed(shareWords(e)); });
    return () => { live = false; };
  }, [turn]);
  if (failed) return <p class="tc-says" role="status">{failed} <LinkButton size="sm" onClick={() => setTurn((n) => n + 1)}>Try again</LinkButton></p>;
  if (!all) return <p class="tc-says" role="status">Getting the names…</p>;
  const can = all.filter((m) => !without.includes(m.person.id)), on = (id: string) => chosen.some((p) => p.id === id);
  if (!can.length) return <p class="tc-says" role="status">Nobody else in {team} can be told. People who can only look aren't listed.</p>;
  const q = find.trim().toLowerCase(), fits = can.filter((m) => !q || m.label.toLowerCase().includes(q));
  // Whoever is picked stays in sight.
  const shown = [...can.filter((m) => on(m.person.id) && (!fits.includes(m) || fits.indexOf(m) >= FEW)), ...fits.slice(0, FEW)], more = fits.length - fits.slice(0, FEW).length, full = chosen.length >= MAX_PICKED;
  return <div class="tc-tell">
    {can.length > FEW && <Field ariaLabel={`Find a name in ${team}`} placeholder="Find a name" icon="search" value={find} onInput={setFind} disabled={disabled} />}
    <ChipGroup label="Who is told">{shown.map(({ person, label }) => <Chip key={person.id} pressed={on(person.id)} disabled={disabled || (full && !on(person.id))} onClick={() => onChange(on(person.id) ? chosen.filter((p) => p.id !== person.id) : [...chosen, person])}>{label}</Chip>)}</ChipGroup>
    <p class="tc-says" role="status">{!fits.length ? `Nobody called “${find.trim()}” can be told.` : full ? `${MAX_PICKED} people at most.` : more > 0 ? `${more} more. Type a name to find it.` : ""}</p>
    <p class="tc-says">They get a line in Mini's inbox, also while their Agent is closed. Everyone in {team} can see whom you told.</p>
  </div>;
}

/** One line in a dialog that opens the names. */
export function TellSome({ says, ...pick }: TellPickProps & { /** What happens without it. */ says: string }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLElement>(null);
  if (!open) return <p class="tc-says">{says} <LinkButton size="sm" disabled={pick.disabled} onClick={() => { setOpen(true); requestAnimationFrame(() => box.current?.focus({ preventScroll: true })); }}>Tell someone…</LinkButton></p>;
  return <section ref={box} tabIndex={-1} class="tc-telling" aria-label="Tell someone"><h3>Tell someone</h3><TellPick {...pick} /></section>;
}

/** The same for a chat that is shared already, by whoever it is. */
export function TellDialog({ host, chat, onClose }: { host: TeamHost; chat: SharedChat; onClose: () => void }) {
  const [chosen, setChosen] = useState<readonly Person[]>([]), live = host.state === "live";
  const go = () => {
    if (!chosen.length || !live) return;
    void host.point(chat, chosen);
    onClose();
  };
  return <Dialog title="Tell someone about this chat" sub={chat.title} width={520} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!chosen.length || !live} onClick={go}>{chosen.length === 1 ? `Tell ${chosen[0]?.name}` : chosen.length ? `Tell ${chosen.length} people` : "Tell"}</Button></>}>
    <div class="tc-share">
      <TellPick team={host.team} mates={host.mates} chosen={chosen} onChange={setChosen} without={[chat.by.id]} />
      {!live && <Banner tone="warn" icon="cloudoff" role="status">You are offline. You can tell them when you are back online.</Banner>}
    </div>
  </Dialog>;
}
