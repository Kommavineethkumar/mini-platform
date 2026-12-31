// Settings › Shortcuts (design hub settings.html#hyper, flow SET-04): every action the bar can search, with its key,
// grouped by app. Find an action, record a new chord (a conflict is resolved while you press it), remove or reset a key.
// With the Hyper key lab on: a Hyper chord per action, Caps Lock as Hyper inside this window, and the Hyper map.
// A row of the launcher can have a key too: the person's own commands and the rows they gave an alias or a pin are listed first,
// under "Launcher", and "Set a keyboard shortcut" in a row's Actions menu opens this page recording one for it.
// The keys of the apps' own (@mini/types/appKeys) are listed under each app and change the same way; they work in that app only.
// The keyboard above the list (KeyboardMap.tsx) shows which keys are used and which are free.
// Gestures (Gestures.tsx) sit above the list: they run the same actions.
// The keys and the dispatch live in state/shortcuts.ts; the rules in state/shortcutsModel.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, ChipGroup, Field, Kbd, Segmented, Select, Toggle, personActed, settle } from "@mini/kit";
import { labHyper } from "../../state/labs";
import * as MINI from "@mini/types/appIds";
import { launcherApps } from "../../state/launcher";
import { shortcut as talkShortcut } from "../../frame/voice/hostState";
import { parseAccelerator } from "../../frame/voice/shortcut";
import { voiceAvailable } from "../../frame/voice/start";
import {
  activeBindings, mapButtonHeld, mapKeepLit, recordingChord, rowWantsKey, saveShortcutPrefs, shortcutOs, shortcutPrefs,
} from "../../state/shortcuts";
import {
  appBindings, appEntries, appKeysOn, assign, bindingOf, bindings, buildCatalog, canonical, checkChord, chordFromEvent, chordKeys, conflicts, defaultKeyOf, eventKey, findActions, formatChord, freeChords, groupCatalog,
  hyperKeys, isAppKey, isModifierKey, resetTo, spokenChord, type BindOpts, type CatalogEntry, type Check, type Os, type Overrides, type Slot,
} from "../../state/shortcutsModel";
import { keyForms, looksLikeKeys } from "../../state/shortcutsSheetModel";
import { loadCommands } from "../../frame/commandsLoader";
import { LAUNCHER_GROUP, cmdForRow, rowEntries } from "../../frame/picker/rowKeys";
import { launcherSettings, wireLauncherSettings } from "../../state/launcherSettings";
import { isTab } from "../common/rowKeys";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import type { PageProps } from "../common/shell";
import { KeyboardMap } from "./KeyboardMap";
import { MoreOptions, RowMenu, SectionHead, Setting, SettingGroup, useWanted } from "./SettingsUi";
import { Gestures } from "./Gestures";
import { useLauncherTitles } from "./launcherTitles";
import { isTyping, useSlashFind } from "./slashFind";
import { useRowMotion } from "../common/hooks";
import "./shortcuts.css";

const OS_NAME: Record<Os, string> = { mac: "macOS", windows: "Windows", linux: "Linux" };

/** What each platform needs for Caps Lock to be Hyper, and what works inside Mini today. */
export const HYPER_NOTES: Record<Os, string[]> = {
  mac: [
    "Inside Mini, the browser reports Caps Lock as a switch, so it works as a latch: press it once to start Hyper and again to end it.",
    "Holding it anywhere on your Mac needs Input Monitoring, asked for once. That is not wired yet.",
  ],
  windows: [
    "Inside Mini, hold Caps Lock and press a key.",
    "Anywhere in Windows needs a keyboard hook, with no admin rights. That is not wired yet. Windows gives Hyper W, X, P, O, T, Y, D, N and L to Office apps, so Mini leaves them alone.",
  ],
  linux: [
    "Inside Mini, hold Caps Lock and press a key.",
    "Anywhere on your desktop needs the XKB option caps:hyper on X11, or the GlobalShortcuts portal on Wayland. Without them it works inside Mini only. Neither is wired yet.",
  ],
};

export { isTyping };

/** The chips under Find: every action, only the ones with a key you changed, only the ones with no key. */
export type ShowOnly = "all" | "changed" | "noKey";
export const SHOW_ONLY: [ShowOnly, string][] = [["all", "All"], ["changed", "Changed by you"], ["noKey", "No key"]];

export function keepFor(only: ShowOnly, f: { changed: boolean; hasKey: boolean }): boolean {
  return only === "all" || (only === "changed" ? f.changed : !f.hasKey);
}

export function countShowOnly(list: { changed: boolean; hasKey: boolean }[]): Record<ShowOnly, number> {
  return { all: list.length, changed: list.filter((f) => f.changed).length, noKey: list.filter((f) => !f.hasKey).length };
}

/** The list as plain text: each app's name, then one line per action with its key, or "No key". */
export function cheatSheet(groups: [string, [string, string][]][]): string {
  return groups.map(([g, rows]) => [g, ...rows.map(([title, keys]) => `  ${title}: ${keys || "No key"}`)].join("\n")).join("\n\n");
}

/** The line under Find: how many actions there are, or how many match. */
export function countText(shown: number, total: number, q: string, filtered = false): string {
  if (!q.trim() && !filtered) return `${total} ${total === 1 ? "action" : "actions"}`;
  return shown ? `${shown} of ${total} ${total === 1 ? "action" : "actions"} match` : "";
}

/** Do the keys typed in Find ("cmd k", "ctrl+shift+a", "⌘K") name one of these chords? Words never do. */
export function keysMatch(q: string, chords: readonly string[], os: Os): boolean {
  if (!looksLikeKeys(q)) return false;
  const typed = q.toLowerCase().replace(/[\s+]+/g, "");
  return chords.some((c) => keyForms(c, os).some((f) => f.includes(typed)));
}

/** What a pressed chord does, in a sentence: the actions it runs, who has it instead, or that it is free. */
export function lookText(chord: string, runs: readonly string[], check: Check, titleOf: (cmd: string) => string, os: Os): string {
  const c = formatChord(chord, os);
  if (runs.length) return `${c} is the key for ${runs.join(" and ")}.`;
  if (check.kind === "reserved") return `${c} belongs to ${check.owner}. ${check.note}`;
  if (check.kind === "taken") return `${c} is the key for ${titleOf(check.by.cmd)}.`;
  return check.kind === "invalid" ? `No action uses ${c}. ${check.reason}` : `No action uses ${c}. It is free.`;
}

/** Two actions trade keys: `cmd` takes `chord` from `by`, which gets the key `cmd` had. */
export function swapKeys(before: Overrides, cmd: string, slot: Slot, chord: string, by: { cmd: string; slot: Slot }, o: BindOpts): Overrides {
  const had = bindingOf(before, cmd, slot, o);
  return assign(assign(before, cmd, slot, chord, o, by), by.cmd, by.slot, had, o);
}

/** What putting one action back would give it, for the row's menu: "Put back ⌘D", or that it had no key. */
export function putBackText(cmd: string, os: Os, own: Overrides[string] = {}): string {
  if (own.key === undefined && own.hyper !== undefined) return "Put back the Hyper shortcut";
  const def = defaultKeyOf(cmd, "key", os);
  return def ? `Put back ${formatChord(canonical(def, os) ?? def, os)}` : "Put back to no key";
}

/** The key each row showed last, by action and slot: the caps go while a new key is recorded, and come back with it. */
type Shown = Map<string, string | null>;

function Keys({ chord, os, id, shown }: { chord: string | null; os: Os; /** Which key of which action this is, to see that it is another one than before. */ id?: string; shown?: Shown }) {
  const ref = useRef<HTMLSpanElement>(null);
  // A key that a press just gave, took away or put back lands in its place, so the eye finds it when the recording box has gone.
  useLayoutEffect(() => {
    if (!id || !shown) return;
    const was = shown.get(id);
    shown.set(id, chord);
    if (was !== undefined && was !== chord && ref.current && personActed()) settle(ref.current, { scale: 0.85 });
  }, [id, chord]);
  if (!chord) return <span ref={ref} class="muted sc-none">No key</span>;
  return <span ref={ref} class="sc-keys" aria-label={spokenChord(chord, os)}>{chordKeys(chord, os).map((k, i) => <Kbd key={i}>{k}</Kbd>)}</span>;
}

/** The keys that start Voice, its own setting. They are heard before every other key, so no action can have them. Null without Voice. */
const talkChord = (os: Os): string | null => {
  const p = voiceAvailable() ? parseAccelerator(talkShortcut.value, os === "mac") : null;
  const c = p && chordFromEvent({ key: "", code: p.code, ctrlKey: p.ctrl, altKey: p.alt, shiftKey: p.shift, metaKey: p.meta }, os);
  return c ? canonical(c, os) : null;
};
const talkSaid = (chord: string, os: Os) => `${formatChord(chord, os)} starts Voice. Change that in Settings, Voice.`;

const EVERYWHERE = "";
const MINI_ONLY = "mini";
/** Whether the keyboard is drawn above the list, kept on this device. */
const BOARD_KEY = "mini.shortcuts.keyboard";
const readBoard = (): boolean => { try { return localStorage.getItem(BOARD_KEY) !== "off"; } catch { return true; } };
const keepBoard = (on: boolean): void => { try { localStorage.setItem(BOARD_KEY, on ? "on" : "off"); } catch { /* not kept */ } };

interface Recording { cmd: string; slot: Slot; message?: string; /** The chord that could not be had, for offering free ones near it. */ wanted?: string; taken?: Extract<Check, { kind: "taken" }> }

export function Shortcuts(props: PageProps) {
  const os = shortcutOs;
  const hyper = labHyper.value;
  const prefs = shortcutPrefs.value;
  const list = activeBindings.value;
  const [actions, setCatalog] = useState<CatalogEntry[] | null>(null);
  const [asked, setAsked] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const hyperAsked = useWanted("hyper-lab", "hyper-key", "hyper-caps", "hyper-hold", "hyper-lit");
  const [only, setOnly] = useState<ShowOnly>("all");
  // Which part the list shows: everything, Mini's own actions, or one app's keys.
  const [where, setWhere] = useState(EVERYWHERE);
  const [board, setBoard] = useState(() => readBoard());
  const [rec, setRec] = useState<Recording | null>(null);
  // Find by key: waiting for a press, then the chord that was pressed.
  const [looking, setLooking] = useState(false);
  const [pressed, setPressed] = useState<string | null>(null);
  const [notesOs, setNotesOs] = useState<Os>(os);
  const [status, setStatus] = useState("");
  const box = useRef<HTMLSpanElement>(null);
  const moveBtn = useRef<HTMLButtonElement>(null);
  const findBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void loadCommands().then((m) => {
      if (live) setCatalog(buildCatalog(m.PALETTE_COMMANDS, (n) => Object.hasOwn(m.COMMANDS, n), launcherApps.peek().map((a) => ({ id: a.id, name: a.manifest.name }))));
    }, () => { if (live) setCatalog(buildCatalog([], () => true, [])); });
    return () => { live = false; };
  }, []);
  useEffect(() => { wireLauncherSettings(); }, []);
  const entries = (names: ReadonlyMap<string, string>) => (actions ? rowEntries(launcherSettings.value, prefs.overrides, asked, actions, names) : []);
  const titles = useLauncherTitles(entries(new Map()).length > 0);
  // An app's own keys stand with "Open <app>", under its name.
  const own = appEntries(launcherApps.value.map((a) => ({ id: a.id, name: a.manifest.name })));
  const everything = actions && [...entries(titles), ...actions.flatMap((e) => (e.cmd.startsWith("open:") ? [e, ...own.filter((k) => `open:${k.app}` === e.cmd)] : [e]))];
  const inPart = (e: CatalogEntry) => !where || (where === MINI_ONLY ? !e.app && !e.cmd.startsWith("open:") : e.app === where || e.cmd === `open:${where}`);
  const catalog = everything && (where ? everything.filter(inPart) : everything);
  // A row's Actions menu asked for a key: list the row and record one, a moment later, once the launcher has closed and given the
  // keyboard back.
  const wanted = rowWantsKey.value;
  const recordSoon = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(recordSoon.current), []);
  useEffect(() => {
    if (!wanted || !actions) return;
    rowWantsKey.value = null;
    setAsked((l) => (l.includes(wanted) ? l : [...l, wanted]));
    setQ(""); setOnly("all"); setWhere(EVERYWHERE); setRec(null); setLooking(false); setPressed(null);
    const cmd = cmdForRow(wanted, (c) => actions.some((e) => e.cmd === c));
    clearTimeout(recordSoon.current);
    recordSoon.current = setTimeout(() => { setRec({ cmd, slot: "key" }); say("Press the new shortcut. Esc cancels."); }, 80);
  }, [wanted, actions]);
  // No key runs anything while a chord is being recorded; leaving the page ends recording and the lit map.
  useEffect(() => { recordingChord.value = !!rec || looking; }, [rec, looking]);
  useEffect(() => () => { recordingChord.value = false; mapKeepLit.value = false; mapButtonHeld.value = false; }, []);
  // "/" anywhere on the page jumps to Find an action. Typing in a field keeps its "/".
  useSlashFind(findBox, () => recordingChord.peek());
  useEffect(() => { if (rec && !rec.taken) box.current?.focus(); else if (rec?.taken) moveBtn.current?.focus(); }, [rec?.cmd, rec?.slot, !!rec?.taken]);
  // Recording over (saved, cancelled, or the same key again): the box goes, so the keyboard returns to the row's Record button. Not
  // when it is already on something else, as after a Tab out of the box.
  const recWas = useRef<string>();
  useLayoutEffect(() => {
    const was = recWas.current;
    recWas.current = rec?.cmd;
    if (rec || !was) return;
    const row = findBox.current?.closest(".set-group")?.querySelector<HTMLElement>(`.sc-row[data-cmd="${CSS.escape(was)}"]`), a = document.activeElement;
    if (row && (!a || a === document.body || row.contains(a))) row.querySelector<HTMLElement>(".sc-ctl button")?.focus();
  }, [rec?.cmd]);

  // Find by key takes the keyboard while it waits, and gives it back to its button afterwards.
  const lookWas = useRef(false);
  useLayoutEffect(() => {
    const was = lookWas.current;
    lookWas.current = looking;
    if (looking) { findBox.current?.querySelector<HTMLElement>(".sc-look-box")?.focus(); return; }
    const a = document.activeElement;
    if (was && (!a || a === document.body)) findBox.current?.querySelector<HTMLElement>(".sc-look-btn")?.focus();
  }, [looking]);

  const opts = { os, hyper };
  const appChords = useMemo(() => new Map([...new Set(own.map((e) => e.app!))].flatMap((id) => appBindings(prefs.overrides, id, os)).map((b): [string, string[]] => [b.cmd, [b.chord]])), [prefs.overrides, own.length, os]);
  const nameOf = (e: CatalogEntry) => (e.app ? `${e.title} in ${e.group}` : e.title);
  const titleOf = (cmd: string) => { const e = everything?.find((x) => x.cmd === cmd); return e ? nameOf(e) : cmd; };
  const chordsOf = (cmd: string) => isAppKey(cmd) ? appChords.get(cmd) ?? [] : [bindingOf(prefs.overrides, cmd, "key", opts), bindingOf(prefs.overrides, cmd, "hyper", opts)].filter((c): c is string => !!c);
  const keyText = (cmd: string) => chordsOf(cmd).map((c) => formatChord(c, os)).join(" ");
  const say = (text: string) => setStatus(text);

  const save = async (overrides: typeof prefs.overrides, done: string, undo?: typeof prefs.overrides) => {
    const ok = await saveShortcutPrefs({ ...shortcutPrefs.peek(), overrides });
    if (!ok) return;
    say(done);
    props.toast(done, undo ? { label: "Undo", run: () => { void saveShortcutPrefs({ ...shortcutPrefs.peek(), overrides: undo }).then((back) => { if (back) say("Undone."); }); } } : undefined);
  };

  const finish = (r: Recording, chord: string, moveFrom?: { cmd: string; slot: Slot }) => {
    const before = shortcutPrefs.peek().overrides;
    const next = assign(before, r.cmd, r.slot, chord, opts, moveFrom);
    setRec(null);
    const moved = moveFrom ? ` ${titleOf(moveFrom.cmd)} has no key now.` : "";
    // One of Mini's keys that an app has too: there the press stays the app's.
    const theirs = isAppKey(r.cmd) ? [] : [...new Set(appKeysOn(chord, next, os).map((b) => everything?.find((e) => e.cmd === b.cmd)?.group).filter((g): g is string => !!g))];
    const inside = theirs.length ? ` In ${theirs.length > 2 ? `${theirs[0]} and ${theirs.length - 1} other apps` : theirs.join(" and ")} it keeps doing what it does there.` : "";
    void save(next, `${titleOf(r.cmd)} is now ${formatChord(chord, os)}.${moved}${inside}`, before);
  };

  /** The key asked for goes here, and the action that had it takes this one's old key, so neither is left without. */
  const swap = (r: Recording, chord: string, by: { cmd: string; slot: Slot }, had: string) => {
    const before = shortcutPrefs.peek().overrides;
    setRec(null);
    void save(swapKeys(before, r.cmd, r.slot, chord, by, opts), `${titleOf(r.cmd)} is now ${formatChord(chord, os)}, and ${titleOf(by.cmd)} is ${formatChord(had, os)}.`, before);
  };

  const cancelRecord = () => { setRec(null); say("Recording cancelled. The key did not change."); };
  const onRecordKey = (e: KeyboardEvent) => {
    if (!rec) return;
    if (isTab(e) && !e.ctrlKey && !e.metaKey && !e.altKey) return; // Tab moves on, as everywhere
    e.preventDefault(); e.stopPropagation();
    if (e.repeat || isModifierKey(e)) return;
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { cancelRecord(); return; }
    const key = eventKey(e);
    const chord = rec.slot === "hyper" ? (key ? `Hyper+${key}` : null) : chordFromEvent(e, os, false);
    if (!chord) return;
    if (canonical(chord, os) === talkChord(os)) {
      const m = `${talkSaid(chord, os)} Press another.`;
      setRec({ ...rec, message: m, taken: undefined, wanted: chord }); say(m);
      return;
    }
    const c = checkChord(chord, rec.cmd, rec.slot, shortcutPrefs.peek().overrides, opts);
    if (c.kind === "ok") finish(rec, c.chord);
    else if (c.kind === "same") { setRec(null); say(`${formatChord(c.chord, os)} is already its key.`); }
    else if (c.kind === "invalid") { setRec({ ...rec, message: c.reason, taken: undefined, wanted: chord }); say(c.reason); }
    else if (c.kind === "reserved") {
      const m = `${formatChord(c.chord, os)} belongs to ${c.owner}. ${c.note} Press another.`;
      setRec({ ...rec, message: m, taken: undefined, wanted: c.chord }); say(m);
    } else if (c.kept) {
      const m = `${formatChord(c.chord, os)} is ${titleOf(c.by.cmd)}${isAppKey(c.by.cmd) ? ", which cannot be changed" : ", which works inside apps too"}. Press another.`;
      setRec({ ...rec, message: m, taken: undefined, wanted: c.chord }); say(m);
    } else {
      const m = `${formatChord(c.chord, os)} is set for ${titleOf(c.by.cmd)}.`;
      setRec({ ...rec, message: m, taken: c, wanted: c.chord }); say(`${m} Move it here${c.by.slot === rec.slot && bindingOf(shortcutPrefs.peek().overrides, rec.cmd, rec.slot, opts) ? ", swap the two" : ""}, or pick another.`);
    }
  };

  const stopLooking = () => { setLooking(false); say("Find by key cancelled."); };
  const toggleLook = () => {
    if (looking) { stopLooking(); return; }
    setQ(""); setOnly("all"); setPressed(null); setRec(null); setLooking(true);
    say("Press the keys to find what they do. Esc cancels.");
  };
  const onLookKey = (e: KeyboardEvent) => {
    if (isTab(e) && !e.ctrlKey && !e.metaKey && !e.altKey) return; // Tab moves on, as everywhere
    e.preventDefault(); e.stopPropagation();
    if (e.repeat || isModifierKey(e)) return;
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { stopLooking(); return; }
    const chord = chordFromEvent(e, os, false);
    if (!chord) return;
    const c = canonical(chord, os) ?? chord;
    setPressed(c); setLooking(false); say(saidOf(c));
  };

  const startRecord = (cmd: string, slot: Slot) => { setLooking(false); setRec({ cmd, slot }); say(slot === "hyper" ? `Recording a Hyper shortcut for ${titleOf(cmd)}. Press a key. Esc cancels.` : `Recording a key for ${titleOf(cmd)}. Press the new shortcut. Esc cancels.`); };
  const removeKey = (cmd: string, slot: Slot) => { const before = prefs.overrides; void save(assign(before, cmd, slot, null, opts), `${titleOf(cmd)} has no ${slot === "hyper" ? "Hyper shortcut" : "key"} now.`, before); };
  const resetOne = (cmd: string) => {
    const before = prefs.overrides, next = resetTo(before, cmd);
    // Its default may be someone else's key by now: said at once, and listed under Conflicts, where it can be put right.
    const key = bindingOf(next, cmd, "key", opts);
    const at = everything?.find((e) => e.cmd === cmd)?.app;
    const also = key ? (at ? appBindings(next, at, os) : bindings(next, opts)).find((b) => b.chord === key && b.cmd !== cmd) : undefined;
    void save(next, `${titleOf(cmd)} is back to its default key.${also ? ` ${titleOf(also.cmd)} uses it too: see Conflicts.` : ""}`, before);
  };
  const resetAll = () => { const before = prefs.overrides; void save(resetTo(before), "Every key is back to its default.", before); };

  // Two keys of one app clash; the same key in two apps does not.
  const clash = [...conflicts(list), ...[...new Set(own.map((e) => e.app!))].flatMap((id) => conflicts(appBindings(prefs.overrides, id, os)))];
  const usesOf = useMemo(() => {
    const m = new Map<string, CatalogEntry[]>();
    for (const e of catalog ?? []) for (const c of chordsOf(e.cmd)) m.set(c, [...(m.get(c) ?? []), e]);
    return m;
  }, [prefs.overrides, everything?.length, where, hyper, appChords]);
  /** Mini's own action on a chord: it works in every app, so an app cannot have the key. */
  const miniOn = (chord: string) => { const b = list.find((x) => x.chord === chord); return b && titleOf(b.cmd); };
  const runsOf = (chord: string) => (catalog ?? []).filter((e) => chordsOf(e.cmd).includes(chord));
  const saidOf = (chord: string) => chord === talkChord(os) ? talkSaid(chord, os) : lookText(chord, runsOf(chord).map(nameOf), checkChord(chord, "", "key", prefs.overrides, opts), titleOf, os);
  const byWords = new Set(catalog ? findActions(catalog, q, keyText) : []);
  const found = pressed ? runsOf(pressed) : (catalog ?? []).filter((e) => byWords.has(e) || keysMatch(q, chordsOf(e.cmd), os));
  const facts = (e: CatalogEntry) => ({ changed: !!prefs.overrides[e.cmd], hasKey: e.fixed || !!bindingOf(prefs.overrides, e.cmd, "key", opts) });
  const tally = countShowOnly(found.map(facts));
  const shown = found.filter((e) => keepFor(only, facts(e)));
  const groups = groupCatalog(shown);
  // A chip picked settles the list; a key removed or reset under Changed or No key takes its row out of what is shown.
  const rowsBox = useRef<HTMLDivElement>(null);
  const lastKeys = useRef<Shown>(new Map());
  useRowStops(() => rowsBox.current, ".sc-row", shown.length > STOPS_FROM);
  useRowMotion(rowsBox, catalog ? groups.flatMap(([, rows]) => rows.map((e) => e.cmd)) : undefined, { view: `${only}|${q}|${pressed ?? ""}`, layout: rec ? `${rec.cmd}|${rec.slot}|${rec.message ?? ""}` : "" });

  // A plain-text sheet of what the list shows, by app, to paste in a note or send to someone.
  const copyList = async () => {
    const text = cheatSheet(groups.map(([g, rows]) => [g, rows.map((e) => [e.title, keyText(e.cmd)] as [string, string])]));
    try {
      await navigator.clipboard.writeText(text);
      const n = shown.length;
      say(`Copied ${n} ${n === 1 ? "action" : "actions"} and their keys.`);
      props.toast(`Copied ${n} ${n === 1 ? "action" : "actions"} and their keys.`);
    } catch { say("Mini could not copy to the clipboard."); props.toast("Mini could not copy to the clipboard.", undefined, "error"); }
  };

  const recorder = (r: Recording) => (
    <div class="sc-rec">
      <span ref={box} class="inp sc-rec-box" tabIndex={0} role="textbox" aria-readonly="true"
        aria-label={r.slot === "hyper" ? `Press a key for the Hyper shortcut of ${titleOf(r.cmd)}` : `Press the new shortcut for ${titleOf(r.cmd)}`}
        aria-describedby="sc-rec-help" onKeyDown={onRecordKey as never}
        onBlur={(e) => { const to = e.relatedTarget as Node | null; if (!to || !(e.currentTarget as HTMLElement).closest(".sc-row")?.contains(to)) setRec((cur) => (cur && !cur.taken ? null : cur)); }}>
        {r.slot === "hyper" ? "Hyper + press a key" : "Press the keys"}
      </span>
      <Button size="sm" onClick={() => setRec(null)}>Cancel</Button>
    </div>
  );

  const row = (e: CatalogEntry) => {
    const key = e.fixed ? chordsOf(e.cmd)[0] ?? null : bindingOf(prefs.overrides, e.cmd, "key", opts);
    const hk = bindingOf(prefs.overrides, e.cmd, "hyper", opts);
    const changed = !!prefs.overrides[e.cmd], hyperHere = hyper && !e.app;
    const lost = clash.find((x) => x.others.some((o) => o.cmd === e.cmd));
    const alt = rec?.cmd === e.cmd && rec.slot === "key" && rec.wanted ? freeChords(e.cmd, e.title, rec.wanted, prefs.overrides, opts).filter((c) => c !== talkChord(os)) : [];
    const recHere = rec?.cmd === e.cmd ? rec : null;
    const had = recHere?.slot === "hyper" ? hk : key;
    return (
      <div key={e.cmd} class="set-row sc-row" data-flip-key={e.cmd} data-cmd={e.cmd} data-setting={`key.${e.cmd}`} data-recording={recHere ? "" : undefined}>
        <div class="tx">
          <div class="ti">{e.title}{changed && <span class="set-changed sc-changed" title="Changed from default"><span class="sr-only"> Changed from default</span></span>}</div>
          {lost ? <div class="su sc-warn">Also set for {titleOf(lost.winner.cmd)}, which wins. Record a new key.</div> : e.sub && <div class="su">{e.sub}</div>}
          {recHere?.message && <div class="su sc-msg" id="sc-rec-help">{recHere.message}</div>}
          {recHere && !recHere.message && <div class="su sc-msg" id="sc-rec-help">{recHere.slot === "hyper" ? "Press a key; Hyper is added for you. Esc cancels." : "Press the new shortcut. Esc cancels."}</div>}
          {recHere?.taken && (
            // No key runs anything while this waits (recordingChord), so Escape and leaving the row end it, as they do in the box.
            <div class="sc-taken" role="group" aria-label="Resolve the conflict"
              onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); cancelRecord(); } }}
              onFocusOut={(e) => { const to = e.relatedTarget as Node | null; if (to && !e.currentTarget.closest(".sc-row")?.contains(to)) setRec((cur) => (cur?.taken ? null : cur)); }}>
              <button type="button" class="btn primary sm" ref={moveBtn} onClick={() => finish(recHere, recHere.taken!.chord, recHere.taken!.by)}>Move it here</button>
              {had && recHere.taken.by.slot === recHere.slot && <Button size="sm" title={`${titleOf(recHere.taken.by.cmd)} gets ${formatChord(had, os)}`} onClick={() => { if (recHere.taken) swap(recHere, recHere.taken.chord, recHere.taken.by, had); }}>Swap keys</Button>}
              <Button size="sm" onClick={() => setRec({ cmd: recHere.cmd, slot: recHere.slot })}>Pick another</Button>
            </div>
          )}
          {recHere && alt.length > 0 && (
            <div class="sc-free" role="group" aria-label="Free keys you could use">
              <span class="muted">Free:</span>
              {alt.map((c) => <button key={c} type="button" class="sc-free-key" aria-label={`Use ${spokenChord(c, os)}`} onMouseDown={(ev) => ev.preventDefault()} onClick={() => finish(recHere, c)}>{chordKeys(c, os).map((k, i) => <Kbd key={i} silent>{k}</Kbd>)}</button>)}
            </div>
          )}
        </div>
        {recHere && !recHere.taken ? recorder(recHere) : (
          <div class="sc-ctl">
            <span class="sc-col"><Keys chord={key} os={os} id={`${e.cmd}:key`} shown={lastKeys.current} /></span>
            {e.fixed && <span class="sc-fixed muted" title={e.app === MINI.browser ? "It works on web pages too, so it stays as it is" : "Every app has this key, so it stays as it is"}>Fixed</span>}
            {!e.fixed && <>
            {hyper && <span class="sc-col sc-hcol"><Keys chord={hk} os={os} id={`${e.cmd}:hyper`} shown={lastKeys.current} /></span>}
            <Button size="sm" label={`Record a key for ${e.title}`} onClick={() => startRecord(e.cmd, "key")}>Record</Button>
            {/* One button per row: the Hyper shortcut is recorded from More, and More leaves out "Record a key", which the button already is. */}
            {(hyperHere || !!key || changed) && <RowMenu label={`More for ${e.title}`} items={[
              ...(hyperHere ? [{ text: "Record a Hyper shortcut", icon: "plus", run: () => startRecord(e.cmd, "hyper") }] : []),
              ...(key ? [{ text: "Remove key", icon: "x", run: () => removeKey(e.cmd, "key") }] : []),
              ...(hyper && hk ? [{ text: "Remove Hyper shortcut", icon: "x", run: () => removeKey(e.cmd, "hyper") }] : []),
              ...(changed ? [{ text: putBackText(e.cmd, os, prefs.overrides[e.cmd]), icon: "refresh", run: () => resetOne(e.cmd) }] : []),
            ]} />}
            {!(hyperHere || !!key || changed) && <span class="sc-menu-gap" aria-hidden="true" />}
            </>}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <SectionHead title="Shortcuts" sub="Everything Mini and its apps can do from the keyboard. Find an action and change its key." />
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{status}</span>
      {clash.length > 0 && (
        <SettingGroup id="shortcut-conflicts" title="Conflicts" sub="The same keys do more than one thing. The one you set wins.">
          {clash.map((c) => {
            // One at a time: with this one settled, the next is offered.
            const lost = c.others[0];
            return (
              <div key={`${c.chord}|${c.winner.cmd}`} class="set-row">
                <div class="tx"><div class="ti"><Keys chord={c.chord} os={os} /></div><div class="su">{titleOf(c.winner.cmd)} wins over {c.others.map((o) => titleOf(o.cmd)).join(", ")}.</div></div>
                {lost && <div class="set-acts">
                  <Button size="sm" onClick={() => { setQ(""); setOnly("all"); setWhere(EVERYWHERE); setPressed(null); startRecord(lost.cmd, lost.slot); }}>Record a new key for {titleOf(lost.cmd)}</Button>
                  <Button size="sm" kind="ghost" label={`Clear the key of ${titleOf(lost.cmd)}`} onClick={() => removeKey(lost.cmd, lost.slot)}>Clear it</Button>
                </div>}
              </div>
            );
          })}
        </SettingGroup>
      )}

      {/* Its lab is offered in Labs. Here, with the lab off, only a search or a link for it shows the way there. */}
      {(hyper || hyperAsked) && <SettingGroup id="hyper-key" title={hyper ? "A spare key for shortcuts" : undefined} sub={hyper ? `The Hyper key: ${hyperKeys(os)} held together. Almost nothing else uses it.` : undefined}>
        {hyper ? (
          <>
            <Setting id="hyper-caps" title="Caps Lock is Hyper" sub={`Hold Caps Lock instead of ${hyperKeys(os)}. Typing in capitals then needs Shift.`}
              control={<Toggle label="Caps Lock is Hyper" on={prefs.capsHyper} onChange={(v) => { void saveShortcutPrefs({ ...shortcutPrefs.peek(), capsHyper: v }).then((ok) => { if (ok) say(v ? "Caps Lock is Hyper inside Mini." : "Caps Lock is Caps Lock again."); }); }} />} />
            <MoreOptions name="hyper-notes" summary="How it works on your computer"><div class="sc-notes">
              <Segmented<Os> label="Notes for" value={notesOs} onChange={setNotesOs} items={(["mac", "windows", "linux"] as Os[]).map((v) => ({ value: v, label: OS_NAME[v] }))} />
              <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
                {HYPER_NOTES[notesOs].map((n) => <p key={n}>{n}</p>)}
                <p>Mini never changes another app's keys, and {notesOs === "mac" ? "holding ⌥ alone is never used: it shows the command behind an action" : notesOs === "linux" ? "holding Alt alone is never used: desktops move windows with it" : "Alt alone is never used: apps open their menus with it"}.</p>
              </div>
            </div></MoreOptions>
            <Setting id="hyper-hold" title="Show the shortcut map" sub="Hold this, or the Hyper key, and each shortcut lights up on the part of the window it acts on."
              control={<button type="button" class="btn sm" aria-pressed={mapButtonHeld.value}
                onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); mapButtonHeld.value = true; }}
                onPointerUp={() => { mapButtonHeld.value = false; }} onPointerCancel={() => { mapButtonHeld.value = false; }}
                onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); mapButtonHeld.value = true; } }}
                onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") mapButtonHeld.value = false; }}
                onBlur={() => { mapButtonHeld.value = false; }}>Press and hold</button>} />
            <Setting id="hyper-lit" title="Keep the map lit" sub="Keep the map on while this page is open."
              control={<Toggle label="Keep the map lit" on={mapKeepLit.value} onChange={(v) => { mapKeepLit.value = v; say(v ? "The Hyper map is lit." : "The Hyper map is off."); }} />} />
          </>
        ) : (
          <Setting id="hyper-lab" title="A spare key for shortcuts" sub="Caps Lock becomes one extra key. Turn it on in Labs."
            control={<Button onClick={() => props.navigate("settings", { section: "labs", row: "lab-hyper" })}>Open Labs</Button>} />
        )}
      </SettingGroup>}

      <Gestures catalog={actions && [...entries(titles), ...actions]} toast={(text) => props.toast(text)} />

      <SettingGroup id="shortcuts-list" title="Actions" sub="Grouped by app. Press Record, then the keys you want.">
        <div role="search" class="sc-find" data-setting="find-action" ref={findBox}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            if (looking) { e.preventDefault(); e.stopPropagation(); stopLooking(); }
            else if ((q || pressed) && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); e.stopPropagation(); setQ(""); setPressed(null); say("Find cleared."); }
          }}
          onMouseDown={(e) => { if (looking && (e.target as HTMLElement).closest(".sc-look-btn")) e.preventDefault(); /* Cancel takes the press before the box loses the keyboard */ }}
          onFocusOut={(e) => { const to = e.relatedTarget as Node | null; if (!to || !e.currentTarget.contains(to)) setLooking(false); }}>
          <div class="sc-find-f">
            {looking ? (
              // biome-ignore lint/a11y/useSemanticElements: it hears a chord, which a text field would type or act on
              <span class="inp sc-rec-box sc-look-box" tabIndex={0} role="textbox" aria-readonly="true" aria-label="Press the keys to find what they do" onKeyDown={onLookKey as never}>Press the keys</span>
            ) : (
              <Field ariaLabel="Find an action" placeholder="Find an action" icon="search" value={q} onInput={(v) => { setQ(v); setPressed(null); }}
                trailing={q ? undefined : <span class="sc-slash" title="Press / to find an action" aria-hidden="true"><Kbd>/</Kbd></span>} />
            )}
          </div>
          {own.length > 0 && !looking && <Select ariaLabel="Show the keys of" width={220} value={where} onChange={(v) => { setWhere(v); setPressed(null); setRec(null); }}
            options={[{ value: EVERYWHERE, label: "Everywhere" }, { value: MINI_ONLY, label: "Mini itself" }, ...[...new Map(own.map((e) => [e.app!, e.group]))].map(([value, label]) => ({ value, label }))]} />}
          <Button class="sc-look-btn" title="Press a key to see what it does" onClick={toggleLook}>{looking ? "Cancel" : "Find by key"}</Button>
        </div>
        {catalog && board && <KeyboardMap os={os} uses={(c) => (usesOf.get(c) ?? []).map((e) => (where ? e.title : nameOf(e)))} mini={where && where !== MINI_ONLY ? miniOn : undefined}
          picked={pressed} quiet={!!rec || looking}
          onPick={(c) => { setRec(null); setLooking(false); setQ(""); setOnly("all"); if (c === pressed) { setPressed(null); say("Showing every action."); } else { setPressed(c); say(saidOf(c)); } }} />}
        {pressed && catalog && (
          <div class="sc-look">
            <Chip onRemove={() => { setPressed(null); say("Showing every action."); }} removeLabel="Show every action">{formatChord(pressed, os)}</Chip>
            <span>{saidOf(pressed)}</span>
          </div>
        )}
        {catalog && !pressed && (
          <div class="sc-count-row">
            {(tally.changed > 0 || tally.noKey > 0 || only !== "all") && (
              <ChipGroup label="Show" class="sc-chips">
                {SHOW_ONLY.filter(([v]) => v === "all" || v === only || tally[v] > 0).map(([v, label]) => (
                  <Chip key={v} pressed={only === v} count={tally[v]} onClick={() => { setOnly(v); say(v === "all" ? "Showing every action." : `Showing only actions with ${v === "changed" ? "a key you changed" : "no key"}.`); }}>{label}</Chip>
                ))}
              </ChipGroup>
            )}
            <div class={`sc-count muted${q.trim() || only !== "all" ? "" : " sr-only"}`} aria-live="polite">{countText(shown.length, catalog.length, q, only !== "all")}</div>
            <Button size="sm" kind="ghost" icon="keyboard" expanded={board} onClick={() => { keepBoard(!board); setBoard(!board); }}>{board ? "Hide keyboard" : "Show keyboard"}</Button>
            {shown.length > 0 && <Button size="sm" kind="ghost" icon="copy" onClick={() => void copyList()}>{q.trim() || only !== "all" ? "Copy these" : "Copy list"}</Button>}
          </div>
        )}
        {/* Where a key works is worth knowing once, not every time the list is read: one press away. */}
        <details class="set-disc sc-where">
          <summary>Where a key works</summary>
          <ul>
            <li>The standard keys for jumping to a workspace, making a group and full screen work inside an app or a page too.</li>
            <li>A workspace, group or sidebar key you change works inside an app and on a web page too.</li>
            <li>An app's own keys work in that app, wherever it is open. A key you change there works at once.</li>
            <li>Other keys you change work while the sidebar or Mini's own window has the keyboard.</li>
          </ul>
        </details>
        {catalog && !pressed && !shown.length && (q.trim() || only === "all"
          ? <div class="muted sc-pad" role="status">No action matches “{q.trim()}”{only === "all" ? "" : " here"}. Try “pane”, “agent” or “room”.</div>
          : <div class="muted sc-pad" role="status">{only === "changed" ? "No key is changed." : "Every action has a key."} <button type="button" class="btn ghost sm" onClick={() => setOnly("all")}>Show all</button></div>)}
        {catalog && hyper && shown.length > 0 && <div class="sc-head" aria-hidden="true"><span>Action</span><span class="sc-col">Key</span><span class="sc-col sc-hcol">Hyper</span><span class="btn sm sc-head-rec">Record</span><span class="sc-menu-gap" /></div>}
        <div ref={rowsBox}>
        {groups.map(([g, rows]) => (
          <div key={g} class="sc-group" role="group" aria-label={g}>
            <h3 class="sc-gt">{g}</h3>
            {g === LAUNCHER_GROUP && <div class="muted sc-pad">Rows you made or changed. A key opens the command bar and picks the row.</div>}
            {rows.map(row)}
          </div>
        ))}
        </div>
      </SettingGroup>

      <SettingGroup id="shortcuts-reset">
        <Setting id="shortcuts-reset-all" title="Reset every key" sub={Object.keys(prefs.overrides).length ? `${Object.keys(prefs.overrides).length} ${Object.keys(prefs.overrides).length === 1 ? "action has" : "actions have"} a key you changed.` : "Every key is its default."}
          control={<Button disabled={!Object.keys(prefs.overrides).length} onClick={resetAll}>Reset all</Button>} />
      </SettingGroup>
      {hyper && !prefs.capsHyper && <Banner role="note">Hold {hyperKeys(os)} together for Hyper, or turn on Caps Lock is Hyper above.</Banner>}
    </>
  );
}
