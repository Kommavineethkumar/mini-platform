// See how a file got here (Labs, `labsHistory`): the small pieces its card and pages share.
import type { ComponentChild, RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { GitCommitFile } from "@mini/types";
import { Button, Icon, IconButton, Spinner, trailAgo } from "@mini/kit";
import { mini } from "@mini/sdk";
import { libraryTarget } from "../accessTaken";
import { copyText } from "../clipboard";
import { shutOut } from "../commit/trouble";
import { explain } from "../files";
import { Late } from "./asks";
import { exactTime, initialOf, shortId } from "./model";
import { shutWords } from "./useHistory";

/** A date as the rest of Mini says it, with the exact time in the tooltip. */
export const When = ({ at }: { at: number }) => <time class="hi-when" dateTime={new Date(at).toISOString()} title={exactTime(at)}>{trailAgo(at, Date.now())}</time>;
export const Initial = ({ name }: { name: string }) => <span class="hi-init" aria-hidden="true">{initialOf(name)}</span>;
/** The commit's short id; a press copies the whole one. */
export function CommitId({ sha }: { sha: string }) {
  const [said, setSaid] = useState("");
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), 2_000); return () => clearTimeout(t); }, [said]);
  return (
    <button type="button" class="hi-id" title={`Copy the commit's id\n${sha}`} aria-label={`Copy the commit's id, ${shortId(sha)}`} onClick={() => { void copyText(sha).then((ok) => setSaid(ok ? "Copied" : "Could not copy")); }}>
      <Icon name={said === "Copied" ? "check" : "copy"} size={11} /><span class="hi-hash">{shortId(sha)}</span><span role="status">{said}</span>
    </button>
  );
}
export const Middle = ({ children }: { children: ComponentChild }) => <div class="hi-middle">{children}</div>;
export const Busy = ({ label }: { label: string }) => <Middle><Spinner color="var(--muted)" label={label} /></Middle>;
export const wrongWords = (e: unknown): string => shutWords(e) ?? explain(e);

/** The answer to a question that changes with `key`. The one before stays while a new one is on its way, and says so. */
export function useAnswer<T>(key: string | null, ask: () => Promise<T>, wait = 0): { got: T | undefined; of: string | null; error: unknown; again(): void } {
  const [state, setState] = useState<{ of: string | null; got?: T; error?: unknown }>({ of: null });
  const [tries, setTries] = useState(0), latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (key === null) return;
    let here = true;
    const go = () => { latest.current().then((got) => { if (here) setState({ of: key, got }); }, (error: unknown) => { if (here && !(error instanceof Late)) setState({ of: key, error }); }); };
    let t: ReturnType<typeof setTimeout> | undefined;
    if (wait) t = setTimeout(go, wait); else go();
    return () => { here = false; clearTimeout(t); };
  }, [key, tries]);
  return { got: state.got, of: state.of, error: state.error, again: useCallback(() => { setState({ of: null }); setTries((n) => n + 1); }, []) };
}

/** The head of a page: what it is, a way back where there is one, and Close. */
export function Head({ title, deep, onBack, onClose, children }: { title: ComponentChild; deep: boolean; onBack(): void; onClose(): void; children?: ComponentChild }) {
  return (
    <header class="hi-head">
      {deep && <IconButton icon="left" label="Back" onClick={onBack} />}
      <h2>{title}</h2>
      <span class="grow" />
      {children}
      <IconButton icon="x" label="Close history" onClick={onClose} />
    </header>
  );
}

/** What a list of commits needs of the keyboard. The list keeps the focus, its rows never take it. */
export function listKeys(e: KeyboardEvent, o: { at: number; count: number; list: RefObject<HTMLElement>; to(i: number): void; enter(): void }): void {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !o.count) return;
  const typing = e.target instanceof HTMLInputElement, page = Math.max(1, Math.floor((o.list.current?.clientHeight ?? 400) / 44) - 1);
  const to = e.key === "ArrowDown" ? o.at + 1 : e.key === "ArrowUp" ? o.at - 1 : e.key === "PageDown" ? o.at + page : e.key === "PageUp" ? o.at - page : typing ? null : e.key === "Home" ? 0 : e.key === "End" ? o.count - 1 : null;
  if (to !== null) { e.preventDefault(); o.to(Math.max(0, Math.min(o.count - 1, to))); }
  else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) o.enter(); }
}
/** Keeps the chosen row in sight, and asks for more when the end comes near. */
export function useList(list: RefObject<HTMLElement>, at: number, count: number, more: (() => void) | null): () => void {
  const next = useRef(more);
  next.current = more;
  useLayoutEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at]);
  useEffect(() => { if (at >= count - 6) next.current?.(); }, [at, count]);
  return useCallback(() => { const el = list.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 600) next.current?.(); }, [list]);
}
/** What can be done about a look that failed: allow git, or try again. */
export function Again({ of, onClick }: { of: unknown; onClick(): void }) {
  const why = shutOut(of)?.kind;
  return why === "access" || why === "undeclared" ? <Button size="sm" onClick={() => mini.ui.openView(libraryTarget())}>Open in Library</Button> : <Button size="sm" icon="refresh" onClick={onClick}>Try again</Button>;
}
export function FileCounts({ f }: { f: Pick<GitCommitFile, "additions" | "deletions" | "binary"> }) {
  if (f.binary) return <span class="hi-n">not text</span>;
  return <span class="hi-n num">{f.additions > 0 && <span class="add">+{f.additions.toLocaleString("en-US")}</span>}{f.deletions > 0 && <span class="del">−{f.deletions.toLocaleString("en-US")}</span>}</span>;
}
