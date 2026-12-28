// What is new in the ready-made app that this one began as (core/ready/renew.ts), looked at before anything changes: the app now and with
// what is new, side by side, what comes and what stays. The joined page is tried out of sight first, as a change of the model is.
import { Banner, Button, Dialog } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SmokeResult } from "../core/app/smoke";
import type { Renewed } from "../core/ready/renew";
import { firstScreen } from "./readyPictures";
import { ScreenPictureFrame } from "./ScreenPictures";
import "./RenewDialog.css";

export interface RenewDialogProps {
  /** The person's app as it is, and what it is called. */
  html: string;
  name: string;
  /** What the ready-made app is called. */
  ready: string;
  renewed: Renewed;
  theme: "light" | "dark";
  /** Runs a page out of sight. */
  tryOut: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  onUpdate: () => void;
  onClose: () => void;
}

/** Lines of what comes that are shown at once. */
const SHOWN = 7;
const wrongIn = (r: SmokeResult) => r.problems.filter((p) => p.severity !== "warn").map((p) => p.message);
/** What the joined page does wrong that the app does not do wrong already. */
async function worse(before: string, after: string, tryOut: RenewDialogProps["tryOut"], signal: AbortSignal): Promise<boolean> {
  const now = wrongIn(await tryOut(after, signal));
  if (!now.length) return false;
  const was = wrongIn(await tryOut(before, signal));
  return now.some((m) => !was.includes(m));
}

function Picture({ said, doc, width }: { said: string; doc: string | null | undefined; width: number }) {
  return (
    <figure class="bd-renew-pic">
      <figcaption>{said}</figcaption>
      <span class="bd-renew-look">
        {width > 0 && <ScreenPictureFrame {...(doc ? { doc } : {})} width={width} />}
        {!doc && <span class="bd-renew-wait muted small">{doc === null ? "No picture of this one" : "Drawing it…"}</span>}
      </span>
    </figure>
  );
}

export function RenewDialog({ html, name, ready, renewed, theme, tryOut, onUpdate, onClose }: RenewDialogProps) {
  const [docs, setDocs] = useState<{ now?: string | null; next?: string | null }>({});
  const [tried, setTried] = useState<"trying" | "fine" | "not">("trying");
  const [all, setAll] = useState(false);
  const pics = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = pics.current, first = el?.firstElementChild;
    if (!el || !first) return;
    const read = () => setWidth(Math.floor(first.clientWidth));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    let on = true;
    const stop = new AbortController();
    void (async () => {
      for (const [key, page] of [["now", html], ["next", renewed.html]] as const) {
        const doc = await firstScreen(page, theme).catch(() => null);
        if (!on) return;
        setDocs((d) => ({ ...d, [key]: doc }));
      }
    })();
    worse(html, renewed.html, tryOut, stop.signal).then((bad) => { if (on) setTried(bad ? "not" : "fine"); }, () => { if (on) setTried("not"); });
    return () => { on = false; stop.abort(); };
  }, []);
  const { comes, goes, softer } = renewed.news, lines = [...comes, ...(softer ? ["A softer look: white cards with round corners on a pale ground"] : [])], more = lines.length - SHOWN;
  return (
    <Dialog title={`What's new in ${ready}`} width={760} onClose={onClose} sub={`Nothing in ${name || "your app"} changes until you update it, and Undo takes it back.`}
      footer={(
        <>
          <Button onClick={onClose}>Not now</Button>
          <Button kind="primary" disabled={tried !== "fine"} onClick={onUpdate}>{tried === "trying" ? "Trying it first…" : "Update my app"}</Button>
        </>
      )}>
      <div class="bd-renew">
        {tried === "not" && <Banner tone="warn" role="status" title="This doesn't work together with your app yet">Your app stays as it is. Nothing was changed.</Banner>}
        <div ref={pics} class="bd-renew-pics">
          <Picture said="Your app now" doc={docs.now} width={width} />
          <Picture said="With what's new" doc={docs.next} width={width} />
        </div>
        <div class="bd-renew-words">
          <section>
            <h3>What comes</h3>
            <ul>{(all ? lines : lines.slice(0, SHOWN)).map((l) => <li key={l}>{l}</li>)}</ul>
            {more > 0 && !all && <Button kind="ghost" size="sm" onClick={() => setAll(true)}>{`${more} more`}</Button>}
          </section>
          <section>
            <h3>What stays</h3>
            <ul>
              <li>Everything people put in</li>
              <li>Your colour, font and name</li>
              <li>What you added, changed or took away</li>
            </ul>
            {goes.length > 0 && <><h3>What goes</h3><ul>{goes.map((l) => <li key={l}>{l}</li>)}</ul></>}
          </section>
        </div>
      </div>
    </Dialog>
  );
}
