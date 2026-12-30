# project files

`Save Project` writes a `.ductus` file: the font as it can be edited, apart from what `Export Font` makes of it. It holds the letters with their contours, components, anchors and hint corrections, every master with its metrics, kerning and hints, axes, styles, kerning classes and exceptions, OpenType code, names and license, labels, and the notes of the team. It does not hold where the letters stand in a document of Illustrator: `Open Project` puts them on new artboards.

The code is in `packages/font-engine/src/project-file.ts`.

## format 1

The file is UTF-8 text. Every line is a section and ends with a line feed.

```text
ductus-project {"format":1,"writer":"0.3.1"}
font   <crc32> <json>
glyphs <crc32> <json>
glyphs <crc32> <json>
end    <crc32> {"sections":3,"glyphs":412}
```

(With one space between the parts of a line; they are aligned here to be read.)

1. The first line has the format, and the version of Ductus that wrote the file.
2. `font` comes once and first: the `FontProject` of `packages/shared/src/types.ts`, with an empty `glyphs`.
3. `glyphs` follows for every 256 letters, in the order of the font. A letter is a `GlyphData`; contours without colors are one string (`outline-text.ts`). So no part of a font with 65,000 letters is one long text, which a browser could not hold.
4. `end` counts the sections between the first line and itself, and the letters.

The checksum is the CRC-32 of the JSON as bytes, in eight hexadecimal digits. It finds damage and files that were cut off. It is no signature.

## rules

- A file is opened as a whole or not at all. A wrong checksum, a missing, additional or misplaced section and an unknown one are errors, and the font in the panel stays as it was.
- `format` goes up with every change that an earlier version could not read without losing something. Ductus opens all formats up to its own, and says of a later one which version wrote it.
- A new optional field of a letter or of the font needs no new format as long as an earlier version keeps what it does not know: it reads and writes the whole object.
- Saving the same font again gives the same bytes.

## how it is saved

The file is written under another name in the same folder, read back and compared, and only then takes the place of the last one. When the disk is full, the folder cannot be written, or the program ends in between, the last file is still there. The file that is replaced goes to `Ductus/Versions` in `Application Support` (or `AppData` on Windows), which keeps the last ten of each project.

Copies for recovery are something else: they are in `Ductus/Recovery`, one for each document, and never take the place of a file that somebody has saved.
