import { Button, Dialog, Icon, TextArea, ToastStack, type StackToast } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { problemWords } from "../core/app/problemWords";
import type { SmokeResult } from "../core/app/smoke";
import { keepAsk } from "../core/app/keeps";
import { MAX_NEWS } from "../core/app/news";
import { givenVersion, lossesIn, newsToTell } from "../core/published";
import type { Draft } from "../core/types";
import { LossNote, type MoveField, moveInto } from "./LossNote";
import { forLocalInstall, randomHex } from "./PublishMenu";

// Share (docs/design/builder-share.md): one press checks the app as Publish does, packs it and hands it to Mini, whose own window
// asks who gets it. Builder never learns who that is, and nothing leaves this computer before the person's press there.

/** The app as it is handed to Mini's Share window (ui/shell/src/state/builderHook.ts). */
export interface SharePackage { appId: string; version: string; name: string; base64: string; /** It keeps records its people can share. */ records: boolean }

export interface ShareButtonProps {
  draft: Draft;
  /** A turn is running: the app may still change. */
  busy: boolean;
  check: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** Keep the id and version the app was shared with. */
  keep: (d: Draft) => void;
  share: (pkg: SharePackage) => void;
  onFix: (ask: string) => void;
  /** Write this in the chat box. Nothing is sent. */
  onAsk?: (ask: string) => void;
  /** Shows what people put in a field that is gone in one of the new ones, as a step in the chat (LossNote.tsx). */
  onMove?: MoveField;
  /** Opens the tour for new people. The first time the app is shared, a notice says that there is one. */
  onTour?: () => void;
  hex?: () => string;
  /** Filled in with what a press on Share does, for the other places that offer it (the Publish panel). */
  go?: { current: (() => void) | null };
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ShareButton(p: ShareButtonProps) {
  const [working, setWorking] = useState(false);
  const [toast, setToast] = useState<StackToast | null>(null);
  /** People have an earlier version: what is new in this one, and what they would stop seeing, before anything is packed. */
  const [next, setNext] = useState<{ asked: string[] } | null>(null);
  const [text, setText] = useState("");
  /** What the person wrote themselves, and in which app: kept until a version goes out with it, whatever stops this one. */
  const wrote = useRef<{ project?: string; text: string } | null>(null);
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);
  const tellTour = useRef(false), tour = useRef(p.onTour);
  tour.current = p.onTour;
  // The check reads one version of one app: when that changes, what it was going to share is no longer what is on screen.
  useEffect(() => { run.current?.abort(); setWorking(false); setNext(null); tellTour.current = false; }, [p.draft.projectId, p.draft.app?.html]);

  // Mini's window takes the keyboard out of this frame, and WebKit then forgets which button had it. When the frame has it
  // again and nothing here does, it goes back to Share.
  const button = useRef<HTMLButtonElement | null>(null);
  const away = useRef(false);
  // Only once it went: whoever turned back in Mini's window, to give it another name for one, has nobody to tell this about.
  const went = Boolean(givenVersion(p.draft)), tell = useRef(() => {});
  tell.current = () => {
    if (!tellTour.current || !went || away.current) return;
    tellTour.current = false;
    setToast({ id: "share-tour", icon: "map", text: "People who open it for the first time get a short tour.", sub: "You can change what it says.", duration: 12000, actions: [{ label: "See the tour", run: () => { setToast(null); tour.current?.(); } }] });
  };
  useEffect(() => tell.current(), [went]);
  useEffect(() => {
    const back = () => {
      if (!away.current) return;
      away.current = false;
      tell.current();
      const at = document.activeElement;
      if (!at || at === document.body) button.current?.focus({ preventScroll: true });
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);

  /** The version people were last given by Share, or as a file, or that waits for their admin; Publish looks at the one in this Mini. */
  const theirs = givenVersion(p.draft);
  const losses = next ? lossesIn(p.draft, theirs) : [];
  const start = async (sure = false) => {
    if (working) return;
    const news = newsToTell(p.draft, theirs);
    if (news && !sure) { setText(wrote.current?.project === p.draft.projectId ? wrote.current?.text ?? news.text : news.text); setNext({ asked: news.asked }); return; }
    setNext(null);
    run.current?.abort();
    const ctl = new AbortController();
    run.current = ctl;
    const d = p.draft;
    setToast(null); setWorking(true);
    try {
      if (d.app) {
        const r = await p.check(d.app.html, ctl.signal);
        if (ctl.signal.aborted) return;
        const problem = r.problems.find((x) => x.severity !== "warn")?.message ?? (r.run.passed ? null : "The app did not start.");
        if (problem) {
          setToast({ id: "share", kind: "warn", icon: "warn", text: "Fix a problem before you share it.", sub: problemWords({ message: problem }), actions: [{ label: "Try to fix it", run: () => { setToast(null); p.onFix(`Fix this: ${problem}`); } }] });
          return;
        }
      }
      const { sendingOf } = await import("../core/sending");
      const out = await sendingOf(d, forLocalInstall(d, (p.hex ?? randomHex)()), true, news ? { text, before: news.before } : undefined);
      if (ctl.signal.aborted) return;
      p.keep(out.draft);
      wrote.current = null;
      away.current = true;
      tellTour.current = !theirs && !d.tour && Boolean(d.app && p.onTour);
      p.share({ appId: out.draft.id, version: out.draft.version, name: out.draft.name || "Your app", base64: out.base64, records: out.records });
    } catch (e) {
      if (!ctl.signal.aborted) setToast({ id: "share", kind: "warn", icon: "warn", text: "Couldn't get it ready to share.", sub: messageOf(e) });
    } finally {
      if (run.current === ctl && !ctl.signal.aborted) setWorking(false);
    }
  };

  if (p.go) p.go.current = () => { if (!p.busy) void start(); };

  return (
    <>
      {/* Not disabled while it checks: a disabled button loses the keyboard, and it is wanted here again when Mini's window closes. */}
      <Button size="sm" class="bd-work-share" label="Share" title="Give this app to other people" haspopup="dialog" busy={working} disabled={p.busy} onClick={(e) => { button.current = e.currentTarget as HTMLButtonElement; void start(); }}>
        <Icon name="share" size={14} /><span class="bd-work-share-word">{working ? "Checking…" : "Share"}</span>
      </Button>
      {next && (
        <Dialog title="Share this version?" width={460} onClose={() => setNext(null)}
          footer={losses.length > 0 ? <>
            <Button onClick={() => { void start(true); }}>Share anyway</Button>
            {p.onAsk && <Button kind="primary" onClick={() => { setNext(null); p.onAsk?.(keepAsk(losses)); }}>Ask Builder to keep it</Button>}
          </> : <>
            <Button onClick={() => setNext(null)}>Cancel</Button>
            <Button kind="primary" onClick={() => { void start(true); }}>Share</Button>
          </>}>
          <div class="bd-share-next">
            {losses.length > 0 && <LossNote losses={losses} onMove={p.draft.app && p.onMove && !p.busy ? (l, to) => { if (p.onMove && p.draft.app) moveInto(p.draft.app.html, l, to, p.onMove); } : undefined} />}
            <TextArea label="What is new in it? (optional)" value={text} rows={3} maxLength={MAX_NEWS} onInput={(v) => { wrote.current = { project: p.draft.projectId, text: v }; setText(v); }} placeholder="For example: you can give each task a due date"
              hint="People who have the app see this with the offer to update, and once at its top after it." />
            {next.asked.length > 0 && <div class="muted small"><p>What you asked for since the version they have. Only you see this:</p><ul>{next.asked.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
          </div>
        </Dialog>
      )}
      {toast && <ToastStack items={[toast]} label="Share" onDismiss={() => setToast(null)} />}
    </>
  );
}
