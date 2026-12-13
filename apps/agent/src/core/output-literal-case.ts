/** The viewer's literal case-insensitive search treats Greek medial and final sigma as the same letter. */
export const foldOutputSearchCase = (text: string): string => text.toLowerCase().replace(/ς/g, "σ");
