// mini://apis: the websites the person turned into APIs. The list first; one of them with its calls, each of which can be tried here, and
// who may use it. docs/design/website-apis.md, "The screens".
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, Disclosure, Empty, Field, Icon, IconButton, MenuItem, MenuSep, PageHead, Select, SettingRow, Toggle, ago, useDelayed } from "@mini/kit";
import { quietToast } from "../live";
import { mini } from "../mini";
import type { ApiAnswer } from "../siteApi/service";
import type { ShownCall } from "../siteApi/worker";
import { copyAndToast } from "../tabActions";
import { MINUTE } from "../watch/core/types";
import { APIS_LABEL, apiShown, apisStatus, callApi, editApi, loadApis, makeAppWithApi, removeApi, savedApis, stopUser, undoApi, usersOf, type ApiUser, type SavedApi } from "../websiteApi";
import { effectWords } from "./ApiPanel";
import { Popup, SiteTile, anchorBelow } from "./common";
import { ROW_MENU_WIDTH, copyAddress } from "./Pages";
import "./ReadLater.css";
import "./WebsiteData.css";
import "./WebsiteApis.css";

const sorry = (e: unknown, or: string): void => { mini.ui.toastError((e as Error)?.message || or); };
const many = (n: number): string => `${n} ${n === 1 ? "call" : "calls"}`;
const lower = (s: string): string => s.replace(/^J/, "j");

export function WebsiteApisPage({ onOpen }: { onOpen(url: string): void }) {
  const all = savedApis.value, status = apisStatus.value, id = apiShown.value, one = id ? all.find((a) => a.id === id) : undefined, slow = useDelayed(status === "loading");
  const heading = useRef<HTMLSpanElement>(null), page = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { void loadApis(); return mini.activeInterval(() => { void loadApis(); setNow(Date.now()); }, MINUTE); }, []);
  const back = () => { const was = id; apiShown.value = null; requestAnimationFrame(() => { (page.current?.querySelector<HTMLElement>(`[data-api="${was}"]`) ?? heading.current)?.focus(); }); };
  const remove = async (a: SavedApi) => {
    try { const name = await removeApi(a.id); quietToast(`Removed “${name}”.`, { label: "Undo", run: () => void undoApi(a.id).catch((e) => sorry(e, "It couldn’t be brought back.")) }); requestAnimationFrame(() => heading.current?.focus()); } catch (e) { sorry(e, "It couldn’t be removed. Try again."); }
  };
  if (one) return <div class="int"><div class="int-in rl-page sd-page" data-testid="website-api-one"><One key={one.id} a={one} now={now} onBack={back} onOpen={onOpen} onRemove={() => void remove(one)} /></div></div>;
  return (
    <div class="int"><div ref={page} class="int-in rl-page sd-page" data-testid="website-apis">
      <PageHead icon="server" title={<span ref={heading} tabIndex={-1}>{APIS_LABEL}</span>} count={all.length || undefined} />
      {slow && <p role="status">Loading your website APIs…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t load your website APIs.</p><Button size="sm" onClick={() => void loadApis()}>Try again</Button></div>}
      {status === "ready" && !all.length && <Empty icon="server" title="No website APIs yet" sub="Open a site you use, then choose Save from this page and Turn this page into an API in the More menu. Mini, your apps and your agents can then use it for you." />}
      {all.length > 0 && (
        <ul class="hist-rows" aria-label={APIS_LABEL}>
          {all.map((a) => {
            const last = a.used?.[a.used.length - 1];
            return (
              <li key={a.id} class="hist-row rl-row">
                <SiteTile url={a.page} title={a.name} />
                <button type="button" class="lnk" data-api={a.id} onClick={() => { apiShown.value = a.id; }}>
                  <span class="ti" dir="auto">{a.name}</span>
                  <span class="ho" dir="auto">{[a.name === a.site ? "" : a.site, many(a.calls.length), last ? `used ${lower(ago(last.at, now))}` : ""].filter(Boolean).join(" · ")}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div></div>
  );
}

function One({ a, now, onBack, onOpen, onRemove }: { a: SavedApi; now: number; onBack(): void; onOpen(url: string): void; onRemove(): void }) {
  const [menu, setMenu] = useState<{ x: number; y: number; opener: HTMLElement } | null>(null), [naming, setNaming] = useState(false), [open, setOpen] = useState<string | null>(a.calls.length === 1 ? (a.calls[0]?.name ?? null) : null);
  const heading = useRef<HTMLSpanElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const closeMenu = () => { const o = menu?.opener; setMenu(null); if (o?.isConnected) o.focus({ preventScroll: true }); };
  const pick = (run: () => unknown) => () => { closeMenu(); run(); };
  return (
    <>
      <div class="sd-back"><Button size="sm" kind="ghost" icon="left" onClick={onBack}>{APIS_LABEL}</Button></div>
      <PageHead icon="server" title={<span ref={heading} tabIndex={-1} dir="auto">{a.name}</span>} sub={a.as.who === "agent" ? `${a.site} · made by the Agent, with the sign-in of its own tabs` : a.name === a.site ? undefined : a.site}
        right={<IconButton icon="more" label={`More for ${a.name}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu({ ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); }} />} />
      {menu && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Website API actions" onClose={closeMenu}>
          <MenuItem icon="popout" onClick={pick(() => onOpen(a.page))}>Open the page</MenuItem>
          <MenuItem icon="copy" onClick={pick(() => void copyAddress(a.page))}>Copy address</MenuItem>
          <MenuItem icon="edit" onClick={() => { setMenu(null); setNaming(true); }}>Rename…</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" onClick={pick(onRemove)}>Remove</MenuItem>
        </Popup>
      )}
      {naming && <Rename title="Rename" was={a.name} onSave={(name) => editApi(a.id, { name })} onClose={() => setNaming(false)} />}
      <section aria-label="What it can do">
        <ul class="wa-list">
          {a.calls.map((c) => {
            const last = [...(a.used ?? [])].reverse().find((u) => u.call === c.name);
            return (
              <li key={c.name} class="wa-item" data-open={open === c.name ? "" : undefined}>
                <button type="button" class="wa-row" aria-expanded={open === c.name} onClick={() => setOpen(open === c.name ? null : c.name)}>
                  <span class="wa-sign" data-effect={c.effect} aria-hidden="true"><Icon name={c.effect === "read" ? "eye" : "edit"} size={16} /></span>
                  <b dir="auto">{c.title}</b>
                  <span class="wa-sub">{[effectWords(c.effect, a.site), last ? `used ${lower(ago(last.at, now))}${last.how === "ok" ? "" : last.how === "unknown" ? ", and no answer came" : ", and it failed"}` : ""].filter(Boolean).join(" · ")}</span>
                </button>
                {open === c.name && <Call a={a} c={c} onOpen={onOpen} />}
              </li>
            );
          })}
        </ul>
      </section>
      <Uses a={a} />
    </>
  );
}

const exampleOf = (i: ShownCall["inputs"][number]): string | number | boolean => (i.kind === "number" ? Number(i.example) || 0 : i.kind === "yesno" ? i.example === "true" : i.example);
export const codeFor = (a: Pick<SavedApi, "id">, c: ShownCall): string => `const { data } = await mini.webApi.call(${JSON.stringify(a.id)}, ${JSON.stringify(c.name)}${c.inputs.length ? `, ${JSON.stringify(Object.fromEntries(c.inputs.map((i) => [i.id, exampleOf(i)])), null, 2)}` : ""});`;

/** One call: fill it in, try it, and see what comes back. */
function Call({ a, c, onOpen }: { a: SavedApi; c: ShownCall; onOpen(url: string): void }) {
  // A call that changes something starts empty: nothing old is sent by a careless press.
  const [given, setGiven] = useState<Record<string, string>>(() => Object.fromEntries(c.inputs.map((i) => [i.id, c.effect === "read" || i.kind === "yesno" || i.choices ? i.example : ""])));
  const [answer, setAnswer] = useState<ApiAnswer | null>(null), [failed, setFailed] = useState<{ says: string; reason?: string } | null>(null), [busy, setBusy] = useState(false), [naming, setNaming] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const missing = c.effect === "change" && c.inputs.some((i) => !i.optional && !(given[i.id] ?? "").trim());
  const run = async () => {
    setBusy(true); setFailed(null); setAnswer(null);
    const input = Object.fromEntries(c.inputs.filter((i) => given[i.id] !== "" || !i.optional).map((i) => [i.id, i.kind === "number" ? Number(given[i.id]) : i.kind === "yesno" ? given[i.id] === "true" : given[i.id]]));
    try { const r = await callApi(a.id, c, input); if (alive.current) setAnswer(r); } catch (e) { if (alive.current) setFailed({ says: (e as Error).message, reason: (e as { detail?: { reason?: string } }).detail?.reason }); }
    if (alive.current) setBusy(false);
    void loadApis();
  };
  const shown = answer && (typeof answer.data === "string" ? answer.data : answer.data === undefined || answer.data === null ? "" : JSON.stringify(answer.data, null, 2));
  const change = (what: Parameters<typeof editApi>[1]) => editApi(a.id, { call: c.name, ...what }).catch((e) => sorry(e, "That couldn’t be changed. Try again."));
  return (
    <div class="wa-detail">
      <form class="wa-inputs" onSubmit={(e) => { e.preventDefault(); if (!busy && !missing) void run(); }}>
        {c.inputs.map((i) => (i.choices || i.kind === "yesno"
          ? <Select key={i.id} label={i.name} value={given[i.id] ?? ""} options={(i.choices ?? ["true", "false"]).map((v) => ({ value: v, label: i.choices ? v || "None" : v === "true" ? "Yes" : "No" }))} onChange={(v) => setGiven({ ...given, [i.id]: v })} />
          : <Field key={i.id} label={i.name} value={given[i.id] ?? ""} placeholder={i.example} onInput={(v) => setGiven({ ...given, [i.id]: v })} />))}
        <Button type="submit" kind={c.effect === "read" ? undefined : "primary"} busy={busy} disabled={busy || missing}>{c.effect === "read" ? "Try it" : `Do it on ${a.site}`}</Button>
      </form>
      {failed && <Banner tone="warn" action={failed.reason === "signed_out" || failed.reason === "site_changed" ? <Button size="sm" onClick={() => onOpen(c.page)}>Open the page</Button> : undefined}>{failed.says}</Banner>}
      {answer && (shown
        ? <div><p class="pc-note" role="status">{`${a.site} answered in ${answer.ms < 1000 ? `${Math.max(1, Math.round(answer.ms))} ms` : `${(answer.ms / 1000).toFixed(1)} s`}.`}</p>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long answer scrolls, so the keyboard needs a way in */}
          <pre class="wa-answer" tabIndex={0} data-scroll="" dir="auto">{shown.length > 20_000 ? `${shown.slice(0, 20_000)}\n…` : shown}</pre></div>
        : <p class="pc-note" role="status">{`Done. ${a.site} answered nothing more.`}</p>)}
      <Disclosure title="More choices">
        <div class="wa-acts">
          <Button size="sm" kind="ghost" icon="edit" onClick={() => setNaming(true)}>Rename…</Button>
          <Button size="sm" kind="ghost" icon="copy" onClick={() => void copyAndToast(codeFor(a, c), "Code copied", "Couldn’t copy the code")}>Copy the code to call it</Button>
          {a.calls.length > 1 && <Button size="sm" kind="ghost" icon="trash" onClick={() => void change({ remove: true })}>Remove</Button>}
        </div>
        <SettingRow first title="Ask me each time an app calls it" sub={`For calls that change something on ${a.site}.`} control={<Toggle on={c.effect === "change"} label="Ask me each time an app calls it" onChange={(on) => void change({ effect: on ? "change" : "read" })} />} />
        <pre class="wa-code" dir="ltr">{codeFor(a, c)}</pre>
      </Disclosure>
      {naming && <Rename title="Rename" was={c.title} onSave={(title) => editApi(a.id, { call: c.name, title })} onClose={() => setNaming(false)} />}
    </div>
  );
}

/** Who may use it. Each is one press, and one to take it back. */
function Uses({ a }: { a: SavedApi }) {
  const [users, setUsers] = useState<ApiUser[]>([]), [busy, setBusy] = useState("");
  const load = () => usersOf(a.uid).then(setUsers, () => {});
  useEffect(() => { void load(); }, [a.id]);
  const does = async (what: string, run: () => Promise<unknown>) => { setBusy(what); try { await run(); } catch (e) { sorry(e, "That didn’t work. Try again."); } finally { setBusy(""); } };
  return (
    <section class="sd-uses" aria-label="Who can use it">
      <h2 class="sec-title">Who can use it</h2>
      <SettingRow first title="Mini’s Agent" sub="It asks you before it changes anything there." control={<Toggle on={a.agent} label="Mini’s Agent" onChange={(agent) => void does("agent", () => editApi(a.id, { agent }))} />} />
      {users.map((u) => <SettingRow key={u.appId} title={u.name} sub={u.changes.length ? `You always allow it to do ${u.changes.map((c) => `“${c}”`).join(", ")}.` : "It can read, and asks you before it changes anything."} control={<Button size="sm" label={`Stop ${u.name} from using it`} busy={busy === u.appId} onClick={() => void does(u.appId, async () => { await stopUser(a.uid, u.appId); await load(); })}>Stop</Button>} />)}
      <SettingRow title="An app of your own" sub="Builder makes an app that uses it." control={<Button size="sm" busy={busy === "app"} onClick={() => void does("app", () => makeAppWithApi(a))}>Make an app</Button>} />
    </section>
  );
}

function Rename({ title, was, onSave, onClose }: { title: string; was: string; onSave(name: string): Promise<unknown>; onClose(): void }) {
  const [name, setName] = useState(was), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { await onSave(name.trim()); onClose(); } catch (e) { setBusy(false); sorry(e, "It couldn’t be renamed. Try again."); } };
  return (
    <Dialog title={title} width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!name.trim()} onClick={() => void save()}>Rename</Button></>}>
      <Field label="Name" value={name} onInput={setName} onEnter={() => { if (name.trim()) void save(); }} />
    </Dialog>
  );
}
