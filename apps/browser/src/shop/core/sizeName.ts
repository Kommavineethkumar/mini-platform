// The names of sizes, apart from stock.ts: a page is read with these alone.
export const SIZE_NAME = /^(?:(?:size|uk|us|eu|it|fr)\s*)?(?:\d{1,3}(?:[.,]\d)?(?:\s?(?:cm|mm|ml|l|kg|g|gb|tb|y|m|"))?|\d{0,2}x{0,4}[sl]|m|one size|free size|small|medium|large|x-?large|king|queen|single|double|\d{1,2}\s?[-/]\s?\d{1,2}(?:\s?y(?:ears)?)?)$/iu;
/** "XS", "9.5", "EU 42", "128 GB": the name of a size. */
export const isSize = (name: string): boolean => name.length <= 24 && SIZE_NAME.test(name);
