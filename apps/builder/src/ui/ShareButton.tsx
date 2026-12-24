import { Button, Dialog, Icon, ToastStack, type StackToast } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SmokeResult } from "../core/app/smoke";
import { keepAsk, type Loss } from "../core/app/keeps";
import { lossesIn } from "../core/published";
import type { Draft } from "../core/types";
import { LossNote } from "./LossNote";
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
  hex?: () => string;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ShareButton(p: ShareButtonProps) {
  const [working, setWorking] = useState(false);
  const [toast, setToast] = useState<StackToast | null>(null);
  /** The people it is shared with would stop seeing these: asked about before anything is packed. */
  const [losses, setLosses] = useState<Loss[] | null>(null);
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);
  // The check reads one version of one app: when that changes, what it was going to share is no longer what is on screen.
  useEffect(() => { run.current?.abort(); setWorking(false); setLosses(null); }, [p.draft.projectId, p.draft.app?.html]);

  // Mini's window takes the keyboard out of this frame, and WebKit then forgets which button had it. When the frame has it
  // again and nothing here does, it goes back to Share.
  const button = useRef<HTMLButtonElement | null>(null);
  const away = useRef(false);
  useEffect(() => {
    const back = () => {
      if (!away.current) return;
      away.current = false;
      const at = document.activeElement;
      if (!at || at === document.body) button.current?.focus({ preventScroll: true });
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);

  /** The version people were last given by Share, or as a file; Publish looks at the one in this Mini. */
  const theirs = p.draft.sent?.find((x) => x.out?.includes("shared") || x.out?.includes("file"));
  const start = async (sure = false) => {
    if (working) return;
    const lost = sure ? [] : lossesIn(p.draft, theirs);
    if (lost.length > 0) { setLosses(lost); return; }
    setLosses(null);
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
          setToast({ id: "share", kind: "warn", icon: "warn", text: "Fix a problem before you share it.", sub: problem, actions: [{ label: "Try to fix it", run: () => { setToast(null); p.onFix(`Fix this: ${problem}`); } }] });
          return;
        }
      }
      const { sendingOf } = await import("../core/sending");
      const out = await sendingOf(d, forLocalInstall(d, (p.hex ?? randomHex)()));
      if (ctl.signal.aborted) return;
      p.keep(out.draft);
      away.current = true;
      p.share({ appId: out.draft.id, version: out.draft.version, name: out.draft.name || "Your app", base64: out.base64, records: out.records });
    } catch (e) {
      if (!ctl.signal.aborted) setToast({ id: "share", kind: "warn", icon: "warn", text: "Couldn't get it ready to share.", sub: messageOf(e) });
    } finally {
      if (run.current === ctl && !ctl.signal.aborted) setWorking(false);
    }
  };

  return (
    <>
      {/* Not disabled while it checks: a disabled button loses the keyboard, and it is wanted here again when Mini's window closes. */}
      <Button size="sm" class="bd-work-share" label="Share" title="Give this app to other people" haspopup="dialog" busy={working} disabled={p.busy} onClick={(e) => { button.current = e.currentTarget as HTMLButtonElement; void start(); }}>
        <Icon name="share" size={14} /><span class="bd-work-share-word">{working ? "Checking…" : "Share"}</span>
      </Button>
      {losses && (
        <Dialog title="Share this version?" width={440} onClose={() => setLosses(null)}
          footer={<>
            <Button onClick={() => { void start(true); }}>Share anyway</Button>
            {p.onAsk && <Button kind="primary" onClick={() => { const l = losses; setLosses(null); p.onAsk?.(keepAsk(l)); }}>Ask Builder to keep it</Button>}
          </>}>
          <LossNote losses={losses} />
        </Dialog>
      )}
      {toast && <ToastStack items={[toast]} label="Share" onDismiss={() => setToast(null)} />}
    </>
  );
}
