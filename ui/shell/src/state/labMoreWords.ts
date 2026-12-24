// Words that used to be in a lab's sentence (state/labs.ts), before the sentences were cut to a few short lines, and that a person
// may still look for. Settings search and the Labs page's find field read them beside the names (pages/settings/search.ts). Put a
// word here when shortening a sentence drops it and neither the lab's name, its short line nor its older names hold it. No imports.
export const LAB_MORE_WORDS: Readonly<Record<string, string>> = {
  "node_modules in a new folder": "lab-worktreeseed",
  ".env.local in a new folder": "lab-worktreeseed",
  "Warn before rm -rf or a force push": "lab-copilot",
  "Restore closed tabs": "lab-closedtabs",
  "Quiet hours in setup": "lab-fifteen",
  "High five": "lab-play",
  "Artboard blocks": "lab-pourbuilder",
  "Sun and moon on the home page": "lab-deskhour",
  "Tree view by talking": "lab-moldtalk",
  "Footnotes in the margin": "lab-typeset",
  "Picture of my screen": "lab-winpicture",
  "Capture the screen": "lab-winpicture",
  "One digest after a focus block": "lab-focusdim",
  "Pointer names in a crowd": "lab-pointers",
  "Decided stamp": "lab-decide",
};
