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

const PROOF_PRESETS = [
  "AVATAR To Ty Yo",
  "İSTANBUL ŞİŞLİ ĞÜÇÖ",
  "HOHOHOH nonono",
  "VA TA AV TO"
];

export function KerningView() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [text, setText] = useState("AVATAR TO HOT İSTANBUL");
  const [selectedPairIdx, setSelectedPairIdx] = useState<number>(0);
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

  const laidOut = useMemo(() => {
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

    for (const ch of Array.from(text)) {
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
        cursor += layer.advanceWidth;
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
        cursor += spaceW;
      }
      prevName = name;
    }

    return { items, totalWidth: Math.max(cursor + 80, 1200) };
  }, [text, charMap, project]);

  const activeLeft =
    selectedPairIdx > 0 ? laidOut.items[selectedPairIdx - 1]?.glyphName ?? null : null;
  const activeRight = laidOut.items[selectedPairIdx]?.glyphName ?? null;

  const activeKern = useMemo(() => {
    if (!activeLeft || !activeRight) return null;
    return getKerningValue(project, activeLeft, activeRight);
  }, [project, activeLeft, activeRight]);

  const adjustActivePair = (delta: number, asException = false) => {
    if (!activeLeft || !activeRight) return;
    const current = getKerningValue(project, activeLeft, activeRight).value;
    const leftKey = asException
      ? activeLeft
      : classOfGlyph(project, "left", activeLeft) ?? activeLeft;
    const rightKey = asException
      ? activeRight
      : classOfGlyph(project, "right", activeRight) ?? activeRight;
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

  const handleSaveClass = () => {
    const members = newClassMembers
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!newClassName.trim() || members.length === 0) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: setGlyphClass(project, newClassSide, newClassName.trim(), members),
      message: `Updated kerning class ${newClassName.trim()}`
    });
  };

  return (
    <>
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Kerning & Spacing Proof</span>
          <span className="ai-mono" style={{ fontSize: 10 }}>
            Alt+Left/Right: +-10
          </span>
        </div>

        <input
          className="ai-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={{ marginBottom: 6 }}
        />

        <div className="ai-row" style={{ flexWrap: "wrap", marginBottom: 6 }}>
          {PROOF_PRESETS.map((p) => (
            <button key={p} className="ai-btn sm" onClick={() => setText(p)}>
              {p.slice(0, 14)}
            </button>
          ))}
        </div>

        <div className="ai-canvas-box" style={{ overflowX: "auto" }}>
          <svg
            viewBox={`-40 -60 ${laidOut.totalWidth} ${project.metrics.unitsPerEm + 140}`}
            height="120"
            style={{ minWidth: "100%", display: "block" }}
          >
            <line
              x1={-40}
              y1={project.metrics.ascender}
              x2={laidOut.totalWidth}
              y2={project.metrics.ascender}
              stroke="var(--ai-guide)"
              strokeWidth="3"
            />
            {laidOut.items.map((item, idx) => (
              <g
                key={idx}
                transform={`translate(${item.x}, 0)`}
                style={{ cursor: "pointer" }}
                onClick={() => setSelectedPairIdx(idx)}
              >
                {idx === selectedPairIdx && (
                  <line
                    x1={0}
                    y1={-40}
                    x2={0}
                    y2={project.metrics.unitsPerEm + 40}
                    stroke="var(--ai-accent)"
                    strokeWidth="6"
                  />
                )}
                <rect
                  x={0}
                  y={-40}
                  width={item.advance}
                  height={project.metrics.unitsPerEm + 80}
                  fill="transparent"
                />
                {item.path && (
                  <path d={item.path} fill="var(--ai-text)" fillRule="nonzero" />
                )}
              </g>
            ))}
          </svg>
        </div>

        {activeLeft && activeRight && activeKern && (
          <div className="ai-row" style={{ marginTop: 6, justifyContent: "space-between" }}>
            <span className="ai-mono">
              {activeLeft} / {activeRight}: <strong>{activeKern.value}</strong> ({activeKern.source})
            </span>
            <div className="ai-row">
              <button className="ai-btn sm" onClick={() => adjustActivePair(-10)}>
                -10
              </button>
              <button className="ai-btn sm" onClick={() => adjustActivePair(10)}>
                +10
              </button>
              <button
                className="ai-btn sm"
                onClick={() => adjustActivePair(-10, true)}
                title="Write glyph-glyph exception"
              >
                Exception
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Pair Table */}
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Kerning Pairs ({project.kerning.length})</span>
        </div>
        <table className="ai-table">
          <thead>
            <tr>
              <th>Left</th>
              <th>Right</th>
              <th style={{ width: 72 }}>Value</th>
              <th style={{ width: 32 }} />
            </tr>
          </thead>
          <tbody>
            {project.kerning.map((pair) => (
              <tr key={`${pair.left}|${pair.right}`}>
                <td className="ai-mono">{pair.left}</td>
                <td className="ai-mono">{pair.right}</td>
                <td>
                  <input
                    type="number"
                    step={5}
                    className="ai-input ai-mono"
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
                </td>
                <td>
                  <button
                    className="ai-btn sm"
                    onClick={() =>
                      dispatch({
                        type: "COMMIT_PROJECT",
                        project: setKerningPair(project, pair.left, pair.right, 0),
                        message: `Removed ${pair.left}/${pair.right}`
                      })
                    }
                  >
                    x
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Kerning Classes */}
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Kerning Classes</span>
        </div>
        <div className="ai-row" style={{ marginBottom: 6 }}>
          <select
            className="ai-select"
            style={{ width: 68 }}
            value={newClassSide}
            onChange={(e) => setNewClassSide(e.target.value as "left" | "right")}
          >
            <option value="left">Left</option>
            <option value="right">Right</option>
          </select>
          <input
            className="ai-input ai-mono"
            style={{ width: 100 }}
            value={newClassName}
            onChange={(e) => setNewClassName(e.target.value)}
          />
          <input
            className="ai-input ai-mono"
            value={newClassMembers}
            onChange={(e) => setNewClassMembers(e.target.value)}
          />
          <button className="ai-btn sm" onClick={handleSaveClass}>
            Set
          </button>
        </div>
        <div className="ai-mono" style={{ fontSize: 10, color: "var(--ai-text-muted)" }}>
          Left: {Object.keys(project.kerningClasses.left).join(", ") || "none"} | Right:{" "}
          {Object.keys(project.kerningClasses.right).join(", ") || "none"}
        </div>
      </div>
    </>
  );
}
