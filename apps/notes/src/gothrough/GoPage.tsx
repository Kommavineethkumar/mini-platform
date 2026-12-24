// Going through a list: one step at a time in the editor's place, with what comes after it in view. Everything has a fixed place,
// so the eye and the pointer stay where they are from step to step; only the words change, coming up from where "Next" stood.
import { Button, Field, Icon, IconButton, Kbd, LinkButton, MenuItem, MenuSep, Popover, motionLevel, settle, shortcutTitle, useScrollEdges } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Markdown, MarkdownLine, type MarkdownProps } from "../markdown";
import type { Announce } from "../ui/types";
import { GoResult, type ResultProps } from "./GoResult";
import { REMARK_MOST, answer, answersOn, atResult, begin, beforeWords, cleanRemark, goTo, lastTime, nextOpen, placeOf, pressOf, shortDay, tallyOf, type Going, type Kept, type List, type Step, type Verdict } from "./model";
import type { Change } from "./store";

/** After this long away the page says since when the list is being gone through, with a way to start over. */
const OLD_MS = 8 * 3_600_000;
/** The most rows a menu shows at once (docs/dev/SIMPLE_FIRST.md). */
const MENU_MOST = 9;

export interface GoPageProps {
  list: List; kept: Kept; change: (fn: Change) => void; failed: boolean;
  compact: boolean; announce: Announce;
  /** Back to the note, at this step. */
  leave: (step?: Step) => void;
  /** What a link in a step does. */
  links: Pick<MarkdownProps, "onWikiLink" | "onLink" | "hasNote">;
  result: Omit<ResultProps, "list" | "going" | "runs" | "announce">;
}

/** The step's words come in from below when going on and from above when going back. */
function comeIn(el: HTMLElement, way: number): void {
  if (motionLevel() !== "full" || typeof el.animate !== "function") { settle(el); return; }
  const cs = getComputedStyle(el);
  el.animate([{ opacity: 0, transform: `translateY(${way * 14}px)` }, { opacity: 1, transform: "none" }], { duration: Number.parseFloat(cs.getPropertyValue("--dur-slow")) || 240, easing: cs.getPropertyValue("--ease").trim() || "ease-out" });
}

export function GoPage({ list, kept, change, failed, compact, announce, leave, links, result }: GoPageProps) {
  const { steps, sections } = list, going = kept.now, now = Date.now();
  const { by, gone } = answersOn(steps, going?.answers ?? []), tally = tallyOf(by);
  const over = !!result.written || (steps.length > 0 && atResult(going, by));
  const at = placeOf(steps, by, going), step = steps[at], section = step && sections[step.section];
  const page = useRef<HTMLElement>(null), words = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<{ a: "skip" | "wrong"; words: string } | null>(null);
  const [menu, setMenu] = useState<{ kind: "sections" | "more"; x: number; y: number; all?: boolean } | null>(null);
  // One quiet line over the step: that this was begun a while ago, or that it was started over.
  const [notice, setNotice] = useState<{ old: number } | { was: Going } | null>(() => (going?.answers.length && now - going.seen > OLD_MS ? { old: going.started } : null));
  const before = step ? lastTime(step, kept.runs) : null, said = before && beforeWords(before, now);
  const stepKey = step ? `${step.k} ${step.s} ${step.n}` : "";

  // A step longer than its place says so at its edge; the arrow keys move through it.
  useScrollEdges(words, `${stepKey} ${over}`);

  const focusMain = () => page.current?.querySelector<HTMLElement>(".go-main")?.focus({ preventScroll: true });
  const drawn = useRef({ at, over, stepKey });
  useLayoutEffect(() => {
    const was = drawn.current;
    drawn.current = { at, over, stepKey };
    if (was.stepKey === stepKey && was.over === over) return;
    setAsking(null);
    if (words.current) { words.current.scrollTop = 0; if (was.over === over) comeIn(words.current, at < was.at ? -1 : 1); }
    if (step && !over) announce(`Step ${at + 1} of ${steps.length}. ${section?.name && (at === section.first || was.over) ? `${section.name}. ` : ""}${step.shown}${said ? `. ${said.when}: ${said.what}` : ""}`);
  }, [stepKey, over]);
  // The keyboard is on the main button of what is shown, on the first draw too.
  useLayoutEffect(focusMain, [stepKey, over, !!result.written]);
  useLayoutEffect(() => { if (asking) page.current?.querySelector<HTMLInputElement>(".go-ask input")?.focus({ preventScroll: true }); }, [asking?.a]);

  const g = (k: Kept) => k.now ?? begin(now);
  const give = (a: Verdict, remark = "") => {
    if (!step) return;
    setNotice(null); setAsking(null);
    const when = Date.now();
    change((k) => ({ ...k, now: answer(g(k), list, at, a, remark, when) }));
    if (nextOpen(by, at) === at) focusMain();
  };
  const go = (to: number) => { if (to >= 0 && to < steps.length && to !== at) { const when = Date.now(); change((k) => ({ ...k, now: goTo(g(k), list, to, when) })); } };
  const toResult = (how: "all" | "early") => change((k) => ({ ...k, now: { ...g(k), over: how } }));
  const on = () => { if (at < steps.length - 1) go(at + 1); else if (!tally.left) toResult("all"); };
  const ask = (a: "skip" | "wrong") => setAsking({ a, words: by[at]?.r ?? "" });
  const startOver = () => {
    const was = kept.now;
    change((k) => ({ ...k, now: begin(Date.now()) }));
    setNotice(was?.answers.length ? { was } : null);
    announce("Started over.");
    setTimeout(focusMain, 0);
  };

  const press = useRef((_e: KeyboardEvent) => {});
  press.current = (e) => {
    const el = e.target instanceof HTMLElement ? e.target : null, typing = !!el?.closest("input:not([type=radio],[type=checkbox]), textarea, select");
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || menu || !(el === document.body || page.current?.contains(el))) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !typing && !over) { if (words.current) { e.preventDefault(); words.current.scrollTop += e.key === "ArrowDown" ? 60 : -60; } return; }
    const what = pressOf(e);
    if (!what) return;
    if (what === "leave") { e.preventDefault(); if (asking) { setAsking(null); setTimeout(focusMain, 0); } else leave(over ? undefined : step); return; }
    // A held key answers once: the next step is read before it is ticked.
    if (e.repeat && what !== "back" && what !== "on") { e.preventDefault(); return; }
    if (typing || over || asking || !step) return;
    // Enter on another control is that control's.
    if (e.key === "Enter" && el?.closest("button, a, [role=button]") && !el.closest(".go-main")) return;
    e.preventDefault();
    if (what === "done") give("done");
    else if (what === "back") go(at - 1);
    else if (what === "on") on();
    else ask(what);
  };
  // Before the first paint: the first key counts too.
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => press.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openMenu = (kind: "sections" | "more") => (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ kind, x: kind === "more" ? Math.max(8, r.right - 240) : r.left, y: r.bottom + 4 }); };
  const pick = (what: () => void) => () => { setMenu(null); setTimeout(what, 0); };
  const jump = (first: number, count: number) => { const open = by.findIndex((x, i) => i >= first && i < first + count && !x); go(open < 0 ? first : open); setTimeout(focusMain, 0); };
  const given = by[at], next = steps[at + 1];
  const size = !step || step.shown.length <= 70 ? "l" : step.shown.length <= 180 ? "m" : "s";

  return (
    <section ref={page} class="editor go" aria-label={`Going through ${list.title}`} data-own-escape data-mini-region="editor" data-mini-region-label="Go through a checklist"
      onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "e") { e.preventDefault(); e.stopPropagation(); } }}>
      <div class="bar" data-mini-region="editor/toolbar" data-mini-region-label="Checklist toolbar">
        <IconButton icon="left" label="Back to the note" shortcut="esc" onClick={() => leave(over ? undefined : step)} />
        <h2 class="grow" title={list.title}>{list.title}</h2>
        {!result.written && steps.length > 0 && <IconButton icon="more" label="More" haspopup="menu" expanded={menu?.kind === "more"} onClick={openMenu("more")} />}
      </div>
      <div class="mini-pline go-line" aria-hidden="true" style={{ "--v": result.written ? 1 : steps.length ? (steps.length - tally.left) / steps.length : 0 }}><i /></div>
      {over ? <GoResult {...result} list={list} going={going ?? begin(now)} runs={kept.runs} announce={announce} />
        : !step ? <div class="go-col go-none"><p>There are no to-dos in this note any more.</p><Button class="go-main" onClick={() => leave()}>Back to the note</Button></div>
        : (
          <div class="go-col">
            <div class="go-over">
              {sections.length > 1
                ? <Button size="sm" kind="ghost" class="go-section" haspopup="menu" expanded={menu?.kind === "sections"} label={`Section: ${section?.name || list.title}. Go to another section`} onClick={openMenu("sections")}><bdi>{section?.name || "Start"}</bdi><Icon name="down" size={12} /></Button>
                : <span class="go-section"><bdi>{section?.name}</bdi></span>}
              <span class="go-count">
                <IconButton icon="left" size={14} label="Step before" shortcut="Left" disabled={at === 0} onClick={() => go(at - 1)} />
                <span class="num">{`Step ${at + 1} of ${steps.length}`}</span>
                <IconButton icon="right" size={14} label="Step after" shortcut="Right" disabled={at === steps.length - 1 && tally.left > 0} onClick={on} />
              </span>
            </div>
            <div ref={words} class="go-step">
              <h3 class="go-words" data-size={size} dir="auto"><MarkdownLine text={step.text} {...links} /></h3>
              {step.details && <div class="go-details" dir="auto"><Markdown text={step.details} readOnly {...links} /></div>}
              {said && <Line icon="history" class="go-before">{said.when}: <bdi>{said.what}</bdi></Line>}
              {given && <Line icon={given.a === "done" ? "check" : given.a === "wrong" ? "warn" : "minus"}>{given.a === "done" ? "Done" : given.a === "wrong" ? "Something was wrong" : "Skipped"}{given.r && <>: <bdi>{given.r}</bdi></>}</Line>}
              {!given && gone.length > 0 && !at && <Line icon="info">The list changed since you began. New and changed steps are asked again.</Line>}
            </div>
            {notice && (
              <p class="go-notice" role="status">
                {"old" in notice ? <>{`You began ${shortDay(notice.old, now) === "today" ? "earlier today" : `on ${shortDay(notice.old, now)}`}.`} <LinkButton size="inline" onClick={startOver}>Start over</LinkButton></>
                  : <>Started over. <LinkButton size="inline" onClick={() => { const { was } = notice; setNotice(null); change((k) => ({ ...k, now: was })); setTimeout(focusMain, 0); }}>Undo</LinkButton></>}
              </p>
            )}
            {asking ? (
              <div class="go-ask">
                <Field label={asking.a === "wrong" ? "What is wrong, if you like" : "Why skip it, if you like"} value={asking.words}
                  onInput={(v) => setAsking({ ...asking, words: Array.from(v).slice(0, REMARK_MOST).join("") })} onEnter={() => give(asking.a, cleanRemark(asking.words))} />
                <Button size="lg" kind="primary" onClick={() => give(asking.a, asking.words)}>{asking.a === "wrong" ? "Mark as wrong" : "Skip this step"}</Button>
                <Button size="lg" kind="ghost" onClick={() => { setAsking(null); setTimeout(focusMain, 0); }}>Cancel</Button>
              </div>
            ) : (
              <div class="go-acts">
                <Button size="lg" kind="primary" icon="check" class="go-main" shortcut="D" title={shortcutTitle("Done", "Enter")} onClick={() => give("done")}>Done{!compact && <Kbd silent>⏎</Kbd>}</Button>
                <Button size="lg" shortcut="S" onClick={() => ask("skip")}>Skip{!compact && <Kbd silent>S</Kbd>}</Button>
                <Button size="lg" shortcut="W" onClick={() => ask("wrong")}>Something's wrong{!compact && <Kbd silent>W</Kbd>}</Button>
              </div>
            )}
            <p class="go-next">{next ? <><span>Next</span> <bdi class="go-next-words">{next.shown}</bdi></> : tally.left > (given ? 0 : 1) ? <span>{`The last step. ${tally.left - (given ? 0 : 1)} before it ${tally.left - (given ? 0 : 1) === 1 ? "is" : "are"} still open.`}</span> : <span>The last step.</span>}</p>
            {failed && <p class="go-failed" role="alert"><Icon name="warn" size={13} />Your place could not be stored. It is kept only while Notes is open.</p>}
          </div>
        )}
      {menu?.kind === "sections" && (
        <Popover x={menu.x} y={menu.y} width={280} label="Sections" onClose={() => setMenu(null)}>
          {(menu.all ? sections : sections.slice(0, sections.length > MENU_MOST + 1 ? MENU_MOST : undefined)).map((s, i) => {
            const open = by.slice(s.first, s.first + s.count).filter((x) => !x).length;
            return <MenuItem key={i} icon={open ? "list" : "check"} selected={i === step?.section} sub={open ? `${open} open` : "all answered"} onClick={pick(() => jump(s.first, s.count))}>{s.name || "Start"}</MenuItem>;
          })}
          {!menu.all && sections.length > MENU_MOST + 1 && <MenuItem icon="more" onClick={() => setMenu({ ...menu, all: true })}>More…</MenuItem>}
        </Popover>
      )}
      {menu?.kind === "more" && (
        <Popover x={menu.x} y={menu.y} width={240} label="More" onClose={() => setMenu(null)}>
          {over ? <MenuItem icon="left" onClick={pick(result.onSteps)}>Back to the steps</MenuItem>
            : <MenuItem icon="flag" disabled={tally.left === tally.total} onClick={pick(() => toResult("early"))}>Stop here and see the result</MenuItem>}
          {!over && step && <MenuItem icon="note" onClick={pick(() => leave(step))}>Show this step in the note</MenuItem>}
          <MenuSep />
          <MenuItem icon="refresh" disabled={!going?.answers.length} onClick={pick(startOver)}>Start over</MenuItem>
        </Popover>
      )}
    </section>
  );
}

const Line = ({ icon, children, class: cls }: { icon: string; children: ComponentChildren; class?: string }) => <p class={`go-said${cls ? ` ${cls}` : ""}`}><Icon name={icon} size={14} /><span>{children}</span></p>;
