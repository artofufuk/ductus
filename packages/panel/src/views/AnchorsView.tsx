import React, { useMemo, useState } from "react";
import { contoursBounds } from "@ductus/font-engine";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";

function TrashIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M6.6 4.8V3.7c0-.9.7-1.5 1.6-1.5h1.6c.9 0 1.6.6 1.6 1.5v1.1" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
      <path d="M3.2 4.9h11.6" stroke="currentColor" strokeWidth="1.45" strokeLinecap="square" />
      <path d="M4.6 5.2v9.2c0 .6.5 1.1 1.1 1.1h6.6c.6 0 1.1-.5 1.1-1.1V5.2" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" />
      <path d="M6.9 7.5v5.6M9 7.5v5.6M11.1 7.5v5.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="square" />
    </svg>
  );
}

export function AnchorsView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [newName, setNewName] = useState("top");

  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeLayer = activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null;
  const anchors = activeLayer?.anchors ?? [];

  const visibleAnchors = useMemo(() => {
    const q = showFilter ? filter.trim().toLowerCase() : "";
    if (!q) return anchors;
    return anchors.filter((a) => a.name.toLowerCase().includes(q));
  }, [anchors, filter, showFilter]);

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

  const handleDeleteAnchor = (index: number) => {
    commitAnchors(anchors.filter((_, i) => i !== index));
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
          style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 10px 6px 10px" }}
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
            padding: "8px 10px",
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

      {/* Clean Native Illustrator Flat Anchor List */}
      <div className="ai-flat-list">
        {!activeGlyph ? (
          <div className="ai-empty-note">Select a glyph to edit anchors.</div>
        ) : visibleAnchors.length === 0 ? (
          <div className="ai-empty-note">
            No anchors on &apos;{activeGlyph.name}&apos;.
          </div>
        ) : (
          visibleAnchors.map((anc, idx) => (
            <div
              key={`${anc.name}-${idx}`}
              className="ai-flat-row"
              style={{ gridTemplateColumns: "minmax(0, 1fr) 44px 44px 20px", gap: 5, padding: "3px 8px 3px 10px" }}
            >
              <input
                className="ai-inline-plain ai-mono"
                value={anc.name}
                onChange={(e) => handleUpdateAnchor(idx, { name: e.target.value })}
              />
              <input
                type="number"
                className="ai-form-input ai-mono"
                style={{ height: 20, padding: "0 4px", textAlign: "right" }}
                title="X (UPM)"
                value={Math.round(anc.x)}
                onChange={(e) => handleUpdateAnchor(idx, { x: Number(e.target.value) || 0 })}
              />
              <input
                type="number"
                className="ai-form-input ai-mono"
                style={{ height: 20, padding: "0 4px", textAlign: "right" }}
                title="Y (UPM)"
                value={Math.round(anc.y)}
                onChange={(e) => handleUpdateAnchor(idx, { y: Number(e.target.value) || 0 })}
              />
              <button
                type="button"
                className="ai-kern-trash"
                style={{ width: 20, height: 20 }}
                title="Delete Anchor"
                onClick={() => handleDeleteAnchor(idx)}
              >
                <TrashIcon />
              </button>
            </div>
          ))
        )}
      </div>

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
      </footer>
    </div>
  );
}
