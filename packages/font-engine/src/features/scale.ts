/** Feature code for a font whose em has another number of units. */

/** Statements that move glyphs, or say where something is. Numbers anywhere else are no units. */
const PLACES = /^\s*(?:enum(?:erate)?|pos(?:ition)?|markClass|anchorDef|valueRecordDef)\b/;

/** Comments and strings, the ends of statements, what is between those, and one by one what is left. */
const PIECES = /#[^\n]*|"[^"]*"|[;{}]|[^#";{}]+|"/g;

/** Values for single sizes, which are pixels, point indices, variable scalar entries, or standalone distance numbers. */
const NUMBERS = /<device\b[^>]*>|contourpoint\s+\d+|([A-Za-z0-9_]+=-?\d+(?:\.\d+)?(?:,[A-Za-z0-9_]+=-?\d+(?:\.\d+)?)*:)(-?\d+)|(?<![\w.\\@+*:^|~=-])-?\d+(?![\w.])/g;

/** `code` with every distance multiplied by `factor`; names, comments, axis coordinates and rules stay as they are. */
export function scaleFeatureCode(code: string, factor: number): string {
  let isPlace: boolean | null = null;
  return code.replace(PIECES, (piece) => {
    if (piece === ";" || piece === "{" || piece === "}") isPlace = null;
    else if (piece[0] !== "#" && piece[0] !== '"' && (isPlace !== null || piece.trim() !== "")) {
      isPlace ??= PLACES.test(piece);
      if (isPlace) {
        return piece.replace(NUMBERS, (found, scalarPrefix: string | undefined, scalarValue: string | undefined) => {
          if (scalarPrefix !== undefined && scalarValue !== undefined) {
            return `${scalarPrefix}${Math.round(Number(scalarValue) * factor) + 0}`;
          }
          return /^-?\d+$/.test(found) ? String(Math.round(Number(found) * factor) + 0) : found;
        });
      }
    }
    return piece;
  });
}
