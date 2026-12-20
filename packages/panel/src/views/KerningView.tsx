import React, { useEffect, useMemo, useState } from "react";
import {
  classOfGlyph,
  decomposeGlyph,
  getKerningValue,
  glyphNameForCodepoint,
  setGlyphClass,
  setKerningPair
} from "@ductus/font-engine";
import { getActiveGlyphLayer, useStudio } from "../state/projectStore";
import { contoursToSvgPath } from "../lib/svgPath";

const DARK_PROOF_LINES = [
  "AVO HOT VA TO",
  "HOHOHOH NONONO",
  "HAVA İNO OTAV"
];

export function KerningView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const selectedChar =
    project.glyphs[selectedGlyphName]?.character ??
    (selectedGlyphName.length === 1 ? selectedGlyphName : "V");

  const [padText, setPadText] = useState(`HH${selectedChar}AHH`);
  const [selectedPairIdx, setSelectedPairIdx] = useState<number>(3);

  // Sync Kerning Pad automatically when user clicks a glyph in the main grid
  useEffect(() => {
    const ch =
      project.glyphs[selectedGlyphName]?.character ??
      (selectedGlyphName.length === 1 ? selectedGlyphName : "");
    if (ch && ch !== " ") {
      setPadText(`HH${ch}AHH`);
      setSelectedPairIdx(3);
    }
  }, [selectedGlyphName, project.glyphs]);
  const [rightTab, setRightTab] = useState<"pairs" | "groups">("pairs");
  const [pairFilter, setPairFilter] = useState("");
  const [letterSpace, setLetterSpace] = useState(0);
  const [lineSpace, setLineSpace] = useState(12);
  const [newClassSide, setNewClassSide] = useState<"left" | "right">("left");
  const [newClassName, setNewClassName] = useState("@MMK_L_A");
  const [newClassMembers, setNewClassMembers] = useState("A, Aacute");

  const charMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of Object.values(project.glyphs)) {
      if (g.character) map.set(g.character, g.name);
      if (g.unicode !== null) map.set(String.fromCodePoint(g.unicode), g.name);
    }
    return map;
  }, [project.glyphs]);

  const layoutString = (str: string) => {
    const items: {
      char: string;
      glyphName: string | null;
      x: number;
      advance: number;
      kernBefore: number;
      kernSource: string;
      path: string;
    }[] = [];

    let cursor = 0;
    let prevName: string | null = null;

    for (const ch of Array.from(str)) {
      const cp = ch.codePointAt(0);
      const name =
        charMap.get(ch) ??
        (cp !== undefined && project.glyphs[glyphNameForCodepoint(cp)]
          ? glyphNameForCodepoint(cp)
          : null);

      let kernVal = 0;
      let kernSource = "none";
      if (prevName && name) {
        const k = getKerningValue(project, prevName, name);
        kernVal = k.value;
        kernSource = k.source;
      }
      cursor += kernVal;

      if (name && project.glyphs[name]) {
        const g = project.glyphs[name];
        const layer = getActiveGlyphLayer(project, g);
        const contours = decomposeGlyph(project, name, project.activeMasterId);
        items.push({
          char: ch,
          glyphName: name,
          x: cursor,
          advance: layer.advanceWidth,
          kernBefore: kernVal,
          kernSource,
          path: contoursToSvgPath(contours, project.metrics.ascender)
        });
        cursor += layer.advanceWidth + letterSpace;
      } else {
        const spaceW = Math.round(project.metrics.unitsPerEm * 0.28);
        items.push({
          char: ch,
          glyphName: null,
          x: cursor,
          advance: spaceW,
          kernBefore: 0,
          kernSource: "none",
          path: ""
        });
        cursor += spaceW + letterSpace;
      }
      prevName = name;
    }

    return { items, totalWidth: Math.max(cursor + 120, 1200) };
  };

  const padLayout = useMemo(() => layoutString(padText), [padText, charMap, project, letterSpace]);

  const activeLeft =
    selectedPairIdx > 0 ? padLayout.items[selectedPairIdx - 1]?.glyphName ?? null : null;
  const activeRight = padLayout.items[selectedPairIdx]?.glyphName ?? null;
  const activeKern = useMemo(() => {
    if (!activeLeft || !activeRight) return null;
    return getKerningValue(project, activeLeft, activeRight);
  }, [project, activeLeft, activeRight]);

  const adjustActivePair = (delta: number) => {
    if (!activeLeft || !activeRight) return;
    const current = getKerningValue(project, activeLeft, activeRight).value;
    const leftKey = classOfGlyph(project, "left", activeLeft) ?? activeLeft;
    const rightKey = classOfGlyph(project, "right", activeRight) ?? activeRight;
    dispatch({
      type: "COMMIT_PROJECT",
      project: setKerningPair(project, leftKey, rightKey, current + delta),
      message: `Kern ${leftKey} / ${rightKey}: ${current + delta}`
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || !activeLeft || !activeRight) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 10;
        adjustActivePair(e.key === "ArrowLeft" ? -step : step);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const filteredPairs = useMemo(() => {
    const q = pairFilter.trim().toLowerCase();
    if (!q) return project.kerning;
    return project.kerning.filter(
      (p) => p.left.toLowerCase().includes(q) || p.right.toLowerCase().includes(q)
    );
  }, [project.kerning, pairFilter]);

  const shortLabel = (s: string) => s.replace(/^@MMK_[LR]_/, "");

  const handleSaveClass = () => {
    const members = newClassMembers
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!newClassName.trim() || members.length === 0) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: setGlyphClass(project, newClassSide, newClassName.trim(), members),
      message: `Updated ${newClassName.trim()}`
    });
  };

  return (
    <div className="ai-kern-layout">
      {/* Left: White Kerning Pad + Spacing Bar + Black Live Proof */}
      <div className="ai-kern-left">
        <div className="ai-kern-pad">
          <div style={{ flex: 1, display: "flex", alignItems: "center" }}>
            <svg
              viewBox={`-80 -100 ${padLayout.totalWidth + 80} ${project.metrics.unitsPerEm + 300}`}
              width="100%"
              height="118"
              preserveAspectRatio="xMidYMid meet"
            >
              {padLayout.items.map((item, idx) => {
                const isSelected = idx === selectedPairIdx;
                const bandW = Math.max(Math.abs(item.kernBefore), 55);
                return (
                  <g
                    key={idx}
                    transform={`translate(${item.x}, 0)`}
                    style={{ cursor: "pointer" }}
                    onClick={() => setSelectedPairIdx(idx)}
                  >
                    {isSelected && (
                      <>
                        <rect
                          x={-bandW / 2}
                          y={-40}
                          width={bandW}
                          height={project.metrics.unitsPerEm + 80}
                          fill="rgba(225, 95, 85, 0.2)"
                        />
                        <text
                          x={0}
                          y={project.metrics.unitsPerEm + 145}
                          textAnchor="middle"
                          fontSize="110"
                          fill="#888888"
                          fontFamily="ui-monospace, Menlo, monospace"
                        >
                          {activeKern?.value ?? 0}
                        </text>
                      </>
                    )}
                    <rect
                      x={0}
                      y={-40}
                      width={item.advance}
                      height={project.metrics.unitsPerEm + 80}
                      fill="transparent"
                    />
                    {item.path && <path d={item.path} fill="#111111" fillRule="nonzero" />}
                  </g>
                );
              })}
            </svg>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 9.5,
              color: "#888888"
            }}
          >
            <input
              value={padText}
              onChange={(e) => setPadText(e.target.value)}
              style={{
                border: "none",
                outline: "none",
                background: "transparent",
                color: "#666666",
                fontSize: 10,
                width: 140,
                userSelect: "text"
              }}
            />
            <span>Kerning Pad</span>
          </div>
        </div>

        {/* Spacing Quick Bar */}
        <div className="ai-kern-bar">
          <span>Letter Space:</span>
          <button className="ai-step-btn" onClick={() => setLetterSpace((v) => v - 10)}>
            -
          </button>
          <button className="ai-step-btn" onClick={() => setLetterSpace((v) => v + 10)}>
            +
          </button>
          <span style={{ marginLeft: 6 }}>Line Space:</span>
          <button className="ai-step-btn" onClick={() => setLineSpace((v) => Math.max(2, v - 4))}>
            -
          </button>
          <button className="ai-step-btn" onClick={() => setLineSpace((v) => v + 4)}>
            +
          </button>
        </div>

        {/* Clean White High-Contrast Text Proof */}
        <div className="ai-kern-dark-proof" style={{ gap: lineSpace }}>
          {DARK_PROOF_LINES.map((line, li) => {
            const laid = layoutString(line);
            return (
              <svg
                key={li}
                viewBox={`-20 -60 ${Math.max(laid.totalWidth, 4200)} ${
                  project.metrics.unitsPerEm + 140
                }`}
                width="100%"
                height="28"
                preserveAspectRatio="xMinYMid meet"
              >
                {laid.items.map((it, i) => (
                  <g key={i} transform={`translate(${it.x}, 0)`}>
                    {it.path && <path d={it.path} fill="#111111" fillRule="nonzero" />}
                  </g>
                ))}
              </svg>
            );
          })}
        </div>
      </div>

      {/* Right Column: Pairs / Groups */}
      <div className="ai-kern-right">
        <div className="ai-kern-tabs">
          <button
            className={`ai-btn sm ${rightTab === "pairs" ? "primary" : ""}`}
            onClick={() => setRightTab("pairs")}
          >
            Pairs
          </button>
          <button
            className={`ai-btn sm ${rightTab === "groups" ? "primary" : ""}`}
            onClick={() => setRightTab("groups")}
          >
            Groups
          </button>
        </div>

        {rightTab === "pairs" ? (
          <>
            <div style={{ padding: "0 5px 4px 5px" }}>
              <input
                className="ai-input"
                placeholder="Filter"
                value={pairFilter}
                onChange={(e) => setPairFilter(e.target.value)}
              />
            </div>
            <div className="ai-kern-list">
              {filteredPairs.map((pair) => (
                <div
                  key={`${pair.left}|${pair.right}`}
                  className="ai-kern-row"
                  onClick={() => {
                    const l = shortLabel(pair.left);
                    const r = shortLabel(pair.right);
                    setPadText(`HH${l}${r}HH`);
                    setSelectedPairIdx(3);
                  }}
                >
                  <div className="ai-kern-chip ai-mono" title={pair.left}>
                    {shortLabel(pair.left)}
                  </div>
                  <div className="ai-kern-chip ai-mono" title={pair.right}>
                    {shortLabel(pair.right)}
                  </div>
                  <input
                    type="number"
                    step={5}
                    className="ai-input ai-mono"
                    style={{ height: 20, padding: "0 3px", textAlign: "center", fontSize: 10 }}
                    value={pair.value}
                    onChange={(e) =>
                      dispatch({
                        type: "COMMIT_PROJECT",
                        project: setKerningPair(
                          project,
                          pair.left,
                          pair.right,
                          Number(e.target.value)
                        )
                      })
                    }
                  />
                  <button
                    className="ai-step-btn"
                    title="Delete pair"
                    onClick={(e) => {
                      e.stopPropagation();
                      dispatch({
                        type: "COMMIT_PROJECT",
                        project: setKerningPair(project, pair.left, pair.right, 0)
                      });
                    }}
                  >
                    x
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div style={{ padding: 6, display: "flex", flexDirection: "column", gap: 6 }}>
            <select
              className="ai-select"
              value={newClassSide}
              onChange={(e) => setNewClassSide(e.target.value as "left" | "right")}
            >
              <option value="left">Left Group</option>
              <option value="right">Right Group</option>
            </select>
            <input
              className="ai-input ai-mono"
              value={newClassName}
              onChange={(e) => setNewClassName(e.target.value)}
              placeholder="@MMK_L_A"
            />
            <input
              className="ai-input ai-mono"
              value={newClassMembers}
              onChange={(e) => setNewClassMembers(e.target.value)}
              placeholder="A, Aacute"
            />
            <button className="ai-btn sm" onClick={handleSaveClass}>
              Save Group
            </button>
            <div className="ai-mono" style={{ fontSize: 9.5, color: "var(--ai-text-muted)" }}>
              L: {Object.keys(project.kerningClasses.left).map(shortLabel).join(", ")}
              <br />
              R: {Object.keys(project.kerningClasses.right).map(shortLabel).join(", ")}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
