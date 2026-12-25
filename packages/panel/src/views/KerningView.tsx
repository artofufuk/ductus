import React, { useEffect, useMemo, useState } from "react";
import {
  autoKernProject,
  decomposeGlyph,
  getKerningValue,
  setKerningPair
} from "@ductus/font-engine";
import {
  deleteGlyphArtboardInIllustrator,
  isRunningInIllustrator,
  renderKerningOnArtboard
} from "../lib/cep";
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
    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M6.6 4.8V3.7c0-.9.7-1.5 1.6-1.5h1.6c.9 0 1.6.6 1.6 1.5v1.1"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
      <path d="M3.2 4.9h11.6" stroke="currentColor" strokeWidth="1.45" strokeLinecap="square" />
      <path
        d="M4.6 5.2v9.2c0 .6.5 1.1 1.1 1.1h6.6c.6 0 1.1-.5 1.1-1.1V5.2"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path
        d="M6.9 7.5v5.6M9 7.5v5.6M11.1 7.5v5.6"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="square"
      />
    </svg>
  );
}

export function KerningView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [pairFilter, setPairFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [activeKey, setActiveKey] = useState<string>("");
  const [hiddenKeys, setHiddenKeys] = useState<Record<string, boolean>>({});
  const [newPairLeft, setNewPairLeft] = useState("");
  const [newPairRight, setNewPairRight] = useState("");
  const [newPairVal, setNewPairVal] = useState("-20");

  const shortLabel = (s: string) => {
    if (s.startsWith("@MMK_L_") || s.startsWith("@MMK_R_")) {
      return `@${s.replace(/^@MMK_[LR]_/, "")}`;
    }
    const g = project.glyphs[s];
    if (g?.character) return g.character;
    return s;
  };

  // Include ALL open/created glyph artboards automatically (even before contours are drawn)
  const openGlyphs = useMemo(() => {
    return Object.values(project.glyphs)
      .filter((g) => g.name !== ".notdef" && g.name !== "space")
      .sort((a, b) => {
        const ca = a.character ?? a.name;
        const cb = b.character ?? b.name;
        return ca.localeCompare(cb);
      });
  }, [project.glyphs]);

  // Combine explicit kerning pairs + auto-generated pairs from every open glyph artboard
  const allPairs = useMemo<DisplayPair[]>(() => {
    const map = new Map<string, DisplayPair>();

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

    const maxAuto = 300;
    let added = 0;
    for (let i = 0; i < openGlyphs.length && added < maxAuto; i++) {
      for (let j = 0; j < openGlyphs.length && added < maxAuto; j++) {
        const l = openGlyphs[i];
        const r = openGlyphs[j];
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
  }, [project, openGlyphs]);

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

  // Live render selected pair onto Illustrator kerning preview
  useEffect(() => {
    if (!isRunningInIllustrator() || !activePair) return;

    const leftName = activePair.left.replace(/^@MMK_L_/, "");
    const rightName = activePair.right.replace(/^@MMK_R_/, "");
    const leftGlyph = project.glyphs[leftName];
    const rightGlyph = project.glyphs[rightName];
    if (!leftGlyph && !rightGlyph) return;

    const ctxName =
      project.glyphs["H"] && getActiveGlyphLayer(project, project.glyphs["H"]).contours.length > 0
        ? "H"
        : leftName;
    const sequence = [ctxName, leftName, rightName, ctxName];
    const selectedIndex = 2;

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
      }).catch(() => {});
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

  const handleDeleteGlyphArtboard = (glyphName: string) => {
    const nextGlyphs = { ...project.glyphs };
    delete nextGlyphs[glyphName];
    const nextKerning = project.kerning.filter(
      (p) => p.left !== glyphName && p.right !== glyphName
    );
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, glyphs: nextGlyphs, kerning: nextKerning },
      message: `Deleted '${glyphName}' artboard`
    });
    if (isRunningInIllustrator()) {
      deleteGlyphArtboardInIllustrator({ glyphName }).catch(() => {});
    }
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

  const nudgePair = (pair: DisplayPair) => {
    const key = `${pair.left}|${pair.right}`;
    setActiveKey(key);
    const nextVal = pair.value === 0 ? -20 : pair.value - 10;
    updatePairValue(pair.left, pair.right, nextVal);
  };

  const resolvePairToken = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    const byChar = Object.values(project.glyphs).find((g) => g.character === trimmed);
    return byChar ? byChar.name : trimmed;
  };

  const handleAddPair = () => {
    const left = resolvePairToken(newPairLeft);
    const right = resolvePairToken(newPairRight);
    const val = Number(newPairVal);
    if (!left || !right || Number.isNaN(val)) return;
    updatePairValue(left, right, val);
    setActiveKey(`${left}|${right}`);
    setNewPairLeft("");
    setNewPairRight("");
    setShowAddRow(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Open Artboards Strip — every open glyph automatically appears here; × deletes its Illustrator artboard too */}
      {openGlyphs.length > 0 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 4,
            padding: "6px 8px",
            borderBottom: "1px solid var(--ai-border)",
            maxHeight: 68,
            overflowY: "auto"
          }}
        >
          {openGlyphs.map((g) => (
            <span
              key={g.name}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                height: 20,
                padding: "0 5px",
                borderRadius: 3,
                background: g.name === selectedGlyphName ? "#555555" : "#404040",
                border: "1px solid #5f5f5f",
                fontSize: 11,
                color: "#ececec"
              }}
            >
              <span
                style={{ cursor: "pointer" }}
                title={`Filter pairs with ${g.character ?? g.name}`}
                onClick={() =>
                  setPairFilter((prev) =>
                    prev === (g.character ?? g.name) ? "" : (g.character ?? g.name)
                  )
                }
              >
                {g.character ?? g.name}
              </span>
              <button
                type="button"
                title={`Delete '${g.name}' & remove its Illustrator artboard`}
                onClick={() => handleDeleteGlyphArtboard(g.name)}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "#a8a8a8",
                  cursor: "pointer",
                  padding: 0,
                  fontSize: 11,
                  lineHeight: 1
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Single Clean Filter Row */}
      <div
        className="ai-kern-filter-wrap"
        style={{ display: "flex", alignItems: "center", gap: 4, padding: "6px 8px" }}
      >
        <input
          className="ai-kern-filter-input"
          style={{ flex: 1, minWidth: 0 }}
          placeholder="Filter"
          value={pairFilter}
          onChange={(e) => setPairFilter(e.target.value)}
        />
        <button
          className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
          style={{ width: 22, height: 22, flexShrink: 0 }}
          title="Add Kerning Pair"
          aria-label="Add Pair"
          onClick={() => setShowAddRow((v) => !v)}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
            <line x1="8" y1="3" x2="8" y2="13" />
            <line x1="3" y1="8" x2="13" y2="8" />
          </svg>
        </button>
        <button
          className="ai-flat-icon-btn"
          style={{ width: 22, height: 22, flexShrink: 0 }}
          title="Auto Kern open glyphs"
          aria-label="Auto Kern"
          onClick={() => {
            const res = autoKernProject(project);
            if (res.pairsAdded > 0) {
              dispatch({ type: "COMMIT_PROJECT", project: res.project });
            }
          }}
        >
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 7h10M4.5 4.5L2 7l2.5 2.5M9.5 4.5L12 7l-2.5 2.5" />
          </svg>
        </button>
      </div>

      {/* Collapsible inline add pair row */}
      {showAddRow && (
        <div
          className="ai-kern-row"
          style={{ paddingBottom: 6, borderBottom: "1px solid var(--ai-border)" }}
        >
          <span />
          <input
            className="ai-kern-val"
            autoFocus
            placeholder="A"
            value={newPairLeft}
            onChange={(e) => setNewPairLeft(e.target.value)}
          />
          <input
            className="ai-kern-val"
            placeholder="V"
            value={newPairRight}
            onChange={(e) => setNewPairRight(e.target.value)}
          />
          <input
            type="number"
            className="ai-kern-val"
            value={newPairVal}
            onChange={(e) => setNewPairVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddPair();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <button className="ai-kern-plus" title="Save Pair" onClick={handleAddPair}>
            +
          </button>
        </div>
      )}

      {/* Dense Tactile Box-Grid Kerning List (+ | [v] | [a] | [-90] | 🗑) */}
      <div className="ai-kern-list">
        {visiblePairs.length === 0 ? (
          <div className="ai-empty-note">Open glyphs on artboards or click + to add a pair.</div>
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
                  title="Tighten pair (-10)"
                  onClick={(e) => {
                    e.stopPropagation();
                    nudgePair(pair);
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
    </div>
  );
}
