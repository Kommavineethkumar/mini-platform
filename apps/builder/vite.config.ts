/// <reference types="vitest/config" />
import { defineMiniApp } from "@mini/sdk/vite";
import { teamRecordsFromSource } from "../../sdk/js/teamRecordsFromSource";

// Vitest swaps CSS for an empty string unless told otherwise; the preview embeds Mini's tokens.css as text, so tests need the real file.
export default defineMiniApp({
  root: import.meta.dirname,
  vite: { ...(process.env.VITEST ? { plugins: [teamRecordsFromSource()] } : {}), test: { css: { include: [/tokens\.css/] } } },
});
