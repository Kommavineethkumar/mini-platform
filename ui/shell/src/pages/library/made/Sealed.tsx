// A made app to try before it is added: the page itself, in a frame that reaches nothing. The host reads it out of the listed package
// (`POST /api/v1/packages/source`), so nothing is installed to look at it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { HostError, api, explain } from "../../../api/client";
import { connection, resolvedTheme } from "../../../state/store";
import type { MadeApp } from "./model";

type Doc = typeof import("./sealedDoc");
type Got = { is: "loading" } | { is: "app"; doc: string; channel: string } | { is: "none" } | { is: "failed"; why: string };

/** Scripts, forms and the app's own questions. Nothing else: not the same origin, no pop-ups, no downloads, no way out of the frame. */
const SANDBOX = "allow-scripts allow-forms allow-modals";

export function Sealed({ app }: { app: MadeApp }) {
  const [got, setGot] = useState<Got>({ is: "loading" }), [again, setAgain] = useState(0), [start, setStart] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null), theme = resolvedTheme.value, code = useRef<Doc>(), was = useRef(theme);
  const account = app.entry.source.startsWith("portal:") ? app.entry.source.slice(7) : "", { id, version } = app, online = connection.value === "online";

  useEffect(() => {
    let gone = false;
    setGot({ is: "loading" });
    void (async () => {
      const [{ source }, m] = await Promise.all([api.listedSource({ account, packageId: id, version }), import("./sealedDoc")]);
      was.current = resolvedTheme.peek();
      const channel = crypto.randomUUID(), doc = m.sealedDoc(source, was.current, channel);
      code.current = m;
      if (!gone) setGot(doc ? { is: "app", doc, channel } : { is: "none" });
    })().catch((e: unknown) => {
      // Made elsewhere, or in an older Builder: there is no page to show, and trying again would not change that.
      if (!gone) setGot(e instanceof HostError && (e.status === 404 || e.status === 400) ? { is: "none" } : { is: "failed", why: explain(e) });
    });
    return () => { gone = true; };
  }, [account, id, version, again]);

  useEffect(() => {
    if (got.is !== "app" || was.current === theme) return;
    was.current = theme;
    frame.current?.contentWindow?.postMessage(code.current?.themeWord(theme, got.channel), "*");
  }, [theme, got]);

  if (got.is === "none") return <p class="made-try-none muted">This one can’t be tried here. Add it to see what it does.</p>;
  return (
    <section class="made-try" aria-label={`Try ${app.name}`} aria-busy={got.is === "loading"}>
      <div class="made-try-stage">
        {got.is === "app" ? <iframe key={start} ref={frame} title={`${app.name}, to try`} sandbox={SANDBOX} srcDoc={got.doc} onLoad={() => { if (was.current !== resolvedTheme.peek()) was.current = resolvedTheme.peek(); frame.current?.contentWindow?.postMessage(code.current?.themeWord(resolvedTheme.peek(), got.channel), "*"); }} />
          : got.is === "loading" ? <p class="muted" role="status">Getting {app.name}…</p>
            : <div class="made-try-failed" role="status"><p class="muted">{online ? got.why : `Mini is offline, so ${app.name} can’t be shown.`}</p><Button size="sm" onClick={() => setAgain(again + 1)}>Try again</Button></div>}
      </div>
      {got.is === "app" && <div class="made-try-under"><p class="muted made-sm">Try it here. Nothing you put in is kept.</p><IconButton icon="refresh" size={14} label={`Start ${app.name} again`} onClick={() => setStart(start + 1)} /></div>}
    </section>
  );
}
