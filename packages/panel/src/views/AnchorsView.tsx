import { highlightText } from "../lib/highlight";
import { useMemo, useRef, useState } from "react";
import { AnchorPicture } from "../components/AnchorPicture";
import { FieldIcon, Icon } from "../components/Icons";
import { ListRow } from "../components/ListRow";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { StepperField } from "../components/StepperField";
import { ValueField } from "../components/ValueField";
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

  const target = visibleAnchors[safeSelectedIdx];

  /** With `isSameStep` it goes into the step to undo that is there: one for a whole drag. */
  const commitAnchors = (nextAnchors: typeof anchors, msg?: string, isSameStep = false) => {
    if (!activeGlyph) return;
    const nextProject = updateActiveGlyphLayer(projectRef.current, activeGlyph.name, (layer) => ({
      ...layer,
      anchors: nextAnchors
    }));
    projectRef.current = nextProject;
    anchorsRef.current = nextAnchors;
    dispatch(isSameStep ? { type: "REPLACE_PROJECT_TRANSIENT", project: nextProject } : { type: "COMMIT_PROJECT", project: nextProject, message: msg });
  };

  const handleUpdateAnchor = (index: number, patch: Partial<{ name: string; x: number; y: number }>) => {
    const next = anchorsRef.current.map((a, i) => (i === index ? { ...a, ...patch } : a));
    commitAnchors(next);
  };

  const rename = (index: number, text: string) => {
    const name = text.trim();
    if (!name || name === anchorsRef.current[index]?.name) return;
    if (anchorsRef.current.some((other, i) => i !== index && other.name === name)) return void dispatch({ type: "SET_STATUS", message: `Anchor '${name}' already exists` });
    handleUpdateAnchor(index, { name });
  };

  const handleDeleteSelected = () => {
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
    setSelectedIdx(exists >= 0 ? exists : anchors.length);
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

      {!activeGlyph ? (
        <p className="ai-empty-note">Select a letter to see its anchors.</p>
      ) : (
        <>
          <div className="ai-pair-head">
            <AnchorPicture
              project={project}
              glyphName={activeGlyph.name}
              anchors={anchors}
              selected={target?.origIdx ?? -1}
              onSelect={(index) => {
                const at = visibleAnchors.findIndex(({ origIdx }) => origIdx === index);
                if (at >= 0) return setSelectedIdx(at);
                // The filter hides it
                setFilter("");
                setShowFilter(false);
                setSelectedIdx(index);
              }}
              onMove={(index, x, y, isFirst) => {
                const next = anchorsRef.current.map((anchor, i) => (i === index ? { ...anchor, x, y } : anchor));
                if (!next[index]) return;
                commitAnchors(next, `${next[index].name}: ${x}, ${y}`, !isFirst);
              }}
            />
            {target ? (
              <div key={`${activeGlyph.name}:${target.origIdx}`} className="ai-anchor-fields">
                <ValueField className="ai-kern-val" title="Name of the Anchor" aria-label="Anchor Name" value={target.anchor.name} onCommit={(text) => rename(target.origIdx, text)} />
                <StepperField icon={<FieldIcon name="markHorizontal" />} title="X (UPM)" value={target.anchor.x} onChange={(x) => handleUpdateAnchor(target.origIdx, { x })} />
                <StepperField icon={<FieldIcon name="markVertical" />} title="Y (UPM)" value={target.anchor.y} onChange={(y) => handleUpdateAnchor(target.origIdx, { y })} />
              </div>
            ) : (
              <p className="ai-empty-note">{activeQuery ? "No anchor has this name." : `${activeGlyph.name} has no anchors. Marks go by its shape until it has some.`}</p>
            )}
          </div>
          <div role="listbox" aria-label={`Anchors of ${activeGlyph.name}`} className="ai-anchor-list">
            {visibleAnchors.map(({ anchor, origIdx }, idx) => (
              <ListRow key={`${activeGlyph.name}:${origIdx}`} selected={safeSelectedIdx === idx} focusable={safeSelectedIdx === idx} style={{ gridTemplateColumns: "minmax(0, 1fr) auto", padding: "0 10px" }} onClick={() => setSelectedIdx(idx)}>
                <span className="ai-term-label">{highlightText(anchor.name, activeQuery)}</span>
                <span className="ai-anchor-place">{Math.round(anchor.x)}, {Math.round(anchor.y)}</span>
              </ListRow>
            ))}
          </div>
        </>
      )}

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
