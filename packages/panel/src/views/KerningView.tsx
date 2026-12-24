import React, { useEffect, useMemo, useState } from "react";
import {
  decomposeGlyph,
  getKerningValue,
  setGlyphClass,
  setKerningPair
} from "@ductus/font-engine";
import { isRunningInIllustrator, renderKerningOnArtboard } from "../lib/cep";
import { getActiveGlyphLayer, useStudio } from "../state/project-store";

interface DisplayPair {
  left: string;
  right: string;
  leftChar: string;
  rightChar: string;
  value: number;
  isExplicit: boolean;
}

function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      {/* Top arched handle */}
      <path
        d="M6.6 4.8V3.7c0-.9.7-1.5 1.6-1.5h1.6c.9 0 1.6.6 1.6 1.5v1.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Flat lid bar */}
      <path d="M3.2 4.9h11.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
      {/* Straight rectangular bin */}
      <path
        d="M4.6 5.2v9.2c0 .6.5 1.1 1.1 1.1h6.6c.6 0 1.1-.5 1.1-1.1V5.2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Three vertical ribs inside */}
      <path
        d="M6.9 7.5v5.6M9 7.5v5.6M11.1 7.5v5.6"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="square"
      />
    </svg>
  );
}

export function KerningView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [tab, setTab] = useState<"pairs" | "groups">("pairs");
  const [pairFilter, setPairFilter] = useState("");
  const [activeKey, setActiveKey] = useState<string>("");
  const [hiddenKeys, setHiddenKeys] = useState<Record<string, boolean>>({});
  const [newClassSide, setNewClassSide] = useState<"left" | "right">("left");
  const [newClassName, setNewClassName] = useState("@MMK_L_A");
  const [newClassMembers, setNewClassMembers] = useState("A, Aacute");

  const shortLabel = (s: string) => {
    const clean = s.replace(/^@MMK_[LR]_/, "");
    const g = project.glyphs[clean];
    if (g?.character) return g.character;
    return clean;
  };

  // All glyphs the user has actually drawn (contours or components)
  const drawnGlyphs = useMemo(() => {
    return Object.values(project.glyphs)
      .filter((g) => {
        if (g.name === ".notdef" || g.name === "space") return false;
        const layer = getActiveGlyphLayer(project, g);
        return layer.contours.length > 0 || (layer.components?.length ?? 0) > 0;
      })
      .sort((a, b) => {
        const ca = a.character ?? a.name;
        const cb = b.character ?? b.name;
        return ca.localeCompare(cb);
      });
  }, [project]);

  // Combine explicit kerning pairs + auto-generated pairs from drawn glyphs
  const allPairs = useMemo<DisplayPair[]>(() => {
    const map = new Map<string, DisplayPair>();

    // 1. Explicit pairs saved in project.kerning
    for (const p of project.kerning) {
      const key = `${p.left}|${p.right}`;
      map.set(key, {
        left: p.left,
        right: p.right,
        leftChar: shortLabel(p.left),
        rightChar: shortLabel(p.right),
        value: p.value,
        isExplicit: true
      });
    }

    // 2. Auto-generated pairs from every drawn glyph
    const maxAuto = 400;
    let added = 0;
    for (let i = 0; i < drawnGlyphs.length && added < maxAuto; i++) {
      for (let j = 0; j < drawnGlyphs.length && added < maxAuto; j++) {
        const l = drawnGlyphs[i];
        const r = drawnGlyphs[j];
        const key = `${l.name}|${r.name}`;
        if (!map.has(key)) {
          map.set(key, {
            left: l.name,
            right: r.name,
            leftChar: l.character ?? l.name,
            rightChar: r.character ?? r.name,
            value: getKerningValue(project, l.name, r.name).value,
            isExplicit: false
          });
          added++;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      const lc = a.leftChar.localeCompare(b.leftChar);
      if (lc !== 0) return lc;
      return a.rightChar.localeCompare(b.rightChar);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, drawnGlyphs]);

  const visiblePairs = useMemo(() => {
    const q = pairFilter.trim().toLowerCase();
    return allPairs.filter((p) => {
      const key = `${p.left}|${p.right}`;
      if (hiddenKeys[key] && !p.isExplicit) return false;
      if (!q) return true;
      return (
        p.leftChar.toLowerCase().includes(q) ||
        p.rightChar.toLowerCase().includes(q) ||
        p.left.toLowerCase().includes(q) ||
        p.right.toLowerCase().includes(q) ||
        `${p.leftChar}${p.rightChar}`.toLowerCase().includes(q)
      );
    });
  }, [allPairs, pairFilter, hiddenKeys]);

  // Auto-select first pair matching selectedGlyphName or first visible pair
  useEffect(() => {
    if (visiblePairs.length === 0) return;
    if (activeKey && visiblePairs.some((p) => `${p.left}|${p.right}` === activeKey)) {
      return;
    }
    const matching = visiblePairs.find((p) => p.left === selectedGlyphName);
    const pick = matching ?? visiblePairs[0];
    setActiveKey(`${pick.left}|${pick.right}`);
  }, [visiblePairs, activeKey, selectedGlyphName]);

  const activePair = useMemo(() => {
    return visiblePairs.find((p) => `${p.left}|${p.right}` === activeKey) ?? visiblePairs[0] ?? null;
  }, [visiblePairs, activeKey]);

  // Live render selected pair onto separate Ductus_Kerning Illustrator document
  useEffect(() => {
    if (!isRunningInIllustrator() || !activePair) return;

    const leftName = activePair.left.replace(/^@MMK_L_/, "");
    const rightName = activePair.right.replace(/^@MMK_R_/, "");
    const leftGlyph = project.glyphs[leftName];
    const rightGlyph = project.glyphs[rightName];
    if (!leftGlyph && !rightGlyph) return;

    // Build a clean live sequence around the active pair using drawn glyphs
    const ctxName = project.glyphs["H"] && getActiveGlyphLayer(project, project.glyphs["H"]).contours.length > 0
      ? "H"
      : leftName;
    const sequence = [ctxName, leftName, rightName, ctxName];
    const selectedIndex = 2; // kerning gap between sequence[1] (left) and sequence[2] (right)

    let cursor = 0;
    let prevName: string | null = null;
    const items = sequence.map((gName) => {
      if (prevName) {
        cursor += getKerningValue(project, prevName, gName).value;
      }
      const g = project.glyphs[gName];
      const layer = g ? getActiveGlyphLayer(project, g) : null;
      const advance = layer ? layer.advanceWidth : Math.round(project.metrics.unitsPerEm * 0.5);
      const contours = g ? decomposeGlyph(project, gName, project.activeMasterId) : [];
      const item = { x: cursor, advance, contours };
      cursor += advance;
      prevName = gName;
      return item;
    });

    const t = window.setTimeout(() => {
      renderKerningOnArtboard({
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        selectedIndex,
        activeKernValue: activePair.value,
        items
      }).catch(() => {
        /* ignore if Illustrator is busy */
      });
    }, 100);

    return () => window.clearTimeout(t);
  }, [activePair, project]);

  const updatePairValue = (left: string, right: string, nextVal: number) => {
    if (Number.isNaN(nextVal)) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: setKerningPair(project, left, right, nextVal),
      message: `${shortLabel(left)}/${shortLabel(right)}: ${nextVal}`
    });
  };

  const removePair = (pair: DisplayPair) => {
    const key = `${pair.left}|${pair.right}`;
    if (pair.isExplicit) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: setKerningPair(project, pair.left, pair.right, 0),
        message: `Reset ${pair.leftChar}/${pair.rightChar}`
      });
    } else {
      setHiddenKeys((prev) => ({ ...prev, [key]: true }));
    }
  };

  const duplicateOrNudgePair = (pair: DisplayPair) => {
    const key = `${pair.left}|${pair.right}`;
    setActiveKey(key);
    const nextVal = pair.value === 0 ? -20 : pair.value - 10;
    updatePairValue(pair.left, pair.right, nextVal);
  };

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

  const hiddenCount = allPairs.length - visiblePairs.length;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Pairs / Groups Tabs */}
      <div className="ai-kern-tabs">
        <button
          className={`ai-kern-tab-btn ${tab === "pairs" ? "is-active" : ""}`}
          onClick={() => setTab("pairs")}
        >
          Pairs
        </button>
        <button
          className={`ai-kern-tab-btn ${tab === "groups" ? "is-active" : ""}`}
          onClick={() => setTab("groups")}
        >
          Groups
        </button>
      </div>

      {tab === "pairs" ? (
        <>
          <div className="ai-kern-filter-wrap">
            <input
              className="ai-kern-filter-input"
              placeholder="Filter"
              value={pairFilter}
              onChange={(e) => setPairFilter(e.target.value)}
            />
          </div>

          <div className="ai-kern-list">
            {visiblePairs.length === 0 ? (
              <div className="ai-empty-note">
                Draw glyphs on artboards to generate pairs automatically.
              </div>
            ) : (
              visiblePairs.map((pair) => {
                const key = `${pair.left}|${pair.right}`;
                const isSelected = activePair && `${activePair.left}|${activePair.right}` === key;
                return (
                  <div
                    key={key}
                    className={`ai-kern-row ${isSelected ? "is-selected" : ""}`}
                    onClick={() => setActiveKey(key)}
                  >
                    <button
                      className="ai-kern-plus"
                      title="Adjust pair (-10)"
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicateOrNudgePair(pair);
                      }}
                    >
                      +
                    </button>
                    <div className="ai-kern-chip" title={pair.left}>
                      {pair.leftChar}
                    </div>
                    <div className="ai-kern-chip" title={pair.right}>
                      {pair.rightChar}
                    </div>
                    <input
                      type="number"
                      step={5}
                      className="ai-kern-val"
                      value={pair.value}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveKey(key);
                      }}
                      onChange={(e) =>
                        updatePairValue(pair.left, pair.right, Number(e.target.value))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          updatePairValue(pair.left, pair.right, pair.value + (e.shiftKey ? 10 : 1));
                        } else if (e.key === "ArrowDown") {
                          e.preventDefault();
                          updatePairValue(pair.left, pair.right, pair.value - (e.shiftKey ? 10 : 1));
                        }
                      }}
                    />
                    <button
                      className="ai-kern-trash"
                      title={pair.isExplicit ? "Reset kerning to 0" : "Hide pair"}
                      onClick={(e) => {
                        e.stopPropagation();
                        removePair(pair);
                      }}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="ai-kern-footer">
            <span>
              {visiblePairs.length} pairs
              {hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ""}
            </span>
          </div>
        </>
      ) : (
        <div className="ai-prop-section" style={{ borderBottom: "none" }}>
          <div className="ai-prop-row">
            <span className="ai-prop-label">Side</span>
            <select
              className="ai-select"
              value={newClassSide}
              onChange={(e) => setNewClassSide(e.target.value as "left" | "right")}
            >
              <option value="left">Left Group</option>
              <option value="right">Right Group</option>
            </select>
          </div>
          <div className="ai-prop-row">
            <span className="ai-prop-label">Name</span>
            <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
              <input
                className="spectrum-Textfield-input ai-mono"
                value={newClassName}
                onChange={(e) => setNewClassName(e.target.value)}
                placeholder="@MMK_L_A"
              />
            </div>
          </div>
          <div className="ai-prop-row">
            <span className="ai-prop-label">Glyphs</span>
            <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
              <input
                className="spectrum-Textfield-input ai-mono"
                value={newClassMembers}
                onChange={(e) => setNewClassMembers(e.target.value)}
                placeholder="A, Aacute"
              />
            </div>
          </div>
          <div className="ai-prop-row">
            <span className="ai-prop-label" />
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS"
              style={{ width: "100%" }}
              onClick={handleSaveClass}
            >
              <span className="spectrum-ActionButton-label">Save Group</span>
            </button>
          </div>
          <div
            className="ai-mono"
            style={{ fontSize: 10, color: "var(--ai-text-muted)", marginTop: 10, lineHeight: 1.5 }}
          >
            L: {Object.keys(project.kerningClasses.left).map(shortLabel).join(", ") || "-"}
            <br />
            R: {Object.keys(project.kerningClasses.right).map(shortLabel).join(", ") || "-"}
          </div>
        </div>
      )}
    </div>
  );
}
