// A quiet pill at the top of the board while the link to the session is down: "Reconnecting" with the kit spinner, then
// "Back online" for a moment once it is back. The offline line above the board already says that changes are kept, so
// the pill only says what is happening now. It fades with opacity only; under reduced motion it simply shows and hides.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, Spinner } from "@mini/kit";

/** How long "Back online" stays before it fades. */
export const BACK_ONLINE_MS = 2000;

/** `reconnecting` is already late (held for a short delay by the caller), so a blip of a moment shows nothing. */
export function Reconnecting({ reconnecting }: { reconnecting: boolean }) {
  const [back, setBack] = useState(false);
  const shown = useRef(false);
  useEffect(() => {
    if (reconnecting) { shown.current = true; setBack(false); return; }
    if (!shown.current) return;
    shown.current = false;
    setBack(true);
    const t = setTimeout(() => setBack(false), BACK_ONLINE_MS);
    return () => clearTimeout(t);
  }, [reconnecting]);
  // While it fades out the pill keeps its last words, so it never changes text on the way out.
  const word = useRef<"Reconnecting" | "Back online" | "">("");
  if (reconnecting) word.current = "Reconnecting";
  else if (back) word.current = "Back online";
  const on = reconnecting || back;
  return (
    <>
      <span class="creative-reconnect" data-shown={on ? "true" : undefined} data-state={word.current === "Reconnecting" ? "reconnecting" : "back"} aria-hidden="true">
        {word.current === "Reconnecting" ? <Spinner size={12} color="currentColor" /> : word.current && <Icon name="check" size={12} />}
        {word.current}
      </span>
      {/* The offline line already says that the link is down; this says, once, that it is back. */}
      <span class="sr-only" role="status">{back ? "Back online" : ""}</span>
    </>
  );
}
