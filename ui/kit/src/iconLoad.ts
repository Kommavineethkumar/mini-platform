// Whether an icon image can be drawn. Each URL is asked once and the answer is kept for the session, so a broken icon
// is not requested again and a good one draws on the first render the next time it appears.

type Probe = (src: string) => Promise<boolean>;

const viaImage: Probe = (src) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = src;
  });

let probe: Probe = viaImage;
const KNOWN = new Map<string, boolean>();
const INFLIGHT = new Map<string, Promise<boolean>>();

/** The remembered answer for a URL, or undefined when it has not been asked yet. */
export function iconKnown(src: string): boolean | undefined {
  return KNOWN.get(src);
}

/** Ask whether a URL draws. Callers that ask while a request is out share it. */
export function loadIcon(src: string): Promise<boolean> {
  const known = KNOWN.get(src);
  if (known !== undefined) return Promise.resolve(known);
  const running = INFLIGHT.get(src);
  if (running) return running;
  const asked = probe(src).then((ok) => {
    KNOWN.set(src, ok);
    INFLIGHT.delete(src);
    return ok;
  });
  INFLIGHT.set(src, asked);
  return asked;
}

/** For tests: replace how a URL is asked (no argument restores the real one) and forget every answer. */
export function setIconProbeForTests(next?: Probe): void {
  probe = next ?? viaImage;
  KNOWN.clear();
  INFLIGHT.clear();
}
