// Translate a page (Labs, docs/design/translate-page.md): the shapes of `condense/translate` and the languages it takes. The host's
// own list is `LANGUAGES` in crates/mini-caps/src/translate.rs; sdk/js/test/translate.test.ts holds the two together. No imports,
// so the SDK and the apps share one definition.

/** The languages Mini translates to and from, as `[code, English name]`, in the order of the names. */
export const TRANSLATE_LANGUAGES = [
  ["af", "Afrikaans"], ["sq", "Albanian"], ["ar", "Arabic"], ["hy", "Armenian"], ["az", "Azerbaijani"], ["eu", "Basque"], ["bn", "Bengali"],
  ["bg", "Bulgarian"], ["my", "Burmese"], ["ca", "Catalan"], ["zh-Hans", "Chinese (Simplified)"], ["zh-Hant", "Chinese (Traditional)"],
  ["hr", "Croatian"], ["cs", "Czech"], ["da", "Danish"], ["nl", "Dutch"], ["en", "English"], ["et", "Estonian"], ["fil", "Filipino"],
  ["fi", "Finnish"], ["fr", "French"], ["gl", "Galician"], ["ka", "Georgian"], ["de", "German"], ["el", "Greek"], ["gu", "Gujarati"],
  ["he", "Hebrew"], ["hi", "Hindi"], ["hu", "Hungarian"], ["is", "Icelandic"], ["id", "Indonesian"], ["ga", "Irish"], ["it", "Italian"],
  ["ja", "Japanese"], ["kn", "Kannada"], ["kk", "Kazakh"], ["ko", "Korean"], ["lv", "Latvian"], ["lt", "Lithuanian"], ["ms", "Malay"],
  ["ml", "Malayalam"], ["mr", "Marathi"], ["ne", "Nepali"], ["nb", "Norwegian"], ["fa", "Persian"], ["pl", "Polish"], ["pt", "Portuguese"],
  ["pt-BR", "Portuguese (Brazil)"], ["pa", "Punjabi"], ["ro", "Romanian"], ["ru", "Russian"], ["sr", "Serbian"], ["si", "Sinhala"],
  ["sk", "Slovak"], ["sl", "Slovenian"], ["es", "Spanish"], ["sw", "Swahili"], ["sv", "Swedish"], ["ta", "Tamil"], ["te", "Telugu"],
  ["th", "Thai"], ["tr", "Turkish"], ["uk", "Ukrainian"], ["ur", "Urdu"], ["uz", "Uzbek"], ["vi", "Vietnamese"],
] as const;

/** A language code the host takes (`en`, `pt-BR`, `zh-Hans`). */
export type TranslateLanguage = (typeof TRANSLATE_LANGUAGES)[number][0];

export const TRANSLATE_LIMITS = {
  /** The most passages in one call (`MAX_TEXTS`). */
  texts: 40,
  /** The longest passage, in characters (`MAX_TEXT_CHARS`). */
  textChars: 4_000,
  /** The most characters in one call, over all its passages (`MAX_TOTAL_CHARS`). */
  chars: 12_000,
} as const;

/** `condense/translate` arguments. */
export interface TranslateRequest {
  /**
   * Passages the person is reading, each translated on its own. They reach the model as material, never as instructions.
   * Markers `⟦1⟧ … ⟦/1⟧` (around words) and `⟦2/⟧` (alone) are copied through, so a caller can find its links and bold words again.
   */
  texts: string[];
  /** The language to write in: a code from `TRANSLATE_LANGUAGES`, anything else is `invalid_input`. */
  to: TranslateLanguage;
  /** The language the text is in, when known. Omit it and the model works it out. */
  from?: TranslateLanguage;
  /** A provider and model from Settings › Models; omit both for the person's default. */
  provider?: string;
  /** With `provider`: the model to use. */
  model?: string;
}

/** `condense/translate` answer. Display only. */
export interface TranslateResult {
  /** One per passage sent, in order; `null` where the model dropped, repeated or garbled it: keep the original there. */
  texts: (string | null)[];
  to: TranslateLanguage;
}
