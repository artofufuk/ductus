import React, { useMemo } from "react";
import {
  decomposeGlyph,
  glyphNameForCodepoint
} from "@ductus/font-engine";
import { getActiveGlyphLayer, useStudio } from "../state/projectStore";
import { contoursToSvgPath } from "../lib/svgPath";

export type GlyphFilter =
  | "entire"
  | "drawn"
  | "basic-latin"
  | "turkish"
  | "numbers-punct"
  | "ligatures";

export interface GlyphSlot {
  name: string;
  unicode: number | null;
  char: string;
  drawn: boolean;
  category: GlyphFilter[];
}

const TURKISH_SLOTS: { name: string; cp: number; char: string }[] = [
  { name: "Ccedilla", cp: 0x00c7, char: "Ç" },
  { name: "Gbreve", cp: 0x011e, char: "Ğ" },
  { name: "Idotaccent", cp: 0x0130, char: "İ" },
  { name: "Odieresis", cp: 0x00d6, char: "Ö" },
  { name: "Scedilla", cp: 0x015e, char: "Ş" },
  { name: "Udieresis", cp: 0x00dc, char: "Ü" },
  { name: "ccedilla", cp: 0x00e7, char: "ç" },
  { name: "gbreve", cp: 0x011f, char: "ğ" },
  { name: "dotlessi", cp: 0x0131, char: "ı" },
  { name: "odieresis", cp: 0x00f6, char: "ö" },
  { name: "scedilla", cp: 0x015f, char: "ş" },
  { name: "udieresis", cp: 0x00fc, char: "ü" }
];

const LIGATURE_SLOTS: { name: string; cp: number | null; char: string }[] = [
  { name: "fi", cp: 0xfb01, char: "fi" },
  { name: "fl", cp: 0xfb02, char: "fl" },
  { name: "ff", cp: 0xfb00, char: "ff" },
  { name: "ffi", cp: 0xfb03, char: "ffi" },
  { name: "ffl", cp: 0xfb04, char: "ffl" }
];

function buildStandardSlots(): Omit<GlyphSlot, "drawn">[] {
  const slots: Omit<GlyphSlot, "drawn">[] = [];
  const seen = new Set<string>();

  const push = (name: string, cp: number | null, char: string, cats: GlyphFilter[]) => {
    if (seen.has(name)) return;
    seen.add(name);
    slots.push({ name, unicode: cp, char, category: ["entire", ...cats] });
  };

  // Printable ASCII (U+0021..U+007E), matching Illustrator's Glyphs panel order
  for (let cp = 0x0021; cp <= 0x007e; cp++) {
    const ch = String.fromCharCode(cp);
    const name = glyphNameForCodepoint(cp);
    const isUpper = cp >= 0x41 && cp <= 0x5a;
    const isLower = cp >= 0x61 && cp <= 0x7a;
    const isDigit = cp >= 0x30 && cp <= 0x39;
    const cats: GlyphFilter[] = [];
    if (isUpper || isLower) cats.push("basic-latin");
    else if (isDigit) cats.push("numbers-punct");
    else cats.push("numbers-punct");
    push(name, cp, ch, cats);
  }

  // Turkish & common Latin Extended
  for (const t of TURKISH_SLOTS) {
    push(t.name, t.cp, t.char, ["turkish"]);
  }

  // Standard ligatures
  for (const l of LIGATURE_SLOTS) {
    push(l.name, l.cp, l.char, ["ligatures"]);
  }

  return slots;
}

const STANDARD_SLOTS = buildStandardSlots();

interface GlyphsViewProps {
  filter: GlyphFilter;
  cellSize: number;
  selectedSlot: GlyphSlot | null;
  onSelectSlot: (slot: GlyphSlot) => void;
  onOpenSlotArtboard: (slot: GlyphSlot) => void;
}

export function GlyphsView({
  filter,
  cellSize,
  selectedSlot,
  onSelectSlot,
  onOpenSlotArtboard
}: GlyphsViewProps) {
  const { state } = useStudio();
  const { project } = state;

  const slots = useMemo<GlyphSlot[]>(() => {
    const list: GlyphSlot[] = [];
    const seen = new Set<string>();

    for (const base of STANDARD_SLOTS) {
      const existing = project.glyphs[base.name];
      const drawn = Boolean(
        existing && (existing.contours.length > 0 || existing.components.length > 0)
      );
      seen.add(base.name);
      if (filter === "drawn" && !drawn) continue;
      if (filter !== "drawn" && !base.category.includes(filter)) continue;
      list.push({ ...base, drawn });
    }

    // Append any custom glyphs in the project not in the standard table
    for (const g of Object.values(project.glyphs)) {
      if (seen.has(g.name) || g.name === "space") continue;
      const drawn = g.contours.length > 0 || g.components.length > 0;
      if (filter === "drawn" && !drawn) continue;
      if (filter !== "entire" && filter !== "drawn") continue;
      list.push({
        name: g.name,
        unicode: g.unicode,
        char: g.character ?? g.name,
        drawn,
        category: ["entire"]
      });
    }

    return list;
  }, [project.glyphs, filter]);

  const upm = project.metrics.unitsPerEm;
  const asc = project.metrics.ascender;

  return (
    <div className="ai-matrix-wrap">
      <div
        className="ai-matrix-grid"
        style={{
          gridTemplateColumns: `repeat(auto-fill, minmax(${cellSize}px, 1fr))`
        }}
      >
        {slots.map((slot) => {
          const isSelected = selectedSlot?.name === slot.name;
          const existing = project.glyphs[slot.name];

          let svgPath = "";
          let vbW = 760;
          if (slot.drawn && existing) {
            const layer = getActiveGlyphLayer(project, existing);
            const resolved = decomposeGlyph(project, existing.name, project.activeMasterId);
            svgPath = contoursToSvgPath(resolved, asc);
            vbW = Math.max(layer.advanceWidth + 240, 820);
          }

          return (
            <div
              key={slot.name}
              className={`ai-matrix-cell ${isSelected ? "selected" : ""}`}
              style={{ height: cellSize }}
              onClick={() => {
                onSelectSlot(slot);
                onOpenSlotArtboard(slot);
              }}
              title={`${slot.name}${
                slot.unicode !== null
                  ? ` (U+${slot.unicode.toString(16).toUpperCase().padStart(4, "0")})`
                  : ""
              } - Click to activate artboard in Illustrator`}
            >
              {slot.drawn && svgPath ? (
                <svg
                  viewBox={`-120 -120 ${vbW} ${upm + 260}`}
                  width={cellSize - 6}
                  height={cellSize - 6}
                  preserveAspectRatio="xMidYMid meet"
                >
                  <path d={svgPath} fill="var(--ai-cell-ink)" fillRule="nonzero" />
                </svg>
              ) : (
                <span
                  className="ai-matrix-ghost"
                  style={{ fontSize: Math.max(11, Math.round(cellSize * 0.52)) }}
                >
                  {slot.char}
                </span>
              )}

              {slot.drawn && <span className="ai-matrix-corner" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
