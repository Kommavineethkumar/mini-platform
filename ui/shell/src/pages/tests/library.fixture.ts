// Shared DOM and shell-state harness for Library page UI tests (`ui/shell/src/pages/tests/`).
import { flush as kitFlush, must } from "@mini/kit/src/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, vi } from "vitest";
import { __resetGrowForTests } from "../../state/growStore";
import { resetLabsForTest } from "../../state/labs";
import { resetProbationForTest } from "../../state/probation";
import { apps, contexts, toasts } from "../../state/store";
import { usageInfo } from "../../state/usage";
import { resetPutBacksForTest } from "../common/touchPutBack";
import { resetAskedForTest } from "../library/askFirstPutBack";
import { forgetLeftOff } from "../library/leftOff";

export { must };

/** Flush queued timers/microtasks inside Preact `act` (defaults to 0ms macrotask like Library UI tests expect). */
export const flush = (ms = 0): Promise<void> => kitFlush(ms);

export interface LibraryTestEnv {
  readonly root: HTMLElement;
}

/** Registers standard Library page `beforeEach`/`afterEach` lifecycle hooks and returns the mount root. */
export function useLibraryEnv({ clearStorage = true }: { clearStorage?: boolean } = {}): LibraryTestEnv {
  let root!: HTMLElement;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    if (clearStorage) localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => render(null, root));
    root.remove();
    document.body.innerHTML = "";
    apps.value = [];
    contexts.value = null;
    toasts.value = [];
    usageInfo.value = null;
    if (clearStorage) localStorage.clear();
    resetLabsForTest();
    resetAskedForTest();
    forgetLeftOff();
    resetPutBacksForTest();
    resetProbationForTest();
    __resetGrowForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  return {
    get root() {
      return root;
    },
  };
}
