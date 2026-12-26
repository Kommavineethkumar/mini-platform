// "Share group with the team": the pages of a tab group as the team would get them, each to leave out, before anything goes. For a
// group that is shared already it lists only what the team does not have yet.
import { useState, useRef } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field } from "@mini/kit";
import { GROUP_NAME_MAX, unshared } from "../core/teamGroups";
import { teamPageName, type Offer } from "../core/teamPages";
import type { ShownOffer } from "../core/walkthroughShown";
import { tabs } from "../state";
import { useOcclusion } from "../tabActions";
import { shareTeamGroup, teamGroupAsk } from "../teamGroups";
import { teamGroups, teamPlace } from "../teamPages";
import { useFocusBack } from "./focusFell";
import "./TeamPages.css";

export function TeamGroupDialog() {
  const ask = teamGroupAsk.value;
  return ask && <Ask key={ask.groupId} {...ask} />;
}

/** What to look at before a page goes, in a few words. */
const look = (o: Offer) => [
  o.cut && "Sign-in details taken out",
  o.code && "Holds a long code: may open for anyone who has the address",
  o.nearby && "Opens only on your network",
].filter(Boolean).join(". ");

const leftWords = (n: number, one: "tab" | "page") => {
  const what = n === 1 ? `One ${one} is left out` : `${n} ${one}s are left out`;
  if (one === "page") return `${what}: ${n === 1 ? "it" : "they"} can’t be opened from another computer.`;
  return `${what}: ${n === 1 ? "its page" : "their pages"} can’t be opened from another computer.`;
};

function Ask({ groupId, shown }: NonNullable<typeof teamGroupAsk.value>) {
  useOcclusion(true, "team-group");
  const { name: place } = teamPlace.value;
  // As it was when the dialog opened: a page that loads or a tab that closes meanwhile does not change what was read here.
  const [was] = useState((): { offers: readonly ShownOffer[]; left: number; shared: boolean; name: string } => {
    if (shown) return { ...shown, shared: false };
    const row = teamGroups.peek().find((r) => r.id === groupId);
    return { ...unshared(groupId, tabs.peek().tabs, row), shared: !!row, name: row?.name ?? tabs.peek().groups.find((g) => g.id === groupId)?.name ?? "" };
  });
  const [name, setName] = useState(was.name.slice(0, GROUP_NAME_MAX));
  // A page whose address may let anybody in, or that likely opens for nobody else, waits for the person to tick it.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(was.offers.filter((o) => !o.code && !o.nearby).map((o) => o.url)));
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
    const sorry = await shareTeamGroup(groupId, name, chosen, !!shown);
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else { shown?.done(); teamGroupAsk.value = null; }
  };
  const tick = (url: string, on: boolean) => setPicked((old) => { const next = new Set(old); if (on) next.add(url); else next.delete(url); return next; });
  return (
    <Dialog title={shown ? "Keep the walkthrough for the team" : was.shared ? `Share more of “${was.name}”` : "Share group with the team"}
      sub={shown ? `Everyone in ${place} can go through the pages you showed, including anyone who missed it.` : `Everyone in ${place} sees these pages.`} width={440} typed={[name, [...picked].sort()]} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || !n} onClick={() => void share()}>{n ? `Share ${n} ${n === 1 ? "page" : "pages"}` : "Share"}</Button></>}>
      <div class="tp-ask">
        {!was.shared && <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, GROUP_NAME_MAX))} onEnter={() => void share()} disabled={busy} placeholder="Tab group" />}
        <fieldset class="tg-pick" aria-label="Pages to share">
          {was.offers.map((o) => {
            const warn = look(o);
            return <Checkbox key={o.url} checked={picked.has(o.url)} disabled={busy} onChange={(on) => tick(o.url, on)} label={<span class="tg-ti" dir="auto">{teamPageName(o)}</span>}
              sub={<><span class="tg-url" title={o.url}>{o.url}</span>{o.quote && <span class="tg-quote" title={o.quote} dir="auto">{`“${o.quote}”`}</span>}{warn && <span class="tg-warn">{warn}</span>}</>} />;
          })}
        </fieldset>
        {was.left > 0 && <p class="muted tg-note">{leftWords(was.left, shown ? "page" : "tab")}</p>}
        <p class="muted tg-note">{shown ? `They go with the team’s tab groups, in Read later.${shown.offers.some((o) => o.quote) ? " A page opens at the words you showed on it." : ""}` : "Pages you open in this group later stay yours until you share them."}</p>
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
