/** A small font with accents, a class of kerning and three masters. */
const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
export const box = (left, bottom, right, top) => ({ closed: true, nodes: [at(left, bottom), at(right, bottom), at(right, top), at(left, top)] });

const glyph = (name, character, advanceWidth, contours, more) => ({ name, character, unicode: character ? character.codePointAt(0) : null, status: "draft", advanceWidth, contours, anchors: [], components: [], ...more });

/** `blank` is a new font of the panel. */
export function smallFont(blank) {
  const glyphs = [
    glyph("space", " ", 260, []),
    glyph("A", "A", 600, [box(50, 0, 550, 700)], { anchors: [{ name: "top", x: 300, y: 700 }] }),
    glyph("V", "V", 620, [box(20, 0, 600, 700)]),
    glyph("O", "O", 700, [box(60, -10, 640, 710), { closed: true, nodes: [...box(160, 90, 540, 610).nodes].reverse() }]),
    glyph("e", "e", 520, [box(40, -10, 480, 500)]),
    glyph("zero", "0", 560, [box(50, 0, 510, 700)]),
    glyph("acute", "´", 300, [box(100, 560, 200, 700)]),
    glyph("Aacute", "Á", 600, [], { components: [{ baseGlyph: "A", xOffset: 0, yOffset: 0 }, { baseGlyph: "acute", xOffset: 150, yOffset: 190 }] }),
  ];
  const [regular] = blank.masters;
  return { ...blank, axes: [], masters: [{ ...regular, location: {} }], activeMasterId: regular.id, instances: [], glyphs: Object.fromEntries(glyphs.map((own) => [own.name, own])), kerning: [{ left: "A", right: "V", value: -60, exception: true }] };
}

/** The same with a bold and a slanted master, and the styles that they lead to. `engine` is the font engine that the panel has. */
export function withMasters(engine, font) {
  const { addMaster, defaultMasterId, missingStyles } = engine;
  const from = defaultMasterId(font);
  const bold = addMaster(font, { location: { wght: 700 }, from }).project;
  const next = addMaster(bold, { location: { slnt: -12 }, from }).project;
  return { ...next, instances: missingStyles(next) };
}
