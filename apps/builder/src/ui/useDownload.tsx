import { type StackToast, ToastStack } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/** Hands the browser (or Mini's window) a file to save. */
export function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** How a download went, by the file's name. `at` tells two downloads of the same file apart. */
export interface DownloadSaid { at: number; ok: boolean; text: string; sub: string }

/** What is said about a file: where to look for it, or why there is none. */
export function downloadSaid(name: string, why?: string): Omit<DownloadSaid, "at"> {
  return why === undefined
    ? { ok: true, text: `Downloaded ${name}`, sub: "Look for it in your Downloads folder." }
    : { ok: false, text: `Couldn't download ${name}`, sub: why || "The file could not be made. Try again in a moment." };
}

/**
 * Makes a file and downloads it, one at a time, and keeps what came of it to be said. The page is not told when the file has
 * reached the disk, so "Downloaded" means that it was made and handed over.
 */
export function useDownload() {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<DownloadSaid | null>(null);
  const running = useRef(false);
  const count = useRef(0);
  const start = async (name: string, make: () => Uint8Array | Promise<Uint8Array>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setSaid(null);
    let why: string | undefined;
    try { download(name, await make()); } catch (e) { why = e instanceof Error ? e.message : String(e); }
    running.current = false;
    setBusy(false);
    setSaid({ at: ++count.current, ...downloadSaid(name, why) });
  };
  return { busy, said, start, clear: () => setSaid(null) };
}

const TOAST_GAP = 8;
/** How far up a message stands so that it never lies on the box to ask, which grows and shrinks with what is in it. */
function useOverTheBox(on: boolean): number | undefined {
  const [bottom, setBottom] = useState<number>();
  useLayoutEffect(() => {
    const box = on ? document.querySelector<HTMLElement>(".bd-thread .bd-thread-composer") : null;
    if (!box) { setBottom(undefined); return; }
    // The docked box is a card with the last answer over the words: the message goes over all of it.
    const card = box.closest<HTMLElement>(".bd-docked > .bd-thread-card") ?? box;
    const place = () => setBottom(Math.max(TOAST_GAP, window.innerHeight - card.getBoundingClientRect().top + TOAST_GAP));
    place();
    const seen = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
    seen?.observe(card);
    window.addEventListener("resize", place);
    return () => { seen?.disconnect(); window.removeEventListener("resize", place); };
  }, [on]);
  return bottom;
}

/** What came of a download, as a message at the foot of the window. A failure stays until it is put away. `quiet`: an open sheet reads it out itself. */
export function DownloadToast({ said, quiet, onGone }: { said: DownloadSaid | null; quiet?: boolean; onGone: () => void }) {
  // Gone with the screen it was shown on: it must not come up again when the person is back there later.
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => () => gone.current(), []);
  const items: StackToast[] = said ? [{
    id: `download-${said.at}`, text: said.text, sub: said.sub, ...(quiet ? { quiet } : {}),
    ...(said.ok ? { icon: "download", duration: 6000 } : { kind: "warn" as const, icon: "warn" }),
  }] : [];
  const bottom = useOverTheBox(items.length > 0);
  return (
    <div style={bottom === undefined ? undefined : { "--toast-bottom": `${bottom}px` }}>
      <ToastStack label="Download" center items={items} onDismiss={onGone} pauseOnHover />
    </div>
  );
}
