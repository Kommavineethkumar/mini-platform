// mini://data: the website data the person saved. The list first; one of them with its rows, how fresh they are, where it is shown and who
// may read it. A site that changed says so here, with the way back. docs/design/website-data.md, "The screens".
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, Empty, Field, IconButton, MenuItem, MenuSep, PageHead, Select, SettingRow, Spinner, Toggle, ago, useDelayed } from "@mini/kit";
import { csvFileName, toCsv, type TablePick } from "../core/tableExport";
import { isWebUrl } from "../core/url";
import { quietToast } from "../live";
import { mini } from "../mini";
import { saveBlob } from "../saveText";
import { cellWords, liveField, nameField } from "../siteData/core/show";
import type { Field as DataField, Row } from "../siteData/core/types";
import type { DataAnswer } from "../siteData/service";
import { everyWords } from "../watch/core/cadence";
import { MINUTE } from "../watch/core/types";
import { DATA_LABEL, addToDashboard, dataShown, editData, loadSaved, makeAppWith, readData, readersOf, removeData, savedData, savedStatus, showLive, stopReader, undoData, type Reader, type SavedData } from "../websiteData";
import { Popup, SiteTile, anchorBelow } from "./common";
import { ROW_MENU_WIDTH, copyAddress } from "./Pages";
import "./ReadLater.css";
import "./PageTablesDialog.css";
import "./WebsiteData.css";

const ROWS_SHOWN = 50;
const PACES = [1, 2, 5, 15, 30, 60, 180, 720, 1440, 10080];
const sorry = (e: unknown, or: string): void => { mini.ui.toastError((e as Error)?.message || or); };
const right = (f: DataField): boolean => f.kind === "number" || f.kind === "money" || f.kind === "percent";

export function WebsiteDataPage({ onOpen }: { onOpen(url: string): void }) {
  const all = savedData.value, status = savedStatus.value, id = dataShown.value, one = id ? all.find((s) => s.id === id) : undefined, slow = useDelayed(status === "loading");
  const heading = useRef<HTMLSpanElement>(null), page = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { void loadSaved(); return mini.activeInterval(() => { void loadSaved(); setNow(Date.now()); }, MINUTE); }, []);
  const back = () => { const was = id; dataShown.value = null; requestAnimationFrame(() => { (page.current?.querySelector<HTMLElement>(`[data-source="${was}"]`) ?? heading.current)?.focus(); }); };
  const remove = async (s: SavedData) => {
    try { const name = await removeData(s.id); quietToast(`Removed “${name}”.`, { label: "Undo", run: () => void undoData(s.id).catch((e) => sorry(e, "It couldn’t be brought back.")) }); requestAnimationFrame(() => heading.current?.focus()); } catch (e) { sorry(e, "It couldn’t be removed. Try again."); }
  };
  if (one) return <div class="int"><div class="int-in rl-page sd-page" data-testid="website-data-one"><One key={one.id} s={one} onBack={back} onOpen={onOpen} onRemove={() => void remove(one)} /></div></div>;
  return (
    <div class="int"><div ref={page} class="int-in rl-page sd-page" data-testid="website-data">
      <PageHead icon="globe" title={<span ref={heading} tabIndex={-1}>{DATA_LABEL}</span>} count={all.length || undefined} />
      {slow && <p role="status">Loading your website data…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t load your website data.</p><Button size="sm" onClick={() => void loadSaved()}>Try again</Button></div>}
      {status === "ready" && !all.length && <Empty icon="globe" title="No website data yet" sub="Open a page with a list, a table or a price, then choose Save from this page and Use data from this page in the More menu." />}
      {all.length > 0 && (
        <ul class="hist-rows" aria-label={DATA_LABEL}>
          {all.map((s) => (
            <li key={s.id} class="hist-row rl-row">
              <SiteTile url={s.page} title={s.name} />
              <button type="button" class="lnk" data-source={s.id} onClick={() => { dataShown.value = s.id; }}>
                <span class="ti" dir="auto">{s.name}</span>
                <span class="ho" dir="auto">{[s.site, s.at ? (s.one ? "" : `${s.count} ${s.count === 1 ? "row" : "rows"}`) : "", s.at ? `updated ${lower(ago(s.at, now))}` : "", s.live ? "in the top bar" : ""].filter(Boolean).join(" · ")}</span>
                {s.problem && <span class="sd-line">{s.problem.says}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div></div>
  );
}
const lower = (s: string): string => s.replace(/^J/, "j");

function One({ s, onBack, onOpen, onRemove }: { s: SavedData; onBack(): void; onOpen(url: string): void; onRemove(): void }) {
  const [data, setData] = useState<DataAnswer | null>(null), [failed, setFailed] = useState(""), [busy, setBusy] = useState(false), [now, setNow] = useState(Date.now());
  const [given, setGiven] = useState<Record<string, string>>(() => Object.fromEntries(s.inputs.map((i) => [i.id, i.example])));
  const [menu, setMenu] = useState<{ x: number; y: number; opener: HTMLElement } | null>(null), [naming, setNaming] = useState(false);
  const heading = useRef<HTMLSpanElement>(null), asked = useRef(0), alive = useRef(true);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); return () => { alive.current = false; }; }, []);
  const read = async (fresh = false, input = given) => {
    const mine = ++asked.current;
    setBusy(true);
    try { const a = await readData(s.id, s.inputs.length ? input : undefined, fresh); if (alive.current && mine === asked.current) { setData(a); setFailed(""); } } catch (e) { if (alive.current && mine === asked.current) setFailed((e as Error).message); }
    if (alive.current && mine === asked.current) { setBusy(false); setNow(Date.now()); }
  };
  // Again when it was changed (a rename does not count), and while the page stands open.
  useEffect(() => { void read(); }, [s.changedAt]);
  useEffect(() => mini.activeInterval(() => void read(), Math.max(1, s.every) * MINUTE), [s.every]);
  const closeMenu = () => { const o = menu?.opener; setMenu(null); if (o?.isConnected) o.focus({ preventScroll: true }); };
  const pick = (run: () => unknown) => () => { closeMenu(); run(); };
  const page = data?.page ?? s.page;
  const goBack = async () => { try { await undoData(s.id); quietToast("It reads the page as it did before."); } catch (e) { sorry(e, "That couldn’t be changed. Try again."); } };
  const csv = () => { if (data && !saveBlob(csvFileName(s.name), toCsv(pickOf(data)), "text/csv;charset=utf-8")) mini.ui.toastError("Mini couldn’t save the file. Try again."); };
  return (
    <>
      <div class="sd-back"><Button size="sm" kind="ghost" icon="left" onClick={onBack}>{DATA_LABEL}</Button></div>
      <PageHead icon="globe" title={<span ref={heading} tabIndex={-1} dir="auto">{s.name}</span>}
        sub={<span role="status">{[s.site, data ? `updated ${lower(ago(data.at, now))}` : ""].filter(Boolean).join(" · ")}{busy && <> <Spinner size={12} /></>}</span>}
        right={<span class="wp-head"><Button size="sm" icon="refresh" disabled={busy} onClick={() => void read(true)}>Refresh</Button>
          <IconButton icon="more" label={`More for ${s.name}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu({ ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); }} /></span>} />
      {menu && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Website data actions" onClose={closeMenu}>
          <MenuItem icon="popout" onClick={pick(() => onOpen(page))}>Open the page</MenuItem>
          <MenuItem icon="copy" onClick={pick(() => void copyAddress(page))}>Copy address</MenuItem>
          <MenuItem icon="download" disabled={!data?.rows.length} onClick={pick(csv)}>Save as CSV</MenuItem>
          <MenuItem icon="edit" onClick={() => { setMenu(null); setNaming(true); }}>Rename…</MenuItem>
          {s.canGoBack && !s.mendedAt && <MenuItem icon="undo" onClick={pick(() => void goBack())}>Go back to how it was</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" onClick={pick(onRemove)}>Remove</MenuItem>
        </Popup>
      )}
      {naming && <Rename s={s} onClose={() => setNaming(false)} />}
      {data?.stale
        ? <Banner tone="warn" action={<Button size="sm" onClick={() => onOpen(page)}>Open the page</Button>}>{`${data.stale.says} These are from ${lower(ago(data.at, now))}.`}</Banner>
        : s.mendedAt && s.canGoBack ? <Banner tone="info" action={<Button size="sm" onClick={() => void goBack()}>Go back</Button>}>The site moved this data and Mini found it again. Is it still right?</Banner> : null}
      {s.inputs.length > 0 && (
        <form class="sd-inputs" onSubmit={(e) => { e.preventDefault(); void read(); }}>
          {s.inputs.map((i) => (i.choices
            ? <Select key={i.id} label={i.name} value={given[i.id] ?? i.example} options={i.choices.map((c) => ({ value: c, label: c }))} onChange={(v) => { const next = { ...given, [i.id]: v }; setGiven(next); void read(false, next); }} />
            : <Field key={i.id} label={i.name} value={given[i.id] ?? ""} onInput={(v) => setGiven({ ...given, [i.id]: v })} />))}
          {s.inputs.some((i) => !i.choices) && <Button type="submit" disabled={busy || Object.values(given).some((v) => !v.trim())}>Show</Button>}
        </form>
      )}
      {failed && <Banner tone="warn" action={<Button size="sm" onClick={() => void read(true)}>Try again</Button>}>{failed}</Banner>}
      {data && (data.rows.length ? <Rows data={data} onOpen={onOpen} /> : <Empty icon="globe" title="Nothing is listed there now" />)}
      <Uses s={s} data={data} />
    </>
  );
}

const pickOf = (a: DataAnswer): TablePick => ({ columns: a.fields.map((f) => f.name), header: true, rows: a.rows.map((r) => a.fields.map((f) => { const v = r[f.id]; return v === null || v === undefined ? "" : String(v); })), numeric: a.fields.map(right) });

function Rows({ data, onOpen }: { data: DataAnswer; onOpen(url: string): void }) {
  const [every, setEvery] = useState(false), rows = every ? data.rows : data.rows.slice(0, ROWS_SHOWN);
  const cell = (r: Row, f: DataField): ComponentChildren => {
    const v = r[f.id];
    if (f.kind === "link" && typeof v === "string" && isWebUrl(v)) return <button type="button" class="sd-link" title={v} onClick={() => onOpen(v)}>Open</button>;
    return cellWords(r, f);
  };
  return (
    <div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, so the keyboard needs a way in */}
      <section class="pt-preview sd-rows" data-scroll="" tabIndex={0} aria-label={`Rows of ${data.name}`}>
        <table>
          <thead><tr>{data.fields.map((f) => <th key={f.id} scope="col" data-num={right(f) ? "" : undefined}>{f.name}</th>)}</tr></thead>
          <tbody>{rows.map((r, n) => <tr key={n}>{data.fields.map((f) => { const c = cell(r, f); return <td key={f.id} dir="auto" title={typeof c === "string" ? c : undefined} data-num={right(f) ? "" : undefined}>{c}</td>; })}</tr>)}</tbody>
        </table>
      </section>
      {data.rows.length > rows.length && <div class="rl-more"><Button size="sm" kind="ghost" onClick={() => setEvery(true)}>{`Show all ${data.rows.length}`}</Button></div>}
      {data.more && <p class="pt-note">{`The page has more. Mini keeps the first ${data.rows.length}.`}</p>}
    </div>
  );
}

/** Where it is shown, and who may read it. Each is one press, and one to take it back. */
function Uses({ s, data }: { s: SavedData; data: DataAnswer | null }) {
  const [readers, setReaders] = useState<Reader[]>([]), [busy, setBusy] = useState("");
  const load = () => readersOf(s.id).then(setReaders, () => {});
  useEffect(() => { void load(); }, [s.id]);
  const name = data ? nameField(data.fields, data.rows, data.one) : undefined;
  const called = useMemo(() => (data && name && !data.one ? [...new Set(data.rows.slice(0, 200).map((r) => cellWords(r, name)).filter((x) => x && x.length <= 200))] : []), [data]);
  const does = async (what: string, run: () => Promise<unknown>) => { setBusy(what); try { await run(); } catch (e) { sorry(e, "That didn’t work. Try again."); } finally { setBusy(""); } };
  const field = s.live?.field ?? (data ? liveField(data.fields, name)?.id : undefined) ?? s.fields[0]?.id ?? "";
  const show = (next: { field?: string; key?: string }) => does("live", () => showLive(s.id, { field, ...(s.live?.key ? { key: s.live.key } : called[0] ? { key: called[0] } : {}), ...next }));
  const paces = [...new Set([...PACES.filter((p) => p >= s.least), s.every])].sort((a, b) => a - b);
  return (
    <section class="sd-uses" aria-label="Where it is used">
      <h2 class="sec-title">Use it</h2>
      <SettingRow first title="In the top bar" sub="Follows one value by itself, with this page closed."
        control={<Toggle on={!!s.live} label="In the top bar" disabled={busy === "live" || (!s.live && !data)} onChange={(on) => void (on ? show({}) : does("live", () => showLive(s.id, null)))} />} />
      {s.live && data && (s.fields.length > 1 || called.length > 1) && (
        <div class="sd-live">
          {called.length > 1 && <Select label="Which one" value={s.live.key ?? called[0] ?? ""} options={[...new Set([...(s.live.key ? [s.live.key] : []), ...called])].map((c) => ({ value: c, label: c }))} onChange={(key) => void show({ key })} />}
          {s.fields.length > 1 && <Select label="Which value" value={field} options={s.fields.filter((f) => f.kind !== "link").map((f) => ({ value: f.id, label: f.name }))} onChange={(v) => void show({ field: v })} />}
        </div>
      )}
      <SettingRow title="On your Dashboard" sub="A widget with the newest rows."
        control={<Button size="sm" busy={busy === "dash"} onClick={() => void does("dash", async () => { await addToDashboard(s.id); quietToast("Added to your Dashboard."); })}>Add</Button>} />
      <SettingRow title="In an app of your own" sub="Builder makes an app that shows it your way."
        control={<Button size="sm" busy={busy === "app"} onClick={() => void does("app", () => makeAppWith(s))}>Make an app</Button>} />
      <h2 class="sec-title">Who can read it</h2>
      <SettingRow first title="Mini’s Agent" sub="When you ask it about this."
        control={<Toggle on={s.agent} label="Mini’s Agent" onChange={(agent) => void does("agent", () => editData(s.id, { agent }))} />} />
      {readers.map((r) => <SettingRow key={r.appId} title={r.name} sub="You said yes to this app." control={<Button size="sm" label={`Stop ${r.name} from reading it`} busy={busy === r.appId} onClick={() => void does(r.appId, async () => { await stopReader(s.id, r.appId); await load(); })}>Stop</Button>} />)}
      <SettingRow title="Keep it up to date" sub={s.shy ? "This site asks programs to stay away, so Mini reads it only when you press Refresh." : "When something reads it, Mini asks the site at most this often."}
        control={<Select ariaLabel="Keep it up to date" value={String(s.every)} options={paces.map((p) => ({ value: String(p), label: everyWords(p).replace(/^e/, "E") }))} onChange={(v) => void does("every", () => editData(s.id, { every: Number(v) }))} />} />
    </section>
  );
}

function Rename({ s, onClose }: { s: SavedData; onClose(): void }) {
  const [name, setName] = useState(s.name), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { await editData(s.id, { name: name.trim() }); onClose(); } catch (e) { setBusy(false); sorry(e, "It couldn’t be renamed. Try again."); } };
  return (
    <Dialog title="Rename" width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!name.trim()} onClick={() => void save()}>Rename</Button></>}>
      <Field label="Name" value={name} onInput={setName} onEnter={() => { if (name.trim()) void save(); }} />
    </Dialog>
  );
}
