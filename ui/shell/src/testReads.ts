// Tests change their world by hand, without the event that a Portal sends. So nothing that was just read is shared there
// (state/sameRead.ts); its own test and homeAsks.ui.test.ts turn that on.
import { beforeEach } from "vitest";
import { readAnew, shared } from "./state/sameRead";

beforeEach(() => { shared.afterMs = 0; readAnew(); });
