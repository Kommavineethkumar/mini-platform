// Shared between apps: which sets of data an app here offers, which apps read them and when they last did, and stopping it
// (crates/mini-host/src/shareddata.rs, developer/shared-data.md). Nothing is turned on here: an app asks when the person uses it.
import { Button, Chip, Empty, PageHead, ago } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { explain, req } from "../../api/client";
import { useLoad, useNow } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { AppIcon, Body, ErrorState, Loading, Page } from "../common/ui";
import "./shared.css";

interface Reader { app: string; name: string; since: number; lastReadAt: number | null; live: boolean }
export interface SharedSetRow { app: string; appName: string; set: string; title: string; description: string; fields: { id: string; name: string }[]; readers: Reader[] }

/** What is read stands first; within each half, by the app and then the title. */
export const inOrder = (sets: readonly SharedSetRow[]): { read: SharedSetRow[]; offered: SharedSetRow[] } => {
  const all = [...sets].sort((a, b) => a.appName.localeCompare(b.appName) || a.title.localeCompare(b.title));
  return { read: all.filter((s) => s.readers.length > 0), offered: all.filter((s) => !s.readers.length) };
};
/** A time inside a sentence: "just now", "yesterday", "5 min ago". */
const since = (at: number): string => { const t = ago(at); return /^(Just now|Yesterday)$/.test(t) ? t.toLowerCase() : t; };
export const lastRead = (r: Pick<Reader, "live" | "lastReadAt">): string => (r.live ? "Showing it now" : r.lastReadAt ? `Last read ${since(r.lastReadAt)}` : "Not read yet");

export function SharedPage(props: PageProps) {
  const list = useLoad(() => req<{ sets: SharedSetRow[] }>("GET", "/api/v1/shared-data"), []);
  const [busy, setBusy] = useState<string | null>(null);
  useNow(30_000);
  // What is read now changes while the page is open.
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === "visible") void list.reload(); }, 5_000); return () => clearInterval(t); }, [list.reload]);
  const stop = async (s: SharedSetRow, r: Reader) => {
    setBusy(`${s.app} ${s.set} ${r.app}`);
    try {
      await req("POST", "/api/v1/shared-data/stop", { app: s.app, set: s.set, reader: r.app });
      props.toast(`${r.name} no longer reads “${s.title}”`);
    } catch (e) { props.toast(explain(e), undefined, "error"); } finally { await list.reload(); setBusy(null); }
  };
  const tile = (id: string, name: string, size: number) => <AppIcon appId={id} name={name} size={size} />;
  const { read, offered } = inOrder(list.data?.sets ?? []);
  const what = (s: SharedSetRow, fields = false) => (
    <div class="shd-what">
      {tile(s.app, s.appName, 32)}
      <div><h3>{s.title}</h3><p>{s.appName}. {s.description}</p>{fields && <div class="shd-fields">{s.fields.map((f) => <Chip key={f.id}>{f.name}</Chip>)}</div>}</div>
    </div>
  );
  return (
    <Page><Body max={720}>
      <PageHead icon="layers" title="Shared between apps" sub="Apps read each other's data only after you say yes. You can stop it here at any time." />
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data ? <Loading rows={3} /> : (
        <>
          {read.length > 0 ? (
            // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
            <ul class="shd-list" role="list" aria-label="Shared now">
              {read.map((s) => (
                <li key={`${s.app} ${s.set}`} class="shd-card">
                  {what(s)}
                  {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                  <ul role="list" class="shd-readers" aria-label={`Apps that read ${s.title}`}>
                    {s.readers.map((r) => (
                      <li key={r.app}>
                        {tile(r.app, r.name, 20)}
                        <span class="shd-name">{r.name}</span>
                        <span class="shd-when" data-live={r.live || undefined}>{lastRead(r)}</span>
                        <Button size="sm" label={`Stop ${r.name} from reading ${s.title}`} disabled={busy !== null} busy={busy === `${s.app} ${s.set} ${r.app}`} onClick={() => void stop(s, r)}>Stop</Button>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          ) : <Empty icon="layers" title="Nothing is shared" sub={offered.length ? "When an app wants to show data from another, it asks you first." : "None of your apps offers data to others yet."} />}
          {offered.length > 0 && (
            <section class="shd-offered" aria-labelledby="shd-offered-h">
              <h2 id="shd-offered-h">Not shared</h2>
              {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
              <ul role="list">
                {offered.map((s) => <li key={`${s.app} ${s.set}`}>{what(s, true)}</li>)}
              </ul>
            </section>
          )}
        </>
      )}
    </Body></Page>
  );
}
