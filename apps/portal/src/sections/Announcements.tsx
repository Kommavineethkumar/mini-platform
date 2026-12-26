// Library › Announcements: everything admins told the organisation and this person's workspaces, by month, to find again later.
// Those who may post write one here, and see what is planned and what was taken down.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Segmented } from "@mini/kit";
import { announcementsList, useAnnouncementNews, type ListState } from "../announcementsApi";
import { NOWHERE, byMonth, mayPostAnywhere, type AnnouncementsPage } from "../announcements";
import { isMissingRoute } from "../portal";
import { Async, EmptyState, Page, PageHead, SaysFound, SearchBox, useBusy, useDebounced, useNow, useResource, toast } from "../kitx";
import { toPortalError } from "../host";
import { Panel, Rows } from "../moves";
import { useSession } from "../session";
import { bare, plural } from "../util";
import { AnnouncementForm } from "./AnnouncementForm";
import { AnnouncementSheet } from "./AnnouncementSheet";
import { AnnouncementRow } from "./announcementParts";

const TAB: Record<ListState, string> = { live: "Posted", planned: "Planned", down: "Taken down" };

export function Announcements() {
  const s = useSession(), org = bare(s.org.id), now = useNow(60_000);
  const [tab, setTab] = useState<ListState>("live");
  const [typed, setTyped] = useState("");
  const q = useDebounced(typed.trim(), 250);
  const [open, setOpen] = useState<string | null>(s.nav.params.announcement ? bare(s.nav.params.announcement) : null);
  const [writing, setWriting] = useState(false);
  const [busy, wrap] = useBusy();
  // A row of the inbox or the command bar opens one while the page is already here. `at` opens it again.
  useEffect(() => { if (s.nav.params.announcement) setOpen(bare(s.nav.params.announcement)); }, [s.nav.params]);

  const scope = JSON.stringify([s.account, org, tab, q]);
  const res = useResource(async () => ({ scope, page: await announcementsList(s.account, org, { state: tab, q }) }), [scope], false, []);
  // Older pages, for as long as the first one is the same list.
  const [older, setOlder] = useState<{ scope: string; page: AnnouncementsPage }>();
  const first = res.data?.scope === scope ? res.data.page : undefined, rest = older?.scope === scope ? older.page : undefined;
  const list = [...(first?.list ?? []), ...(rest?.list ?? []).filter((a) => !first?.list.some((b) => b.id === a.id))], next = rest ? rest.next : first?.next ?? null;
  const mayPost = first?.mayPost ?? res.data?.page.mayPost ?? NOWHERE, posts = mayPostAnywhere(mayPost);
  // What is planned or taken down is a tab once there is some.
  const other = useResource(async () => {
    if (!posts) return { planned: 0, down: 0 };
    const [planned, down] = await Promise.all([announcementsList(s.account, org, { state: "planned" }), announcementsList(s.account, org, { state: "down" })]);
    return { planned: planned.list.length, down: down.list.length };
  }, [s.account, org, posts], !posts, []);
  useAnnouncementNews(() => { setOlder(undefined); void res.reload(); if (posts) void other.reload(); });

  const more = () => wrap(async () => {
    const mine = scope;
    try {
      const page = await announcementsList(s.account, org, { state: tab, q, before: next ?? undefined });
      if (scopeNow.current === mine) setOlder({ scope: mine, page: { ...page, list: [...(rest?.list ?? []), ...page.list] } });
    } catch (e) { toast(toPortalError(e).message, "error"); }
  });
  const scopeNow = useRef(scope);
  scopeNow.current = scope;

  const tabs = (["live", "planned", "down"] as const).filter((t) => t === "live" || t === tab || (posts && (other.data?.[t] ?? 0) > 0));
  const write = <Button kind="primary" icon="megaphone" onClick={() => setWriting(true)}>New announcement</Button>;
  if (res.error && isMissingRoute(res.error) && !res.data) return <Page><PageHead title="Announcements" /><EmptyState icon="megaphone" title="Your portal does not have announcements yet" sub="Whoever runs the portal can update it." /></Page>;
  const nothing = q ? <EmptyState icon="search" title={`Nothing about “${q}”`} sub="Try another word, or a part of one." action={<Button onClick={() => setTyped("")}>Show all announcements</Button>} />
    : tab === "planned" ? <EmptyState icon="clock" title="Nothing is planned" />
    : tab === "down" ? <EmptyState icon="megaphone" title="Nothing was taken down" />
    : posts ? <EmptyState icon="megaphone" title="Tell everyone at once" sub="An announcement is on people’s Home and in their inbox. You can ask them to confirm that they read it." action={write} />
    : <EmptyState icon="megaphone" title="No announcements yet" sub="What your admins tell the whole organisation or your workspaces is kept here." />;
  const groups = tab === "planned" ? [{ label: "", list: [...list].reverse() }] : byMonth(list, now);
  return (
    <Page>
      <PageHead title="Announcements" sub="News from your organisation and your workspaces." right={posts && (list.length > 0 || tab !== "live" || q !== "") ? write : undefined} />
      {(tabs.length > 1 || list.length > 5 || typed !== "") && <div class="portal-toolbar">
        {tabs.length > 1 && <Segmented<ListState> label="Which announcements" value={tab} onChange={setTab} items={tabs.map((t) => ({ value: t, label: t !== "live" && other.data?.[t] ? `${TAB[t]} (${other.data[t]})` : TAB[t] }))} />}
        {(list.length > 5 || typed !== "") && <SearchBox value={typed} onInput={setTyped} placeholder="Find an announcement" page />}
      </div>}
      {q !== "" && first && <SaysFound text={`${plural(list.length, "announcement")} found`} />}
      <Panel shows={tab}>
        <Async res={{ ...res, data: first && { scope, page: first } }} rows={5} isEmpty={() => list.length === 0} empty={nothing}>{() => (
          <div class="ann-groups">
            {groups.map((g) => <section key={g.label} class="ann-group" aria-label={g.label || TAB[tab]}>
              {g.label && <h2>{g.label}</h2>}
              <Rows class="ann-list" keys={g.list.map((a) => a.id)} view={tab}>
                {g.list.map((a) => <li key={a.id}><AnnouncementRow a={a} now={now} onOpen={() => setOpen(a.id)} /></li>)}
              </Rows>
            </section>)}
            {next && <div><Button disabled={busy} busy={busy} onClick={() => void more()}>Show older ones</Button></div>}
          </div>
        )}</Async>
      </Panel>
      {writing && <AnnouncementForm mayPost={mayPost} onClose={() => setWriting(false)} onDone={(a) => { setWriting(false); setTab(a.state === "live" ? "live" : "planned"); }} />}
      {open && <AnnouncementSheet key={open} id={open} first={list.find((a) => a.id === open)} onClose={() => setOpen(null)} />}
    </Page>
  );
}
