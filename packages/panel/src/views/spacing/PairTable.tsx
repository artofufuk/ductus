import type { FontProject } from "@ductus/shared";
import type { StudioAction } from "../../state/project-store";
import { highlightText } from "../../lib/highlight";
import { KernMasterSelect } from "../../components/KernMasterSelect";
import { kernPair } from "@ductus/font-engine";
import React from "react";
import { Windowed } from "../../components/Windowed";

interface PairTableProps {
  activeGlyphName: string;
  activeGlyphPairs: { left: string; right: string; value: number; isExplicit: boolean; }[];
  activeQuery: string;
  dispatch: React.Dispatch<StudioAction>;
  emptyCount: number;
  labelOf: (name: string) => string;
  masterId: string;
  project: FontProject;
}

/** The pairs of the letter that is worked on. */
export function PairTable({ activeGlyphName, activeGlyphPairs, activeQuery, dispatch, emptyCount, labelOf, masterId, project }: PairTableProps) {
  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
    <KernMasterSelect className="ai-kern-master" />
    <div
      className="ai-term-box ai-term-box--right-gutter ai-mono"
      style={{ ["--rg-w" as string]: "54px" }}
    >
      {activeGlyphPairs.length === 0 ? (
        <div
          className="ai-term-row"
          style={{ gridTemplateColumns: "25px minmax(0, 1fr) 55px", paddingRight: 0, cursor: "default" }}
        >
          <span className="ai-term-ln">1</span>
          <span className="ai-term-label" style={{ color: "var(--ink-80)" }}>
            no pairs for {activeGlyphName || "glyph"}
          </span>
          <span className="ai-term-rg" />
        </div>
      ) : (
        <Windowed items={activeGlyphPairs}>{(pair, idx) => {
          const nonZero = pair.value !== 0;
          return (
            <div
              key={`${pair.left}/${pair.right}`}
              className={`ai-term-row ${nonZero ? "is-selected" : ""}`}
              style={{ gridTemplateColumns: "25px minmax(0, 1fr) 55px", paddingRight: 0 }}
              title={`${pair.left} / ${pair.right} kerning (↑/↓ ±1, Shift ±10)`}
            >
              <span className="ai-term-ln">{idx + 1}</span>
              <span
                className="ai-term-label"
                style={{ color: nonZero ? "var(--ink-ff)" : "var(--ink-bd)" }}
              >
                {highlightText(`${labelOf(pair.left)}  ${labelOf(pair.right)}`, activeQuery)}
              </span>
              <span className="ai-term-rg" style={{ padding: "0 4px" }}>
                <input
                  type="number"
                  className="ai-inline-plain ai-mono"
                  style={{
                    width: "100%",
                    fontSize: 10,
                    textAlign: "right",
                    color: nonZero ? "var(--ink-ff)" : "var(--ink-90)",
                    fontWeight: nonZero ? 600 : 400
                  }}
                  value={pair.value}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isNaN(v)) {
                      dispatch({
                        type: "COMMIT_PROJECT",
                        project: kernPair(project, pair.left, pair.right, Math.round(v), masterId)
                      });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      dispatch({
                        type: "COMMIT_PROJECT",
                        project: kernPair(
                          project,
                          pair.left,
                          pair.right,
                          pair.value + (e.shiftKey ? 10 : 1),
                          masterId
                        )
                      });
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      dispatch({
                        type: "COMMIT_PROJECT",
                        project: kernPair(
                          project,
                          pair.left,
                          pair.right,
                          pair.value - (e.shiftKey ? 10 : 1),
                          masterId
                        )
                      });
                    }
                  }}
                />
              </span>
            </div>
          );
        }}</Windowed>
      )}
      {Array.from({ length: emptyCount }, (_, i) => (
        <div
          key={`kp-empty-${i}`}
          className="ai-term-row"
          style={{
            gridTemplateColumns: "25px minmax(0, 1fr) 55px",
            paddingRight: 0,
            cursor: "default",
            pointerEvents: "none"
          }}
        >
          <span className="ai-term-ln">{Math.max(1, activeGlyphPairs.length) + i + 1}</span>
          <span className="ai-term-label" />
          <span className="ai-term-rg" />
        </div>
      ))}
    </div>
    </div>
  );
}
