/** "U+0041", with four digits at least. */
export const hexOf = (codepoint: number): string => `U+${codepoint.toString(16).toUpperCase().padStart(4, "0")}`;
