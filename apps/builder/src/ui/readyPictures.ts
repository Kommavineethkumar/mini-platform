// Small pictures of the ready-made apps' first screens (ui/ReadyShelf.tsx). Each is the app itself: one copy out of sight draws its
// first screen with the examples and sends back the markup, as the pictures of a made app's screens are taken (ScreenPictures.tsx,
// docs/design/builder-no-code.md). One copy runs at a time and only for an app that is on screen; what was taken is kept while Builder is open.
import { SMOKE_FRAME_STYLE } from "../core/app/smoke";
import { pictureDoc } from "../core/pictures";
import { buildAppDoc } from "../core/preview";
import { makeReady } from "../core/ready";
import { readShot } from "../core/screens";
import { SHOT_HEIGHT, SHOT_WIDTH } from "./ScreenPictures";

type Theme = "light" | "dark";
const DEADLINE_MS = 8000;
const kept = new Map<string, string>();
const keyOf = (id: string, theme: Theme) => `${theme}|${id}`;

export const keptPicture = (id: string, theme: Theme): string | undefined => kept.get(keyOf(id, theme));

/** The first screen of an app as a still document, or null when it did not draw in time. */
export function firstScreen(html: string, theme: Theme, o: {
  /** What the app starts with. */
  kv?: Record<string, string>;
  /** It is one that a person made, which may draw only once it has read what it kept: wait for that. */
  settles?: boolean;
} = {}): Promise<string | null> {
  return new Promise((resolve) => {
    const channel = crypto.getRandomValues(new Uint32Array(4)).join("-");
    const frame = document.createElement("iframe");
    frame.title = "Picture of an app";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.style.cssText = `${SMOKE_FRAME_STYLE};width:${SHOT_WIDTH}px;height:${SHOT_HEIGHT}px`;
    const done = (doc: string | null) => { clearTimeout(late); window.removeEventListener("message", hear); frame.remove(); resolve(doc); };
    const hear = (e: MessageEvent) => {
      const env = e.data as Record<string, unknown> | null;
      if (!e.source || e.source !== frame.contentWindow || env?.miniPreview !== 1 || env.channel !== channel || typeof env.payload !== "string") return;
      let said: unknown;
      try { said = JSON.parse(env.payload); } catch { return; }
      const shot = readShot(said);
      if (shot?.at === 0) done(pictureDoc(shot.html));
      else if ((said as Record<string, unknown> | null)?.type === "shots-done") done(null);
    };
    const late = setTimeout(() => done(null), DEADLINE_MS);
    window.addEventListener("message", hear);
    frame.srcdoc = buildAppDoc(html, { theme, shots: o.settles ? true : "first", ...(o.kv ? { kv: o.kv } : {}) }, channel);
    document.body.append(frame);
  });
}

/** Takes pictures one after another, in the order they came into sight. One that is out of sight again waits until it is back. */
export function pictureTaker(onTaken: () => void, take: (id: string, theme: Theme) => Promise<string | null> = async (id, theme) => firstScreen((await makeReady(id)).html, theme)) {
  let wanted: { id: string; theme: Theme }[] = [];
  let busy = false, over = false;
  /** How many places in sight show an app: one large and one in its group. */
  const places = new Map<string, number>();
  const next = async () => {
    if (busy || over) return;
    const now = wanted.shift();
    if (!now) return;
    busy = true;
    const doc = kept.get(keyOf(now.id, now.theme)) ?? await take(now.id, now.theme).catch(() => null);
    busy = false;
    if (doc) kept.set(keyOf(now.id, now.theme), doc);
    if (over) return;
    if (doc) onTaken();
    void next();
  };
  return {
    want(id: string, theme: Theme) {
      places.set(id, (places.get(id) ?? 0) + 1);
      wanted = wanted.filter((w) => w.id !== id || w.theme !== theme);
      if (!kept.has(keyOf(id, theme))) wanted.push({ id, theme });
      void next();
    },
    leave(id: string) {
      const left = (places.get(id) ?? 1) - 1;
      places.set(id, left);
      if (left < 1) wanted = wanted.filter((w) => w.id !== id);
    },
    stop() { over = true; wanted = []; },
  };
}
