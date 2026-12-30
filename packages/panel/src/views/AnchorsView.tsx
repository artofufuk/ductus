import { highlightText } from "../lib/highlight";
import { useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { stepNumber, ValueField } from "../components/ValueField";
import { contoursBounds } from "@ductus/font-engine";
import { getActiveGlyphLayer, updateActiveGlyphLayer, useStudio } from "../state/project-store";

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

  /** Newer than what is shown while a field that is left and a button that is pressed come right after each other. */
  const shownRef = useRef({ project, glyph: activeGlyph?.name });
  const projectRef = useRef(project);
  const anchorsRef = useRef(anchors);
  if (shownRef.current.project !== project || shownRef.current.glyph !== activeGlyph?.name) {
    shownRef.current = { project, glyph: activeGlyph?.name };
    projectRef.current = project;
    anchorsRef.current = anchors;
  }

  const activeQuery = showFilter ? filter.trim() : "";

  const visibleAnchors = useMemo(() => {
    const q = activeQuery.toLowerCase();
    if (!q) return anchors.map((a, i) => ({ anchor: a, origIdx: i }));
    return anchors
      .map((a, i) => ({ anchor: a, origIdx: i }))
      .filter(({ anchor }) => anchor.name.toLowerCase().includes(q));
  }, [anchors, activeQuery]);

  const safeSelectedIdx = Math.min(selectedIdx, Math.max(0, visibleAnchors.length - 1));

  const commitAnchors = (nextAnchors: typeof anchors, msg?: string) => {
    if (!activeGlyph) return;
    const nextProject = updateActiveGlyphLayer(projectRef.current, activeGlyph.name, (layer) => ({
      ...layer,
      anchors: nextAnchors
    }));
    projectRef.current = nextProject;
    anchorsRef.current = nextAnchors;
    dispatch({
      type: "COMMIT_PROJECT",
      project: nextProject,
      message: msg
    });
  };

  const handleUpdateAnchor = (index: number, patch: Partial<{ name: string; x: number; y: number }>) => {
    const next = anchorsRef.current.map((a, i) => (i === index ? { ...a, ...patch } : a));
    commitAnchors(next);
  };

  const handleDeleteSelected = () => {
    const target = visibleAnchors[safeSelectedIdx];
    if (!target) return;
    const currentAnchors = anchorsRef.current;
    const removed = currentAnchors[target.origIdx] ?? target.anchor;
    commitAnchors(currentAnchors.filter((_, i) => i !== target.origIdx), `Deleted anchor '${removed.name}'`);
    setSelectedIdx((i) => Math.max(0, Math.min(i, visibleAnchors.length - 2)));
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
    const isMark =
      (activeGlyph.character !== undefined && /\p{Mn}/u.test(activeGlyph.character)) ||
      (activeGlyph.unicode !== null && ((activeGlyph.unicode >= 0x02b0 && activeGlyph.unicode <= 0x036f) || (activeGlyph.unicode >= 0x064b && activeGlyph.unicode <= 0x065f) || activeGlyph.unicode === 0x0670));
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
            placeholder="top, top_1, bottom, _top..."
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
              <span className="ai-term-label" style={{ color: "var(--ink-80)" }}>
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
              <span className="ai-term-label" style={{ color: "var(--ink-80)" }}>
                no anchors on {activeGlyph.name}
              </span>
              <span className="ai-term-rg" />
            </div>
          ) : (
            visibleAnchors.map(({ anchor, origIdx }, idx) => {
              const isSelected = safeSelectedIdx === idx;
              return (
                <div
                  key={`${activeGlyph?.name}:${origIdx}`}
                  className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                  style={{ gridTemplateColumns: "25px minmax(0, 1fr) 83px", paddingRight: 0 }}
                  onClick={() => setSelectedIdx(idx)}
                  onFocus={() => setSelectedIdx(idx)}
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span className="ai-term-label" style={{ paddingLeft: 7 }}>
                    {activeQuery ? (
                      highlightText(anchor.name, activeQuery)
                    ) : (
                      <ValueField
                        className="ai-inline-plain ai-mono"
                        aria-label="Anchor Name"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          color: isSelected ? "var(--ink-ff)" : "var(--ink-dc)"
                        }}
                        value={anchor.name}
                        onCommit={(text) => {
                          const trimmed = text.trim();
                          if (!trimmed || trimmed === anchor.name) return;
                          if (anchorsRef.current.some((other, i) => i !== origIdx && other.name === trimmed)) {
                            dispatch({ type: "SET_STATUS", message: `Anchor '${trimmed}' already exists` });
                            return;
                          }
                          handleUpdateAnchor(origIdx, { name: trimmed });
                        }}
                      />
                    )}
                  </span>
                  <span
                    className="ai-term-rg"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 6px 1fr",
                      padding: "0 5px",
                      alignItems: "baseline"
                    }}
                  >
                    <ValueField
                      className="ai-inline-plain ai-mono"
                      style={{
                        width: "100%",
                        fontSize: 10,
                        textAlign: "right",
                        color: isSelected ? "var(--ink-ff)" : "var(--ink-c8)"
                      }}
                      title="X (UPM)"
                      value={String(Math.round(anchor.x))}
                      step={stepNumber}
                      onCommit={(text) => {
                        const next = Math.round(Number(text));
                        if (text.trim() !== "" && Number.isFinite(next) && next !== Math.round(anchor.x)) {
                          handleUpdateAnchor(origIdx, { x: next });
                        }
                      }}
                    />
                    <span style={{ fontSize: 10.5, color: "var(--ink-68)", textAlign: "center" }}>,</span>
                    <ValueField
                      className="ai-inline-plain ai-mono"
                      style={{
                        width: "100%",
                        fontSize: 10,
                        textAlign: "right",
                        color: isSelected ? "var(--ink-ff)" : "var(--ink-c8)"
                      }}
                      title="Y (UPM)"
                      value={String(Math.round(anchor.y))}
                      step={stepNumber}
                      onCommit={(text) => {
                        const next = Math.round(Number(text));
                        if (text.trim() !== "" && Number.isFinite(next) && next !== Math.round(anchor.y)) {
                          handleUpdateAnchor(origIdx, { y: next });
                        }
                      }}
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
      <ToolbarFooter>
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
          <Icon name="search" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
          title="Add Anchor"
          aria-label="Add Anchor"
          disabled={!activeGlyph}
          onClick={() => setShowAddRow((v) => !v)}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Place top & bottom Anchors"
          aria-label="Auto-Place Anchors"
          disabled={!activeGlyph}
          onClick={handleAutoPlace}
        >
          <Icon name="anchors" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Delete Selected Anchor"
          aria-label="Delete Selected Anchor"
          disabled={visibleAnchors.length === 0}
          onClick={handleDeleteSelected}
        >
          <Icon name="trash" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
