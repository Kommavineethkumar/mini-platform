import { Button, Icon, ToastStack, type StackToast } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SmokeResult } from "../core/app/smoke";
import type { Draft } from "../core/types";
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
  hex?: () => string;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ShareButton(p: ShareButtonProps) {
  const [working, setWorking] = useState(false);
  const [toast, setToast] = useState<StackToast | null>(null);
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);
  // The check reads one version of one app: when that changes, what it was going to share is no longer what is on screen.
  useEffect(() => { run.current?.abort(); setWorking(false); }, [p.draft.projectId, p.draft.app?.html]);

  const start = async () => {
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
      p.share({ appId: out.draft.id, version: out.draft.version, name: out.draft.name || "Your app", base64: out.base64, records: out.records });
    } catch (e) {
      if (!ctl.signal.aborted) setToast({ id: "share", kind: "warn", icon: "warn", text: "Couldn't get it ready to share.", sub: messageOf(e) });
    } finally {
      if (run.current === ctl && !ctl.signal.aborted) setWorking(false);
    }
  };

  return (
    <>
      <Button size="sm" class="bd-work-share" label="Share" title="Give this app to other people" haspopup="dialog" busy={working} disabled={p.busy || working} onClick={() => { void start(); }}>
        <Icon name="users" size={14} /><span class="bd-work-share-word">{working ? "Checking…" : "Share"}</span>
      </Button>
      {toast && <ToastStack items={[toast]} label="Share" onDismiss={() => setToast(null)} />}
    </>
  );
}
