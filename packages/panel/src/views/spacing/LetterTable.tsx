import type { StudioAction } from "../../state/project-store";
import { highlightText } from "../../lib/highlight";
import { focusExistingGlyphArtboardInIllustrator } from "../../lib/illustrator";
import React from "react";
import { Windowed } from "../../components/Windowed";

interface LetterTableProps {
  activeGlyphName: string;
  activeQuery: string;
  allGlyphRows: { name: string; char: string; uHex: string; lsb: number; rsb: number; width: number; hasOutline: boolean; pairs: number; }[];
  dispatch: React.Dispatch<StudioAction>;
  emptyCount: number;
}

/** The metrics of all letters. */
export function LetterTable({ activeGlyphName, activeQuery, allGlyphRows, dispatch, emptyCount }: LetterTableProps) {
  return (
    <div
      className="ai-term-box ai-term-box--right-gutter ai-mono"
      style={{ ["--rg-w" as string]: "118px" }}
    >
      {allGlyphRows.length === 0 ? (
        <div
          className="ai-term-row"
          style={{ gridTemplateColumns: "25px minmax(0, 1fr) 119px", paddingRight: 0, cursor: "default" }}
        >
          <span className="ai-term-ln">1</span>
          <span className="ai-term-label" style={{ color: "var(--ink-80)" }}>
            no open glyphs
          </span>
          <span className="ai-term-rg" />
        </div>
      ) : (
        <Windowed items={allGlyphRows}>{(row, idx) => {
          const isSelected = row.name === activeGlyphName;
          return (
            <div
              key={row.name}
              className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
              style={{ gridTemplateColumns: "25px minmax(0, 1fr) 54px 119px", paddingRight: 0 }}
              onClick={() => {
                dispatch({ type: "SELECT_GLYPH", name: row.name });
                focusExistingGlyphArtboardInIllustrator(row.name);
              }}
              title={`${row.name} (${row.uHex}) — LSB ${row.lsb} / RSB ${row.rsb} / W ${row.width}`}
            >
              <span className="ai-term-ln">{idx + 1}</span>
              <span
                className="ai-term-label"
                style={{
                  color: isSelected ? "var(--ink-ff)" : "var(--ink-dc)",
                  fontWeight: isSelected ? 600 : 400
                }}
              >
                {highlightText(row.char, activeQuery)}
              </span>
              <span
                style={{
                  fontSize: 9.5,
                  color: isSelected ? "var(--ink-d0)" : "var(--ink-7e)",
                  textAlign: "right",
                  paddingRight: 6
                }}
              >
                {row.uHex}
              </span>
              <span
                className="ai-term-rg"
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr 1fr",
                  gap: 2,
                  padding: "0 5px",
                  fontSize: 10
                }}
              >
                <span style={{ textAlign: "right", color: isSelected ? "var(--ink-ff)" : "var(--ink-9e)" }} title="LSB">
                  {row.lsb}
                </span>
                <span style={{ textAlign: "right", color: isSelected ? "var(--ink-ff)" : "var(--ink-9e)" }} title="RSB">
                  {row.rsb}
                </span>
                <span style={{ textAlign: "right", color: isSelected ? "var(--ink-ff)" : "var(--ink-d0)", fontWeight: 600 }} title="Width">
                  {row.width}
                </span>
              </span>
            </div>
          );
        }}</Windowed>
      )}
      {Array.from({ length: emptyCount }, (_, i) => (
        <div
          key={`gm-empty-${i}`}
          className="ai-term-row"
          style={{
            gridTemplateColumns: "25px minmax(0, 1fr) 119px",
            paddingRight: 0,
            cursor: "default",
            pointerEvents: "none"
          }}
        >
          <span className="ai-term-ln">{Math.max(1, allGlyphRows.length) + i + 1}</span>
          <span className="ai-term-label" />
          <span className="ai-term-rg" />
        </div>
      ))}
    </div>
  );
}
