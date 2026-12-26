// All of the ready-made apps in one place (docs/design/builder-ready.md, "The list of all of them"): opened from Start and from
// Mini's launcher. Found by search and a few plain groups, each with a true small picture; pressing one opens the app itself to try,
// with the choices that make it one's own beside it (ui/StarterPage.tsx) and the one next step under both. With no model it only
// offers to use an app, since describing one needs a model.
import { Button, Chip, ChipGroup, Dialog, Icon, IconButton, useRovingGrid } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { findReady, makeReady, READY, READY_GROUPS, type ReadyApp, type ReadyGroup, readyById } from "../core/ready";
import { chosen, type StarterChoices, starterOffers, type StarterPage, withChoices } from "../core/starterChoices";
import { Glyph } from "./AppFace";
import { keptPicture, pictureTaker } from "./readyPictures";
import { ScreenPictureFrame } from "./ScreenPictures";
import { StarterOwn, StarterStage } from "./StarterPage";
import "./ReadyShelf.css";

export interface ReadyShelfProps {
  theme: "light" | "dark";
  /** The app it opens on. Absent, or one that is not here: all of them. */
  at?: string;
  /** `choices`: what the person made their own first. Absent: the app as it is. */
  onUse: (id: string, choices?: StarterChoices) => Promise<void>;
  /** A page as this place has it: in the style its apps are made in (ui/useStyles.tsx). Absent: as it was drawn. */
  dress?: (html: string) => string;
  /** Puts words in Start's box. Absent: there is no model to describe an app to. */
  onDescribe?: (text: string) => void;
  onClose: () => void;
}

type Taker = ReturnType<typeof pictureTaker>;
const GAP = 16, CARD = 210;
/** The room beside the app for its choices, and how narrow the page is when they go under it (StarterPage.css). */
const SIDE = 276 + 24, NARROW = 660;
/** How long after the last choice the app is drawn again. */
const SETTLE_MS = 160;

/** How wide an element is, kept up to date. */
function useWidth<T extends HTMLElement>(again: unknown) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, [again]);
  return { ref, width };
}

/** An app's picture. It is there only while the card is in sight, so a long list never holds a frame for every app. */
function Look({ app, width, theme, taker }: { app: ReadyApp; width: number; theme: "light" | "dark"; taker: Taker }) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((all) => setSeen(all[all.length - 1]?.isIntersecting === true), { rootMargin: "60px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    taker.want(app.id, theme);
    return () => taker.leave(app.id);
  }, [seen, app.id, theme]);
  const doc = seen ? keptPicture(app.id, theme) : undefined;
  return (
    <span ref={box} class="bd-shelf-look">
      <ScreenPictureFrame {...(doc ? { doc } : {})} width={width} />
      {!doc && <span class="bd-shelf-wait"><Glyph name={app.icon} size={24} /></span>}
    </span>
  );
}

/** The open app: its page once it is there, the choices for it, and the page as they make it. */
function useStarter(id: string | undefined, dress: ReadyShelfProps["dress"]) {
  const [page, setPage] = useState<{ id: string; page: StarterPage } | null>(null);
  const [failed, setFailed] = useState(false);
  const [choices, choose] = useState<StarterChoices>({});
  // Going back to the list and in again finds what was chosen, for each app, while the list is open.
  const kept = useRef(new Map<string, StarterChoices>());
  const setChoices = (to: StarterChoices) => { if (id) kept.current.set(id, to); choose(to); };
  useEffect(() => {
    setPage(null); choose((id && kept.current.get(id)) || {}); setFailed(false);
    if (!id) return;
    let live = true;
    makeReady(id).then(({ html, header }) => { if (live) setPage({ id, page: { html: dress ? dress(html) : html, header } }); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [id]);
  const now = page && page.id === id ? page.page : null;
  const offers = useMemo(() => (now ? starterOffers(now) : null), [now]);
  const said = offers ? chosen(offers, choices) : null;
  // What is typed or pressed is drawn once it rests. A choice that cannot be made says why, and the app stays as it was.
  const key = JSON.stringify(said);
  const [shown, setShown] = useState<{ page: StarterPage; problem?: string } | null>(null);
  useEffect(() => {
    if (!now) { setShown(null); return; }
    if (!said) { setShown({ page: now }); return; }
    const t = setTimeout(() => {
      const got = withChoices(now, said);
      setShown((was) => ("problem" in got ? { page: was?.page ?? now, problem: got.problem } : { page: got }));
    }, SETTLE_MS);
    return () => clearTimeout(t);
  }, [now, key]);
  /** Read again from what was chosen last: a press on Use this app may come before the app was drawn with it. */
  const wrong = () => { const got = now && said ? withChoices(now, said) : null; return got && "problem" in got ? got.problem : undefined; };
  return { offers, choices, setChoices, said, shown, failed, wrong };
}

export function ReadyShelf({ theme, at, onUse, dress, onDescribe, onClose }: ReadyShelfProps) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<ReadyGroup | null>(null);
  const [open, setOpen] = useState<ReadyApp | undefined>(() => readyById(at));
  const [busy, setBusy] = useState(false);
  const [, taken] = useState(0);
  const [taker] = useState(() => pictureTaker(() => taken((n) => n + 1)));
  useEffect(() => () => taker.stop(), [taker]);
  // Opened again from Mini's launcher while it is open: on the app asked for now.
  useEffect(() => { setOpen(readyById(at)); }, [at]);
  const starter = useStarter(open?.id, dress);
  const { ref: page, width } = useWidth<HTMLDivElement>(open?.id);
  const columns = Math.max(1, Math.floor((width + GAP) / (CARD + GAP)));
  const card = width ? Math.floor((width - GAP * (columns - 1)) / columns) : 0;

  /** The room the running app has. */
  const room = Math.max(0, Math.floor(width < NARROW ? width : width - SIDE));

  const found = findReady(query).filter((r) => !group || r.group === group);
  // Nothing asked for: under their groups. A search is one list, the best first.
  const parts: [string, readonly ReadyApp[]][] = query.trim() || group ? [["", found]] : READY_GROUPS.map((g) => [g, found.filter((r) => r.group === g)]);
  const shown = parts.flatMap(([, apps]) => apps);
  const grid = useRovingGrid<HTMLDivElement>(shown.length);

  // Back gives the keyboard to the card that was open; an open app has it on its next step.
  const from = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (open) { page.current?.closest(".bd-shelf")?.querySelector<HTMLElement>(".bd-shelf-acts .btn.primary")?.focus({ preventScroll: true }); from.current = open.id; return; }
    if (from.current) page.current?.querySelector<HTMLElement>(`[data-app="${from.current}"]`)?.focus();
  }, [open?.id]);
  // The dialog keeps the first function it is given, so what Escape looks at is read here.
  const now = useRef({ open, query, busy });
  now.current = { open, query, busy };

  const use = (id: string) => {
    if (busy || starter.wrong()) return;
    setBusy(true);
    // Start goes when the app opens; if it could not be opened, Start says why.
    void (starter.said ? onUse(id, starter.said) : onUse(id)).finally(() => { setBusy(false); onClose(); });
  };
  const words = query.trim();
  return (
    <Dialog class="bd-shelf" title={open ? open.name : "Ready-made apps"} sub={open ? "Try it here first. You can change anything afterwards." : "Each one is finished. Try it, make it yours, and change what you like."}
      width={open ? 1080 : 960} first={open ? ".bd-shelf-acts .btn.primary" : ".bd-apps-search-in"} {...(open ? { footer: (
        <div class="bd-shelf-acts">
          {onDescribe && <Button onClick={() => onDescribe(open.text)} disabled={busy}>Describe my own version</Button>}
          <Button kind="primary" onClick={() => use(open.id)} disabled={busy || Boolean(starter.shown?.problem)}>{busy ? "Opening" : "Use this app"}</Button>
        </div>
      ) } : {})} onClose={onClose} canEscape={() => {
        // Escape goes one step back: out of an app, then out of the words typed, then out of the list.
        if (now.current.open && !now.current.busy) { setOpen(undefined); return false; }
        if (now.current.query) { setQuery(""); return false; }
        return true;
      }}>
      <div class="bd-shelf-page" ref={page}>
        {open ? (
          <>
            <Button kind="ghost" size="sm" icon="left" class="bd-shelf-back" onClick={() => setOpen(undefined)} disabled={busy}>All ready-made apps</Button>
            <div class="bd-starter" data-narrow={width < NARROW ? "" : undefined}>
              {starter.shown && room > 0
                ? <StarterStage key={open.id} page={starter.shown.page} theme={theme} width={room} waiting={<Look app={open} width={room} theme={theme} taker={taker} />} />
                : (
                  <div class="bd-try">
                    <div class="bd-try-frame">{room > 0 && <Look key={open.id} app={open} width={room} theme={theme} taker={taker} />}</div>
                    <div class="bd-try-under"><p class="muted small" role="status">{starter.failed ? "This app could not be opened to try. Close the list and open it again." : "Opening it to try"}</p></div>
                  </div>
                )}
              <div class="bd-starter-side">
                <ul class="bd-ready-has">{open.has.map((has) => <li key={has}><Icon name="check" size={14} /><span>{has}</span></li>)}</ul>
                {starter.offers && <StarterOwn key={open.id} offers={starter.offers} choices={starter.choices} onChange={starter.setChoices} {...(starter.shown?.problem ? { problem: starter.shown.problem } : {})} />}
              </div>
            </div>
          </>
        ) : (
          <>
            <div class="bd-shelf-find">
              <label class="bd-apps-search">
                <Icon name="search" size={14} />
                <input type="search" class="bd-apps-search-in" aria-label="Search ready-made apps" placeholder={`Search ${READY.length} apps`} value={query}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && words && shown[0]) { e.preventDefault(); setOpen(shown[0]); }
                    else if (e.key === "ArrowDown" && shown.length) { e.preventDefault(); page.current?.querySelector<HTMLElement>("[data-grid-focus]")?.focus(); }
                  }} />
                {query && <IconButton icon="x" size={12} label="Clear search" onClick={() => { setQuery(""); page.current?.querySelector<HTMLElement>(".bd-apps-search-in")?.focus(); }} />}
              </label>
              <ChipGroup label="Groups">
                {[null, ...READY_GROUPS].map((g) => <Chip key={g ?? "all"} pressed={group === g} onClick={() => setGroup(g)}>{g ?? "All"}</Chip>)}
              </ChipGroup>
            </div>
            <p class="sr-only" role="status">{words ? `${shown.length} found` : ""}</p>
            <div {...grid.props} class="bd-shelf-all">
              {card > 0 && parts.map(([name, apps]) => apps.length > 0 && (
                <section key={name || "found"} {...(name ? { "aria-labelledby": `bd-shelf-${name}` } : { "aria-label": "Found" })}>
                  {name && <h3 id={`bd-shelf-${name}`} class="bd-shelf-group">{name}</h3>}
                  <ul class="bd-shelf-list" style={{ "--bd-shelf-card": `${card}px`, "--bd-shelf-gap": `${GAP}px` }}>
                    {apps.map((r) => (
                      <li key={r.id} data-grid-cell>
                        <button type="button" class="bd-shelf-card" data-grid-focus data-app={r.id} tabIndex={grid.tabIndex(shown.indexOf(r))} onClick={() => setOpen(r)}>
                          <Look app={r} width={card} theme={theme} taker={taker} />
                          <span class="bd-shelf-name"><Glyph name={r.icon} />{r.name}</span>
                          <span class="muted small">{r.has[0]}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {!shown.length && (
                <div class="bd-shelf-none">
                  <p>No ready-made app fits “{words}”{group ? ` under ${group}` : ""}.</p>
                  <div class="row-gap">
                    {onDescribe && <Button kind="primary" onClick={() => onDescribe(words)}>Describe it instead</Button>}
                    <Button onClick={() => { setQuery(""); setGroup(null); }}>Show all</Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
