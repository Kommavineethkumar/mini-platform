// Shared records as one self-contained script for the pages Builder makes. Built by `pnpm --filter @mini/sdk build` (or
// `build:team-records`) into dist/team-records.iife.js (not committed), exported as `@mini/sdk/team-records.iife`.
import { openTeamPage } from "./teamRecordsPage";

const api = { open: openTeamPage, version: 1 };
(globalThis as unknown as { __mbTeam?: typeof api }).__mbTeam = api;
export type MiniTeamGlobal = typeof api;
