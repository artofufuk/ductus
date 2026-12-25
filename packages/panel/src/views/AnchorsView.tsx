import React, { useMemo, useState } from "react";
import { contoursBounds } from "@ductus/font-engine";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const parts = text.split(new RegExp(`(${escapeRegExp(q)})`, "gi"));
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="ai-fea-match">
        {p}
      </mark>
    ) : (
      <React.Fragment key={i}>{p}</React.Fragment>
    )
  );
}

export function AnchorsView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [newName, setNewName] = useState("top");
  const [selectedIdx, setSelectedIdx] = useState<number>(0);

  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeLayer = activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null;
  const anchors = activeLayer?.anchors ?? [];

  const activeQuery = showFilter ? filter.trim() : "";

  const visibleAnchors = useMemo(() => {
    const q = activeQuery.toLowerCase();
    if (!q) return anchors.map((a, i) => ({ anchor: a, origIdx: i }));
    return anchors
      .map((a, i) => ({ anchor: a, origIdx: i }))
      .filter(({ anchor }) => anchor.name.toLowerCase().includes(q));
  }, [anchors, activeQuery]);

  const commitAnchors = (nextAnchors: typeof anchors, msg?: string) => {
    if (!activeGlyph) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: updateActiveGlyphLayer(project, activeGlyph.name, (layer) => ({
        ...layer,
        anchors: nextAnchors
      })),
      message: msg
    });
  };

  const handleUpdateAnchor = (index: number, patch: Partial<{ name: string; x: number; y: number }>) => {
    const next = anchors.map((a, i) => (i === index ? { ...a, ...patch } : a));
    commitAnchors(next);
  };

  const handleDeleteSelected = () => {
    const target = visibleAnchors[selectedIdx];
    if (!target) return;
    commitAnchors(anchors.filter((_, i) => i !== target.origIdx), `Deleted anchor '${target.anchor.name}'`);
    setSelectedIdx((i) => Math.max(0, i - 1));
  };

  const handleAddAnchor = () => {
    if (!activeGlyph || !activeLayer) return;
    const name = newName.trim();
    if (!name) return;
    const bounds = contoursBounds(activeLayer.contours);
    const cx = bounds ? Math.round((bounds.xMin + bounds.xMax) / 2) : Math.round(activeLayer.advanceWidth / 2);
    const y = name.includes("bottom")
      ? 0
      : bounds
        ? Math.round(bounds.yMax + 20)
        : project.metrics.capHeight + 20;
    const exists = anchors.findIndex((a) => a.name === name);
    const next = exists >= 0
      ? anchors.map((a, i) => (i === exists ? { name, x: cx, y } : a))
      : [...anchors, { name, x: cx, y }];
    commitAnchors(next, `Anchor '${name}' set`);
    setShowAddRow(false);
  };

  const handleAutoPlace = () => {
    if (!activeGlyph || !activeLayer) return;
    const bounds = contoursBounds(activeLayer.contours);
    const cx = bounds ? Math.round((bounds.xMin + bounds.xMax) / 2) : Math.round(activeLayer.advanceWidth / 2);
    const topY = bounds ? Math.round(bounds.yMax + 20) : project.metrics.capHeight + 20;
    const isMark = activeGlyph.unicode !== null && activeGlyph.unicode >= 0x02b0 && activeGlyph.unicode <= 0x036f;
    const topName = isMark ? "_top" : "top";
    const botName = isMark ? "_bottom" : "bottom";
    const others = anchors.filter((a) => a.name !== topName && a.name !== botName);
    commitAnchors(
      [...others, { name: topName, x: cx, y: topY }, { name: botName, x: cx, y: 0 }],
      `Auto-placed anchors on '${activeGlyph.name}'`
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      {showFilter && (
        <div
          className="ai-kern-filter-wrap"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "7px 8px",
            borderBottom: "1px solid var(--ai-border)"
          }}
        >
          <input
            className="ai-kern-filter-input"
            autoFocus
            style={{ flex: 1, minWidth: 0 }}
            placeholder="Filter anchors..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFilter("");
                setShowFilter(false);
              }
            }}
          />
        </div>
      )}

      {showAddRow && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) 48px",
            gap: 6,
            padding: "7px 8px",
            borderBottom: "1px solid var(--ai-border)",
            alignItems: "center"
          }}
        >
          <input
            className="ai-form-input ai-mono"
            autoFocus
            placeholder="top, bottom, _top..."
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddAnchor();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <button
            type="button"
            className="ai-kern-chip"
            style={{ cursor: "pointer" }}
            onClick={handleAddAnchor}
          >
            Add
          </button>
        </div>
      )}

      {/* Full-Bleed IDE / Terminal Anchor List */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div
          className="ai-term-box ai-term-box--right-gutter ai-mono"
          style={{ ["--rg-w" as string]: "82px" }}
        >
          {!activeGlyph ? (
            <div
              className="ai-term-row"
              style={{ gridTemplateColumns: "25px minmax(0, 1fr) 83px", paddingRight: 0, cursor: "default" }}
            >
              <span className="ai-term-ln">1</span>
              <span className="ai-term-label" style={{ color: "#808080" }}>
                select glyph
              </span>
              <span className="ai-term-rg" />
            </div>
          ) : visibleAnchors.length === 0 ? (
            <div
              className="ai-term-row"
              style={{ gridTemplateColumns: "25px minmax(0, 1fr) 83px", paddingRight: 0, cursor: "default" }}
            >
              <span className="ai-term-ln">1</span>
              <span className="ai-term-label" style={{ color: "#808080" }}>
                no anchors on {activeGlyph.name}
              </span>
              <span className="ai-term-rg" />
            </div>
          ) : (
            visibleAnchors.map(({ anchor, origIdx }, idx) => {
              const isSelected = selectedIdx === idx;
              return (
                <div
                  key={`${anchor.name}-${origIdx}`}
                  className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                  style={{ gridTemplateColumns: "25px minmax(0, 1fr) 83px", paddingRight: 0 }}
                  onClick={() => setSelectedIdx(idx)}
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span className="ai-term-label" style={{ paddingLeft: 7 }}>
                    {activeQuery ? (
                      highlightText(anchor.name, activeQuery)
                    ) : (
                      <input
                        className="ai-inline-plain ai-mono"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          color: isSelected ? "#ffffff" : "#dcdcdc"
                        }}
                        value={anchor.name}
                        onFocus={() => setSelectedIdx(idx)}
                        onChange={(e) => handleUpdateAnchor(origIdx, { name: e.target.value })}
                      />
                    )}
                  </span>
                  <span
                    className="ai-term-rg"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 6px 1fr",
                      padding: "0 5px",
                      alignItems: "center"
                    }}
                  >
                    <input
                      type="number"
                      className="ai-inline-plain ai-mono"
                      style={{
                        width: "100%",
                        fontSize: 10,
                        textAlign: "right",
                        color: isSelected ? "#ffffff" : "#c8c8c8"
                      }}
                      title="X (UPM)"
                      value={Math.round(anchor.x)}
                      onFocus={() => setSelectedIdx(idx)}
                      onChange={(e) => handleUpdateAnchor(origIdx, { x: Number(e.target.value) || 0 })}
                    />
                    <span style={{ fontSize: 9.5, color: "#686868", textAlign: "center" }}>,</span>
                    <input
                      type="number"
                      className="ai-inline-plain ai-mono"
                      style={{
                        width: "100%",
                        fontSize: 10,
                        textAlign: "right",
                        color: isSelected ? "#ffffff" : "#c8c8c8"
                      }}
                      title="Y (UPM)"
                      value={Math.round(anchor.y)}
                      onFocus={() => setSelectedIdx(idx)}
                      onChange={(e) => handleUpdateAnchor(origIdx, { y: Number(e.target.value) || 0 })}
                    />
                  </span>
                </div>
              );
            })
          )}

          {/* Continuous IDE empty numbered rows */}
          {Array.from(
            { length: Math.max(0, 26 - Math.max(1, visibleAnchors.length)) },
            (_, i) => (
              <div
                key={`empty-${i}`}
                className="ai-term-row"
                style={{
                  gridTemplateColumns: "25px minmax(0, 1fr) 83px",
                  paddingRight: 0,
                  cursor: "default",
                  pointerEvents: "none"
                }}
              >
                <span className="ai-term-ln">{Math.max(1, visibleAnchors.length) + i + 1}</span>
                <span className="ai-term-label" />
                <span className="ai-term-rg" />
              </div>
            )
          )}
        </div>
      </div>

      {/* Uniform 26px Native Footer (Filter, Add, Auto-Place, Delete Selected) */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Filter Anchors"
          aria-label="Filter"
          onClick={() =>
            setShowFilter((v) => {
              if (v) setFilter("");
              return !v;
            })
          }
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="7" cy="7" r="4.3" />
            <line x1="10.3" y1="10.3" x2="13.5" y2="13.5" />
          </svg>
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
          title="Add Anchor"
          aria-label="Add Anchor"
          disabled={!activeGlyph}
          onClick={() => setShowAddRow((v) => !v)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
            <line x1="8" y1="3" x2="8" y2="13" />
            <line x1="3" y1="8" x2="13" y2="8" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Place top & bottom Anchors"
          aria-label="Auto-Place Anchors"
          disabled={!activeGlyph}
          onClick={handleAutoPlace}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Delete Selected Anchor"
          aria-label="Delete Selected Anchor"
          disabled={visibleAnchors.length === 0}
          onClick={handleDeleteSelected}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5.8 4.2V3.3c0-.7.5-1.2 1.2-1.2h2c.7 0 1.2.5 1.2 1.2v.9" />
            <path d="M3 4.3h10" />
            <path d="M4.2 4.6v8.2c0 .6.4 1 1 1h5.6c.6 0 1-.4 1-1V4.6" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
