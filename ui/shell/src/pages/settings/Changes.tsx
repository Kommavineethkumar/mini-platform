// Settings › General › Changes: what changed in Settings, when, from what to what, with Undo on each. It can be narrowed to one part of
// Settings or one app, and one part can be put back to how Mini came, with one Undo. The list is kept by settingsHistory.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Field, Icon, Select } from "@mini/kit";
import { apps } from "../../state/store";
import { clock, dayHeading } from "../common/format";
import { useRowMotion } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { AppIcon, Loading } from "../common/ui";
import { ORDER, type Value } from "./changedModel";
import { navItemOf, sectionPath } from "./nav";
import { clearHistory, history, historyFacts, historyRows, putRow, refreshHistory, wireSettingsHistory, type HistoryRow } from "./settingsHistory";
import { EVERYTHING, KEEP_DAYS, byDay, narrowTo, scopeOf, type Change } from "./settingsHistoryModel";
import { SectionHead, SettingGroup } from "./SettingsUi";
import "./changes.css";

/** Rows drawn before "Show older". */
const PAGE = 25;
const NEVER_KEPT = "Passwords, keys, tokens and anything you type are never kept here. Only switches and choices are.";
const NOT_HERE = "Not followed: permissions, the lock, the vault, models, theme packs and anything your organisation set.";

interface Back { id: string; title: string; to: Value; from: Value }

export function Changes({ navigate, toast }: PageProps) {
  const [scope, setScope] = useState(EVERYTHING);
  const [words, setWords] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState<{ text: string; undo?: readonly Back[] }>();
  // Look at once: what was changed a moment ago is on the list when the page opens.
  useEffect(() => { wireSettingsHistory(); void refreshHistory().catch(() => {}); }, []);
  const nameOf = (id: string) => apps.value.find((a) => a.id === id)?.manifest.name ?? historyFacts.value?.apps.find((a) => a.id === id)?.name ?? "An app that is not here now";
  const placeOf = (c: Pick<Change, "app" | "section">) => (c.app ? nameOf(c.app) : sectionPath(c.section) ?? "Settings");
  const read = historyFacts.value !== null;
  const rows = historyRows(), now = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const list = history.value.list;
  const picked = narrowTo(list, scope, words, placeOf), few = picked.slice(0, shown);

  // Every part that has a change in the list, or something that is not how Mini came.
  const off = new Map<string, HistoryRow[]>();
  for (const r of rows) { const v = r.value(); if (v !== null && v !== r.dflt() && r.section !== "labs") off.set(scopeOf(r), [...(off.get(scopeOf(r)) ?? []), r]); }
  const parts = [...new Set([...list.map(scopeOf), ...off.keys()])];
  const partName = (s: string) => (s.startsWith("app:") ? nameOf(s.slice(4)) : sectionPath(s) ?? s);
  const own = parts.filter((s) => !s.startsWith("app:")).sort((a, b) => rank(a) - rank(b));
  const ofApps = parts.filter((s) => s.startsWith("app:")).sort((a, b) => partName(a).localeCompare(partName(b)));
  const options = [{ value: EVERYTHING, label: "All of Settings and apps" }, ...[...own, ...ofApps].map((s) => ({ value: s, label: partName(s) }))];

  const box = useRef<HTMLDivElement>(null);
  useRowMotion(box, few.map((c) => c.key), { selector: ".chs-row", view: `${scope}\n${words}` });

  const put = async (what: readonly Back[], key: string): Promise<Back[]> => {
    setBusy(key);
    const done: Back[] = [];
    // One at a time: several of them are written to the same place.
    for (const b of what) if (await putRow(b.id, b.to)) done.push(b);
    setBusy(undefined);
    return done;
  };
  const undo = async (c: Change) => {
    const [done] = await put([{ id: c.id, title: c.title, to: c.from, from: c.to }], c.key);
    if (done) toast(`${c.title} is ${c.was} again.`);
  };
  const reset = async (s: string, of: readonly HistoryRow[]) => {
    const what = of.map((r): Back => ({ id: r.id, title: r.title, to: r.dflt(), from: r.value() ?? r.dflt() }));
    const done = await put(what, s), not = what.length - done.length;
    setSaid({ text: `${done.length ? `${partName(s)}: ${count(done.length, "setting")} back to how ${s.startsWith("app:") ? "it" : "Mini"} came.` : ""}${not ? ` ${count(not, "setting")} could not be changed.` : ""}`.trim(), ...(done.length ? { undo: done } : {}) });
  };
  const takeBack = async (what: readonly Back[]) => {
    const done = await put(what.map((b) => ({ ...b, to: b.from, from: b.to })), "undo");
    setSaid({ text: done.length === what.length ? "Your settings are as you had them." : `${count(what.length - done.length, "setting")} could not be changed.` });
  };
  const clear = () => { const back = clearHistory(); toast("The list of changes is cleared.", { label: "Undo", run: back }); };
  const open = (c: Change) => (c.app ? navigate("library", { appId: c.app, section: "settings", row: c.row, at: Date.now() }) : navigate("settings", { section: c.section, row: c.row, rowAt: Date.now() }));

  const resets = (scope ? [scope] : [...own, ...ofApps]).filter((s) => off.get(s)?.length);
  return (
    <>
      <SectionHead title="Changes" sub={`What changed in Settings and in your apps' settings, for ${KEEP_DAYS} days. Kept on this computer.`} />
      <SettingGroup id="settings-changes" title="Recent changes">
        {(list.length > 0 || resets.length > 0) && (
          <div class="chs-bar">
            <div class="chs-find"><Field ariaLabel="Find a change" placeholder="Find a change" icon="search" value={words} onInput={(v) => { setWords(v); setShown(PAGE); }} width="100%" /></div>
            <Select ariaLabel="Show changes in" width={220} value={options.some((o) => o.value === scope) ? scope : EVERYTHING} onChange={(v) => { setScope(v); setShown(PAGE); }} options={options} />
          </div>
        )}
        <div ref={box}>
          {!read && !list.length ? <Loading rows={3} /> : byDay(few).map((d) => (
            <section key={dayHeading(d.at)} class="chs-day" aria-label={dayHeading(d.at)}>
              <h4>{dayHeading(d.at)}</h4>
              <ul>{d.changes.map((c) => <Row key={c.key} c={c} row={now.get(c.id)} place={placeOf(c)} busy={busy !== undefined} onUndo={() => void undo(c)} onOpen={() => open(c)} />)}</ul>
            </section>
          ))}
        </div>
        {picked.length > shown && <div class="chs-more"><Button size="sm" kind="ghost" onClick={() => setShown(shown + PAGE * 2)}>{`Show older (${picked.length - shown})`}</Button></div>}
        {read && !picked.length && (list.length
          ? <Empty icon="search" title="No change matches" sub="Try another word, or all of Settings." action={<Button kind="ghost" onClick={() => { setWords(""); setScope(EVERYTHING); }}>Show every change</Button>} />
          : <Empty icon="history" title="Nothing has changed yet" sub="Change a setting, and it shows here with its old and new value." />)}
      </SettingGroup>

      {(resets.length > 0 || said) && (
        <SettingGroup id="settings-reset-part" title="Put one part back" sub="Back to how it came. Everything else stays as it is.">
          <div class="chs-said" role="status">{said && <><span>{said.text}</span>{said.undo && <Button size="sm" disabled={busy !== undefined} onClick={() => void takeBack(said.undo ?? [])}>Undo</Button>}</>}</div>
          {resets.map((s) => {
            const of = off.get(s) ?? [];
            return (
              <div key={s} class="set-row" data-part={s}>
                <PartIcon scope={s} name={partName(s)} />
                <div class="tx"><div class="ti">{partName(s)}</div><div class="su">{`${count(of.length, "setting")} changed: ${few3(of.map((r) => r.title))}`}</div></div>
                <Button size="sm" disabled={busy !== undefined} label={`Reset ${partName(s)}`} onClick={() => void reset(s, of)}>{busy === s ? "Resetting…" : "Reset"}</Button>
              </div>
            );
          })}
        </SettingGroup>
      )}

      <SettingGroup id="settings-changes-kept">
        <div class="set-row">
          <Icon name="lock" size={16} />
          <div class="tx"><div class="ti">Secrets stay out of this list</div><div class="su">{NEVER_KEPT} {NOT_HERE}</div></div>
          {list.length > 0 && <Button size="sm" onClick={clear}>Clear the list</Button>}
        </div>
      </SettingGroup>
    </>
  );
}

/** General holds several pages: these two have a picture of their own. */
const TAB_ICON: Readonly<Record<string, string>> = { shortcuts: "keyboard", tabs: "window", labs: "wand" };
const rank = (s: string) => { const i = ORDER.indexOf(s); return i < 0 ? ORDER.length : i; };
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const few3 = (names: readonly string[]) => (names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", "));

function PartIcon({ scope, name }: { scope: string; name: string }) {
  return scope.startsWith("app:") ? <AppIcon appId={scope.slice(4)} name={name} size={24} /> : <span class="chs-i" aria-hidden="true"><Icon name={TAB_ICON[scope] ?? navItemOf(scope)?.icon ?? "gear"} size={14} /></span>;
}

function Row({ c, row, place, busy, onUndo, onOpen }: { c: Change; row?: HistoryRow; place: string; busy: boolean; onUndo: () => void; onOpen: () => void }) {
  const value = row?.value() ?? (c.id.startsWith("key:") ? "" : null);
  // Changed again since: Undo would skip those steps, so the button says what it does instead.
  const back = value === null ? "gone" : value === c.from ? "back" : value === c.to ? "undo" : "older";
  return (
    <li class="chs-row" data-flip-key={c.key} data-id={c.id}>
      <PartIcon scope={scopeOf(c)} name={place} />
      <span class="chs-tx">
        <span class="chs-t">{c.title}</span>
        <span class="chs-v"><span class="sr-only">From </span><s>{c.was}</s><Icon name="right" size={11} /><span class="sr-only"> to </span><b>{c.now}</b></span>
        <span class="chs-s"><time dateTime={new Date(c.at).toISOString()}>{c.noticed ? `Changed while Mini was closed, seen at ${clock(c.at)}` : clock(c.at)}</time> · <button type="button" class="chs-at" aria-label={`Show ${c.title} in ${place}`} onClick={onOpen}>{place}</button></span>
      </span>
      {back === "back" ? <span class="chs-s">Undone</span> : back === "gone" ? <span class="chs-s">Can’t be changed here now</span>
        : <Button size="sm" disabled={busy} label={`Set ${c.title} back to ${c.was}`} title={`Set it back to ${c.was}`} onClick={onUndo}>{back === "undo" ? "Undo" : "Set back"}</Button>}
    </li>
  );
}
