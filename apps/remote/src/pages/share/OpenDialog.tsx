// "Open from a file": every page and button in it, with all that each one does, before anything is added. Opening runs nothing, now or later:
// an added button is like one made by hand, and asks whatever it would ask then.
import { useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, EmptyPanel, Icon, IconButton, Pill, Select, Spinner } from "@mini/kit";
import { plural } from "../../model";
import { AppGlyph } from "../../ui/bits";
import type { Via } from "../../client";
import type { RemoteCtl } from "../../ui/state";
import { ICON_CHOICES } from "../looks";
import { MAX_BUTTONS, MAX_PAGES } from "../model";
import type { Pages } from "../usePages";
import { TOO_LARGE, readFile, showValue, type Read } from "./file";
import type { PickedFile } from "./pick";
import { EFFECT_WORDS, addFrom, isRisky, onlyTicked, pageNamed, plan, roomFor, viewPages, type ButtonView, type Chosen, type Effect, type How, type PageView, type StepView } from "./preview";
import { Value } from "./Value";

const ICONS = new Set(ICON_CHOICES.map(([i]) => i));
const KIND: Record<Exclude<Effect, "none">, "danger" | "warn" | "neutral"> = { final: "danger", deletes: "danger", money: "warn", out: "warn", unknown: "warn", changes: "neutral" };
const listed = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

const unreadable: Read = { ok: false, title: "This file could not be read", why: "It may have been moved or deleted since you chose it. Nothing was changed." };

export function OpenDialog({ ctl, pages, file, onAnother, onClose }: { ctl: RemoteCtl; pages: Pages; file: PickedFile; onAnother: () => void; onClose: () => void }) {
  const read = useMemo<Read>(() => (file.large ? TOO_LARGE : file.text === null ? unreadable : readFile(file.text, ICONS)), [file]);
  const { apps } = ctl.snapshot, doc = pages.doc;
  const views = useMemo(() => (read.ok ? viewPages(read.pages, apps) : []), [read, apps]);
  // What fits is ticked. With more in the file than there is room for, the person chooses.
  const [offPages, setOffPages] = useState<ReadonlySet<number>>(() => new Set(read.ok ? read.pages.map((_, i) => i).slice(roomFor(doc)) : []));
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [hows, setHows] = useState<Readonly<Record<number, How>>>({});
  const [busy, setBusy] = useState(false);
  if (!read.ok) {
    return (
      <Dialog title="Open from a file" width={460} onClose={onClose} class="pg-dialog" footer={<Button kind="ghost" onClick={onClose}>Close</Button>}>
        <EmptyPanel size="compact" icon="warn" announce title={read.title} body={read.why} action={{ label: "Choose another file", onClick: onAnother }} />
      </Dialog>
    );
  }
  const waiting = !apps.length;
  const key = (p: number, id: string) => `${p}:${id}`;
  const keysOf = (p: number) => views[p]?.page.buttons.map((b) => key(p, b.id)) ?? [];
  const on = views.map((_, i) => i).filter((i) => !offPages.has(i));
  const chosen: Chosen[] = views.flatMap((v, i) => (offPages.has(i) ? [] : [{ page: onlyTicked(v.page, new Set(v.page.buttons.filter((b) => off.has(key(i, b.id))).map((b) => b.id))), how: hows[i] ?? "beside" }]));
  const names = plan(doc, chosen), room = roomFor(doc), needs = names.filter((n) => !n.instead).length, over = needs > room;
  const buttons = chosen.reduce((n, c) => n + c.page.buttons.length, 0);

  const tickPage = (i: number, yes: boolean) => {
    const next = new Set(offPages);
    if (yes) next.delete(i); else next.add(i);
    setOffPages(next);
    // A page ticked again with nothing on it has all its buttons again.
    const ids = keysOf(i);
    if (yes && ids.length && ids.every((k) => off.has(k))) setOff(new Set([...off].filter((k) => !ids.includes(k))));
  };
  const tickButton = (i: number, id: string, yes: boolean) => {
    const ids = keysOf(i);
    // The first one ticked on a page that was off comes alone.
    const next = new Set(offPages.has(i) && yes ? [...off, ...ids] : off);
    if (yes) next.delete(key(i, id)); else next.add(key(i, id));
    setOff(next);
    if (yes ? offPages.has(i) : ids.every((k) => next.has(k))) { const p = new Set(offPages); if (yes) p.delete(i); else p.add(i); setOffPages(p); }
  };
  const add = async () => {
    const a = addFrom(chosen, doc), before = pages.page?.id;
    setBusy(true);
    const ok = await pages.change(a.change, { said: a.said, back: a.back, ...(before ? { page: before } : {}) });
    setBusy(false);
    if (ok) { pages.pick(a.first); onClose(); }
  };
  const one = views.length === 1;
  return (
    <Dialog title="Open from a file" width={640} onClose={onClose} class="pg-dialog ps-dialog" first=".ps-dialog .df .btn"
      sub="Look at what each button does, and untick what you don't want. Nothing in the file runs by itself."
      footer={<>
        <span class="pg-foot-start ps-count" role="status">{over ? (room ? `There is room for ${plural(room, "more page", "more pages")}. Untick ${needs - room}.` : "") : chosen.length ? `${one ? "" : `${plural(chosen.length, "page")}, `}${plural(buttons, "button")} ticked` : "Nothing is ticked"}</span>
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={waiting || busy || over || !chosen.length} onClick={() => void add()}>{chosen.length > 1 ? `Add ${chosen.length} pages` : names[0]?.instead ? "Replace page" : "Add page"}</Button>
      </>}>
      <div class="pg-form">
        <p class="ps-file"><Icon name="doc" size={16} /><span><strong>{showValue(file.name)}</strong><span class="muted">{one ? "" : `${plural(views.length, "page")}, `}{plural(views.reduce((n, v) => n + v.buttons.length, 0), "button")}</span></span></p>
        {waiting ? <p class="ps-line" role="status"><Spinner size={14} /><span>Mini is still listing your apps. What each button does shows here in a moment.</span></p> : <>
          <Summary views={views} read={read} room={room} />
          {views.map((v, i) => (
            <PageCard key={i} v={v} n={i} many={!one} via={ctl.via} on={!offPages.has(i)} ticked={(id) => !offPages.has(i) && !off.has(key(i, id))} onPage={(y) => tickPage(i, y)} onButton={(id, y) => tickButton(i, id, y)}
              startOpen={views.length < 4 || i === 0 || v.buttons.some((b) => b.effects.some(isRisky))}
              name={!offPages.has(i) ? names[on.indexOf(i)] : undefined} mine={pageNamed(doc, v.page.name)?.name} how={hows[i] ?? "beside"} onHow={(h) => { if (h === "skip") tickPage(i, false); else { setHows({ ...hows, [i]: h }); if (offPages.has(i)) tickPage(i, true); } }}
              taken={v.page.appId ? doc.pages.find((p) => p.appId === v.page.appId && !names.some((n) => n.instead?.id === p.id))?.name : undefined} />
          ))}
        </>}
      </div>
    </Dialog>
  );
}

/** What to know about the whole file, in a few lines. Only the ones that apply. */
function Summary({ views, read, room }: { views: readonly PageView[]; read: Read & { ok: true }; room: number }) {
  const all = views.flatMap((v) => v.buttons), steps = all.flatMap((b) => b.steps);
  const risky = all.filter((b) => b.effects.some(isRisky)).length, gone = all.filter((b) => b.missing.length), left = all.filter((b) => b.steps.some((s) => s.left.length)).length, dropped = steps.reduce((n, s) => n + s.dropped.length, 0);
  const goneApps = [...new Set(gone.flatMap((b) => b.steps.filter((s) => s.missing && !s.app).map((s) => s.appName)))];
  const unread = views.reduce((n, v) => n + v.unread, 0), over = views.reduce((n, v) => n + v.over, 0);
  const lines: [kind: "warn" | "ok" | "plain", icon: string, text: string][] = [];
  if (views.length > room) lines.push(["warn", "warn", room ? `You can have ${MAX_PAGES} pages, and there is room for ${room} more. The first ${room === 1 ? "one is" : `${room} are`} ticked.` : `You have all ${MAX_PAGES} pages Mini can hold. Replace one of the same name, or delete one of yours first.`]);
  if (risky) lines.push(["warn", "warn", `${plural(risky, "button")} ${risky === 1 ? "deletes" : "delete"} or ${risky === 1 ? "sends" : "send"} something, or can cost money. Look for the marks below.`]);
  if (gone.length) lines.push(["warn", "box", `${plural(gone.length, "button")} ${gone.length === 1 ? "needs" : "need"} ${goneApps.length ? `${goneApps.length === 1 ? "an app that is" : "apps that are"} not in Mini here: ${listed(goneApps)}` : "something an app here can't do"}. You can add ${gone.length === 1 ? "it" : "them"} now: ${gone.length === 1 ? "it works" : "they work"} once ${goneApps.length > 1 ? "those apps are" : goneApps.length ? "the app is" : "the app can"}${goneApps.length ? " here" : ""}.`]);
  if (left) lines.push(["ok", "lock", `What looked like a password, a key or a card number was left out. ${left === 1 ? "One button asks" : `${left} buttons ask`} you for it each time.`]);
  if (dropped) lines.push(["plain", "info", `${plural(dropped, "filled-in value")} ${dropped === 1 ? "was" : "were"} left out, because ${dropped === 1 ? "it does" : "they do"} not fit the apps you have.`]);
  if (unread || read.unread) lines.push(["plain", "info", `${listed([...(read.unread ? [plural(read.unread, "page")] : []), ...(unread ? [plural(unread, "button")] : [])])} could not be read and ${unread + read.unread === 1 ? "is" : "are"} left out.`]);
  if (over || read.over) lines.push(["plain", "info", `The file has more than Mini holds (${MAX_PAGES} pages, ${MAX_BUTTONS} buttons on each). ${listed([...(read.over ? [plural(read.over, "page")] : []), ...(over ? [plural(over, "button")] : [])])} at the end ${over + read.over === 1 ? "is" : "are"} left out.`]);
  return lines.length ? <ul class="ps-sum" aria-label="Good to know about this file">{lines.map(([kind, icon, text]) => <li key={text} class="ps-line" data-kind={kind}><Icon name={icon} size={14} /><span>{text}</span></li>)}</ul> : null;
}

function PageCard({ v, n, many, via, on, ticked, onPage, onButton, startOpen, name, mine, how, onHow, taken }: {
  v: PageView; n: number; many: boolean; via: Via; on: boolean; ticked: (id: string) => boolean; onPage: (yes: boolean) => void; onButton: (id: string, yes: boolean) => void; startOpen: boolean;
  /** What it will be called, when that is not what the file says. */
  name?: { name: string; instead?: unknown };
  /** The person's own page of this name. */
  mine?: string; how: How; onHow: (h: How | "skip") => void; taken?: string;
}) {
  const [open, setOpen] = useState(startOpen);
  const count = v.buttons.filter((b) => ticked(b.button.id)).length, id = `ps-page-${n}`;
  const total = v.buttons.length;
  const called = (
    <span class="ps-button-name">
      <span class="pg-mini pg-hue" data-tone={v.page.tone} aria-hidden="true"><Icon name={v.page.icon} size={14} /></span>
      <span class="ps-page-name"><strong>{v.page.name}</strong> <span class="muted">{!total ? "No buttons" : count === total ? plural(count, "button") : `${count} of ${plural(total, "button")}`}</span></span>
    </span>
  );
  return (
    <section class="ps-page pg-hue" data-tone={v.page.tone} data-off={on ? undefined : ""} aria-label={v.page.name}>
      <header class="ps-page-head">
        {many ? <Checkbox checked={on} onChange={onPage} label={called} /> : called}
        {many && <IconButton icon={open ? "up" : "down"} label={open ? `Hide the buttons of ${v.page.name}` : `Show the buttons of ${v.page.name}`} expanded={open} onClick={() => setOpen(!open)} />}
      </header>
      {v.tied && <p class="pg-lead">{taken ? `It will not come up with ${v.tied.name}: your page “${taken}” does.` : v.tied.here ? `It comes up by itself when ${v.tied.name} is in front.` : `It comes up by itself with ${v.tied.name}, which is not in Mini here.`}</p>}
      {mine && (
        <Select label={`You already have a page called “${mine}”`} value={on ? how : "skip"} onChange={onHow}
          options={[{ value: "beside", label: on && name && !name.instead ? `Keep both. This one becomes “${name.name}”` : "Keep both, with a new name for this one" }, { value: "replace", label: "Replace mine with this one" }, { value: "skip", label: "Skip this one" }]}
          hint={on && how === "replace" ? (name?.instead ? "You can undo this right after." : "Another page in this file already replaces it, so this one is added beside it.") : undefined} />
      )}
      {open && (v.buttons.length ? <ul class="ps-buttons" id={id}>{v.buttons.map((b) => <ButtonRow key={b.button.id} b={b} via={via} on={ticked(b.button.id)} onTick={(y) => onButton(b.button.id, y)} />)}</ul> : <p class="pg-lead">There are no buttons on this page.</p>)}
    </section>
  );
}

function ButtonRow({ b, via, on, onTick }: { b: ButtonView; via: Via; on: boolean; onTick: (yes: boolean) => void }) {
  const many = b.steps.length > 1;
  return (
    <li class="ps-button" data-off={on ? undefined : ""}>
      <div class="ps-button-head">
        <Checkbox checked={on} onChange={onTick} label={<span class="ps-button-name"><span class="pg-mini pg-hue" data-tone={b.button.tone} aria-hidden="true"><Icon name={b.button.icon} size={14} /></span><strong>{b.button.label}</strong></span>} />
        <Marks effects={b.effects} />
      </div>
      {many ? <ol class="ps-steps">{b.steps.map((s, i) => <li key={i}><span class="ps-n" aria-hidden="true">{i + 1}</span><StepRow s={s} via={via} marks /></li>)}</ol> : <div class="ps-steps">{b.steps[0] && <StepRow s={b.steps[0]} via={via} />}</div>}
    </li>
  );
}

/** What it does to things, in words. */
export const Marks = ({ effects }: { effects: readonly Effect[] }) => {
  const list = effects.filter((e): e is Exclude<Effect, "none"> => e !== "none");
  return list.length ? <span class="ps-marks">{list.map((e) => <Pill key={e} kind={KIND[e]} icon={isRisky(e) ? "warn" : undefined}>{EFFECT_WORDS[e]}</Pill>)}</span> : null;
};

/** `own`: a step of one of the person's own buttons, not of a file. */
export function StepRow({ s, via, marks = false, own = false }: { s: StepView; via: Via; marks?: boolean; own?: boolean }) {
  return (
    <div class="ps-step" data-missing={s.missing ? "" : undefined}>
      <p class="ps-step-title"><AppGlyph app={s.app ?? null} size={14} via={via} /><span>{s.title}</span><span class="muted">{s.appName}</span></p>
      {marks && <Marks effects={s.effects.filter((e) => e !== "changes")} />}
      {s.missing && <p class="ps-why">{s.missing}{own ? "" : " The name is only what the file calls it."}</p>}
      {s.values.length > 0 && <dl class="ps-values">{s.values.map((x) => <div key={x.title}><dt>{x.title}</dt><dd><Value text={x.value} of={x.title} /></dd></div>)}</dl>}
      {s.asks.length > 0 && <p class="ps-note">Asks you for {listed(s.asks)} each time.</p>}
      {s.confirm && <p class="ps-note">Asks you first, each time.</p>}
      {s.left.length > 0 && <p class="ps-note">Left out, as it looks like a password or key: {listed(s.left)}.</p>}
      {s.dropped.length > 0 && <p class="ps-note">Left out, as {s.app?.name ?? s.appName} does not take it: {listed(s.dropped)}.</p>}
    </div>
  );
}
