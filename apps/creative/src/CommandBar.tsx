// Session commands (Labs, commands.ts): the bar K opens over a session, the few keys the lab adds, and the one-time tip
// that teaches a key after the bar was used for something that has one. The bar is a combobox over a listbox, as Mini's
// own palettes are; the rows are built fresh from the session on every keystroke, so they never go stale.
import { Fragment } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon, Kbd, peerHue, useFocusScope } from "@mini/kit";
import { COMMAND_KEYS, commandsLab, reactOfDigit, recentId, remember, remembered, RECENT_KEY, TOLD_KEY, type Command, type LiveKind } from "./commands";
import "./commands.css";

export const COMMANDS_TITLE = "Commands";
export const COMMANDS_PLACEHOLDER = "Find a command, a card or a person, or write a card";

/** Creative's own `labsCommands` setting, followed live. */
export function useCommandsLab(): boolean {
  const [on, setOn] = useState(() => { try { return commandsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(commandsLab(s))); } catch { return undefined; } }, []);
  return on;
}

const store = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}
/** A single key the session may take: no modifier, not in a field, and no menu or dialog holding the keyboard. */
function free(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return false;
  return !document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]');
}
/** The card that has the keyboard, if any. */
function cardWithKeys(): string | null {
  const el = document.activeElement;
  return el instanceof HTMLElement ? (el.closest<HTMLElement>(".card[data-card]")?.dataset.card ?? null) : null;
}

export interface SessionKeys {
  /** H, while a session runs. */
  hand?: () => void;
  /** 1 to 5, while a session runs. */
  react?: (kind: LiveKind) => void;
  /** N on a card. */
  add?: (card: string) => void;
}

export interface SessionCommandsProps {
  /** The rows for what is typed; `from` is the card that had the keyboard when the bar opened. */
  build: (query: string, from: string | null, recent: readonly string[]) => Command[];
  /** The text of a card, for the line that says which card the bar acts on. */
  cardText: (id: string) => string | null;
  keys: SessionKeys;
  /** Bumped to open the bar from somewhere else (More › Commands). */
  asked: number;
}

/** The session's command bar, its keys and its tip. Mounted only while the lab is on. */
export function SessionCommands({ build, cardText, keys, asked }: SessionCommandsProps) {
  const [open, setOpen] = useState<{ from: string | null; by: "key" | "menu" } | null>(null);
  const [tip, setTip] = useState<{ keys: string; what: string; n: number } | null>(null);
  const keysNow = useRef(keys);
  keysNow.current = keys;

  const teach = useCallback((id: string, key: string, what: string) => {
    const told = remembered(store(), TOLD_KEY);
    if (told.includes(id)) return;
    remember(store(), TOLD_KEY, id);
    setTip((t) => ({ keys: key, what, n: (t?.n ?? 0) + 1 }));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!free(e)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === COMMAND_KEYS.open && !e.shiftKey) {
        e.preventDefault();
        setOpen({ from: cardWithKeys(), by: "key" });
        return;
      }
      const now = keysNow.current;
      if (k === COMMAND_KEYS.hand && !e.shiftKey && now.hand) { e.preventDefault(); now.hand(); return; }
      const kind = reactOfDigit(e.key);
      if (kind && now.react) { e.preventDefault(); now.react(kind); return; }
      if (k === COMMAND_KEYS.add && !e.shiftKey && now.add) {
        const card = cardWithKeys();
        if (card) { e.preventDefault(); now.add(card); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const firstAsk = useRef(asked);
  useEffect(() => {
    if (asked === firstAsk.current) return;
    // From More: the menu has just handed the keyboard back, so the card that had it before is gone from view.
    setOpen({ from: null, by: "menu" });
  }, [asked]);

  useEffect(() => {
    if (!tip) return;
    const t = setTimeout(() => setTip(null), 4200);
    return () => clearTimeout(t);
  }, [tip]);

  const close = useCallback(() => setOpen(null), []);
  const ran = useCallback((cmd: Command) => {
    const id = recentId(cmd.id);
    if (id && cmd.group !== "Add") remember(store(), RECENT_KEY, id);
    if (cmd.keys) teach(cmd.id.replace(/\.(agree|applause|love|laugh|unsure)$/, ".react"), cmd.keys, cmd.title);
  }, [teach]);
  const opened = open?.by;
  useEffect(() => { if (opened === "menu") teach("open", "K", "Open commands"); }, [opened, teach]);

  return (
    <>
      {open && <CommandBar build={build} from={open.from} onTheCard={open.from ? cardText(open.from) : null} onClose={close} onRan={ran} />}
      {tip && (
        <div key={tip.n} class="cmd-tip" role="status">
          <span class="cmd-tip-lead">Next time, press</span>
          <Kbd>{tip.keys}</Kbd>
          <span class="cmd-tip-what">{tip.what}</span>
        </div>
      )}
    </>
  );
}

let seq = 0;

function CommandBar({ build, from, onTheCard, onClose, onRan }: {
  build: SessionCommandsProps["build"]; from: string | null; onTheCard: string | null; onClose: () => void; onRan: (cmd: Command) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [uid] = useState(() => `creative-cmd-${++seq}`);
  const [q, setQ] = useState("");
  const [recent] = useState(() => remembered(store(), RECENT_KEY));
  // The selection is kept by id, so a row that moves as the board changes stays chosen.
  const [sel, setSel] = useState<string | undefined>();
  const [arriving, setArriving] = useState(true);
  const closed = useRef(false);
  const close = () => { if (closed.current) return; closed.current = true; onClose(); };
  useFocusScope(ref, { onEscape: close, trap: true, first: "input" });
  // A press on the dim space around the bar closes it, as Escape does.
  const scrim = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrim.current;
    if (!el) return;
    const down = (e: MouseEvent) => { if (e.target === el) close(); };
    el.addEventListener("mousedown", down);
    return () => el.removeEventListener("mousedown", down);
  }, [close]);

  const list = build(q, from, recent).slice(0, 40);
  const found = sel === undefined ? 0 : list.findIndex((c) => c.id === sel);
  const active = Math.max(0, found);
  const current = list[active];

  // One highlight glides from row to row (no glide under reduced motion: styles in commands.css).
  useLayoutEffect(() => {
    const box = listRef.current;
    const row = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !row) return;
    box.style.setProperty("--hl-y", `${row.offsetTop}px`);
    box.style.setProperty("--hl-h", `${row.offsetHeight}px`);
    row.scrollIntoView?.({ block: "nearest" });
  });

  const run = (cmd: Command | undefined) => {
    if (!cmd || closed.current) return;
    close();
    onRan(cmd);
    // After the bar has given the keyboard back to where it was, so a row that moves the keyboard keeps it there.
    setTimeout(() => cmd.run(), 0);
  };

  let group = "";
  return (
    <div ref={scrim} class="cmd-scrim">
      <div ref={ref} class="cmd-bar" role="dialog" aria-modal="true" aria-label={COMMANDS_TITLE}
        data-arrive={arriving ? "" : undefined} onAnimationEnd={(e) => { if (e.target === e.currentTarget) setArriving(false); }}>
        <div class="cmd-field">
          <Icon name="search" size={16} />
          <input ref={input} class="cmd-input" type="text" role="combobox" aria-expanded="true" aria-controls={`${uid}-list`}
            aria-autocomplete="list" aria-label={COMMANDS_PLACEHOLDER} placeholder={COMMANDS_PLACEHOLDER} value={q} autoComplete="off" spellcheck={false}
            aria-activedescendant={current ? `${uid}-${active}` : undefined}
            onInput={(e) => { setQ(e.currentTarget.value); setSel(undefined); }}
            onKeyDown={(e) => {
              if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!list.length) return;
                const next = (active + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
                setSel(list[next]?.id);
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (!e.repeat) run(current);
              }
            }} />
        </div>
        {onTheCard && <p class="cmd-on muted"><Icon name="note" size={12} /><span>On the card</span><b>{onTheCard}</b></p>}
        <div ref={listRef} id={`${uid}-list`} class="cmd-list" role="listbox" aria-label={COMMANDS_TITLE}>
          {list.length > 0 && <span class="cmd-hl" aria-hidden="true" />}
          {list.length === 0 && <p class="cmd-none muted" role="status">Nothing matches “{q.trim()}”.</p>}
          {list.map((cmd, i) => {
            const head = cmd.group !== group ? cmd.group : "";
            group = cmd.group;
            return (
              <Fragment key={`${cmd.group}:${cmd.id}`}>
                {head && <div class="cmd-head" aria-hidden="true">{head}</div>}
                <button id={`${uid}-${i}`} type="button" role="option" aria-selected={i === active} tabIndex={-1} class="cmd-row"
                  style={{ "--i": Math.min(i, 10) }} data-group={cmd.group}
                  onMouseMove={() => { if (cmd.id !== current?.id) setSel(cmd.id); }} onClick={() => run(cmd)}>
                  <span class="cmd-lead" aria-hidden="true">
                    {cmd.glyph ? <span class="cmd-glyph">{cmd.glyph}</span>
                      : cmd.hue !== undefined ? <span class="cmd-dot" data-peer-hue={cmd.hue === null ? undefined : peerHue(cmd.hue)} data-me={cmd.hue === null ? "" : undefined} />
                      : <Icon name={cmd.icon} size={14} />}
                  </span>
                  <span class="cmd-text">
                    <span class="cmd-title">{cmd.title}</span>
                    {cmd.sub && <span class="cmd-sub muted">{cmd.sub}</span>}
                  </span>
                  {cmd.keys && <Kbd>{cmd.keys}</Kbd>}
                </button>
              </Fragment>
            );
          })}
        </div>
        <p class="cmd-foot muted">
          <span><Kbd>↑</Kbd><Kbd>↓</Kbd> choose</span>
          <span><Kbd>Enter</Kbd> run</span>
          <span><Kbd>@</Kbd> people</span>
          <span><Kbd>Esc</Kbd> close</span>
        </p>
      </div>
    </div>
  );
}
