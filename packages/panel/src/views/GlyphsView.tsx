import React, { useMemo, useState } from "react";
import type { GlyphData, GlyphStatus } from "@ductus/shared";
import {
  buildAllComposites,
  codepointForGlyphName,
  decomposeGlyph,
  glyphNameForCodepoint,
  illustratorDrawingToContours
} from "@ductus/font-engine";
import { getActiveGlyphLayer, useStudio } from "../state/projectStore";
import { contoursToSvgPath } from "../lib/svgPath";
import {
  createGlyphArtboardsInIllustrator,
  pullArtboardsFromIllustrator,
  pullSelectionFromIllustrator,
  syncGuidesInIllustrator
} from "../lib/cep";

interface GlyphsViewProps {
  onOpenEditor: () => void;
}

const TURKISH_SET = [
  { name: "Gbreve", cp: 0x011e, char: "Ğ" },
  { name: "gbreve", cp: 0x011f, char: "ğ" },
  { name: "Idotaccent", cp: 0x0130, char: "İ" },
  { name: "dotlessi", cp: 0x0131, char: "ı" },
  { name: "Scedilla", cp: 0x015e, char: "Ş" },
  { name: "scedilla", cp: 0x015f, char: "ş" },
  { name: "Ccedilla", cp: 0x00c7, char: "Ç" },
  { name: "ccedilla", cp: 0x00e7, char: "ç" },
  { name: "Odieresis", cp: 0x00d6, char: "Ö" },
  { name: "odieresis", cp: 0x00f6, char: "ö" },
  { name: "Udieresis", cp: 0x00dc, char: "Ü" },
  { name: "udieresis", cp: 0x00fc, char: "ü" }
];

export function GlyphsView({ onOpenEditor }: GlyphsViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const [search, setSearch] = useState("");
  const [newGlyphInput, setNewGlyphInput] = useState("");
  const [cellSize, setCellSize] = useState(58);

  const glyphList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(project.glyphs).filter((g) => {
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.character && g.character.toLowerCase().includes(q)) ||
        (g.unicode !== null && g.unicode.toString(16).includes(q))
      );
    });
  }, [project.glyphs, search]);

  const selectedGlyph = project.glyphs[selectedGlyphName];

  const handleAddGlyphs = () => {
    const raw = newGlyphInput.trim();
    if (!raw) return;
    const tokens = raw.split(/[\s,]+/).filter(Boolean);
    const nextGlyphs = { ...project.glyphs };
    let addedCount = 0;
    let lastAdded = selectedGlyphName;

    for (const token of tokens) {
      let name = token;
      let unicode: number | null = null;
      let character: string | undefined;

      if (/^U\+[0-9A-Fa-f]{4,6}$/i.test(token)) {
        unicode = parseInt(token.slice(2), 16);
        name = glyphNameForCodepoint(unicode);
        character = String.fromCodePoint(unicode);
      } else if (Array.from(token).length === 1) {
        unicode = token.codePointAt(0) ?? null;
        if (unicode !== null) {
          name = glyphNameForCodepoint(unicode);
          character = token;
        }
      } else {
        unicode = codepointForGlyphName(token);
        if (unicode !== null) {
          character = String.fromCodePoint(unicode);
        }
      }

      if (!nextGlyphs[name]) {
        nextGlyphs[name] = {
          name,
          unicode,
          character,
          status: "draft",
          advanceWidth: Math.round(project.metrics.unitsPerEm * 0.6),
          contours: [],
          anchors: [],
          components: []
        };
        addedCount++;
      }
      lastAdded = name;
    }

    if (addedCount > 0) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: { ...project, glyphs: nextGlyphs },
        message: `Added ${addedCount} glyph(s).`
      });
      dispatch({ type: "SELECT_GLYPH", name: lastAdded });
    }
    setNewGlyphInput("");
  };

  const handleDeleteSelected = () => {
    if (!selectedGlyph) return;
    const nextGlyphs = { ...project.glyphs };
    delete nextGlyphs[selectedGlyph.name];
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, glyphs: nextGlyphs },
      message: `Deleted glyph '${selectedGlyph.name}'.`
    });
  };

  const handleStatusChange = (status: GlyphStatus) => {
    if (!selectedGlyph) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        glyphs: {
          ...project.glyphs,
          [selectedGlyph.name]: { ...selectedGlyph, status }
        }
      },
      message: `${selectedGlyph.name}: ${status}`
    });
  };

  const handleBuildComposites = () => {
    const res = buildAllComposites(project, { overwrite: false });
    dispatch({
      type: "COMMIT_PROJECT",
      project: res.project,
      message: `Composites: ${res.built.length} built, ${res.skipped.length} skipped.`
    });
  };

  const handleAddTurkishSet = () => {
    let nextProject = project;
    const nextGlyphs = { ...project.glyphs };
    let added = 0;
    for (const item of TURKISH_SET) {
      if (!nextGlyphs[item.name]) {
        nextGlyphs[item.name] = {
          name: item.name,
          unicode: item.cp,
          character: item.char,
          status: "draft",
          advanceWidth: item.name === "dotlessi" ? 270 : 620,
          contours: [],
          anchors: [],
          components: []
        };
        added++;
      }
    }
    nextProject = { ...project, glyphs: nextGlyphs };
    const comp = buildAllComposites(nextProject, { overwrite: false });
    dispatch({
      type: "COMMIT_PROJECT",
      project: comp.project,
      message: `Turkish set ready (+${added} slots, ${comp.built.length} composites).`
    });
  };

  const handlePullSelection = async () => {
    if (!selectedGlyph) return;
    try {
      const drawing = await pullSelectionFromIllustrator(
        project.metrics.unitsPerEm,
        project.metrics.descender
      );
      const contours = illustratorDrawingToContours(drawing, true);
      dispatch({
        type: "COMMIT_PROJECT",
        project: {
          ...project,
          glyphs: {
            ...project.glyphs,
            [selectedGlyph.name]: {
              ...selectedGlyph,
              contours,
              sourceDrawing: drawing
            }
          }
        },
        message: `Pulled ${contours.length} contour(s) into '${selectedGlyph.name}'.`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handlePullArtboards = async () => {
    try {
      const activeMaster = project.masters.find((m) => m.id === project.activeMasterId);
      const { artboards } = await pullArtboardsFromIllustrator({
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        layerName: activeMaster?.illustratorLayerName
      });
      const nextGlyphs = { ...project.glyphs };
      for (const ab of artboards) {
        const contours = illustratorDrawingToContours(ab.drawing, true);
        const existing = nextGlyphs[ab.glyphName];
        const cp = existing?.unicode ?? codepointForGlyphName(ab.glyphName);
        nextGlyphs[ab.glyphName] = {
          name: ab.glyphName,
          unicode: cp,
          character: cp !== null ? String.fromCodePoint(cp) : existing?.character,
          status: existing?.status ?? "draft",
          advanceWidth: Math.round(ab.advanceWidthPt * ab.drawing.unitsPerPoint),
          contours,
          anchors: existing?.anchors ?? [],
          components: existing?.components ?? [],
          sourceDrawing: ab.drawing
        };
      }
      dispatch({
        type: "COMMIT_PROJECT",
        project: { ...project, glyphs: nextGlyphs },
        message: `Imported ${artboards.length} glyph artboard(s) from Illustrator.`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleCreateArtboards = async () => {
    try {
      const names = Object.keys(project.glyphs);
      const res = await createGlyphArtboardsInIllustrator({
        glyphs: names,
        metrics: project.metrics,
        cellSizePt: 200,
        columns: 8
      });
      dispatch({
        type: "SET_STATUS",
        message: `Created ${res.created} glyph artboard(s) in Illustrator.`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleSyncGuides = async () => {
    try {
      await syncGuidesInIllustrator(project.metrics);
      dispatch({
        type: "SET_STATUS",
        message: "Synced metric guides on Ductus_Metrics layer."
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  return (
    <>
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Glyphs ({glyphList.length})</span>
          <div className="ai-row">
            <input
              type="range"
              min={48}
              max={88}
              value={cellSize}
              onChange={(e) => setCellSize(Number(e.target.value))}
              style={{ width: 56 }}
              title="Cell size"
            />
          </div>
        </div>

        <div className="ai-row" style={{ marginBottom: 6 }}>
          <input
            className="ai-input"
            placeholder="Filter glyph, char, hex..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="ai-btn primary" onClick={handlePullSelection}>
            Pull Selection
          </button>
        </div>

        <div className="ai-row" style={{ marginBottom: 8 }}>
          <input
            className="ai-input"
            placeholder="Add glyph (e.g. a, U+011E, f_i)"
            value={newGlyphInput}
            onChange={(e) => setNewGlyphInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAddGlyphs()}
          />
          <button className="ai-btn" onClick={handleAddGlyphs}>
            Add
          </button>
          <button className="ai-btn" onClick={handleDeleteSelected} disabled={!selectedGlyph}>
            Del
          </button>
        </div>

        <div
          className="ai-glyph-grid"
          style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${cellSize}px, 1fr))` }}
        >
          {glyphList.map((g: GlyphData) => {
            const layer = getActiveGlyphLayer(project, g);
            const resolved = decomposeGlyph(project, g.name, project.activeMasterId);
            const d = contoursToSvgPath(resolved, project.metrics.ascender);
            return (
              <div
                key={g.name}
                className={`ai-glyph-cell ${g.name === selectedGlyphName ? "selected" : ""}`}
                onClick={() => dispatch({ type: "SELECT_GLYPH", name: g.name })}
                onDoubleClick={() => {
                  dispatch({ type: "SELECT_GLYPH", name: g.name });
                  onOpenEditor();
                }}
              >
                <div className="ai-glyph-cell-head">
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{g.name}</span>
                  <span
                    className={`ai-dot ${
                      g.status === "approved"
                        ? "ok"
                        : g.status === "issue"
                          ? "err"
                          : "warn"
                    }`}
                  />
                </div>
                <svg
                  viewBox={`-40 -40 ${Math.max(layer.advanceWidth + 80, 620)} ${
                    project.metrics.unitsPerEm + 80
                  }`}
                  width={cellSize - 14}
                  height={cellSize - 14}
                >
                  <path d={d} fill="currentColor" fillRule="nonzero" />
                </svg>
                <div className="ai-glyph-cell-foot ai-mono">
                  {g.unicode !== null
                    ? `U+${g.unicode.toString(16).toUpperCase().padStart(4, "0")}`
                    : "UNENC"}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {selectedGlyph && (
        <div className="ai-section">
          <div className="ai-section-header">
            <span>Selected: {selectedGlyph.name}</span>
            <select
              className="ai-select"
              style={{ width: 92, height: 19, fontSize: 10 }}
              value={selectedGlyph.status}
              onChange={(e) => handleStatusChange(e.target.value as GlyphStatus)}
            >
              <option value="draft">Draft</option>
              <option value="review">Review</option>
              <option value="approved">Approved</option>
              <option value="issue">Issue</option>
            </select>
          </div>
          <div className="ai-row" style={{ flexWrap: "wrap" }}>
            <button className="ai-btn" onClick={onOpenEditor}>
              Open Editor
            </button>
            <button className="ai-btn" onClick={handleBuildComposites}>
              Build Composites
            </button>
            <button className="ai-btn" onClick={handleAddTurkishSet}>
              Add Turkish Set
            </button>
          </div>
        </div>
      )}

      <div className="ai-section">
        <div className="ai-section-header">
          <span>Illustrator Artboard Workflow</span>
        </div>
        <div className="ai-row" style={{ flexWrap: "wrap" }}>
          <button className="ai-btn" onClick={handlePullArtboards}>
            Pull Artboards
          </button>
          <button className="ai-btn" onClick={handleCreateArtboards}>
            Create Artboards
          </button>
          <button className="ai-btn" onClick={handleSyncGuides}>
            Sync Guides
          </button>
        </div>
      </div>
    </>
  );
}
