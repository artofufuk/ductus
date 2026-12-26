/** Glyphs that others are made of and that are no letters themselves. */
export const isPart = (glyphName: string): boolean => /^_[^.]/.test(glyphName);
