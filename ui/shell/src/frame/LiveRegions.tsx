import { useEffect } from "preact/hooks";
import { assertiveText, politeText } from "../state/announce";
import { sayHost } from "../state/hostSaid";

/** The two always-present live regions `announce()` writes to (state/announce.ts). */
export function LiveRegions() {
  useEffect(sayHost, []);
  return (
    <>
      <div class="sr-only" data-live="polite" role="status" aria-live="polite" aria-atomic="true">{politeText.value}</div>
      <div class="sr-only" data-live="assertive" role="alert" aria-live="assertive" aria-atomic="true">{assertiveText.value}</div>
    </>
  );
}
