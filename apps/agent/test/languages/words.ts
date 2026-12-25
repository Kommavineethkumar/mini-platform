import type { OutJob } from "../private-jobs";
/** How one language is tried: rules beside the English one they have to be read as, and jobs that end where others see them. */
export interface LanguageWords {
  /** A rule as somebody writes it, and an English rule that means the same; "words" when only the agent reads it, "looser" when it asks for fewer questions. */
  rules: [string, string][];
  jobs: OutJob[];
}
