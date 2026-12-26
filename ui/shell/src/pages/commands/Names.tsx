// "Names and shortcuts": a word and a key for anything the command bar lists, an app, a setting, an app's action or a command of
// the person's own. Each is kept as it is given; one that is taken says by what.
import { useId, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Empty, Icon, IconButton } from "@mini/kit";
import { LAUNCHER_ALIAS_MAX } from "@mini/types/launcherSettings";
import { api } from "../../api/client";
import { labHyper } from "../../state/labs";
import { changeLauncherSettings, launcherSettings } from "../../state/launcherSettings";
import { saveShortcutPrefs, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { assign, bindingOf } from "../../state/shortcutsModel";
import { appById, toast } from "../../state/store";
import { shellAppActions } from "../../state/nativeAppMenu";
import { readWord, type Words } from "../../frame/palette/ownWords";
import { pinName } from "../../frame/palette/pins";
import { ROW_KEY, cmdForRow } from "../../frame/picker/rowKeys";
import { useRowMotion } from "../common/hooks";
import { KeyPick, type WantedKey } from "./KeyPick";
import { findRows } from "./StepPicker";

/** The app a row belongs to, for its icon. */
function appOf(row: string): string | null {
  const [kind = "", rest = ""] = [row.slice(0, row.indexOf(":")), row.slice(row.indexOf(":") + 1)];
  return kind === "app" ? rest : kind === "view" || kind === "launch" ? rest.split("/")[0] ?? null : kind === "action" ? shellAppActions.peek().find((a) => a.id === rest)?.appId ?? null : null;
}
/** What has a key of its own under another name in the list of shortcuts: an app, and what Mini does itself. */
const cmdOf = (row: string): string => cmdForRow(row, (c) => c.startsWith("open:") || row.startsWith("command:"));

function Mark({ row, icon }: { row: string; icon?: string }) {
  const app = appOf(row);
  return <span class="cmd-pick-icon">{app && appById.value.get(app) ? <AppIcon src={api.iconUrl(app)} size={22} fallback="box" /> : <Icon name={icon ?? "zap"} size={16} />}</span>;
}

function NameRow({ row, name, words, added, onGone, onCommand }: { row: string; name: string; words: Words; added: boolean; onGone: () => void; onCommand?: () => void }) {
  const s = launcherSettings.value, now = s.aliases[row] ?? "", own = s.commands.find((c) => `own:${c.id}` === row);
  const [text, setText] = useState<string | null>(null);
  const [no, setNo] = useState<string | null>(null);
  const id = useId(), cmd = cmdOf(row), opts = { os: shortcutOs, hyper: labHyper.value }, key = bindingOf(shortcutPrefs.value.overrides, cmd, "key", opts);
  const keep = async () => {
    if (text === null || text.trim() === now) { setText(null); setNo(null); return; }
    const r = readWord(text, { row }, words);
    if ("problem" in r) { setNo(r.problem); return; }
    const why = await changeLauncherSettings({ do: "alias", row, alias: r.word });
    setNo(why);
    if (!why) { setText(null); toast(r.word ? `Type ${r.word} to put ${name} first.` : `${name} has no word of yours now.`, { icon: "check" }); }
  };
  const setKey = (k: WantedKey) => {
    const before = shortcutPrefs.peek();
    void saveShortcutPrefs({ ...before, overrides: assign(before.overrides, cmd, "key", k.chord, opts, k.from) }).then((ok) => {
      if (ok) toast(k.chord ? `${name} has a shortcut now.` : `${name} has no shortcut now.`, { icon: "check", action: "Undo", undo: true, onAction: () => void saveShortcutPrefs({ ...shortcutPrefs.peek(), overrides: before.overrides }) });
    });
  };
  const forget = async () => {
    if (now) { const why = await changeLauncherSettings({ do: "alias", row, alias: null }); if (why) { toast(why, { icon: "warn" }); return; } }
    if (cmd.startsWith(ROW_KEY) && key) await saveShortcutPrefs({ ...shortcutPrefs.peek(), overrides: assign(shortcutPrefs.peek().overrides, cmd, "key", null, opts) });
    onGone();
  };
  return (
    <li class="cmd-nrow" data-flip-key={row} data-row={row}>
      <span class="cmd-nrow-name"><Mark row={row} icon={own?.icon} /><span class="cmd-pick-text"><span>{name}</span>{own && <button type="button" class="cmd-textlink" onClick={onCommand}>Open this command</button>}</span></span>
      <span class="cmd-nrow-word">
        <input class="inp" value={text ?? now} maxLength={LAUNCHER_ALIAS_MAX} placeholder="Your word" aria-label={`Your word for ${name}`} aria-invalid={!!no || undefined} aria-describedby={no ? id : undefined} autocomplete="off" spellcheck={false} autofocus={added}
          onInput={(e) => { setText(e.currentTarget.value.toLowerCase()); setNo(null); }} onBlur={() => void keep()}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); void keep(); } if (e.key === "Escape" && text !== null) { e.preventDefault(); e.stopPropagation(); setText(null); setNo(null); } }} />
        {no && <span class="hint cmd-warn" id={id} role="alert">{no}</span>}
      </span>
      <KeyPick cmd={cmd} chord={key} onPick={setKey} />
      {own ? <span class="cmd-nrow-gap" /> : <IconButton icon="x" label={`Take ${name} off this list`} onClick={() => void forget()} />}
    </li>
  );
}

export function Names({ titles, words, onCommand }: { titles: ReadonlyMap<string, string>; words: Words; onCommand: (id: string) => void }) {
  const s = launcherSettings.value;
  const [added, setAdded] = useState<string[]>([]);
  const [q, setQ] = useState(""), [sel, setSel] = useState(0);
  const uid = useId(), list = useRef<HTMLUListElement>(null);
  const bound = Object.keys(shortcutPrefs.value.overrides).filter((c) => c.startsWith(ROW_KEY) && shortcutPrefs.value.overrides[c]?.key).map((c) => c.slice(ROW_KEY.length));
  const rows = [...new Set([...added, ...s.commands.map((c) => `own:${c.id}`), ...Object.keys(s.aliases), ...bound])];
  useRowMotion(list, rows);
  const nameOf = (row: string) => s.commands.find((c) => `own:${c.id}` === row)?.title ?? pinName(row, titles).name;
  const all = useMemo(() => [...titles].filter(([id]) => /^(launch|action|app|view|page|command):/.test(id)).map(([id, title]) => ({ id, title, sub: "", hay: title.toLowerCase(), pick: { step: { do: "open", app: "" } } as const })), [titles]);
  const found = q.trim() ? findRows(all, q).filter((r) => !rows.includes(r.id)).slice(0, 8) : [], at = Math.min(sel, found.length - 1);
  const add = (id: string) => { setAdded((l) => [id, ...l.filter((x) => x !== id)]); setQ(""); setSel(0); requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>(`[data-row="${CSS.escape(id)}"] input`)?.focus()); };
  return (
    <div class="cmd-names-tab" data-page-scroll="">
      <div class="cmd-names-in">
        <div class="cmd-find">
          <div class="cmd-picker-head">
            <Icon name="search" size={14} color="var(--muted)" />
            <input value={q} placeholder="Give anything a word or a shortcut: an app, a setting, an action" aria-label="Find something to give a word or a shortcut" autocomplete="off" spellcheck={false} role="combobox" aria-expanded={found.length > 0} aria-controls={`${uid}-l`} aria-activedescendant={found[at] ? `${uid}-${at}` : undefined}
              onInput={(e) => { setQ(e.currentTarget.value); setSel(0); }}
              onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "ArrowDown") { e.preventDefault(); setSel(Math.min(found.length - 1, at + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setSel(Math.max(0, at - 1)); } else if (e.key === "Enter") { e.preventDefault(); if (found[at]) add(found[at]!.id); } else if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); } }} />
          </div>
          {q.trim() && <div class="cmd-picker-list" id={`${uid}-l`} role="listbox" aria-label="Found">
            {found.map((r, i) => <button type="button" key={r.id} id={`${uid}-${i}`} role="option" aria-selected={i === at} tabIndex={-1} class="cmd-pick" onMouseMove={() => { if (i !== at) setSel(i); }} onClick={() => add(r.id)}><Mark row={r.id} /><span class="cmd-pick-text"><span>{r.title}</span></span></button>)}
            {!found.length && <p class="cmd-none">{titles.size ? `Nothing new matches “${q.trim()}”.` : "Reading the command bar…"}</p>}
          </div>}
        </div>
        {rows.length ? (
          <>
            <div class="cmd-nhead cap" aria-hidden="true"><span>What it is for</span><span>Your word</span><span>Shortcut</span></div>
            <ul class="cmd-nlist" ref={list}>{rows.map((row) => <NameRow key={row} row={row} name={nameOf(row)} words={words} added={false} onGone={() => setAdded((l) => l.filter((x) => x !== row))} onCommand={() => onCommand(row.slice(4))} />)}</ul>
          </>
        ) : <Empty icon="keyboard" title="No words or shortcuts yet" sub="Find an app, a setting or an action above, and give it a short word or a key." />}
      </div>
    </div>
  );
}
