import React, { useEffect, useMemo, useState } from "react";
import {
  classOfGlyph,
  decomposeGlyph,
  getKerningValue,
  glyphNameForCodepoint,
  setGlyphClass,
  setKerningPair
} from "@ductus/font-engine";
import { isRunningInIllustrator, renderKerningOnArtboard } from "../lib/cep";
import { getActiveGlyphLayer, useStudio } from "../state/projectStore";

export function KerningView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const selectedChar =
    project.glyphs[selectedGlyphName]?.character ??
    (selectedGlyphName.length === 1 ? selectedGlyphName : "V");

  const [proofText, setProofText] = useState(`HH${selectedChar}AHH`);
  const [selectedPairIdx, setSelectedPairIdx] = useState<number>(3);
  const [tab, setTab] = useState<"pairs" | "groups">("pairs");
  const [pairFilter, setPairFilter] = useState("");
  const [newClassSide, setNewClassSide] = useState<"left" | "right">("left");
  const [newClassName, setNewClassName] = useState("@MMK_L_A");
  const [newClassMembers, setNewClassMembers] = useState("A, Aacute");

  useEffect(() => {
    const ch =
      project.glyphs[selectedGlyphName]?.character ??
      (selectedGlyphName.length === 1 ? selectedGlyphName : "");
    if (ch && ch !== " ") {
      setProofText(`HH${ch}AHH`);
      setSelectedPairIdx(3);
    }
  }, [selectedGlyphName, project.glyphs]);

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
      contours: ReturnType<typeof decomposeGlyph>;
    }[] = [];

    let cursor = 0;
    let prevName: string | null = null;

    for (const ch of Array.from(proofText)) {
      const cp = ch.codePointAt(0);
      const name =
        charMap.get(ch) ??
        (cp !== undefined && project.glyphs[glyphNameForCodepoint(cp)]
          ? glyphNameForCodepoint(cp)
          : null);

      if (prevName && name) {
        cursor += getKerningValue(project, prevName, name).value;
      }

      if (name && project.glyphs[name]) {
        const g = project.glyphs[name];
        const layer = getActiveGlyphLayer(project, g);
        const contours = decomposeGlyph(project, name, project.activeMasterId);
        items.push({ char: ch, glyphName: name, x: cursor, advance: layer.advanceWidth, contours });
        cursor += layer.advanceWidth;
      } else {
        const spaceW = Math.round(project.metrics.unitsPerEm * 0.28);
        items.push({ char: ch, glyphName: null, x: cursor, advance: spaceW, contours: [] });
        cursor += spaceW;
      }
      prevName = name;
    }

    return items;
  }, [proofText, charMap, project]);

  const activeLeft =
    selectedPairIdx > 0 ? laidOut[selectedPairIdx - 1]?.glyphName ?? null : null;
  const activeRight = laidOut[selectedPairIdx]?.glyphName ?? null;
  const activeKern = useMemo(() => {
    if (!activeLeft || !activeRight) return 0;
    return getKerningValue(project, activeLeft, activeRight).value;
  }, [project, activeLeft, activeRight]);

  // Live render directly onto the Illustrator _Kerning artboard with kerning guides
  const pushToArtboard = async () => {
    if (!isRunningInIllustrator()) {
      dispatch({ type: "SET_STATUS", message: "Kerning artboard renders live in Illustrator." });
      return;
    }
    try {
      await renderKerningOnArtboard({
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        selectedIndex: selectedPairIdx,
        activeKernValue: activeKern,
        items: laidOut.map((it) => ({
          x: it.x,
          advance: it.advance,
          contours: it.contours
        }))
      });
      dispatch({ type: "SET_STATUS", message: "Updated _Kerning artboard with kerning guides" });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    const t = window.setTimeout(() => {
      pushToArtboard();
    }, 120);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proofText, selectedPairIdx, activeKern]);

  const adjustActivePair = (delta: number) => {
    if (!activeLeft || !activeRight) return;
    const leftKey = classOfGlyph(project, "left", activeLeft) ?? activeLeft;
    const rightKey = classOfGlyph(project, "right", activeRight) ?? activeRight;
    dispatch({
      type: "COMMIT_PROJECT",
      project: setKerningPair(project, leftKey, rightKey, activeKern + delta),
      message: `Kern ${leftKey}/${rightKey}: ${activeKern + delta}`
    });
  };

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
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Live Artboard Kerning Controls */}
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Artboard Kerning</span>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            onClick={pushToArtboard}
          >
            <span className="spectrum-ActionButton-label">Focus</span>
          </button>
        </div>

        <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%", marginBottom: 6 }}>
          <input
            className="spectrum-Textfield-input ai-mono"
            value={proofText}
            onChange={(e) => setProofText(e.target.value)}
            placeholder="Artboard kerning text..."
          />
        </div>

        {activeLeft && activeRight && (
          <div className="ai-row" style={{ justifyContent: "space-between" }}>
            <span className="ai-mono" style={{ fontSize: 11 }}>
              {activeLeft} / {activeRight}: <strong>{activeKern}</strong>
            </span>
            <div className="ai-row" style={{ gap: 2 }}>
              <button className="ai-step-btn" onClick={() => adjustActivePair(-10)} title="-10">
                «
              </button>
              <button className="ai-step-btn" onClick={() => adjustActivePair(-1)} title="-1">
                -
              </button>
              <button className="ai-step-btn" onClick={() => adjustActivePair(1)} title="+1">
                +
              </button>
              <button className="ai-step-btn" onClick={() => adjustActivePair(10)} title="+10">
                »
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Pairs / Groups Switcher */}
      <div className="ai-kern-tabs">
        <button
          className={`spectrum-ActionButton spectrum-ActionButton--sizeS ${
            tab === "pairs" ? "is-selected" : ""
          }`}
          onClick={() => setTab("pairs")}
        >
          <span className="spectrum-ActionButton-label">Pairs ({project.kerning.length})</span>
        </button>
        <button
          className={`spectrum-ActionButton spectrum-ActionButton--sizeS ${
            tab === "groups" ? "is-selected" : ""
          }`}
          onClick={() => setTab("groups")}
        >
          <span className="spectrum-ActionButton-label">Groups</span>
        </button>
      </div>

      {tab === "pairs" ? (
        <>
          <div style={{ padding: "0 6px 5px 6px" }}>
            <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
              <input
                className="spectrum-Textfield-input"
                placeholder="Filter pairs..."
                value={pairFilter}
                onChange={(e) => setPairFilter(e.target.value)}
              />
            </div>
          </div>
          <div className="ai-kern-list">
            {filteredPairs.map((pair) => (
              <div
                key={`${pair.left}|${pair.right}`}
                className="ai-kern-row"
                onClick={() => {
                  const l = shortLabel(pair.left);
                  const r = shortLabel(pair.right);
                  setProofText(`HH${l}${r}HH`);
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
        <div style={{ padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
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
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            onClick={handleSaveClass}
          >
            <span className="spectrum-ActionButton-label">Save Group</span>
          </button>
          <div className="ai-mono" style={{ fontSize: 10, color: "var(--ai-text-muted)" }}>
            L: {Object.keys(project.kerningClasses.left).map(shortLabel).join(", ")}
            <br />
            R: {Object.keys(project.kerningClasses.right).map(shortLabel).join(", ")}
          </div>
        </div>
      )}
    </div>
  );
}
