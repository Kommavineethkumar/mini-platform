// Changes teammates should look at (Labs, `labsComments`), at the top of the Comments panel: those that wait for this person first.
import { useState } from "preact/hooks";
import { ago, Button, LinkButton } from "@mini/kit";
import { count, nameOf } from "../comments/model";
import { useLooksSnap } from "./ChangePane";
import type { Looks } from "./desk";
import { answerWords, type Change, mid, names, waits } from "./model";
import "./looks.css";

const FEW = 5;

export function ChangesList({ looks, onOpen }: { looks: Looks; onOpen(c: Change): void }) {
  const snap = useLooksSnap(looks), [all, setAll] = useState(false), [closed, setClosed] = useState(false);
  const open = snap.list.filter((c) => !c.closed), done = snap.list.filter((c) => c.closed), shown = all ? open : open.slice(0, FEW), { me } = snap;
  const row = (c: Change) => {
    const mine = !snap.onlyLooks && waits(c, me) && names(c, me);
    return (
      <li key={c.id}><button type="button" class="ed-cm-file ed-lk-item" title={c.path === c.name ? undefined : c.path} aria-current={snap.open?.id === c.id ? "true" : undefined} data-change={c.id} onClick={() => onOpen(c)}>
        <span class="ed-lk-what">
          <span class="ed-lk-top"><b class="ed-lk-name">{c.name}</b>{c.n > 1 && <span class="ed-lk-ver">Version {c.n}</span>}{mine && <span class="ed-cm-tag">For you</span>}</span>
          <span class="ed-lk-sub">{c.mine ? "You asked" : `From ${nameOf(c.by)}`}, {mid(ago(c.closed ?? c.shared))}{c.pending ? ". Not sent yet" : ""}</span>
          <span class="ed-lk-sub">{answerWords(c)}</span>
        </span>
      </button></li>
    );
  };
  return <>
    {snap.list.length > 0 && <section aria-label="Changes to look at">
      <div class="ed-cm-others"><h3>Changes to look at{open.length ? ` (${open.length})` : ""}</h3>{snap.forMe > 1 && <span class="ed-cm-tag">{snap.forMe} for you</span>}</div>
      {open.length > 0 && <ul class="ed-cm-files">{shown.map(row)}</ul>}
      {open.length > FEW && <LinkButton size="inline" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${open.length}`}</LinkButton>}
      {!open.length && <p class="ed-cm-note">Nothing to look at now.</p>}
      {done.length > 0 && <LinkButton size="inline" expanded={closed} onClick={() => setClosed(!closed)}>{closed ? "Hide closed" : `Closed (${done.length})`}</LinkButton>}
      {closed && <ul class="ed-cm-files" aria-label="Closed changes">{done.map(row)}</ul>}
    </section>}
    {snap.unsent > 0 && <section aria-label="Not sent">
      <p class="ed-cm-note">{count(snap.unsent, "thing")} about changes to look at could not be sent. {snap.unsent === 1 ? "It is" : "They are"} kept on this device until you choose.</p>
      <div class="ed-cm-acts"><Button size="sm" kind="ghost" onClick={() => void looks.letGo()}>Let {snap.unsent === 1 ? "it" : "them"} go</Button><Button size="sm" disabled={snap.busy || !snap.canWrite} onClick={() => void looks.sendAgain()}>Try again</Button></div>
    </section>}
    {!snap.open && <span class="sr-only" role="status">{snap.said}</span>}
  </>;
}
