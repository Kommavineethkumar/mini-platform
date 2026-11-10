/// <reference types="vitest/config" />
import { defineMiniApp } from "@mini/sdk/vite";

// Vitest swaps CSS for an empty string unless told otherwise; the preview embeds Mini's tokens.css as text, so tests need the real file.
export default defineMiniApp({ root: import.meta.dirname, vite: { test: { css: { include: [/tokens\.css/] } } } });
