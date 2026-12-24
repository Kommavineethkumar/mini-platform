// "Share group with the team": the pages of a tab group as the team would get them, each to leave out, before anything goes. For a
// group that is shared already it lists only what the team does not have yet.
import { useState, useRef } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field } from "@mini/kit";
import { GROUP_NAME_MAX, unshared } from "../core/teamGroups";
import { teamPageName, type Offer } from "../core/teamPages";
import { tabs } from "../state";
import { useOcclusion } from "../tabActions";
import { shareTeamGroup, teamGroupAsk } from "../teamGroups";
import { teamGroups, teamPlace } from "../teamPages";
import { useFocusBack } from "./focusFell";
import "./TeamPages.css";

export function TeamGroupDialog() {
  const ask = teamGroupAsk.value;
  return ask && <Ask key={ask.groupId} groupId={ask.groupId} />;
}

/** What to look at before a page goes, in a few words. */
const look = (o: Offer) => [
  o.cut && "Sign-in details taken out",
  o.code && "Holds a long code: may open for anyone who has the address",
  o.nearby && "Opens only on your network",
].filter(Boolean).join(". ");

/** Pages as the team would get them, each to leave out. Also for the pages of a walkthrough (WalkKept.tsx). */
export function OfferTicks({ offers, picked, busy, onTick }: { offers: readonly Offer[]; picked: ReadonlySet<string>; busy: boolean; onTick: (url: string, on: boolean) => void }) {
  return (
    <fieldset class="tg-pick" aria-label="Pages to share">
      {offers.map((o) => {
        const warn = look(o);
        return <Checkbox key={o.url} checked={picked.has(o.url)} disabled={busy} onChange={(on) => onTick(o.url, on)} label={<span class="tg-ti" dir="auto">{teamPageName(o)}</span>}
          sub={<><span class="tg-url" title={o.url}>{o.url}</span>{warn && <span class="tg-warn">{warn}</span>}</>} />;
      })}
    </fieldset>
  );
}
/** A page whose address may let anybody in, or that likely opens for nobody else, waits for the person to tick it. */
export const pickedAtFirst = (offers: readonly Offer[]): ReadonlySet<string> => new Set(offers.filter((o) => !o.code && !o.nearby).map((o) => o.url));

function Ask({ groupId }: { groupId: string }) {
  useOcclusion(true, "team-group");
  const { name: place } = teamPlace.value;
  // As it was when the dialog opened: a page that loads or a tab that closes meanwhile does not change what was read here.
  const [was] = useState(() => {
    const row = teamGroups.peek().find((r) => r.id === groupId);
    return { ...unshared(groupId, tabs.peek().tabs, row), shared: !!row, name: row?.name ?? tabs.peek().groups.find((g) => g.id === groupId)?.name ?? "" };
  });
  const [name, setName] = useState(was.name.slice(0, GROUP_NAME_MAX));
  const [picked, setPicked] = useState(() => pickedAtFirst(was.offers));
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const close = () => { if (!pressed.current) teamGroupAsk.value = null; };
  const chosen = was.offers.filter((o) => picked.has(o.url)), n = chosen.length;
  const share = async () => {
    if (pressed.current || !n) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await shareTeamGroup(groupId, name, chosen);
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else teamGroupAsk.value = null;
  };
  const tick = (url: string, on: boolean) => setPicked((old) => { const next = new Set(old); if (on) next.add(url); else next.delete(url); return next; });
  return (
    <Dialog title={was.shared ? `Share more of “${was.name}”` : "Share group with the team"} sub={`Everyone in ${place} sees these pages.`} width={440} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || !n} onClick={() => void share()}>{n ? `Share ${n} ${n === 1 ? "page" : "pages"}` : "Share"}</Button></>}>
      <div class="tp-ask">
        {!was.shared && <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, GROUP_NAME_MAX))} onEnter={() => void share()} disabled={busy} placeholder="Tab group" />}
        <OfferTicks offers={was.offers} picked={picked} busy={busy} onTick={tick} />
        {was.left > 0 && <p class="muted tg-note">{was.left === 1 ? "One tab is left out: its page can’t be opened from another computer." : `${was.left} tabs are left out: their pages can’t be opened from another computer.`}</p>}
        <p class="muted tg-note">Pages you open in this group later stay yours until you share them.</p>
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
