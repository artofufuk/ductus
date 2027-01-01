import type { FontProject, GlyphData } from "@ductus/shared";
import { hexOf } from "../lib/codepoints";
import { withGlyphFor } from "../lib/new-glyph";
import { SELECT_ANOTHER_LETTER } from "../lib/shortcuts";
import { withSpacing } from "../lib/spacing";
import { labelOf, SHEET_FILTERS } from "../lib/letters";
import { openThreads } from "../lib/reviews";
import { memo, useMemo } from "react";
import { Windowed } from "../components/Windowed";
import { applyMetricsKeys, glyphMapByCodepoint, glyphNameForCodepoint } from "@ductus/font-engine";
import { ENTIRE_FONT, expandBlockCodepoints } from "../data/unicode-blocks";
import { stepNumber, ValueField } from "../components/ValueField";
import { getActiveGlyphLayer, useStudio, isDrawn } from "../state/project-store";
import { writeChangesBack } from "../lib/write-back";
import { defaultAdvanceForGlyph, defaultSidebearingsForGlyph } from "../lib/glyph-metrics";
import { glyphOutline, type GlyphOutline } from "../lib/outlines";
import { useStableCallback } from "../lib/use-stable-callback";

export interface GlyphSlot {
  name: string;
  unicode: number | null;
  char: string;
  drawn: boolean;
}

interface GlyphsViewProps {
  blockId: string;
  search: string;
  selectedSlot: GlyphSlot | null;
  multiSelectedNames: string[];
  onActivateSlot: (slot: GlyphSlot) => void;
  onMultiSelectSlot: (slot: GlyphSlot, mode: "toggle" | "range") => void;
  onHoverSlot: (slot: GlyphSlot | null) => void;
}

interface MiniBearingInputProps {
  value: number;
  isDefault: boolean;
  title: string;
  onCommit: (next: number) => void;
}

function MiniBearingInput({ value, isDefault, title, onCommit }: MiniBearingInputProps) {
  return (
    <ValueField
      className={`ai-glyph-sb-input ${isDefault ? "is-default" : ""} ${String(value).length > 3 ? "is-long" : ""}`}
      title={title}
      value={String(value)}
      step={stepNumber}
      onCommit={(text) => {
        const next = Math.round(Number(text));
        if (text.trim() !== "" && !Number.isNaN(next) && next !== value) onCommit(next);
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    />
  );
}

interface GlyphTileProps {
  name: string;
  unicode: number | null;
  char: string;
  drawn: boolean;
  isSelected: boolean;
  /** Place in the multi-selection, or -1. */
  multiIdx: number;
  outline: GlyphOutline;
  adv: number;
  upm: number;
  asc: number;
  labelId: number | undefined;
  openNotes: number;
  isExported: boolean;
  onActivate: (slot: GlyphSlot) => void;
  onMultiSelect: (slot: GlyphSlot, mode: "toggle" | "range") => void;
  onHover: (slot: GlyphSlot) => void;
  onUpdateBearing: (
    slot: GlyphSlot,
    side: "lsb" | "rsb",
    currentValue: number,
    nextValue: number,
    currentWidth: number
  ) => void;
}

/** Drawn again only when its own glyph or selection changes; the handlers must be stable. */
const GlyphTile = memo(function GlyphTile({
  name,
  unicode,
  char,
  drawn,
  isSelected,
  multiIdx,
  outline,
  adv,
  upm,
  asc,
  labelId,
  openNotes,
  isExported,
  onActivate,
  onMultiSelect,
  onHover,
  onUpdateBearing
}: GlyphTileProps) {
  const slot: GlyphSlot = { name, unicode, char, drawn };
  const isMultiSelected = multiIdx >= 0;
  const { bounds } = outline;
  const hasOutline = outline.path !== "";
  // The same part of the em for every font, with the baseline at one height: the ascender may be anywhere
  const unit = upm / 1000;
  const stageAdv = Math.max(adv, 240 * unit);
  const padX = Math.max(260 * unit, Math.round((1380 * unit - stageAdv) / 2));
  const vbW = stageAdv + padX * 2;
  // Letters that reach farther, as in Nastaliq, are shown smaller and not cut off
  const top = asc - Math.max(1100 * unit, outline.highest + 60 * unit);
  const bottom = asc - Math.min(-460 * unit, outline.lowest - 60 * unit);
  const line = { stroke: "#dcdcdc", strokeWidth: 12 * unit, strokeDasharray: `${24 * unit} ${22 * unit}` };

  const defSb = defaultSidebearingsForGlyph(char, unicode, upm);
  const lsb = bounds ? Math.round(bounds.minX) : defSb.lsb;
  const rsb = bounds ? Math.round(adv - bounds.maxX) : defSb.rsb;

  const label = char === " " ? "sp" : char;
  const tag = labelOf(labelId);

  return (
    <div
      className={`ai-glyph-tile ${isSelected ? "selected" : ""} ${isMultiSelected ? "multi-selected" : ""} ${isExported ? "" : "is-left-out"}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          onMultiSelect(slot, "toggle");
          return;
        }
        if (e.shiftKey) {
          e.preventDefault();
          onMultiSelect(slot, "range");
          return;
        }
        onActivate(slot);
      }}
      onMouseEnter={() => onHover(slot)}
      title={`${slot.name}${
        slot.unicode !== null
          ? ` (${hexOf(slot.unicode)})`
          : ""
      }${tag ? `, ${tag.name}` : ""}${openNotes > 0 ? `, ${openNotes} open ${openNotes === 1 ? "note" : "notes"}` : ""}: LSB ${lsb}, RSB ${rsb}, W ${adv} · ${SELECT_ANOTHER_LETTER} or Shift + click to kern`}
    >
      <div className="ai-glyph-tile-stage">
        {tag && (
          <span className="ai-glyph-label" style={{ background: tag.color }} aria-label={`Label: ${tag.name}`}>
            {tag.mark}
          </span>
        )}
        {openNotes > 0 && (
          <span className="ai-glyph-notes" aria-label={`${openNotes} open ${openNotes === 1 ? "note" : "notes"}`}>
            {openNotes}
          </span>
        )}
        {isMultiSelected && (
          <span className="ai-glyph-multi-badge ai-mono">{multiIdx + 1}</span>
        )}
        <svg
          viewBox={`${-padX} ${top} ${vbW} ${bottom - top}`}
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMid meet"
        >
          <line x1={0} y1={top} x2={0} y2={bottom} {...line} />
          <line x1={stageAdv} y1={top} x2={stageAdv} y2={bottom} {...line} />
          <line x1={0} y1={asc} x2={stageAdv} y2={asc} {...line} />
          {hasOutline && (
            <path d={outline.path} fill="#111111" fillRule="nonzero" />
          )}
        </svg>
      </div>
      <div className="ai-glyph-tile-foot">
        <MiniBearingInput
          value={lsb}
          isDefault={!bounds}
          title={`${slot.name} LSB (Left Sidebearing)`}
          onCommit={(next) => onUpdateBearing(slot, "lsb", lsb, next, adv)}
        />
        <span className="ai-glyph-tile-char">{label}</span>
        <MiniBearingInput
          value={rsb}
          isDefault={!bounds}
          title={`${slot.name} RSB (Right Sidebearing)`}
          onCommit={(next) => onUpdateBearing(slot, "rsb", rsb, next, adv)}
        />
      </div>
    </div>
  );
});

/** Not a letter to look for in the sheet. */
const UNLISTED = new Set(["space", ".notdef"]);

/** By their characters, and those without one at the end as the font has them. */
function lettersInOrder(glyphs: FontProject["glyphs"]): GlyphData[] {
  const place = ({ unicode }: GlyphData) => unicode ?? Infinity;
  return Object.values(glyphs).sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
}

export const GlyphsView = memo(function GlyphsView({
  blockId,
  search,
  selectedSlot,
  multiSelectedNames,
  onActivateSlot,
  onMultiSelectSlot,
  onHoverSlot
}: GlyphsViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;

  // Not the font itself: the list stays when a letter is only kerned
  const { glyphs, glyphOrder, activeMasterId, axes, masters } = project;
  const design = useMemo(() => ({ activeMasterId, axes, masters }), [activeMasterId, axes, masters]);
  const slots = useMemo<GlyphSlot[]>(() => {
    const q = search.trim().toLowerCase();
    let base: GlyphSlot[] = [];

    const filter = SHEET_FILTERS.find(({ id }) => id === blockId);
    if (filter) {
      base = Object.values(glyphs)
        .filter(filter.has)
        .map((g) => ({ name: g.name, unicode: g.unicode, char: g.character ?? g.name, drawn: isDrawn(design, g) }));
    } else if (blockId === "drawn") {
      base = Object.values(glyphs)
        .filter((g) => isDrawn(design, g) || g.name === "space")
        .map((g) => ({
          name: g.name,
          unicode: g.unicode,
          char: g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name),
          drawn: isDrawn(design, g)
        }));
    } else {
      const cps = expandBlockCodepoints(blockId);
      const byCodepoint = glyphMapByCodepoint({ glyphs, glyphOrder });
      const seen = new Set<number>();
      for (const cp of cps) {
        if (seen.has(cp)) continue;
        seen.add(cp);
        const name = byCodepoint.get(cp) ?? glyphNameForCodepoint(cp);
        const existing = glyphs[name];
        const drawn = Boolean(existing && isDrawn(design, existing));
        base.push({
          name,
          unicode: cp,
          char: String.fromCodePoint(cp),
          drawn
        });
      }
      if (blockId === ENTIRE_FONT) {
        const listed = new Set(base.map(({ name }) => name));
        for (const glyph of lettersInOrder(glyphs)) {
          if (listed.has(glyph.name) || UNLISTED.has(glyph.name)) continue;
          base.push({ name: glyph.name, unicode: glyph.unicode, char: glyph.character ?? glyph.name, drawn: isDrawn(design, glyph) });
        }
      }
    }

    if (!q) return base;
    return base.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.char.toLowerCase().includes(q) ||
        (s.unicode !== null && s.unicode.toString(16).includes(q))
    );
  }, [blockId, glyphs, glyphOrder, design, search]);

  const upm = project.metrics.unitsPerEm;
  const asc = project.metrics.ascender;

  const handleUpdateBearing = useStableCallback((
    slot: GlyphSlot,
    side: "lsb" | "rsb",
    currentValue: number,
    nextValue: number,
    currentWidth: number
  ) => {
    const delta = Math.round(nextValue) - Math.round(currentValue);
    if (delta === 0) return;

    const width = Math.max(0, Math.round(currentWidth + delta));
    const next = project.glyphs[slot.name]
      ? withSpacing(project, slot.name, { width, deltaLsb: side === "lsb" ? delta : 0 })
      : applyMetricsKeys(withGlyphFor(slot, project, width), undefined, project.activeMasterId).project;
    writeChangesBack(project, next);
    dispatch({ type: "COMMIT_PROJECT", project: next });
  });

  return (
    <div className="ai-glyph-sheet">
      <div
        className="ai-glyph-sheet-grid"
        onMouseLeave={() => onHoverSlot(null)}
      >
        <Windowed items={slots}>{(slot) => {
          const existing = project.glyphs[slot.name];
          const layer = existing ? getActiveGlyphLayer(project, existing) : null;
          return (
            <GlyphTile
              key={`${slot.name}:${slot.unicode ?? ""}`}
              name={slot.name}
              unicode={slot.unicode}
              char={slot.char}
              drawn={slot.drawn}
              isSelected={selectedSlot?.name === slot.name}
              multiIdx={multiSelectedNames.indexOf(slot.name)}
              outline={glyphOutline(project, slot.name)}
              adv={Math.round(
                layer?.advanceWidth ?? defaultAdvanceForGlyph(slot.char, slot.unicode, upm)
              )}
              upm={upm}
              asc={asc}
              labelId={existing?.label}
              openNotes={existing ? openThreads(existing).length : 0}
              isExported={project.glyphs[slot.name]?.export !== false}
              onActivate={onActivateSlot}
              onMultiSelect={onMultiSelectSlot}
              onHover={onHoverSlot}
              onUpdateBearing={handleUpdateBearing}
            />
          );
        }}</Windowed>
      </div>
    </div>
  );
});
