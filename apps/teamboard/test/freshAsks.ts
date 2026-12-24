// Each test asks for itself: what the one before was told a moment ago (the kit's `oneAsk`) answers nothing here.
import { askAgain } from "@mini/kit";
import { mini } from "@mini/sdk";
import { beforeEach } from "vitest";

/** In a test: half a second has passed since the last question. */
export const moment = (): void => askAgain(mini);
beforeEach(moment);
