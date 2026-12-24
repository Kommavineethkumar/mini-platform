// The team's pages for the address bar, worked out again only when a list changes (core/teamFind.ts has the rules).
import { computed } from "@preact/signals";
import { teamFinds, type TeamFind } from "./core/teamFind";
import { teamGroups, teamLinks, teamOld, teamPages } from "./teamPages";

export const teamFound = computed<readonly TeamFind[]>(() => teamFinds(teamPages.value, teamGroups.value, teamLinks.value, teamOld.value));
