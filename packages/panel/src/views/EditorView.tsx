import React, { useEffect, useMemo, useRef, useState } from "react";
import type { GlyphContour } from "@ductus/shared";
import {
  addExtremes,
  applyMetricsKeys,
  auditGlyph,
  correctDirection,
  decomposeGlyph,
  deleteNode,
  getSidebearings,
  reverseContour,
  roundContours,
  setAdvanceWidth,
  setSidebearings,
  setStartNode,
  splitSegment,
  transformContours
} from "@ductus/font-engine";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";
import { contoursToSvgPath } from "../lib/svg-path";
import { pushGlyphToIllustrator } from "../lib/cep";

type DragState =
  | {
      kind: "node";
      contourIndex: number;
      nodeIndex: number;
      startX: number;
      startY: number;
      origContours: GlyphContour[];
    }
  | {
      kind: "handle";
      contourIndex: number;
      nodeIndex: number;
      handle: "in" | "out";
      origContours: GlyphContour[];
    }
  | {
      kind: "anchor";
      anchorIndex: number;
    }
  | {
      kind: "pan";
      clientX: number;
      clientY: number;
      origPanX: number;
      origPanY: number;
    };

export function EditorView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName, selectedNodes } = state;
  const glyph = project.glyphs[selectedGlyphName];

  const [showHandles, setShowHandles] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const layer = glyph ? getActiveGlyphLayer(project, glyph) : null;
  const sidebearings = useMemo(
    () => (glyph ? getSidebearings(project, glyph.name, project.activeMasterId) : null),
    [project, glyph]
  );

  const diagnostics = useMemo(
    () => (glyph ? auditGlyph(glyph) : []),
    [glyph]
  );

  const decomposedComponents = useMemo(() => {
    if (!glyph || glyph.components.length === 0) return [];
    const full = decomposeGlyph(project, glyph.name, project.activeMasterId);
    return full.slice(layer?.contours.length ?? 0);
  }, [project, glyph, layer]);

  // Keyboard shortcuts for selected nodes (nudge, delete, smooth toggle)
  useEffect(() => {
    if (!glyph || !layer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "0") {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      if (selectedNodes.length === 0) return;

      const step = e.metaKey || e.ctrlKey ? 100 : e.shiftKey ? 10 : 1;
      let dx = 0;
      let dy = 0;
      if (e.key === "ArrowLeft") dx = -step;
      else if (e.key === "ArrowRight") dx = step;
      else if (e.key === "ArrowUp") dy = step;
      else if (e.key === "ArrowDown") dy = -step;

      if (dx !== 0 || dy !== 0) {
        e.preventDefault();
        const nextContours = layer.contours.map((c, ci) => ({
          ...c,
          nodes: c.nodes.map((n, ni) => {
            const hit = selectedNodes.some(
              (s) => s.contourIndex === ci && s.nodeIndex === ni
            );
            if (!hit) return n;
            return {
              ...n,
              x: Math.round(n.x + dx),
              y: Math.round(n.y + dy),
              inX: Math.round(n.inX + dx),
              inY: Math.round(n.inY + dy),
              outX: Math.round(n.outX + dx),
              outY: Math.round(n.outY + dy)
            };
          })
        }));
        dispatch({
          type: "COMMIT_PROJECT",
          project: updateActiveGlyphLayer(project, glyph.name, (l) => ({
            ...l,
            contours: nextContours
          })),
          message: `Nudged ${selectedNodes.length} node(s) by (${dx}, ${dy})`
        });
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        const first = selectedNodes[0];
        const targetContour = layer.contours[first.contourIndex];
        if (!targetContour || targetContour.nodes.length <= 2) return;
        const nextContours = layer.contours.map((c, ci) =>
          ci === first.contourIndex ? deleteNode(c, first.nodeIndex) : c
        );
        dispatch({
          type: "COMMIT_PROJECT",
          project: updateActiveGlyphLayer(project, glyph.name, (l) => ({
            ...l,
            contours: nextContours
          })),
          message: "Deleted node"
        });
        dispatch({ type: "SELECT_NODES", nodes: [] });
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        const nextContours = layer.contours.map((c, ci) => ({
          ...c,
          nodes: c.nodes.map((n, ni) =>
            selectedNodes.some((s) => s.contourIndex === ci && s.nodeIndex === ni)
              ? { ...n, smooth: !n.smooth }
              : n
          )
        }));
        dispatch({
          type: "COMMIT_PROJECT",
          project: updateActiveGlyphLayer(project, glyph.name, (l) => ({
            ...l,
            contours: nextContours
          })),
          message: "Toggled smooth node"
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [glyph, layer, selectedNodes, project, dispatch]);

  if (!glyph || !layer || !sidebearings) {
    return (
      <div className="ai-section" style={{ color: "var(--ai-text-muted)" }}>
        Select a glyph from the Glyphs tab to edit.
      </div>
    );
  }

  const baseW = Math.max(layer.advanceWidth + 320, 960);
  const baseH = project.metrics.unitsPerEm + 220;
  const vbW = baseW / zoom;
  const vbH = baseH / zoom;
  const vbX = -160 + pan.x;
  const vbY = -110 + pan.y;

  const clientToUpm = (clientX: number, clientY: number): [number, number] => {
    const svg = svgRef.current;
    if (!svg) return [0, 0];
    const rect = svg.getBoundingClientRect();
    const sx = vbX + ((clientX - rect.left) / rect.width) * vbW;
    const sy = vbY + ((clientY - rect.top) / rect.height) * vbH;
    return [Math.round(sx), Math.round(project.metrics.ascender - sy)];
  };

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!drag) return;
    if (drag.kind === "pan") {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const scaleX = vbW / rect.width;
      const scaleY = vbH / rect.height;
      setPan({
        x: drag.origPanX - (e.clientX - drag.clientX) * scaleX,
        y: drag.origPanY - (e.clientY - drag.clientY) * scaleY
      });
      return;
    }

    const [ux, uy] = clientToUpm(e.clientX, e.clientY);
    if (drag.kind === "node") {
      const dx = ux - drag.startX;
      const dy = uy - drag.startY;
      const nextContours = drag.origContours.map((c, ci) => {
        if (ci !== drag.contourIndex) return c;
        return {
          ...c,
          nodes: c.nodes.map((n, ni) =>
            ni !== drag.nodeIndex
              ? n
              : {
                  ...n,
                  x: Math.round(n.x + dx),
                  y: Math.round(n.y + dy),
                  inX: Math.round(n.inX + dx),
                  inY: Math.round(n.inY + dy),
                  outX: Math.round(n.outX + dx),
                  outY: Math.round(n.outY + dy)
                }
          )
        };
      });
      dispatch({
        type: "REPLACE_PROJECT_TRANSIENT",
        project: updateActiveGlyphLayer(project, glyph.name, (l) => ({
          ...l,
          contours: nextContours
        }))
      });
    } else if (drag.kind === "handle") {
      const nextContours = drag.origContours.map((c, ci) => {
        if (ci !== drag.contourIndex) return c;
        return {
          ...c,
          nodes: c.nodes.map((n, ni) => {
            if (ni !== drag.nodeIndex) return n;
            const keepSmooth = Boolean(n.smooth) && !e.altKey;
            if (drag.handle === "out") {
              let inX = n.inX;
              let inY = n.inY;
              if (keepSmooth) {
                const vx = ux - n.x;
                const vy = uy - n.y;
                const vLen = Math.hypot(vx, vy);
                const inLen = Math.hypot(n.inX - n.x, n.inY - n.y);
                if (vLen > 0.001 && inLen > 0.001) {
                  inX = Math.round(n.x - (vx / vLen) * inLen);
                  inY = Math.round(n.y - (vy / vLen) * inLen);
                }
              }
              return { ...n, outX: ux, outY: uy, inX, inY, degree: 3 as const };
            }
            let outX = n.outX;
            let outY = n.outY;
            if (keepSmooth) {
              const vx = ux - n.x;
              const vy = uy - n.y;
              const vLen = Math.hypot(vx, vy);
              const outLen = Math.hypot(n.outX - n.x, n.outY - n.y);
              if (vLen > 0.001 && outLen > 0.001) {
                outX = Math.round(n.x - (vx / vLen) * outLen);
                outY = Math.round(n.y - (vy / vLen) * outLen);
              }
            }
            return { ...n, inX: ux, inY: uy, outX, outY };
          })
        };
      });
      dispatch({
        type: "REPLACE_PROJECT_TRANSIENT",
        project: updateActiveGlyphLayer(project, glyph.name, (l) => ({
          ...l,
          contours: nextContours
        }))
      });
    } else if (drag.kind === "anchor") {
      const nextAnchors = layer.anchors.map((a, idx) =>
        idx === drag.anchorIndex ? { ...a, x: ux, y: uy } : a
      );
      dispatch({
        type: "REPLACE_PROJECT_TRANSIENT",
        project: updateActiveGlyphLayer(project, glyph.name, (l) => ({
          ...l,
          anchors: nextAnchors
        }))
      });
    }
  };

  const handleSvgMouseUp = () => {
    if (drag && drag.kind !== "pan") {
      dispatch({
        type: "COMMIT_PROJECT",
        project,
        message: `Updated ${glyph.name}`
      });
    }
    setDrag(null);
  };

  const applyContourOp = (
    label: string,
    op: (contours: GlyphContour[]) => GlyphContour[]
  ) => {
    dispatch({
      type: "COMMIT_PROJECT",
      project: updateActiveGlyphLayer(project, glyph.name, (l) => ({
        ...l,
        contours: op(l.contours)
      })),
      message: `${glyph.name}: ${label}`
    });
  };

  const handleFlip = (axis: "h" | "v") => {
    const cx = layer.advanceWidth / 2;
    const cy = project.metrics.capHeight / 2;
    if (axis === "h") {
      applyContourOp("Flipped horizontal", (cs) =>
        correctDirection(transformContours(cs, [-1, 0, 0, 1, cx * 2, 0]))
      );
    } else {
      applyContourOp("Flipped vertical", (cs) =>
        correctDirection(transformContours(cs, [1, 0, 0, -1, 0, cy * 2]))
      );
    }
  };

  const handleSetStartNode = () => {
    if (selectedNodes.length === 0) return;
    const sel = selectedNodes[0];
    applyContourOp("Set start node", (cs) =>
      cs.map((c, ci) => (ci === sel.contourIndex ? setStartNode(c, sel.nodeIndex) : c))
    );
    dispatch({
      type: "SELECT_NODES",
      nodes: [{ contourIndex: sel.contourIndex, nodeIndex: 0 }]
    });
  };

  const handleSplitSelected = () => {
    if (selectedNodes.length === 0) return;
    const sel = selectedNodes[0];
    applyContourOp("Split segment", (cs) =>
      cs.map((c, ci) => (ci === sel.contourIndex ? splitSegment(c, sel.nodeIndex, 0.5) : c))
    );
  };

  const handlePushToIllustrator = async () => {
    try {
      const activeMaster = project.masters.find((m) => m.id === project.activeMasterId);
      await pushGlyphToIllustrator({
        name: glyph.name,
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        layerName: activeMaster?.illustratorLayerName,
        contours: layer.contours
      });
      dispatch({
        type: "SET_STATUS",
        message: `Pushed '${glyph.name}' onto active Illustrator artboard.`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleApplyMetricKeys = () => {
    const res = applyMetricsKeys(project, [glyph.name]);
    dispatch({
      type: "COMMIT_PROJECT",
      project: res.project,
      message:
        res.errors.length > 0
          ? res.errors[0].message
          : `Applied metrics keys (${res.changed.length} updated).`
    });
  };

  const updateKeyField = (
    field: "leftMetricsKey" | "rightMetricsKey" | "widthMetricsKey",
    val: string
  ) => {
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        glyphs: {
          ...project.glyphs,
          [glyph.name]: { ...glyph, [field]: val || undefined }
        }
      }
    });
  };

  const glyphSvgPath = contoursToSvgPath(layer.contours, project.metrics.ascender);
  const compSvgPath = contoursToSvgPath(decomposedComponents, project.metrics.ascender);

  return (
    <>
      <div className="ai-section">
        <div className="ai-section-header">
          <span>
            {glyph.name}{" "}
            {glyph.unicode !== null
              ? `U+${glyph.unicode.toString(16).toUpperCase().padStart(4, "0")}`
              : ""}
          </span>
          <div className="ai-row">
            <button
              className={`ai-btn sm ${showHandles ? "primary" : ""}`}
              onClick={() => setShowHandles((v) => !v)}
            >
              Handles
            </button>
            <button
              className={`ai-btn sm ${showGuides ? "primary" : ""}`}
              onClick={() => setShowGuides((v) => !v)}
            >
              Guides
            </button>
            <button
              className="ai-btn sm"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              Fit
            </button>
          </div>
        </div>

        <div className="ai-canvas-box">
          <svg
            ref={svgRef}
            viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
            width="100%"
            height="250"
            style={{ display: "block", cursor: drag?.kind === "pan" ? "grabbing" : "default" }}
            onWheel={(e) => {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.12 : 0.89;
              setZoom((z) => Math.max(0.4, Math.min(6, z * factor)));
            }}
            onMouseDown={(e) => {
              if (e.button === 1 || e.altKey) {
                setDrag({
                  kind: "pan",
                  clientX: e.clientX,
                  clientY: e.clientY,
                  origPanX: pan.x,
                  origPanY: pan.y
                });
              } else if (e.target === svgRef.current) {
                dispatch({ type: "SELECT_NODES", nodes: [] });
              }
            }}
            onMouseMove={handleSvgMouseMove}
            onMouseUp={handleSvgMouseUp}
            onMouseLeave={handleSvgMouseUp}
          >
            {showGuides && (
              <g strokeWidth={2 / zoom}>
                <line
                  x1={0}
                  y1={-200}
                  x2={0}
                  y2={project.metrics.unitsPerEm + 200}
                  stroke="var(--ai-guide-muted)"
                />
                <line
                  x1={layer.advanceWidth}
                  y1={-200}
                  x2={layer.advanceWidth}
                  y2={project.metrics.unitsPerEm + 200}
                  stroke="var(--ai-guide-muted)"
                />
                <line
                  x1={-300}
                  y1={project.metrics.ascender}
                  x2={1400}
                  y2={project.metrics.ascender}
                  stroke="var(--ai-guide)"
                />
                <line
                  x1={-300}
                  y1={project.metrics.ascender - project.metrics.capHeight}
                  x2={1400}
                  y2={project.metrics.ascender - project.metrics.capHeight}
                  stroke="var(--ai-guide-muted)"
                  strokeDasharray="10 8"
                />
                <line
                  x1={-300}
                  y1={project.metrics.ascender - project.metrics.xHeight}
                  x2={1400}
                  y2={project.metrics.ascender - project.metrics.xHeight}
                  stroke="var(--ai-guide-muted)"
                  strokeDasharray="6 6"
                />
              </g>
            )}

            {/* Decomposed components (muted) */}
            {compSvgPath && (
              <path
                d={compSvgPath}
                fill="var(--ai-text-muted)"
                fillOpacity="0.22"
                stroke="var(--ai-text-muted)"
                strokeWidth={2 / zoom}
                strokeDasharray="8 6"
              />
            )}

            {/* Editable own contours */}
            <path
              d={glyphSvgPath}
              fill="var(--ai-text)"
              fillOpacity="0.14"
              stroke="var(--ai-text)"
              strokeWidth={3.5 / zoom}
            />

            {/* Nodes and handles */}
            {showHandles &&
              layer.contours.map((contour, ci) =>
                contour.nodes.map((n, ni) => {
                  const y = project.metrics.ascender - n.y;
                  const inY = project.metrics.ascender - n.inY;
                  const outY = project.metrics.ascender - n.outY;
                  const isSel = selectedNodes.some(
                    (s) => s.contourIndex === ci && s.nodeIndex === ni
                  );
                  const r = 8 / zoom;
                  return (
                    <g key={`${ci}-${ni}`}>
                      {n.degree === 3 && (
                        <>
                          <line
                            x1={n.x}
                            y1={y}
                            x2={n.outX}
                            y2={outY}
                            stroke="var(--ai-handle)"
                            strokeWidth={2 / zoom}
                          />
                          <circle
                            cx={n.outX}
                            cy={outY}
                            r={6.5 / zoom}
                            fill="var(--ai-handle)"
                            style={{ cursor: "pointer" }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              setDrag({
                                kind: "handle",
                                contourIndex: ci,
                                nodeIndex: ni,
                                handle: "out",
                                origContours: layer.contours
                              });
                            }}
                          />
                        </>
                      )}
                      {(n.inX !== n.x || n.inY !== n.y) && (
                        <>
                          <line
                            x1={n.x}
                            y1={y}
                            x2={n.inX}
                            y2={inY}
                            stroke="var(--ai-handle)"
                            strokeWidth={2 / zoom}
                          />
                          <circle
                            cx={n.inX}
                            cy={inY}
                            r={6.5 / zoom}
                            fill="var(--ai-handle)"
                            style={{ cursor: "pointer" }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              setDrag({
                                kind: "handle",
                                contourIndex: ci,
                                nodeIndex: ni,
                                handle: "in",
                                origContours: layer.contours
                              });
                            }}
                          />
                        </>
                      )}
                      {n.smooth ? (
                        <circle
                          cx={n.x}
                          cy={y}
                          r={r}
                          fill={
                            isSel
                              ? "var(--ai-accent)"
                              : ni === 0
                                ? "var(--ai-success)"
                                : "var(--ai-bg-panel)"
                          }
                          stroke="var(--ai-accent)"
                          strokeWidth={3 / zoom}
                          style={{ cursor: "move" }}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            const ref = { contourIndex: ci, nodeIndex: ni };
                            dispatch({
                              type: "SELECT_NODES",
                              nodes: e.shiftKey ? [...selectedNodes, ref] : [ref]
                            });
                            const [sx, sy] = clientToUpm(e.clientX, e.clientY);
                            setDrag({
                              kind: "node",
                              contourIndex: ci,
                              nodeIndex: ni,
                              startX: sx,
                              startY: sy,
                              origContours: layer.contours
                            });
                          }}
                        />
                      ) : (
                        <rect
                          x={n.x - r}
                          y={y - r}
                          width={r * 2}
                          height={r * 2}
                          fill={
                            isSel
                              ? "var(--ai-accent)"
                              : ni === 0
                                ? "var(--ai-success)"
                                : "var(--ai-bg-panel)"
                          }
                          stroke="var(--ai-accent)"
                          strokeWidth={3 / zoom}
                          style={{ cursor: "move" }}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            const ref = { contourIndex: ci, nodeIndex: ni };
                            dispatch({
                              type: "SELECT_NODES",
                              nodes: e.shiftKey ? [...selectedNodes, ref] : [ref]
                            });
                            const [sx, sy] = clientToUpm(e.clientX, e.clientY);
                            setDrag({
                              kind: "node",
                              contourIndex: ci,
                              nodeIndex: ni,
                              startX: sx,
                              startY: sy,
                              origContours: layer.contours
                            });
                          }}
                        />
                      )}
                    </g>
                  );
                })
              )}

            {/* Named anchors */}
            {layer.anchors.map((a, idx) => (
              <g
                key={a.name}
                style={{ cursor: "move" }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  setDrag({ kind: "anchor", anchorIndex: idx });
                }}
              >
                <circle
                  cx={a.x}
                  cy={project.metrics.ascender - a.y}
                  r={9 / zoom}
                  fill="var(--ai-warning)"
                />
                <text
                  x={a.x + 14 / zoom}
                  y={project.metrics.ascender - a.y + 4 / zoom}
                  fontSize={24 / zoom}
                  fill="var(--ai-warning)"
                >
                  {a.name}
                </text>
              </g>
            ))}
          </svg>
        </div>

        {/* Contour operations toolbar */}
        <div className="ai-row" style={{ flexWrap: "wrap", marginTop: 6 }}>
          <button
            className="ai-btn sm"
            onClick={() => applyContourOp("Corrected direction", correctDirection)}
          >
            Direction
          </button>
          <button
            className="ai-btn sm"
            onClick={() => applyContourOp("Added extremes", addExtremes)}
          >
            Extremes
          </button>
          <button
            className="ai-btn sm"
            onClick={() => applyContourOp("Rounded to grid", roundContours)}
          >
            Round
          </button>
          <button
            className="ai-btn sm"
            onClick={() =>
              applyContourOp("Reversed contours", (cs) => cs.map(reverseContour))
            }
          >
            Reverse
          </button>
          <button
            className="ai-btn sm"
            onClick={handleSetStartNode}
            disabled={selectedNodes.length === 0}
          >
            Set Start
          </button>
          <button
            className="ai-btn sm"
            onClick={handleSplitSelected}
            disabled={selectedNodes.length === 0}
          >
            Split
          </button>
          <button className="ai-btn sm" onClick={() => handleFlip("h")}>
            Flip H
          </button>
          <button className="ai-btn sm" onClick={() => handleFlip("v")}>
            Flip V
          </button>
          <button className="ai-btn sm" onClick={handlePushToIllustrator}>
            Edit in Illustrator
          </button>
        </div>
      </div>

      {/* Horizontal Metrics & Metric Keys */}
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Horizontal Metrics & Keys</span>
          <button className="ai-btn sm" onClick={handleApplyMetricKeys}>
            Apply Keys
          </button>
        </div>
        <div className="ai-grid-3" style={{ marginBottom: 6 }}>
          <div className="ai-field">
            <label>LSB</label>
            <input
              type="number"
              className="ai-input ai-mono"
              value={sidebearings.lsb}
              onChange={(e) =>
                dispatch({
                  type: "COMMIT_PROJECT",
                  project: setSidebearings(
                    project,
                    glyph.name,
                    { lsb: Number(e.target.value) },
                    project.activeMasterId
                  )
                })
              }
            />
          </div>
          <div className="ai-field">
            <label>Advance</label>
            <input
              type="number"
              className="ai-input ai-mono"
              value={sidebearings.advanceWidth}
              onChange={(e) =>
                dispatch({
                  type: "COMMIT_PROJECT",
                  project: setAdvanceWidth(
                    project,
                    glyph.name,
                    Number(e.target.value),
                    project.activeMasterId
                  )
                })
              }
            />
          </div>
          <div className="ai-field">
            <label>RSB</label>
            <input
              type="number"
              className="ai-input ai-mono"
              value={sidebearings.rsb}
              onChange={(e) =>
                dispatch({
                  type: "COMMIT_PROJECT",
                  project: setSidebearings(
                    project,
                    glyph.name,
                    { rsb: Number(e.target.value) },
                    project.activeMasterId
                  )
                })
              }
            />
          </div>
        </div>
        <div className="ai-grid-3">
          <div className="ai-field">
            <label>Left Key</label>
            <input
              className="ai-input ai-mono"
              placeholder="=H"
              value={glyph.leftMetricsKey ?? ""}
              onChange={(e) => updateKeyField("leftMetricsKey", e.target.value)}
            />
          </div>
          <div className="ai-field">
            <label>Width Key</label>
            <input
              className="ai-input ai-mono"
              placeholder="=n"
              value={glyph.widthMetricsKey ?? ""}
              onChange={(e) => updateKeyField("widthMetricsKey", e.target.value)}
            />
          </div>
          <div className="ai-field">
            <label>Right Key</label>
            <input
              className="ai-input ai-mono"
              placeholder="=|H"
              value={glyph.rightMetricsKey ?? ""}
              onChange={(e) => updateKeyField("rightMetricsKey", e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Live QA Diagnostics */}
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Outline QA ({diagnostics.length})</span>
          <span className="ai-badge">
            <span className={`ai-dot ${diagnostics.length === 0 ? "ok" : "warn"}`} />
            {diagnostics.length === 0 ? "Clean" : `${diagnostics.length} item(s)`}
          </span>
        </div>
        {diagnostics.length === 0 ? (
          <div className="ai-mono" style={{ color: "var(--ai-text-muted)" }}>
            Contours: {layer.contours.length} | Nodes:{" "}
            {layer.contours.reduce((a, c) => a + c.nodes.length, 0)} | Anchors:{" "}
            {layer.anchors.length}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {diagnostics.map((d, i) => (
              <div
                key={`${d.code}-${i}`}
                className="ai-row"
                style={{ cursor: d.nodeIndex !== undefined ? "pointer" : "default" }}
                onClick={() => {
                  if (d.contourIndex !== undefined && d.nodeIndex !== undefined) {
                    dispatch({
                      type: "SELECT_NODES",
                      nodes: [{ contourIndex: d.contourIndex, nodeIndex: d.nodeIndex }]
                    });
                  }
                }}
              >
                <span
                  className={`ai-dot ${
                    d.severity === "error" ? "err" : d.severity === "warning" ? "warn" : "ok"
                  }`}
                />
                <span className="ai-mono" style={{ fontSize: 10 }}>
                  {d.code}: {d.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
