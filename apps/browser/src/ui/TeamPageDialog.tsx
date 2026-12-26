// "Add to team reading list": what the team would get, as it would get it, before anything goes. The address is shown with its sign-in
// parts already out, and a line for each thing worth a look first. The same dialog changes a page the person added, and for one that a
// teammate added already it says who and why in place of adding it twice. Where the team shares tab groups, the page can go in one of
// those in place of the list.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, LinkButton, Select, TextArea } from "@mini/kit";
import { groupsFor } from "../core/teamGroups";
import { isNeeded, neededProblem, neededWords } from "../core/teamNeeded";
import { WHY_MAX, teamPageName, type Offer } from "../core/teamPages";
import { useOcclusion } from "../tabActions";
import { addToTeamGroup } from "../teamGroups";
import { addAndSend, addTeamPage, changeTeamPage, discussTeamPage, removeTeamPage, teamAsk, teamGroups, teamPlace } from "../teamPages";
import { useFocusBack } from "./focusFell";
import { addedWords } from "./teamWords";
import { PageAddress } from "./Scrolls";
import "./TeamPages.css";

export function TeamPageDialog() {
  const ask = teamAsk.value;
  return ask && <Ask key={ask.row?.id ?? ask.offer.url} {...ask} />;
}

/** A line for each thing about an address that is worth a look before it goes. */
export function OfferNotes({ offer }: { offer: Offer }) {
  const look = [
    offer.cut && "Sign-in details were taken out of this address, so check that it still opens the page.",
    offer.code && "This address holds a long code. If it opens the page for anyone who has it, the team can use it too.",
    offer.nearby && "Only people on the same network as you can open this page.",
  ].filter((x): x is string => !!x);
  return look.length ? <ul class="tp-look">{look.map((x) => <li key={x}><Icon name="warn" size={14} />{x}</li>)}</ul> : null;
}

function Ask({ offer, row, send }: NonNullable<typeof teamAsk.value>) {
  useOcclusion(true, "team-page");
  const { name: place } = teamPlace.value;
  // The groups as they stood when the dialog opened: a choice does not move under the person's hand. Adding looks again.
  const [groups] = useState(() => (send ? { open: [], has: [] } : groupsFor(teamGroups.peek(), offer.url)));
  // The tab group it goes in, "" for the reading list.
  const [into, setInto] = useState("");
  const group = groups.open.find((g) => g.id === into);
  const [title, setTitle] = useState(row?.title ?? offer.title);
  const [why, setWhy] = useState(row?.why ?? "");
  const [needed, setNeeded] = useState(row?.needed ?? "");
  const [badDay, setBadDay] = useState("");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  // The note is what the person has to say; the title is there already.
  useLayoutEffect(() => { body.current?.querySelector("textarea")?.focus(); }, []);
  const close = () => { if (!pressed.current) teamAsk.value = null; };
  const run = async (change: () => Promise<string | null>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await change();
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else teamAsk.value = null;
  };

  const firstGroup = groups.open[0];
  const toGroup = row && firstGroup && <LinkButton onClick={() => { setError(""); setInto(firstGroup.id); }}>Add to a shared tab group…</LinkButton>;

  if (row && !row.mine && !group) return (
    <Dialog title="Already on the team reading list" width={400} onClose={close}
      footer={<><Button onClick={close}>Close</Button><Button kind="primary" icon="chat" onClick={() => { close(); void discussTeamPage(row); }}>Discuss</Button></>}>
      <div class="tp-has">
        <b dir="auto">{teamPageName(row)}</b>
        {row.why && <p dir="auto">{row.why}</p>}
        {isNeeded(row, Date.now()) && <span class="tp-needed">{neededWords(row.needed, Date.now())}</span>}
        <span class="muted">{`Added by ${row.by.name || "a teammate"}, ${addedWords({ ...row, mine: false }, Date.now()).split(", ").at(-1)}`}</span>
        {toGroup && <div>{toGroup}</div>}
      </div>
    </Dialog>
  );

  const dayBox = () => body.current?.querySelector<HTMLInputElement>("[name=needed]");
  const save = () => {
    if (group) { void run(() => addToTeamGroup(group.id, offer, title)); return; }
    // A date box half typed says it is empty: the page would go up with no day, and nobody would know.
    const wrong = dayBox()?.validity?.badInput ? "Type the whole day, or clear it." : neededProblem(needed, row?.needed, Date.now());
    setBadDay(wrong);
    if (wrong) { dayBox()?.focus(); return; }
    void run(() => (row ? changeTeamPage(row.id, title, why, needed) : send ? addAndSend(offer, title, why, needed) : addTeamPage(offer, title, why, needed)));
  };
  const choices = groups.open.map((g) => ({ value: g.id, label: row ? g.name : `Tab group: ${g.name}` }));
  const hint = group ? `${group.mine ? "You" : group.by.name || "A teammate"} shared it, with ${group.pages.length === 1 ? "1 page" : `${group.pages.length} pages`} so far. Whoever has it open gets this page as a sleeping tab.` : undefined;
  return (
    <Dialog title={group ? "Add to a shared tab group" : row ? "Edit page" : send ? "Send to a teammate" : "Add to team reading list"}
      sub={send ? `It goes on the reading list, which everyone in ${place} sees. Then you pick who to tell.` : `Everyone in ${place} sees this.`} width={400} typed={[title, why, needed, into]} onClose={close}
      footer={<>
        {row && !group && <Button kind="danger" disabled={busy} onClick={() => void run(() => removeTeamPage(row.id))}>Remove</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy} onClick={save}>{group ? "Add" : row ? "Save" : send ? "Add and pick who" : "Add"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for Add; the button itself is in the footer */}
      <div ref={body} class="tp-ask" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); save(); } }}>
        <div>
          <Field label="Title" value={title} onInput={setTitle} onEnter={save} disabled={busy} placeholder={teamPageName({ title: "", url: offer.url })} />
          <PageAddress url={offer.url} />
        </div>
        {!row && groups.open.length > 0 && <Select label="Put it in" value={into} onChange={(v) => { setInto(v); setError(""); }} disabled={busy} options={[{ value: "", label: "Team reading list" }, ...choices]} hint={hint} />}
        {row && group && <Select label="Tab group" value={into} onChange={(v) => { setInto(v); setError(""); }} disabled={busy} options={choices} hint={hint} />}
        {!group && <><TextArea label="Why it’s worth reading" value={why} onInput={setWhy} rows={2} maxLength={WHY_MAX} disabled={busy} hint="Optional. Teammates see it when they open the page." />
        <Field label="Needed by (optional)" name="needed" type="date" value={needed} error={badDay} onInput={(day) => { setNeeded(day); setBadDay(""); }} onEnter={save} disabled={busy}
          hint={needed && !neededProblem(needed, row?.needed, Date.now()) ? <>{`${neededWords(needed, Date.now())}. It stands first on the list of whoever has not read it. `}<LinkButton size="inline" disabled={busy} onClick={() => { setNeeded(""); dayBox()?.focus(); }}>Clear the day</LinkButton></> : "The day teammates should have read it."} /></>}
        {row && !group && toGroup && <div>{toGroup}</div>}
        <OfferNotes offer={offer} />
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
