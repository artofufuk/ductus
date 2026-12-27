import { labelColor, SHEET_FILTERS } from "../lib/letters";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { Windowed } from "../components/Windowed";
import { applyMetricsKeys, glyphNameForCodepoint } from "@ductus/font-engine";
import { expandBlockCodepoints } from "../data/unicode-blocks";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio, isDrawn } from "../state/project-store";
import {
  isRunningInIllustrator,
  updateGlyphArtboardMetricsInIllustrator
} from "../lib/cep";
import {
  defaultAdvanceForGlyph,
  defaultSidebearingsForGlyph,
  shiftContoursX
} from "../lib/glyph-metrics";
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
  const [draft, setDraft] = useState(() => String(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(String(value));
    }
  }, [value]);

  const commit = (raw: string) => {
    const n = Number(raw.trim());
    if (raw.trim() === "" || Number.isNaN(n)) {
      setDraft(String(value));
      return;
    }
    const rounded = Math.round(n);
    setDraft(String(rounded));
    if (rounded !== value) {
      onCommit(rounded);
    }
  };

  return (
    <input
      type="text"
      className={`ai-glyph-sb-input ${isDefault ? "is-default" : ""}`}
      title={title}
      value={draft}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => {
        focusedRef.current = true;
        e.target.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        focusedRef.current = false;
        commit(draft);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          // Leaving the field commits it
          (e.target as HTMLInputElement).blur();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          onCommit(value + (e.shiftKey ? 10 : 1));
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          onCommit(value - (e.shiftKey ? 10 : 1));
        }
      }}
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
  label: string | undefined;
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
  label: labelTone,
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
  const stageAdv = Math.max(adv, 240);
  const padX = Math.max(260, Math.round((1380 - stageAdv) / 2));
  const padTop = 300;
  const padBottom = 260;
  const vbW = stageAdv + padX * 2;
  const vbH = upm + padTop + padBottom;

  const defSb = defaultSidebearingsForGlyph(char, unicode, upm);
  const lsb = bounds ? Math.round(bounds.minX) : defSb.lsb;
  const rsb = bounds ? Math.round(adv - bounds.maxX) : defSb.rsb;

  const label = char === " " ? "sp" : char;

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
          ? ` (U+${slot.unicode.toString(16).toUpperCase().padStart(4, "0")})`
          : ""
      } — LSB: ${lsb}, RSB: ${rsb}, W: ${adv} · ⌘/⇧+Click to kern`}
    >
      <div className="ai-glyph-tile-stage">
        {labelTone && <span className="ai-glyph-label" style={{ background: labelTone }} />}
        {isMultiSelected && (
          <span className="ai-glyph-multi-badge ai-mono">{multiIdx + 1}</span>
        )}
        <svg
          viewBox={`${-padX} ${-padTop} ${vbW} ${vbH}`}
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMid meet"
        >
          <line
            x1={0}
            y1={-padTop}
            x2={0}
            y2={upm + padBottom}
            stroke="#dcdcdc"
            strokeWidth="12"
            strokeDasharray="24 22"
          />
          <line
            x1={stageAdv}
            y1={-padTop}
            x2={stageAdv}
            y2={upm + padBottom}
            stroke="#dcdcdc"
            strokeWidth="12"
            strokeDasharray="24 22"
          />
          <line
            x1={0}
            y1={asc}
            x2={stageAdv}
            y2={asc}
            stroke="#dcdcdc"
            strokeWidth="12"
            strokeDasharray="24 22"
          />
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

  const slots = useMemo<GlyphSlot[]>(() => {
    const q = search.trim().toLowerCase();
    let base: GlyphSlot[] = [];

    const filter = SHEET_FILTERS.find(({ id }) => id === blockId);
    if (filter) {
      base = Object.values(project.glyphs)
        .filter(filter.has)
        .map((g) => ({ name: g.name, unicode: g.unicode, char: g.character ?? g.name, drawn: isDrawn(project, g) }));
    } else if (blockId === "drawn") {
      base = Object.values(project.glyphs)
        .filter((g) => isDrawn(project, g) || g.name === "space")
        .map((g) => ({
          name: g.name,
          unicode: g.unicode,
          char: g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name),
          drawn: isDrawn(project, g)
        }));
    } else {
      const cps = expandBlockCodepoints(blockId);
      const seen = new Set<string>();
      for (const cp of cps) {
        const name = glyphNameForCodepoint(cp);
        if (seen.has(name)) continue;
        seen.add(name);
        const existing = project.glyphs[name];
        const drawn = Boolean(existing && isDrawn(project, existing));
        base.push({
          name,
          unicode: cp,
          char: String.fromCodePoint(cp),
          drawn
        });
      }
    }

    if (!q) return base;
    return base.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.char.toLowerCase().includes(q) ||
        (s.unicode !== null && s.unicode.toString(16).includes(q))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockId, project.glyphs, project.activeMasterId, search]);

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

    const nextWidth = Math.max(0, Math.round(currentWidth + delta));
    const deltaLsb = side === "lsb" ? delta : 0;

    let baseProject = project;
    if (!baseProject.glyphs[slot.name]) {
      baseProject = {
        ...baseProject,
        glyphs: {
          ...baseProject.glyphs,
          [slot.name]: {
            name: slot.name,
            unicode: slot.unicode,
            character: slot.char,
            status: "draft",
            advanceWidth: nextWidth,
            contours: [],
            anchors: [],
            components: []
          }
        }
      };
    } else {
      baseProject = updateActiveGlyphLayer(baseProject, slot.name, (layer) => ({
        ...layer,
        advanceWidth: nextWidth,
        contours: deltaLsb !== 0 ? shiftContoursX(layer.contours, deltaLsb) : layer.contours
      }));
    }

    const cascaded = applyMetricsKeys(baseProject, undefined, project.activeMasterId);
    dispatch({ type: "COMMIT_PROJECT", project: cascaded.project });

    if (isRunningInIllustrator()) {
      updateGlyphArtboardMetricsInIllustrator({
        glyphName: slot.name,
        advanceWidth: nextWidth,
        deltaLsb,
        unitsPerEm: upm
      }).catch(() => {});
    }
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
              key={slot.name}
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
              label={labelColor(project.glyphs[slot.name]?.label)}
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
