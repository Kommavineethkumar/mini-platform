// "From the team's apps" on a project's Home: a list or a number from an app the team made, as it is now. Mini's window reads the app's own
// records with this person's access (`mini.appPins`), so what the app would not show them is not here, and is not mentioned either.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { AppPin, AppPinsRead, PinApp, PinOffer } from "@mini/sdk";
import { Button, Dialog, IconButton, LinkButton, Section, Select } from "@mini/kit";
import { nothingWords, numberWords, offerKey, offersOf, stateWords, totalWords, whenWords } from "../appPins";
import { mini } from "../host";
import { say, toast, useBusy } from "../kitx";
import { PackageIcon } from "../PackageIcon";
import { boardContext, isClosed, type ProjectRow } from "../projects";
import { useSession } from "../session";
import { bare } from "../util";
import { NotChecked } from "./TeamItems";
import "./appPins.css";

export function AppPins({ row, today }: { row: ProjectRow; today: string }) {
  const s = useSession();
  if (!row.projectId) return null;
  return <Pins key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.workspaceId, row.projectId])} row={row} project={bare(row.projectId)} today={today} />;
}

function Pins({ row, project, today }: { row: ProjectRow; project: string; today: string }) {
  const s = useSession(), context = useMemo(() => boardContext(s.account, s.org.id, row.workspaceId, project), [s.account, s.org.id, row.workspaceId, project]);
  const [read, setRead] = useState<AppPinsRead | null>(null), [failed, setFailed] = useState(false), [asked, setAsked] = useState(0);
  const [adding, setAdding] = useState(false), [busy, wrap] = useBusy();
  // Asked again on a new day: what was tomorrow is today, and may be late.
  useEffect(() => mini.appPins?.watch(context, (r) => { setFailed(r.state === "failed"); if (r.state !== "failed") setRead(r); }), [context, today, asked]);
  const pins = read?.pins ?? [], apps = isClosed(row) ? [] : read?.apps ?? [];
  if (!pins.length && !apps.length) return null;

  const openApp = (p: AppPin, record?: { id: string }) => {
    if (record) { mini.shared.openItem({ app: p.app, key: `record:${p.table}:${record.id}`, context }); return; }
    try { mini.ui.openView({ app: p.app, view: "main", context }); }
    catch { toast(`${p.appName} could not be opened. Check that it is installed for this workspace.`, "error"); }
  };
  const add = (app: PinApp, o: PinOffer) => wrap(async () => {
    const { label, on: _on, ...what } = o, r = await mini.appPins.add(context, what);
    if (!r.ok) { toast(r.says, "error"); return; }
    setAdding(false);
    say(`${label} from ${app.appName} is on the page.`);
  });
  const takeOff = (p: AppPin) => wrap(async () => {
    const r = await mini.appPins.remove(context, p);
    if (!r.ok) { toast(r.says, "error"); return; }
    const { app, table, show, field, choice } = p, again = { app, table, show, ...(field ? { field } : {}), ...(choice ? { choice } : {}) };
    toast(`${p.label} is off the page.`, "ok", p.state === "gone" ? undefined : { label: "Undo", run: () => { void mini.appPins.add(context, again).then((x) => { if (!x.ok) toast(x.says, "error"); }); } });
  });
  const away = pins.some((p) => p.state === "offline");
  return (
    <Section title="From the team’s apps" right={apps.length > 0 && <Button size="sm" kind="ghost" icon="plus" haspopup="dialog" onClick={() => setAdding(true)}>Add</Button>}>
      {!pins.length ? <p class="muted pt-team-note">Show a list or a number from an app your team made.</p> : (
        <ul class="pt-pins" aria-label={`From the team’s apps in ${row.name}`}>
          {pins.map((p) => <PinCard key={`${p.app} ${p.id}`} pin={p} today={today} busy={busy} onOpen={openApp} onOff={() => void takeOff(p)} />)}
        </ul>
      )}
      {failed ? <NotChecked words="This could not be brought up to date." checking={false} onRetry={() => setAsked(asked + 1)} />
        : away && <p class="muted pt-team-note" role="status">You are offline. This is how it was last time.</p>}
      {adding && <AddPin apps={apps} busy={busy} onAdd={(a, o) => void add(a, o)} onClose={() => setAdding(false)} />}
    </Section>
  );
}

function PinCard({ pin: p, today, busy, onOpen, onOff }: { pin: AppPin; today: string; busy: boolean; onOpen: (p: AppPin, record?: { id: string }) => void; onOff: () => void }) {
  const why = stateWords(p), total = why ? "" : totalWords(p), most = Math.max(1, ...(p.stages ?? []).map((x) => x.count)), more = p.value - (p.rows?.length ?? 0);
  const number = !why && !p.rows && !p.stages;
  return (
    <li class={`mini-group pt-pin${number || (why && !p.rows) ? " pt-pin-small" : ""}`}>
      <div class="pt-pin-head">
        <button type="button" class="pt-pin-open" onClick={() => onOpen(p)} aria-label={[p.label, number ? numberWords(p.value) : total, `Open ${p.appName}`].filter(Boolean).join(". ")}>
          {!number && <PackageIcon id={p.app} name={p.appName} here size={22} />}
          <span class="pt-pin-name"><span class={number ? "" : "ell"} title={p.label}>{p.label}</span><span class="muted ell" title={p.appName}>{p.appName}</span></span>
          {total && !number && <span class="muted num pt-pin-total">{total}</span>}
        </button>
        {p.mine && <IconButton icon="x" size={14} label={`Take ${p.label} off this page`} disabled={busy} onClick={onOff} />}
      </div>
      {why ? <p class="muted pt-pin-none">{why}</p>
        : number ? <p class="num pt-pin-number" aria-hidden="true">{numberWords(p.value)}</p>
        : p.stages ? (
          <ul class="pt-pin-stages">{p.stages.map((x) => (
            <li key={x.name}><span class="ell" title={x.name}>{x.name}</span><span class="pt-pin-bar" aria-hidden="true"><i style={{ width: `${(x.count / most) * 100}%` }} /></span><span class="num">{numberWords(x.count)}</span></li>
          ))}</ul>)
        : !p.rows?.length ? <p class="muted pt-pin-none">{nothingWords(p)}</p>
        : <>
          <ul class="pt-pin-rows">{p.rows.map((r) => {
            const when = whenWords(r, today);
            return (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(p, r)} aria-label={[r.title, r.at, when, `Open in ${p.appName}`].filter(Boolean).join(". ")}>
                  <span class="ell" title={r.title}>{r.title}</span>
                  {r.at && <span class="muted ell pt-pin-at">{r.at}</span>}
                  {when && <span class={`num pt-pin-when${r.late ? " late" : ""}`}>{when}</span>}
                </button>
              </li>
            );
          })}</ul>
          {more > 0 && <div class="pt-pin-more"><LinkButton tone="muted" onClick={() => onOpen(p)}>{`${numberWords(more)} more in ${p.appName}`}</LinkButton></div>}
        </>}
    </li>
  );
}

/** One press puts it on the page: there is nothing else to decide. */
function AddPin({ apps, busy, onAdd, onClose }: { apps: readonly PinApp[]; busy: boolean; onAdd: (app: PinApp, o: PinOffer) => void; onClose: () => void }) {
  const [picked, setPicked] = useState(""), app = apps.find((a) => a.app === picked) ?? apps[0];
  // The last app stopped sharing while this was open.
  useEffect(() => { if (!app) onClose(); }, [!app]);
  if (!app) return null;
  return (
    <Dialog title="Add from an app" sub={`People here who can see ${app.appName} will see it too.`} width={440} onClose={onClose}>
      <div class="pt-pin-add">
        {apps.length > 1 && <Select label="App" value={app.app} options={apps.map((a) => ({ value: a.app, label: a.appName }))} onChange={setPicked} width="100%" />}
        {offersOf(app).map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h4 class="muted">{g.title}</h4>
            <ul>{g.offers.map((o) => (
              <li key={offerKey(o)}><button type="button" class="portal-rowbtn" disabled={busy || o.on} onClick={() => onAdd(app, o)}><span class="ell" title={o.label}>{o.label}</span>{o.on && <span class="muted">On the page</span>}</button></li>
            ))}</ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
