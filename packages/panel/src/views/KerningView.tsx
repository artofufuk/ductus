import React, { useEffect, useMemo, useState } from "react";
import {
  autoKernProject,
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
    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M6.6 4.8V3.7c0-.9.7-1.5 1.6-1.5h1.6c.9 0 1.6.6 1.6 1.5v1.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path d="M3.2 4.9h11.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" />
      <path
        d="M4.6 5.2v9.2c0 .6.5 1.1 1.1 1.1h6.6c.6 0 1.1-.5 1.1-1.1V5.2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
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
  const [sampleText, setSampleText] = useState("AVO");
  const [pairFilter, setPairFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [activeKey, setActiveKey] = useState<string>("");
  const [hiddenKeys, setHiddenKeys] = useState<Record<string, boolean>>({});
  const [newPairLeft, setNewPairLeft] = useState("");
  const [newPairRight, setNewPairRight] = useState("");
  const [newPairVal, setNewPairVal] = useState("-20");
  const [newClassSide, setNewClassSide] = useState<"left" | "right">("left");
  const [newClassName, setNewClassName] = useState("A");
  const [newClassMembers, setNewClassMembers] = useState("A, Aacute, Agrave");

  const shortLabel = (s: string) => {
    if (s.startsWith("@MMK_L_") || s.startsWith("@MMK_R_")) {
      return `@${s.replace(/^@MMK_[LR]_/, "")}`;
    }
    const g = project.glyphs[s];
    if (g?.character) return g.character;
    return s;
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

  // Keep sampleText synced to drawn characters when user hasn't typed custom text
  const defaultSample = useMemo(() => {
    const chars = drawnGlyphs
      .map((g) => g.character)
      .filter((c): c is string => Boolean(c))
      .slice(0, 8)
      .join("");
    return chars.length >= 2 ? chars : "AVO";
  }, [drawnGlyphs]);

  useEffect(() => {
    if (sampleText === "AVO" && defaultSample !== "AVO") {
      setSampleText(defaultSample);
    }
  }, [defaultSample, sampleText]);

  // Combine explicit kerning pairs + pairs from sampleText + auto-generated pairs from drawn glyphs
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

    // 2. Adjacent pairs from sampleText
    const chars = Array.from(sampleText.trim());
    for (let i = 0; i < chars.length - 1; i++) {
      const lc = chars[i];
      const rc = chars[i + 1];
      if (lc === " " || rc === " ") continue;
      const lg = Object.values(project.glyphs).find((g) => g.character === lc);
      const rg = Object.values(project.glyphs).find((g) => g.character === rc);
      const lName = lg?.name ?? lc;
      const rName = rg?.name ?? rc;
      const key = `${lName}|${rName}`;
      if (!map.has(key)) {
        map.set(key, {
          left: lName,
          right: rName,
          leftChar: lc,
          rightChar: rc,
          value: getKerningValue(project, lName, rName).value,
          isExplicit: false
        });
      }
    }

    // 3. Auto-generated pairs from drawn glyphs
    const maxAuto = 250;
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

    return Array.from(map.values());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, drawnGlyphs, sampleText]);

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

  const normalizeGroupKey = (side: "left" | "right", raw: string) => {
    const clean = raw.trim().replace(/^@MMK_[LR]_/, "").replace(/^@/, "");
    return side === "left" ? `@MMK_L_${clean}` : `@MMK_R_${clean}`;
  };

  const resolvePairToken = (side: "left" | "right", raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("@MMK_")) return trimmed;
    if (trimmed.startsWith("@")) return normalizeGroupKey(side, trimmed);
    const byChar = Object.values(project.glyphs).find((g) => g.character === trimmed);
    return byChar ? byChar.name : trimmed;
  };

  const handleAddPair = () => {
    const left = resolvePairToken("left", newPairLeft);
    const right = resolvePairToken("right", newPairRight);
    const val = Number(newPairVal);
    if (!left || !right || Number.isNaN(val)) return;
    updatePairValue(left, right, val);
    setActiveKey(`${left}|${right}`);
    setNewPairLeft("");
    setNewPairRight("");
    setShowAddRow(false);
  };

  const handleSaveClass = () => {
    const members = newClassMembers
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!newClassName.trim() || members.length === 0) return;
    const key = normalizeGroupKey(newClassSide, newClassName);
    dispatch({
      type: "COMMIT_PROJECT",
      project: setGlyphClass(project, newClassSide, key, members),
      message: `Updated ${shortLabel(key)}`
    });
  };

  const handleDeleteClass = (side: "left" | "right", key: string) => {
    const nextSide = { ...project.kerningClasses[side] };
    delete nextSide[key];
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        kerningClasses: {
          ...project.kerningClasses,
          [side]: nextSide
        }
      }
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Slim Native Illustrator Underline Sub-Tabs (no chunky buttons) */}
      <div className="ai-prop-tabs">
        <button
          className={`ai-prop-tab ${tab === "pairs" ? "is-active" : ""}`}
          onClick={() => setTab("pairs")}
        >
          Pairs
        </button>
        <button
          className={`ai-prop-tab ${tab === "groups" ? "is-active" : ""}`}
          onClick={() => setTab("groups")}
        >
          Groups
        </button>
      </div>

      {tab === "pairs" ? (
        <>
          {/* Compact Sample Text & Filter Row */}
          <div
            className="ai-kern-filter-wrap"
            style={{ display: "grid", gridTemplateColumns: "1fr 84px", gap: 4, padding: "6px 8px" }}
          >
            <input
              className="ai-kern-filter-input"
              placeholder="Sample text (e.g. AVO)..."
              title="Type sample text to generate & preview kerning pairs"
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
            />
            <input
              className="ai-kern-filter-input"
              placeholder="Filter..."
              value={pairFilter}
              onChange={(e) => setPairFilter(e.target.value)}
            />
          </div>

          {/* Optional Add Pair Row (toggled by + in footer) */}
          {showAddRow && (
            <div
              className="ai-kern-filter-wrap"
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr 48px 24px",
                gap: 4,
                padding: "0 8px 6px 8px"
              }}
            >
              <input
                className="ai-kern-filter-input"
                autoFocus
                placeholder="A or @A"
                value={newPairLeft}
                onChange={(e) => setNewPairLeft(e.target.value)}
              />
              <input
                className="ai-kern-filter-input"
                placeholder="V or @V"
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
              <button
                className="ai-flat-icon-btn"
                style={{ width: 24, height: 22 }}
                title="Add pair"
                onClick={handleAddPair}
              >
                +
              </button>
            </div>
          )}

          {/* Clean Stacked Pair List (A V   -20   🗑) */}
          <div className="ai-kern-list">
            {visiblePairs.length === 0 ? (
              <div className="ai-empty-note">Type sample text above or click + to add a pair.</div>
            ) : (
              visiblePairs.map((pair) => {
                const key = `${pair.left}|${pair.right}`;
                const isSelected = activePair && `${activePair.left}|${activePair.right}` === key;
                return (
                  <div
                    key={key}
                    className={`ai-kern-row ${isSelected ? "is-selected" : ""}`}
                    onClick={() => setActiveKey(key)}
                    style={{ gridTemplateColumns: "1fr 56px 22px", gap: 6, padding: "0 8px" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        minWidth: 0,
                        fontSize: 12,
                        fontWeight: 500,
                        color: "var(--ai-text)"
                      }}
                    >
                      <span title={pair.left}>{pair.leftChar}</span>
                      <span style={{ color: "var(--ai-text-subtle)", fontSize: 10 }}>/</span>
                      <span title={pair.right}>{pair.rightChar}</span>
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
                      title={pair.isExplicit ? "Reset kerning to 0" : "Remove from list"}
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

          {/* Native Borderless Footer */}
          <div className="ai-kern-footer">
            <span>
              {visiblePairs.length} {visiblePairs.length === 1 ? "pair" : "pairs"}
            </span>
            <div className="ai-row" style={{ gap: 2 }}>
              <button
                className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
                style={{ width: 22, height: 20 }}
                title="Add Pair"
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
                style={{ width: 22, height: 20 }}
                title="Auto Kern drawn pairs"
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
          </div>
        </>
      ) : (
        <div className="ai-prop-section" style={{ borderBottom: "none", overflowY: "auto", flex: 1 }}>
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
                placeholder="A"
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
                placeholder="A, Aacute, Agrave"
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

          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
            {(["left", "right"] as const).map((side) => {
              const entries = Object.entries(project.kerningClasses[side]);
              return (
                <div key={side} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <div style={{ fontSize: 10, fontWeight: 600, color: "var(--ai-text-muted)", textTransform: "uppercase" }}>
                    {side === "left" ? "Left Groups" : "Right Groups"}
                  </div>
                  {entries.length === 0 ? (
                    <div style={{ fontSize: 10, color: "var(--ai-text-subtle)" }}>None</div>
                  ) : (
                    entries.map(([key, members]) => (
                      <div
                        key={key}
                        className="ai-row"
                        style={{
                          justifyContent: "space-between",
                          background: "var(--ai-bg-control)",
                          border: "1px solid var(--ai-border)",
                          borderRadius: 2,
                          padding: "3px 6px"
                        }}
                      >
                        <div
                          style={{ minWidth: 0, cursor: "pointer", flex: 1 }}
                          onClick={() => {
                            setNewClassSide(side);
                            setNewClassName(key.replace(/^@MMK_[LR]_/, ""));
                            setNewClassMembers(members.join(", "));
                          }}
                        >
                          <div className="ai-mono" style={{ fontSize: 10.5, color: "var(--ai-text)" }}>
                            {shortLabel(key)}
                          </div>
                          <div
                            className="ai-mono"
                            style={{
                              fontSize: 9.5,
                              color: "var(--ai-text-muted)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap"
                            }}
                          >
                            {members.join(", ")}
                          </div>
                        </div>
                        <button
                          className="ai-kern-trash"
                          title="Delete group"
                          onClick={() => handleDeleteClass(side, key)}
                        >
                          <TrashIcon />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
