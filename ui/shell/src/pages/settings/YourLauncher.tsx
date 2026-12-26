// Settings › General › Your launcher: everything the person changed about the launcher (core setting `launcher`, CONTRACT
// § 3.17), in one place, each with its way back: their own commands, their own words, hidden rows, the apps that see what they type, the
// pins (PalettePins.tsx) and "Reset the launcher". They are made in the launcher itself (a row's Actions menu) or by the agent. A list with nothing in it
// is not drawn. Rows go by the launcher's own names (launcherTitles.ts).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, Toggle, formatShortcut } from "@mini/kit";
import { LAUNCHER_ALIAS_MAX, type LauncherChange, type LauncherOwnCommand, type LauncherSettings } from "@mini/types/launcherSettings";
import { answersOn, clearAnswers, keepAnswers, reloadAnswers } from "../../state/calcHistory";
import { launcherSearchOf } from "@mini/types/launcher";
import { shellAppActions } from "../../state/nativeAppMenu";
import { changeLauncherSettings, forgetLauncherRow, launcherSettings, resetLauncherSettings, wireLauncherSettings } from "../../state/launcherSettings";
import { clearFoundWords, foundWords, reloadFoundWords, setFoundWord, type FoundWord } from "../../state/foundWords";
import { hitOf, keepOpened, openedOn, reloadOpened } from "../../state/openedLately";
import { clearKept, forgetSearch, keptSearches, keptTitle, reloadKept, type KeptSearch } from "../../state/keptSearches";
import { changeOpening, clearHabits, DEFAULT_LAYOUT, habits, layoutChanged, movedSection, openingLayout, pinnedSection, reloadOpening, SECTION_NAME, SECTION_SAYS, shownSection, type SectionId } from "../../state/openingView";
import { nextUpOn, reloadNextUp, showNextUp } from "../../state/nextUp";
import { placeName } from "../../frame/palette/foundIn";
import { keptSub } from "../../frame/palette/keptRows";
import { readWord, type WordFor, type Words } from "../../frame/palette/ownWords";
import { pinName } from "../../frame/palette/pins";
import { thingsAppOf } from "../../frame/picker/appThings";
import { ownSentence, plain } from "../../frame/picker/rows";
import { appById, openCore } from "../../state/store";
import { useRowMotion } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { useLauncherTitles } from "./launcherTitles";
import { PalettePins } from "./PalettePins";
import { Setting, SettingGroup } from "./SettingsUi";

const count = (n: number, one: string, many = `${one}s`): string[] => (n ? [`${n} ${n === 1 ? one : many}`] : []);
/** What was changed, in words: "2 commands, 1 word of your own"; empty when nothing was. `found`: words for found things. `searches`: those that were kept. */
export const launcherSummary = (s: LauncherSettings, found = 0, searches = 0, arranged = false): string => [
  ...count(s.commands.length, "command"), ...count(Object.keys(s.aliases).length + found, "word of your own", "words of your own"),
  ...count(s.hidden.length, "hidden row"), ...count(s.shown.filter(thingsAppOf).length, "app that sees what you type", "apps that see what you type"), ...count(s.shown.filter((r) => !thingsAppOf(r)).length, "row you chose to show", "rows you chose to show"), ...count(s.pins.length, "pin"), ...count(searches, "search you kept", "searches you kept"),
  ...(arranged ? ["your own order before you type"] : []),
].join(", ");

/** The changes that bring a deleted command back as it was, with its word, its place among the pins and its hiding. */
export function bringBack(s: LauncherSettings, c: LauncherOwnCommand): LauncherChange[] {
  const row = `own:${c.id}`, at = s.pins.indexOf(row);
  return [{ do: "command", command: c }, ...(s.aliases[row] ? [{ do: "alias" as const, row, alias: s.aliases[row] }] : []),
    ...(at >= 0 ? [{ do: "pin" as const, row, at }] : []), ...(s.hidden.includes(row) ? [{ do: "hide" as const, row }] : [])];
}

function AliasRow({ row, name, alias, save: keep }: { row: string; name: string; alias: string; /** Keep another word, or take it off; answers why not. */ save: (word: string | null) => Promise<string | null> }) {
  const [text, setText] = useState(alias);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setText(alias); setError(null); }, [alias]);
  const errorId = `alias-error-${row.replace(/[^\w-]/g, "-")}`;
  const save = async () => {
    const next = text.trim().toLowerCase();
    // An emptied field is not a way to lose a word by accident: Remove is.
    if (!next || next === alias) { setText(alias); setError(null); return; }
    setError(await keep(next));
  };
  return (
    <div class="set-row" data-alias={row} data-flip-key={row}>
      <div class="tx"><div class="ti">{name}</div>{error && <div class="su" id={errorId} role="alert">{error}</div>}</div>
      <input class="inp" size={12} maxLength={LAUNCHER_ALIAS_MAX} value={text} aria-label={`Your word for ${name}`} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} autocomplete="off" spellcheck={false}
        onInput={(e) => { setText(e.currentTarget.value); setError(null); }} onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); void save(); }
          if (e.key === "Escape" && text !== alias) { e.preventDefault(); e.stopPropagation(); setText(alias); setError(null); }
        }} />
      <Button size="sm" label={`Remove your word for ${name}`} onClick={() => void keep(null)}>Remove</Button>
    </div>
  );
}

/** The name of the place a kept search looks in; null for an app that is not here now. */
const keptPlace = (word: string): string | null => {
  const id = /^app:(.+)$/.exec(word)?.[1], app = id ? appById.value.get(id) : undefined;
  return id ? (app ? plain(launcherSearchOf(app.manifest)?.title ?? app.manifest.name) : null) : placeName(word, []);
};

const PART_ID: Record<SectionId, string> = { again: "launcher-pick-up", next: "launcher-next-up", own: "launcher-part-own", later: "launcher-part-later", kept: "launcher-part-kept", usual: "launcher-part-usual" };
const PART_HELP: Partial<Record<SectionId, string>> = {
  again: "Notes, files, pages, chats and tasks, by name. The list stays on this computer and is never sent anywhere. Turning it off empties it.",
  usual: "Mini counts which commands you run from the command bar in each part of the day, on workdays and at the weekend. It stays on this computer for 45 days. Turning it off empties it.",
};

/** The command bar before anything is typed: which parts it shows, in which order. */
function OpeningView({ say, toast }: { say: (text: string) => void; toast: PageProps["toast"] }) {
  const layout = openingLayout.value, box = useRef<HTMLDivElement>(null), usual = habits.value.length > 0;
  const own: Partial<Record<SectionId, { on: boolean; set: (on: boolean) => void }>> = { again: { on: openedOn.value, set: keepOpened }, next: { on: nextUpOn.value, set: showNextUp } };
  const order = [...layout.order.filter((s) => layout.pinned.includes(s)), ...layout.order.filter((s) => !layout.pinned.includes(s))];
  useRowMotion(box, order);
  return (
    <SettingGroup boxRef={box} id="launcher-opening-view" title="Before you type" sub="What the command bar shows as it opens, from the top down.">
      <Setting id="launcher-opening" title="Show these parts" sub="Off, the command bar opens on its commands."
        control={<Toggle label="Show these parts" on={layout.on} onChange={(on) => { changeOpening((l) => ({ ...l, on })); say(""); }} />} />
      {layout.on && order.map((s) => {
        const name = SECTION_NAME[s], pinned = layout.pinned.includes(s), shown = !layout.hidden.includes(s) && own[s]?.on !== false;
        const peers = order.filter((x) => layout.pinned.includes(x) === pinned), at = peers.indexOf(s);
        const move = (dir: 1 | -1) => { changeOpening((l) => movedSection(l, s, dir, order)); say(`${name} is number ${order.indexOf(s) + 1 + dir}.`); };
        return (
          <Setting key={s} flipKey={s} id={PART_ID[s]} title={name} sub={SECTION_SAYS[s]} help={PART_HELP[s]}
            control={<span class="row-acts" style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-1)" }}>
              <IconButton icon="up" label={`Move ${name} up`} disabled={at === 0} onClick={() => move(-1)} />
              <IconButton icon="down" label={`Move ${name} down`} disabled={at === peers.length - 1} onClick={() => move(1)} />
              <IconButton icon="pin" label={`Keep ${name} at the top`} pressed={pinned} onClick={() => { changeOpening((l) => pinnedSection(l, s, !pinned)); say(pinned ? `${name} is no longer kept at the top.` : `${name} is kept at the top.`); }} />
              <Toggle label={name} on={shown} onChange={(on) => { own[s]?.set(on); changeOpening((l) => shownSection(l, s, on)); if (s === "usual" && !on) clearHabits(); say(on ? "" : s === "again" || s === "usual" ? "Off. The list is empty." : ""); }} />
            </span>} />
        );
      })}
      {(layoutChanged(layout) || usual) && (
        <div class="set-row"><div class="tx"><div class="su">{usual ? `Mini has counted ${habits.value.length} ${habits.value.length === 1 ? "command" : "commands"} you ran.` : "You changed the order or what is shown."}</div></div>
          {usual && <Button size="sm" onClick={() => { clearHabits(); toast("Mini forgot which commands you usually run."); }}>Forget them</Button>}
          {layoutChanged(layout) && <Button size="sm" onClick={() => { const was = layout; changeOpening(() => DEFAULT_LAYOUT); toast("Before you type is as it came.", { label: "Undo", run: () => changeOpening(() => was) }); }}>Put back the order</Button>}
        </div>
      )}
    </SettingGroup>
  );
}

export function YourLauncher({ toast, pins }: { toast: PageProps["toast"]; pins: boolean }) {
  const s = launcherSettings.value;
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState("");
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => { wireLauncherSettings(); reloadOpened(); reloadNextUp(); reloadFoundWords(); reloadKept(); reloadAnswers(); reloadOpening(); }, []);
  useEffect(() => { if (asking) keep.current?.focus(); }, [asking]);
  const aliases = Object.entries(s.aliases);
  const titles = useLauncherTitles(aliases.length + s.hidden.length > 0);
  const appOf = (row: string): string | null => { const id = thingsAppOf(row); return id && plain(appById.value.get(id)?.manifest.name ?? id); };
  const nameOf = (row: string) => { const app = appOf(row); return app ? `Things from ${app}` : pinName(row, titles).name; };
  const seeing = s.shown.filter(thingsAppOf);
  // What is deleted, removed or shown again leaves its list, and Undo puts it back; the rows under it follow.
  const own = useRef<HTMLDivElement>(null), aliased = useRef<HTMLDivElement>(null), hidden = useRef<HTMLDivElement>(null);
  useRowMotion(own, s.commands.map((c) => c.id));
  const found = foundWords.value;
  useRowMotion(aliased, [...aliases.map(([row]) => row), ...found.map((o) => `${o.ws}-${o.id}`)]);
  useRowMotion(hidden, s.hidden);
  const kept = keptSearches.value, searched = useRef<HTMLDivElement>(null);
  useRowMotion(searched, kept.map((k) => k.id));
  const drop = (k: KeptSearch) => {
    const back = forgetSearch(k.id), done = back ? `Removed “${keptTitle(k)}” from your searches.` : "Mini could not save that.";
    setSaid(done);
    if (back) toast(done, { label: "Undo", run: () => { setSaid(back() ? `“${keptTitle(k)}” is in your searches again.` : "Mini could not save that."); } });
  };
  const change = async (done: string, ...c: LauncherChange[]) => { const no = await changeLauncherSettings(...c); setSaid(no ?? done); return no; };
  const ownName = (row: string) => s.commands.find((c) => `own:${c.id}` === row)?.title ?? nameOf(row);
  // Before the launcher's names are here, a row is not called by its id.
  const words: Words = { aliases: s.aliases, found, name: (row) => (row.startsWith("own:") || pinName(row, titles).listed ? ownName(row) : "another row") };
  /** Keep a word where its kind is kept, once it is free. */
  const saveWord = async (name: string, f: WordFor, typed: string | null) => {
    const r = readWord(typed, f, words);
    if ("problem" in r) { setSaid(r.problem); return r.problem; }
    const done = r.word ? `${name} is now “${r.word}”.` : `Removed your word for ${name}.`;
    if ("row" in f) return change(done, { do: "alias", row: f.row, alias: r.word });
    const no = setFoundWord(f.hit, f.ws, r.word);
    setSaid(no ?? done);
    return no;
  };
  const foundRow = (o: FoundWord) => <AliasRow key={`${o.ws} ${o.id}`} row={`${o.ws}-${o.id}`} name={o.title} alias={o.word} save={(w) => saveWord(o.title, { hit: hitOf(o), ws: o.ws }, w)} />;
  /** An app's things go back to how they come: not to "always", which would let it see what is typed. */
  const forget = async (done: string, row: string) => setSaid((await forgetLauncherRow(row)) ?? done);
  const remove = async (c: LauncherOwnCommand) => {
    const before = launcherSettings.peek(), done = `Deleted ${c.title}.`;
    if (await change(done, { do: "remove", id: c.id })) return;
    // The host takes "made by" only from who made it, so a command nobody agreed to yet cannot be put back from here.
    toast(done, c.madeBy ? undefined : { label: "Undo", run: () => void change(`${c.title} is back.`, ...bringBack(before, c)) });
  };
  const reset = async () => {
    setAsking(false);
    const no = await resetLauncherSettings();
    if (!no) { clearFoundWords(); clearKept(); clearAnswers(); clearHabits(); changeOpening(() => DEFAULT_LAYOUT); }
    setSaid(no ?? "The command bar is as it came.");
    if (!no) toast("The command bar is as it came.");
  };
  const summary = launcherSummary(s, found.length, kept.length, layoutChanged(openingLayout.value));
  return (
    <>
      <SettingGroup id="launcher" title="Your command bar" sub={`What you changed in ${formatShortcut("Mod+K")}. To change more, pick a row there and press ${formatShortcut("Mod+K")} again.`}>
        <Setting id="launcher-make" title="Commands of your own" sub="Add an event or a note without opening an app, or do several things with one press."
          control={<Button onClick={() => openCore("commands")}>Open your commands</Button>} />
        <Setting id="launcher-answers" title="Recent answers" sub="The command bar keeps the last sums, conversions and dates it worked out for you."
          help="Type = on its own in the command bar to see them. They stay on this computer for a week. Turning it off empties the list."
          control={<Toggle label="Recent answers" on={answersOn.value} onChange={(on) => { keepAnswers(on); setSaid(on ? "" : "Off. The list is empty."); }} />} />
        {asking ? (
          <div class="set-row" role="group" aria-label="Reset the command bar" data-ask="">
            <div class="tx"><div class="ti">Reset the command bar?</div><div class="su">This removes {summary}. It cannot be undone.</div></div>
            <button type="button" class="btn sm" ref={keep} onClick={() => setAsking(false)}>Keep them</button>
            <Button size="sm" kind="danger" onClick={() => void reset()}>Reset</Button>
          </div>
        ) : (
          <Setting id="launcher-reset" title="Reset the command bar" sub={summary ? `You have ${summary}.` : "Nothing is changed."}
            control={<Button disabled={!summary} onClick={() => setAsking(true)}>Reset…</Button>} />
        )}
        <span class="sr-only" role="status" aria-live="polite">{said}</span>
      </SettingGroup>
      <OpeningView say={setSaid} toast={toast} />
      {s.commands.length > 0 && (
        <SettingGroup boxRef={own} id="launcher-commands" title="Your commands" sub="Open one to change its steps, its word or its shortcut.">
          {s.commands.map((c) => (
            <div class="set-row" key={c.id} data-own={c.id} data-flip-key={c.id}>
              <div class="tx">
                <div class="ti">{c.title}</div>
                <div class="su" style={{ whiteSpace: "pre-line" }}>{ownSentence(c, shellAppActions.value)}</div>
                {c.madeBy && <div class="su">Made by {plain(c.madeBy.name)}. Mini asks you before it runs the first time.</div>}
              </div>
              <Button size="sm" icon="edit" label={`Edit ${c.title}`} onClick={() => openCore("commands", c.id, { at: Date.now() })}>Edit</Button>
              <Button size="sm" icon="trash" label={`Delete ${c.title}`} onClick={() => void remove(c)}>Delete</Button>
            </div>
          ))}
        </SettingGroup>
      )}
      {aliases.length + found.length > 0 && (
        <SettingGroup boxRef={aliased} id="launcher-aliases" title="Your own words" sub="Type one in the command bar and what it is for comes first.">
          {aliases.map(([row, alias]) => <AliasRow key={row} row={row} name={ownName(row)} alias={alias} save={(w) => saveWord(ownName(row), { row }, w)} />)}
          {found.map(foundRow)}
        </SettingGroup>
      )}
      {kept.length > 0 && (
        <SettingGroup boxRef={searched} id="launcher-searches" title="Your searches" sub="Searches you kept in the command bar. They stay on this computer.">
          {kept.map((k) => (
            <div class="set-row" key={k.id} data-kept-search={k.id} data-flip-key={k.id}>
              <div class="tx"><div class="ti">{keptTitle(k)}</div><div class="su">{keptSub(k, k.place ? keptPlace(k.place) : null, 0)}</div></div>
              <Button size="sm" label={`Remove ${keptTitle(k)} from your searches`} onClick={() => drop(k)}>Remove</Button>
            </div>
          ))}
        </SettingGroup>
      )}
      {s.hidden.length > 0 && (
        <SettingGroup boxRef={hidden} id="launcher-hidden" title="Hidden from the command bar">
          {s.hidden.map((row) => { const name = nameOf(row); return (
            <div class="set-row" key={row} data-hidden-row={row} data-flip-key={row}>
              <div class="tx"><div class="ti">{name}</div></div>
              <Button size="sm" label={`Show ${name}`} onClick={() => { const done = `${name} ${appOf(row) ? "are" : "is"} in the command bar again.`; void (appOf(row) ? forget(done, row) : change(done, { do: "show", row })); }}>Show</Button>
            </div>
          ); })}
        </SettingGroup>
      )}
      {seeing.length > 0 && (
        <SettingGroup id="launcher-apps" title="Apps that see what you type" sub="Mini asks these apps as you type in the command bar, and shows what they find.">
          {seeing.map((row) => { const name = appOf(row)!; return (
            <div class="set-row" key={row} data-seeing-row={row}>
              <div class="tx"><div class="ti">{name}</div></div>
              <Button size="sm" label={`Stop asking ${name} as you type`} onClick={() => void forget(`${name} no longer sees what you type.`, row)}>Stop</Button>
            </div>
          ); })}
        </SettingGroup>
      )}
      {pins && <PalettePins />}
    </>
  );
}
