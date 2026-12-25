import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  applyMetricsKeys,
  autoSpaceProject,
  codepointForGlyphName
} from "@ductus/font-engine";
import {
  getActiveGlyphFromIllustrator,
  isRunningInIllustrator,
  readAutoFitSetting,
  setAutoFitInIllustrator,
  updateGlyphArtboardMetricsInIllustrator,
  writeAutoFitSetting,
  type ActiveIllustratorGlyph
} from "../lib/cep";
import {
  defaultAdvanceForGlyph,
  defaultSidebearingsForGlyph,
  getContoursHorizontalBounds,
  shiftContoursX
} from "../lib/glyph-metrics";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";

export function SpacingView() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  useIllustratorTheme();

  const [autoFitArtboard, setAutoFitArtboard] = useState<boolean>(() => readAutoFitSetting());
  const [liveGlyph, setLiveGlyph] = useState<ActiveIllustratorGlyph | null>(null);
  const focusedFieldRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    let busy = false;
    let initialCheck = true;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await getActiveGlyphFromIllustrator(project.metrics.unitsPerEm);
        if (res.glyphName) {
          initialCheck = false;
          setLiveGlyph(res);
          if (typeof res.autoFit === "boolean") setAutoFitArtboard(res.autoFit);
          if (res.glyphName !== state.selectedGlyphName) {
            dispatch({ type: "SELECT_GLYPH", name: res.glyphName });
          }
        } else if (initialCheck) {
          initialCheck = false;
          window.__adobe_cep__?.closeExtension?.();
        }
      } catch {
        // Ignore transient busy states during drag
      } finally {
        busy = false;
      }
    };
    poll();
    const id = window.setInterval(poll, 350);
    return () => window.clearInterval(id);
  }, [dispatch, project.metrics.unitsPerEm, state.selectedGlyphName]);

  const activeGlyphName = liveGlyph?.glyphName ?? state.selectedGlyphName;
  const activeGlyph = activeGlyphName ? project.glyphs[activeGlyphName] : undefined;
  const activeLayer = activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null;
  const activeBounds = useMemo(
    () => (activeLayer ? getContoursHorizontalBounds(activeLayer.contours) : null),
    [activeLayer]
  );

  const resolvedUnicode =
    activeGlyph?.unicode ?? (activeGlyphName ? codepointForGlyphName(activeGlyphName) : null);
  const resolvedChar =
    activeGlyph?.character ??
    (resolvedUnicode !== null ? String.fromCodePoint(resolvedUnicode) : activeGlyphName);

  const currentWidth = Math.round(
    liveGlyph?.advanceWidth ??
      activeLayer?.advanceWidth ??
      defaultAdvanceForGlyph(resolvedChar, resolvedUnicode, project.metrics.unitsPerEm)
  );
  const defaultSb = defaultSidebearingsForGlyph(
    resolvedChar,
    resolvedUnicode,
    project.metrics.unitsPerEm
  );
  const currentLsb =
    liveGlyph?.hasArtwork && liveGlyph.lsb !== null && liveGlyph.lsb !== undefined
      ? liveGlyph.lsb
      : activeBounds
        ? Math.round(activeBounds.minX)
        : null;
  const currentRsb =
    liveGlyph?.hasArtwork && liveGlyph.rsb !== null && liveGlyph.rsb !== undefined
      ? liveGlyph.rsb
      : activeBounds
        ? Math.round(currentWidth - activeBounds.maxX)
        : null;

  const [lsbDraft, setLsbDraft] = useState("");
  const [rsbDraft, setRsbDraft] = useState("");
  const [widthDraft, setWidthDraft] = useState("");

  useEffect(() => {
    if (focusedFieldRef.current !== "lsb") {
      setLsbDraft(
        activeGlyph?.leftMetricsKey || String(currentLsb !== null ? currentLsb : defaultSb.lsb)
      );
    }
  }, [activeGlyphName, activeGlyph?.leftMetricsKey, currentLsb, defaultSb.lsb]);

  useEffect(() => {
    if (focusedFieldRef.current !== "rsb") {
      setRsbDraft(
        activeGlyph?.rightMetricsKey || String(currentRsb !== null ? currentRsb : defaultSb.rsb)
      );
    }
  }, [activeGlyphName, activeGlyph?.rightMetricsKey, currentRsb, defaultSb.rsb]);

  useEffect(() => {
    if (focusedFieldRef.current !== "width") {
      setWidthDraft(activeGlyph?.widthMetricsKey || String(currentWidth));
    }
  }, [activeGlyphName, activeGlyph?.widthMetricsKey, currentWidth]);

  const applyDirectSpacing = (nextWidth: number, deltaLsb = 0) => {
    if (!activeGlyphName) return;
    const clampedWidth = Math.max(0, Math.round(nextWidth));
    if (activeGlyph) {
      const updated = updateActiveGlyphLayer(project, activeGlyphName, (layer) => ({
        ...layer,
        advanceWidth: clampedWidth,
        contours: deltaLsb !== 0 ? shiftContoursX(layer.contours, deltaLsb) : layer.contours
      }));
      const cascaded = applyMetricsKeys(updated);
      dispatch({ type: "COMMIT_PROJECT", project: cascaded.project });
    }
    if (isRunningInIllustrator()) {
      updateGlyphArtboardMetricsInIllustrator({
        glyphName: activeGlyphName,
        advanceWidth: clampedWidth,
        deltaLsb,
        unitsPerEm: project.metrics.unitsPerEm
      }).catch(() => {});
    }
  };

  const commitMetricsKeyOrNumber = (
    field: "leftMetricsKey" | "rightMetricsKey" | "widthMetricsKey",
    raw: string
  ) => {
    if (!activeGlyphName) return;
    const trimmed = raw.trim();
    if (trimmed.startsWith("=") && activeGlyph) {
      const withKey = {
        ...project,
        glyphs: {
          ...project.glyphs,
          [activeGlyphName]: {
            ...activeGlyph,
            [field]: trimmed
          }
        }
      };
      const applied = applyMetricsKeys(withKey);
      dispatch({ type: "COMMIT_PROJECT", project: applied.project });
      if (isRunningInIllustrator()) {
        for (const name of applied.changed) {
          const g = applied.project.glyphs[name];
          if (!g) continue;
          const layer = getActiveGlyphLayer(applied.project, g);
          updateGlyphArtboardMetricsInIllustrator({
            glyphName: name,
            advanceWidth: layer.advanceWidth,
            deltaLsb: 0,
            unitsPerEm: applied.project.metrics.unitsPerEm
          }).catch(() => {});
        }
      }
      return;
    }

    const num = Number(trimmed);
    if (trimmed === "" || Number.isNaN(num)) return;
    if (field === "leftMetricsKey" && currentLsb !== null) {
      const dx = Math.round(num) - currentLsb;
      if (dx !== 0) applyDirectSpacing(currentWidth + dx, dx);
    } else if (field === "rightMetricsKey" && currentRsb !== null) {
      const dr = Math.round(num) - currentRsb;
      if (dr !== 0) applyDirectSpacing(currentWidth + dr, 0);
    } else if (field === "widthMetricsKey") {
      applyDirectSpacing(num, 0);
    }
  };

  const handleChangeLsb = (nextLsb: number) => {
    if (currentLsb === null || Number.isNaN(nextLsb)) return;
    const dx = Math.round(nextLsb) - currentLsb;
    if (dx === 0) return;
    applyDirectSpacing(currentWidth + dx, dx);
  };

  const handleChangeRsb = (nextRsb: number) => {
    if (currentRsb === null || Number.isNaN(nextRsb)) return;
    const dr = Math.round(nextRsb) - currentRsb;
    if (dr === 0) return;
    applyDirectSpacing(currentWidth + dr, 0);
  };

  const handleChangeWidth = (nextWidth: number) => {
    if (Number.isNaN(nextWidth)) return;
    applyDirectSpacing(nextWidth, 0);
  };

  const toggleAutoFit = () => {
    setAutoFitArtboard((prev) => {
      const next = !prev;
      writeAutoFitSetting(next);
      if (isRunningInIllustrator()) {
        setAutoFitInIllustrator(next).catch(() => {});
      }
      return next;
    });
  };

  return (
    <div className="ai-shell" style={{ justifyContent: "center" }}>
      <div className="ai-metrics-strip" style={{ borderTop: "none", height: "100%" }} aria-label="Glyph Spacing">
        <label
          className="ai-metric-cell"
          title={`${activeGlyphName || "Glyph"} — Left Sidebearing (number or =H, =O*0.95, =|n)`}
        >
          <span>LSB</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={currentLsb === null && !activeGlyph?.leftMetricsKey}
            value={lsbDraft}
            placeholder="–"
            onFocus={() => {
              focusedFieldRef.current = "lsb";
            }}
            onChange={(e) => setLsbDraft(e.target.value)}
            onBlur={() => {
              focusedFieldRef.current = null;
              commitMetricsKeyOrNumber("leftMetricsKey", lsbDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitMetricsKeyOrNumber("leftMetricsKey", lsbDraft);
                return;
              }
              if (currentLsb === null || lsbDraft.trim().startsWith("=")) return;
              if (e.key === "ArrowUp") {
                e.preventDefault();
                handleChangeLsb(currentLsb + (e.shiftKey ? 10 : 1));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                handleChangeLsb(currentLsb - (e.shiftKey ? 10 : 1));
              }
            }}
          />
        </label>

        <label
          className="ai-metric-cell"
          title={`${activeGlyphName || "Glyph"} — Right Sidebearing (number or =H, =O, =|n)`}
        >
          <span>RSB</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={currentRsb === null && !activeGlyph?.rightMetricsKey}
            value={rsbDraft}
            placeholder="–"
            onFocus={() => {
              focusedFieldRef.current = "rsb";
            }}
            onChange={(e) => setRsbDraft(e.target.value)}
            onBlur={() => {
              focusedFieldRef.current = null;
              commitMetricsKeyOrNumber("rightMetricsKey", rsbDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitMetricsKeyOrNumber("rightMetricsKey", rsbDraft);
                return;
              }
              if (currentRsb === null || rsbDraft.trim().startsWith("=")) return;
              if (e.key === "ArrowUp") {
                e.preventDefault();
                handleChangeRsb(currentRsb + (e.shiftKey ? 10 : 1));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                handleChangeRsb(currentRsb - (e.shiftKey ? 10 : 1));
              }
            }}
          />
        </label>

        <label
          className="ai-metric-cell"
          title={`${activeGlyphName || "Glyph"} — Advance Width (number or =H)`}
        >
          <span>W</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={!activeGlyphName}
            value={widthDraft}
            onFocus={() => {
              focusedFieldRef.current = "width";
            }}
            onChange={(e) => setWidthDraft(e.target.value)}
            onBlur={() => {
              focusedFieldRef.current = null;
              commitMetricsKeyOrNumber("widthMetricsKey", widthDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitMetricsKeyOrNumber("widthMetricsKey", widthDraft);
                return;
              }
              if (widthDraft.trim().startsWith("=")) return;
              if (e.key === "ArrowUp") {
                e.preventDefault();
                handleChangeWidth(currentWidth + (e.shiftKey ? 10 : 1));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                handleChangeWidth(currentWidth - (e.shiftKey ? 10 : 1));
              }
            }}
          />
        </label>

        <button
          className="ai-flat-icon-btn"
          style={{ width: 22, height: 20, flexShrink: 0 }}
          onClick={() => {
            const res = autoSpaceProject(project);
            if (res.spaced.length === 0) return;
            dispatch({ type: "COMMIT_PROJECT", project: res.project });
            if (isRunningInIllustrator()) {
              for (const name of res.spaced) {
                const g = res.project.glyphs[name];
                if (!g) continue;
                updateGlyphArtboardMetricsInIllustrator({
                  glyphName: name,
                  advanceWidth: getActiveGlyphLayer(res.project, g).advanceWidth,
                  deltaLsb: 0,
                  unitsPerEm: res.project.metrics.unitsPerEm
                }).catch(() => {});
              }
            }
          }}
          title="Smart Optical Auto-Space all drawn glyphs"
          aria-label="Auto-Space"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 7h10M4.5 4.5L2 7l2.5 2.5M9.5 4.5L12 7l-2.5 2.5" />
          </svg>
        </button>

        <button
          className={`ai-flat-icon-btn ${autoFitArtboard ? "is-active" : ""}`}
          style={{ width: 22, height: 20, flexShrink: 0 }}
          onClick={toggleAutoFit}
          title={
            autoFitArtboard
              ? "Auto-fit artboard ON (expands with glyph, click to lock)"
              : "Artboard width LOCKED (click to enable auto-fit)"
          }
          aria-label={autoFitArtboard ? "Lock Artboard Width" : "Enable Auto-Fit Artboard"}
        >
          {autoFitArtboard ? (
            <svg
              width="12"
              height="12"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="6.5" width="8" height="5.5" rx="1" />
              <path d="M5 6.5V4.5a2 2 0 0 1 3.8-.8" />
            </svg>
          ) : (
            <svg
              width="12"
              height="12"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="6.5" width="8" height="5.5" rx="1" />
              <path d="M5 6.5V4.5a2 2 0 0 1 4 0v2" />
            </svg>
          )}
        </button>
      </div>
    </div>
  );
}
