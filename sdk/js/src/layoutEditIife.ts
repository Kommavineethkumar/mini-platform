// Layout editor, the self-contained page script (phase 3: the Mini browser injects it into a website with its own transport).
// Built by `pnpm --filter @mini/sdk build` (or `build:layout-edit`) into dist/layout-edit.iife.js (not committed), exported as
// `@mini/sdk/layout-edit.iife`. It exposes the same factory the SDK uses, with no bridge: the page script that loads it wires
// `send` and `handle` to its own channel. On a website the page itself is not trusted, so runtimes made here ignore synthetic
// (`!isTrusted`) pointer and key events unless the caller says otherwise.
import { createLayoutEditRuntime as create, layoutEditKey, LAYOUT_EDIT_TO_APP_TYPES } from "./layoutEdit";
import type { LayoutEditRuntimeOptions } from "./layoutEdit";

const createLayoutEditRuntime = (opts: LayoutEditRuntimeOptions) => create({ trustedOnly: true, ...opts });
const api = { createLayoutEditRuntime, layoutEditKey, LAYOUT_EDIT_TO_APP_TYPES, version: 1 };
// Always our own: a value the page left under this name is replaced, not used.
(globalThis as unknown as { miniLayoutEdit?: typeof api }).miniLayoutEdit = api;
export type MiniLayoutEditGlobal = typeof api;
