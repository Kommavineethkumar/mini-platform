// App styles in Builder (docs/design/builder-styles.md): the button that says which style an app is made in, the window where a
// place's admins (or somebody working alone) keep its styles and what is asked before an app is shared, and what a vibe check found.
import { Banner, Button, Checkbox, Dialog, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented, Select, Skeleton, TextArea, VibeLines } from "@mini/kit";
import { countLine, type VibeMode, type VibeResult, type VibeRule, verdictWord } from "@mini/types/vibe";
import { useEffect, useRef, useState } from "preact/hooks";
import { ACCENT_COLOURS, type Accent, ACCENTS, type Hex, isHex } from "../core/app/look";
import { canFix } from "../core/vibe/fix";
import type { MyBot, PlaceChange, PlaceLevel, PlaceNow } from "../core/vibe/place";
import { choices, fullLook, type HouseLook, type HouseStyle, idFor, lookWords, MAX_ABOUT, MAX_NAME, MAX_RULE, MAX_RULES, MAX_STYLES, OWN_STYLES, readRules, STANDARD } from "../core/vibe/styles";
import "./Styles.css";

const said = (e: unknown) => (e instanceof Error && e.message ? e.message : "That didn't work. Try again in a moment.");
/** The colour of a style as it is drawn in a light window. */
const colourOf = (s: Pick<HouseStyle, "look">): string => { const a = fullLook(s).accent; return isHex(a) ? a : ACCENT_COLOURS[a as Accent].light[0]; };
export const Swatch = ({ look, fit }: Pick<HouseStyle, "look" | "fit">) => <span class="bd-swatch" data-fit={fit ? "" : undefined} style={fit ? undefined : { "--swatch": colourOf({ look }) }} aria-hidden="true" />;

// ---------------------------------------------------------------- which style

export interface StylePickProps {
  now: PlaceNow;
  /** The chosen style, or the one an app is in. Undefined: it was made in one that is not known here. */
  value: HouseStyle | undefined;
  onPick: (style: HouseStyle) => void;
  onManage: () => void;
  /** Over the box in an app, where it is a quiet line. */
  line?: boolean;
  disabled?: boolean;
}

export function StylePick({ now, value, onPick, onManage, line, disabled }: StylePickProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const all = choices(now.place), can = now.levels.some((l) => l.can);
  const open = (e: MouseEvent) => { if (at) { setAt(null); return; } const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); };
  return (
    <>
      <button type="button" class={line ? "bd-notes-line has-notes" : "btn ghost sm bd-style-pick"} aria-haspopup="menu" aria-expanded={Boolean(at)} disabled={disabled} onClick={open}
        title="How the app looks and reads. What you ask for in your own words comes first.">
        {value ? <Swatch look={value.look} fit={value.fit} /> : <Icon name="sliders" size={12} />}<span class="ell">{value ? `Style: ${value.name}` : "Choose a style"}</span><Icon name="down" size={12} />
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={300} label="Style" onClose={() => setAt(null)}>
          {all.map((s) => <MenuItem key={s.id} check={s.id === value?.id} sub={s.about ?? lookWords(s)} onClick={() => { setAt(null); if (s.id !== value?.id) onPick(s); }}>{s.name}</MenuItem>)}
          <MenuSep />
          <MenuItem icon="sliders" onClick={() => { setAt(null); onManage(); }}>{can ? "Styles and checks…" : "About these styles…"}</MenuItem>
        </Popover>
      )}
    </>
  );
}

// ---------------------------------------------------------------- the window

const MODES: { value: VibeMode; label: string }[] = [
  { value: "off", label: "Nothing is asked" },
  { value: "maker", label: "Whoever shares it runs the check and decides" },
  { value: "admin", label: "An admin looks at the check and decides" },
  { value: "bot", label: "A bot runs the check" },
];
const HINTS: Record<VibeMode, string> = {
  off: "People share as they do now.",
  maker: "They see what the check found, and can still share.",
  admin: "The app waits until an admin of this place says that it is clear.",
  bot: "It runs on your computer with your AI model, while Mini is open. An app that it can't check in 15 minutes goes to an admin.",
};
export const LEVEL_NOUN = { own: "you", project: "project", workspace: "workspace", org: "organisation" } as const;

export interface StylesDialogProps {
  now: PlaceNow;
  /** What each place is called. */
  names: { org?: string; workspace?: string; project?: string };
  onSave: (level: PlaceLevel["level"], change: PlaceChange) => Promise<void>;
  bots: () => Promise<MyBot[]>;
  onClose: () => void;
}

export function StylesDialog({ now, names, onSave, bots, onClose }: StylesDialogProps) {
  const mine = now.levels.filter((l) => l.can);
  const [at, setAt] = useState(mine[0]?.level);
  const level = now.levels.find((l) => l.level === at && l.can);
  const [edit, setEdit] = useState<HouseStyle | "new" | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [gone, setGone] = useState<{ style: HouseStyle; at: number }>();
  const nameOf = (l: PlaceLevel["level"]) => (l === "own" ? "you" : names[l] || `this ${LEVEL_NOUN[l]}`);
  const here = names.project || names.workspace || names.org, title = here ? `Styles for ${here}` : "Your styles";
  const save = async (change: PlaceChange): Promise<boolean> => {
    if (!level || busy) return false;
    setBusy(true); setError(undefined);
    try { await onSave(level.level, change); return true; } catch (e) { setError(said(e)); return false; } finally { setBusy(false); }
  };
  if (edit && level) {
    const taken = [...now.place.styles, ...level.place.styles].map((s) => s.id);
    return <StyleForm was={edit === "new" ? undefined : edit} error={error} busy={busy} onCancel={() => { setEdit(null); setError(undefined); }}
      onKeep={(s) => { const next = edit === "new" ? { ...s, id: idFor(s.name, taken) } : { ...s, id: edit.id }; void save({ styles: edit === "new" ? [...level.place.styles, next] : level.place.styles.map((x) => (x.id === next.id ? next : x)),
        // A place's first style is what people there start with, until its admin says otherwise.
        ...(edit === "new" && !now.place.styles.length && !level.has.first ? { first: next.id } : {}) }).then((ok) => { if (ok) { setEdit(null); setGone(undefined); } }); }} />;
  }
  const own = level?.place.styles ?? [], first = level?.has.first ? level.place.first : "";
  const starts = choices(now.place), known = [...now.place.styles, ...OWN_STYLES];
  return (
    <Dialog title={title} width={520} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}
      sub="How the apps made here look and read. What somebody asks for in their own words comes first.">
      {error && <Banner tone="warn" role="alert" title={error} onDismiss={() => setError(undefined)} />}
      {now.stale && <Banner tone="info" role="status" title="The team's Portal can't be reached, so nothing can be changed now." />}
      {now.unread && <Banner tone="info" role="status" title="Your styles could not be read just now, so nothing can be changed. Close this and open it again." />}
      {mine.length > 1 && level && <Segmented kind="choice" label="Set for" value={level.level} onChange={(l) => { setAt(l); setGone(undefined); }} items={mine.map((l) => ({ value: l.level, label: nameOf(l.level) }))} />}
      {!level ? <Readable now={now} starts={starts} nameOf={nameOf} /> : (
        <>
          <section class="bd-styles-set" aria-label="Styles">
            {own.length > 0 ? (
              <ul class="bd-rules">
                {own.map((s, i) => (
                  <li key={s.id}>
                    <Swatch look={s.look} fit={s.fit} />
                    <div class="bd-say-body"><p class="bd-say-text">{s.name}</p><p class="muted small">{[lookWords(s), s.rules.length === 1 ? "1 rule" : `${s.rules.length} rules`].join(" · ")}</p></div>
                    <Button size="sm" kind="ghost" label={`Change the style ${s.name}`} disabled={busy} onClick={() => setEdit(s)}>Change</Button>
                    <IconButton icon="x" size={12} label={`Remove the style ${s.name}`} disabled={busy} onClick={() => { void save({ styles: own.filter((x) => x !== s), ...(first === s.id ? { first: null } : {}) }).then((ok) => { if (ok) setGone({ style: s, at: i }); }); }} />
                  </li>
                ))}
              </ul>
            ) : <p class="muted small">{level.level === "own" ? "You have no style of your own yet. Apps are made in one of Mini's." : now.place.styles.length ? `Apps here are made in the styles of ${nameOf("org")}.` : "There is no style of your own here yet, so apps are made in one of Mini's."}</p>}
            {gone && <p class="bd-rules-gone small" role="status"><span>Removed {gone.style.name}. Apps made in it keep their look.</span><Button size="sm" kind="ghost" disabled={busy} onClick={() => { const next = [...own]; next.splice(gone.at, 0, gone.style); void save({ styles: next }).then((ok) => { if (ok) setGone(undefined); }); }}>Undo</Button></p>}
            {own.length < MAX_STYLES ? <Button size="sm" icon="plus" disabled={busy} onClick={() => setEdit("new")}>New style</Button> : <p class="muted small">{MAX_STYLES} styles is the most a place keeps.</p>}
          </section>
          <Select label="People start with" value={first || "above"} disabled={busy} onChange={(v) => void save({ first: v === "above" ? null : v })}
            options={[...(first ? [] : [{ value: "above", label: known.find((s) => s.id === now.place.first)?.name ?? STANDARD.name }]), ...known.filter((s) => first || s.id !== now.place.first).map((s) => ({ value: s.id, label: s.name }))]}
            hint={now.place.styles.length ? "Somebody who makes an app can choose another style from this place." : undefined} />
          {level.level !== "own" && <CheckForm key={level.level} rule={level.has.check ? level.place.check : { mode: "off" }} now={now} at={level.level} nameOf={nameOf} busy={busy} bots={bots} onSave={(check) => save({ check })} />}
        </>
      )}
    </Dialog>
  );
}

const ruleWords = (r: VibeRule): string => `${modeWords(r)}${r.mustPass ? ", and only apps that pass are shared" : ""}`;
const modeWords = (r: VibeRule): string => (r.mode === "bot" ? `${r.botName || "A bot"} runs the check${r.whenClear === "publish" ? " and shares what is clear" : ", and an admin decides"}` : (MODES.find((m) => m.value === r.mode)?.label ?? ""));

/** For somebody who can't change them: what they are, and what is asked. */
function Readable({ now, starts, nameOf }: { now: PlaceNow; starts: readonly HouseStyle[]; nameOf: (l: PlaceLevel["level"]) => string }) {
  return (
    <>
      <ul class="bd-rules">
        {starts.map((s) => (
          <li key={s.id}><Swatch look={s.look} fit={s.fit} /><div class="bd-say-body"><p class="bd-say-text">{s.name}</p><p class="muted small">{[s.about ?? lookWords(s), s.from ? `Set for ${nameOf(s.from)}` : ""].filter(Boolean).join(" · ")}</p>
            {s.rules.length > 0 && s.from && <ul class="bd-style-rules muted small">{s.rules.map((r) => <li key={r}>{r}</li>)}</ul>}</div></li>
        ))}
      </ul>
      {now.place.check.mode !== "off" && <p class="small">Before an app is shared: {ruleWords(now.place.check)}.</p>}
      {!now.stale && !now.unread && <p class="muted small">An admin of this place can change these.</p>}
    </>
  );
}

function CheckForm({ rule, now, at, nameOf, busy, bots, onSave }: { rule: VibeRule; now: PlaceNow; at: PlaceLevel["level"]; nameOf: (l: PlaceLevel["level"]) => string; busy: boolean; bots: () => Promise<MyBot[]>; onSave: (r: VibeRule) => Promise<boolean> }) {
  const [mode, setMode] = useState<VibeMode>(rule.mode);
  const [mine, setMine] = useState<MyBot[] | null>(null), [failed, setFailed] = useState(false);
  const asking = useRef(false), wants = useRef(false);
  useEffect(() => { setMode(rule.mode); }, [rule.mode]);
  useEffect(() => {
    if (mode !== "bot" || asking.current) return;
    asking.current = true;
    bots().then(setMine, () => { setFailed(true); setMine([]); });
  }, [mode]);
  // Somebody else's bot, chosen before, stays until this person chooses one of theirs.
  const others = rule.mode === "bot" && rule.bot && mine && !mine.some((b) => b.address === rule.bot) ? [{ address: rule.bot, name: rule.botName || "Another person's bot" }] : [];
  const rows = [...others, ...(mine ?? [])], bot = rows.find((b) => b.address === rule.bot) ?? rows[0];
  const back = (ok: boolean) => { if (!ok) setMode(rule.mode); };
  const must = rule.mode !== "off" && rule.mustPass ? { mustPass: true as const } : {};
  const keep = (b: MyBot, whenClear: "publish" | "wait") => void onSave({ mode: "bot", bot: b.address, botName: b.name, whenClear, ...must }).then(back);
  const set = (next: VibeMode) => { setMode(next); if (next !== "bot") void onSave({ mode: next, ...(next === "off" ? {} : must) }).then(back); else if (bot) keep(bot, "wait"); else wants.current = true; };
  // Chosen before the bots were read: the first of them has it, and an admin still says yes.
  useEffect(() => { if (wants.current && mode === "bot" && bot) { wants.current = false; keep(bot, "wait"); } }, [mine]);
  const wider = now.checkFrom && now.checkFrom !== at && now.place.check.mode !== "off" ? now.checkFrom : undefined;
  return (
    <section class="bd-styles-set" aria-label="Before an app is shared">
      <Select label="Before an app is shared" value={mode} options={MODES} disabled={busy} onChange={set} hint={mode === "maker" && must.mustPass ? "They see what the check found, and Builder can put it right." : HINTS[mode]} />
      {mode === "bot" && (mine === null ? <Skeleton height={36} /> : rows.length === 0 ? (
        <p class="small" role="status">{failed ? "Your bots could not be read. Try again in a moment." : "No bot of yours takes work here yet. Make one in the Agent, turn on “Can take work” in its settings, then choose it here."}</p>
      ) : (
        <>
          <Select label="The bot" value={bot?.address ?? ""} disabled={busy} options={rows.map((b) => ({ value: b.address, label: b.name }))} onChange={(v) => { const b = rows.find((x) => x.address === v); if (b) keep(b, rule.mode === "bot" ? rule.whenClear ?? "wait" : "wait"); }} />
          <Select label="When it finds the app clear" value={rule.mode === "bot" ? rule.whenClear ?? "wait" : "wait"} disabled={busy} options={[{ value: "wait", label: "Ask an admin" }, { value: "publish", label: "Share it" }]} onChange={(v) => { if (bot) keep(bot, v); }}
            hint={must.mustPass ? "An app that doesn't pass goes back to whoever made it. One that wants to reach something new goes to an admin." : "An app that wants to reach something new, or that isn't clear, always goes to an admin."} />
        </>
      ))}
      {rule.mode !== "off" && rule.mode === mode && (
        <Checkbox checked={Boolean(rule.mustPass)} disabled={busy} onChange={(on) => { const { mustPass: _, ...rest } = rule; void onSave(on ? { ...rest, mustPass: true } : rest); }}
          label="Only apps that pass can be shared" sub="This counts for admins too. Builder can put right what the check finds." />
      )}
      {wider && <p class="muted small">{nameOf(wider)} asks for more: {ruleWords(now.place.check)}. The stricter one counts.</p>}
    </section>
  );
}

// ---------------------------------------------------------------- one style

const COLOUR_NAMES: Record<Accent, string> = { blue: "Blue", teal: "Teal", rust: "Rust", red: "Red" };

function StyleForm({ was, busy, error, onKeep, onCancel }: { was?: HouseStyle; busy: boolean; error?: string; onKeep: (s: Omit<HouseStyle, "id">) => void; onCancel: () => void }) {
  const [name, setName] = useState(was?.name ?? ""), [about, setAbout] = useState(was?.about ?? "");
  const [look, setLook] = useState<Required<HouseLook>>(fullLook(was ?? STANDARD));
  const [rules, setRules] = useState((was?.rules ?? []).join("\n"));
  const lines = rules.split("\n").filter((r) => r.trim()), long = lines.find((r) => r.trim().length > MAX_RULE);
  const wrong = lines.length > MAX_RULES ? `At most ${MAX_RULES} rules. This has ${lines.length}.` : long ? `Keep each rule under ${MAX_RULE} characters: “${long.trim().slice(0, 40)}…” is longer.` : undefined;
  const own = isHex(look.accent) ? look.accent : undefined;
  return (
    <Dialog title={was ? `Change ${was.name}` : "New style"} width={520} onClose={onCancel} typed={[name, about, look, rules]}
      footer={<><Button onClick={onCancel}>Cancel</Button><Button kind="primary" disabled={busy || !name.trim() || Boolean(wrong)} onClick={() => onKeep({ name: name.trim(), ...(about.trim() ? { about: about.trim() } : {}), look, rules: readRules(lines) })}>{was ? "Save" : "Add style"}</Button></>}>
      {error && <Banner tone="warn" role="alert" title={error} />}
      <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, MAX_NAME))} placeholder="House style" required />
      <Field label="What it is for" value={about} onInput={(v) => setAbout(v.slice(0, MAX_ABOUT))} placeholder="Our colours, for everything customers see" />
      <fieldset class="bd-look-set">
        <legend class="lbl">Colour</legend>
        <div class="bd-look-swatches">
          {ACCENTS.map((a) => <button key={a} type="button" aria-pressed={look.accent === a} aria-label={COLOUR_NAMES[a]} title={COLOUR_NAMES[a]} class="bd-look-swatch" style={{ "--swatch": ACCENT_COLOURS[a].light[0] }} onClick={() => setLook({ ...look, accent: a })} />)}
          <label class="bd-look-swatch bd-look-any" title="Any colour" data-on={own ? "true" : undefined} style={{ "--swatch": own ?? "var(--fill2)" }}>
            {!own && <Icon name="plus" size={14} />}
            <input type="color" aria-label="Any colour" value={own ?? ACCENT_COLOURS.blue.light[0]} onInput={(e) => { const v = (e.currentTarget as HTMLInputElement).value.toLowerCase(); if (isHex(v)) setLook({ ...look, accent: v as Hex }); }} />
          </label>
        </div>
      </fieldset>
      <div class="bd-style-two">
        <Select label="Size" value={look.density} onChange={(density) => setLook({ ...look, density })} options={[{ value: "regular", label: "Regular" }, { value: "compact", label: "Compact" }]} />
        <Select label="Headings" value={look.display} onChange={(display) => setLook({ ...look, display })} options={[{ value: "sans", label: "Mini's own" }, { value: "book", label: "Bookish" }, { value: "rounded", label: "Rounded" }]} />
      </div>
      <TextArea label="Rules, one on each line" rows={5} value={rules} onInput={setRules} error={wrong} placeholder={"Say technician, not user\nEach screen has one main button\nWrite dates like 24 Dec 2026"}
        hint="Builder keeps to these, and the vibe check looks at each one." />
    </Dialog>
  );
}

// ---------------------------------------------------------------- what a check found

/** What the last check said, for the version on screen. */
export type VibeNow = { state: "none" } | { state: "checking" } | { state: "done"; result: VibeResult };

/** Beside Share and Publish. It says what the last check of this version found, and opens it. Never off: the keyboard comes back here when that closes. */
export function VibeButton({ now, onClick }: { now: VibeNow; onClick: () => void }) {
  const r = now.state === "done" ? now.result : null, word = now.state === "checking" ? "checking" : r ? verdictWord(r.verdict).toLowerCase() : "";
  return (
    <Button size="sm" class="bd-work-vibe" label={word ? `Vibe check, ${word}` : "Vibe check"} title={r ? `${verdictWord(r.verdict)}. ${countLine(r)}` : "See whether this app keeps to its style"} haspopup="dialog"
      busy={now.state === "checking"} onClick={onClick}>
      <span class="bd-vibe-mark" data-says={r?.verdict}><Icon name={r?.verdict === "clear" ? "check" : r?.verdict === "look" ? "warn" : r ? "info" : "eye"} size={14} /></span><span class="bd-work-vibe-word">Vibe check</span>
    </Button>
  );
}

export interface VibeDialogProps {
  name: string;
  style: HouseStyle;
  /** Null while it runs. */
  result: VibeResult | null;
  onAgain: () => void;
  /** Builder puts right what was found, and checks again. */
  onFix?: () => void;
  /** Where the app is shared, when only apps that pass can be. */
  mustPass?: string;
  onClose: () => void;
}

export function VibeDialog({ name, style, result, onAgain, onFix, mustPass, onClose }: VibeDialogProps) {
  const fix = onFix && canFix(result);
  return (
    <Dialog title="Vibe check" width={460} onClose={onClose} sub={`${name || "This app"}, checked against ${style.name}.`}
      footer={<><Button onClick={onClose}>Close</Button>{result && <Button onClick={onAgain}>Check again</Button>}{fix && <Button kind="primary" onClick={onFix}>Fix it</Button>}</>}>
      {result ? <VibeLines result={result} /> : <div role="status" class="bd-vibe-wait"><p class="muted small">Reading the app…</p><Skeleton height={16} /><Skeleton height={16} /><Skeleton height={16} /></div>}
      {fix && <p class="muted small">Builder changes the app and checks it again. Undo brings this version back.</p>}
      {mustPass && result && result.verdict !== "clear" && <p class="small">Only apps that pass can be shared in {mustPass}.</p>}
    </Dialog>
  );
}
