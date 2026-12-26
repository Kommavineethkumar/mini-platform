// Thanks: what people here thanked each other for, the newest first, for the whole organisation or one workspace.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Select, Skeleton } from "@mini/kit";
import { EmptyState, Page, PageHead } from "../kitx";
import { useSession } from "../session";
import { byMonth } from "../thanks";
import { useThanks } from "../useThanks";
import { bare, workspaceDisplayNames } from "../util";
import { GiveThanks } from "./GiveThanks";
import { ThanksCard } from "./ThanksCard";
import "./thanks.css";

export function Thanks() {
  const s = useSession(), org = bare(s.org.id);
  const [where, setWhere] = useState(""), [giving, setGiving] = useState(false);
  const list = useThanks(s.account, org, where ? { workspace: where } : {}), { page } = list;
  const names = workspaceDisplayNames(s.org.workspaces ?? []);
  const places = (s.org.workspaces ?? []).map((w) => ({ value: bare(w.id), label: names.get(w.id) ?? w.name }));
  const asked = s.nav.params.thanks, box = useRef<HTMLDivElement>(null), went = useRef("");
  const has = !!asked && !!page?.rows.some((t) => t.id === asked);
  // One that was asked for is shown whatever was picked before, and has the keyboard.
  useEffect(() => { if (asked) setWhere(""); }, [asked, s.nav.params.at]);
  useEffect(() => {
    const key = `${asked}/${s.nav.params.at}`;
    if (!has || went.current === key) return;
    went.current = key;
    const el = box.current?.querySelector<HTMLElement>(`[data-thanks="${asked}"]`);
    el?.scrollIntoView?.({ block: "center" });
    el?.focus({ preventScroll: true });
  }, [has, asked, s.nav.params.at]);
  const say = page?.canGive ? <Button kind="primary" onClick={() => setGiving(true)}>Say thanks</Button> : undefined;
  const groups = byMonth(page?.rows ?? [], Date.now());
  return (
    <Page>
      <PageHead title="Thanks" sub={s.org.name} right={page?.rows.length ? say : undefined} />
      {places.length > 1 && page !== null && (page?.rows.length || where) ? <div class="portal-toolbar"><Select ariaLabel="Show" width={220} value={where} options={[{ value: "", label: "All you can see" }, ...places]} onChange={setWhere} /></div> : null}
      {list.error && <div class="thx-error"><ErrorNote error={list.error} /><Button size="sm" disabled={list.busy} onClick={() => void list.reload()}>Try again</Button></div>}
      {page === undefined && !list.error && <div class="thx-wall" role="status" aria-label="Loading thanks">{[0, 1, 2].map((i) => <Skeleton key={i} height={150} />)}</div>}
      {page === null && <EmptyState icon="star" title="Thanks aren't available" sub="This portal doesn't have them yet. An admin can update it." />}
      {page && !page.rows.length && !list.error && (where
        ? <EmptyState icon="star" title="Nothing here yet" sub="Nobody has said thanks in this workspace." action={<Button onClick={() => setWhere("")}>Show all</Button>} />
        : <EmptyState icon="star" title="Nobody has said thanks yet" sub={page.canGive ? "Did somebody make your week easier? A few words are enough." : "When somebody thanks you, it is here."} action={say} />)}
      <div ref={box} class="thx-months">
        {groups.map((g) => <section key={g.title} aria-label={g.title}>
          <h2 class="thx-month">{g.title}</h2>
          <div class="thx-wall">{g.rows.map((t) => <ThanksCard key={t.id} t={t} marked={t.id === asked} onChange={(now) => list.set(t.id, now)} />)}</div>
        </section>)}
      </div>
      {page?.more && <div class="thx-rest"><Button disabled={list.busy} onClick={() => void list.more()}>{list.busy ? "Loading…" : "Show earlier thanks"}</Button></div>}
      {giving && <GiveThanks start={where ? { workspace: where } : {}} onClose={() => setGiving(false)} onGiven={() => void list.reload()} />}
    </Page>
  );
}
