import React, { useEffect, useMemo, useState } from "react";
import { FieldIcon, Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import {
  autoKernProject,
  autoSpaceProject,
  instantiateProject,
  interpolateGlyph
} from "@ductus/font-engine";
import {
  isRunningInIllustrator,
  prepareDocumentInIllustrator,
  previewVariableGlyphInIllustrator,
  syncGuidesInIllustrator
} from "../lib/cep";
import { chooseKernMaster } from "../lib/kern-master";
import { getActiveGlyphLayer, useStudio } from "../state/project-store";
import { StepperField, type StepperPreset } from "../components/StepperField";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";

const WEIGHT_PRESETS: StepperPreset[] = [
  { label: "100 Thin", value: 100 },
  { label: "300 Light", value: 300 },
  { label: "400 Regular", value: 400 },
  { label: "500 Medium", value: 500 },
  { label: "600 SemiBold", value: 600 },
  { label: "700 Bold", value: 700 },
  { label: "900 Black", value: 900 }
];

const WIDTH_PRESETS: StepperPreset[] = [
  { label: "75%", value: 75 },
  { label: "85%", value: 85 },
  { label: "100%", value: 100 },
  { label: "115%", value: 115 },
  { label: "125%", value: 125 }
];

const SLANT_PRESETS: StepperPreset[] = [
  { label: "0°", value: 0 },
  { label: "-6°", value: -6 },
  { label: "-12°", value: -12 }
];

const UPM_PRESETS: StepperPreset[] = [
  { label: "1000", value: 1000 },
  { label: "1024", value: 1024 },
  { label: "2048", value: 2048 }
];

const CAP_PRESETS: StepperPreset[] = [
  { label: "680", value: 680 },
  { label: "700", value: 700 },
  { label: "720", value: 720 },
  { label: "750", value: 750 }
];

const XH_PRESETS: StepperPreset[] = [
  { label: "480", value: 480 },
  { label: "500", value: 500 },
  { label: "520", value: 520 },
  { label: "540", value: 540 }
];

const ASC_PRESETS: StepperPreset[] = [
  { label: "750", value: 750 },
  { label: "800", value: 800 },
  { label: "850", value: 850 }
];

const DESC_PRESETS: StepperPreset[] = [
  { label: "-150", value: -150 },
  { label: "-200", value: -200 },
  { label: "-250", value: -250 }
];

export function MastersView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [livePreview, setLivePreview] = useState(true);
  const [location, setLocation] = useState<Record<string, number>>(() => {
    const loc: Record<string, number> = {};
    for (const a of project.axes) loc[a.tag] = a.default;
    return loc;
  });

  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeHasContours = activeGlyph
    ? getActiveGlyphLayer(project, activeGlyph).contours.length > 0
    : false;

  const interpolated = useMemo(() => {
    if (!selectedGlyphName || !activeHasContours || !livePreview) return null;
    return interpolateGlyph(project, selectedGlyphName, location);
  }, [project, selectedGlyphName, activeHasContours, livePreview, location]);

  // Live vector preview directly on the Illustrator artboard (Ductus_Preview layer)
  useEffect(() => {
    if (!isRunningInIllustrator() || !selectedGlyphName) return;
    if (!livePreview || !interpolated || interpolated.contours.length === 0) {
      previewVariableGlyphInIllustrator({
        glyphName: "",
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        contours: []
      }).catch(() => {});
      return;
    }
    const t = window.setTimeout(() => {
      previewVariableGlyphInIllustrator({
        glyphName: selectedGlyphName,
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        contours: interpolated.contours
      }).catch(() => {});
    }, 90);
    return () => window.clearTimeout(t);
  }, [interpolated, livePreview, project.metrics.descender, project.metrics.unitsPerEm, selectedGlyphName]);

  useEffect(() => {
    return () => {
      if (isRunningInIllustrator()) {
        previewVariableGlyphInIllustrator({
          glyphName: "",
          unitsPerEm: 1000,
          descender: -200,
          contours: []
        }).catch(() => {});
      }
    };
  }, []);

  const ensureAndSetAxis = (tag: "wght" | "wdth" | "slnt", nextVal: number) => {
    setLocation((prev) => ({ ...prev, [tag]: nextVal }));
    if (project.axes.some((a) => a.tag === tag)) return;
    const def =
      tag === "wght"
        ? { tag: "wght", name: "Weight", min: 100, default: 400, max: 900 }
        : tag === "wdth"
          ? { tag: "wdth", name: "Width", min: 75, default: 100, max: 125 }
          : { tag: "slnt", name: "Slant", min: -15, default: 0, max: 15 };
    const nextAxes = [...project.axes, def];
    const nextMasters = project.masters.map((m, idx) => ({
      ...m,
      location: {
        ...m.location,
        [tag]: m.location[tag] ?? (idx === 0 ? def.default : tag === "wght" ? 700 : def.max)
      }
    }));
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, axes: nextAxes, masters: nextMasters }
    });
  };

  const handleSelectMaster = (masterId: string) => {
    if (masterId === "__add__") {
      handleAddMaster();
      return;
    }
    dispatch({ type: "SET_ACTIVE_MASTER", masterId });
    chooseKernMaster(masterId);
    const picked = project.masters.find((m) => m.id === masterId);
    if (picked) {
      setLocation((prev) => ({ ...prev, ...picked.location }));
      if (isRunningInIllustrator() && picked.illustratorLayerName) {
        prepareDocumentInIllustrator({
          familyName: project.familyName,
          layerName: picked.illustratorLayerName
        }).catch(() => {});
      }
    }
  };

  const handleAddMaster = () => {
    const idx = project.masters.length + 1;
    const id = `master_${idx}`;
    const newLoc: Record<string, number> = {};
    for (const a of project.axes) {
      newLoc[a.tag] = location[a.tag] ?? a.max;
    }
    const nextMasters = [
      ...project.masters,
      {
        id,
        name: `Master ${idx}`,
        illustratorLayerName: `Master_${idx}`,
        location: newLoc,
        metrics: { ...project.metrics }
      }
    ];
    const nextGlyphs = { ...project.glyphs };
    for (const [gName, g] of Object.entries(nextGlyphs)) {
      nextGlyphs[gName] = {
        ...g,
        layers: {
          ...(g.layers ?? {}),
          [id]: {
            advanceWidth: g.advanceWidth,
            contours: g.contours,
            anchors: g.anchors,
            components: g.components
          }
        }
      };
    }
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, activeMasterId: id, masters: nextMasters, glyphs: nextGlyphs }
    });
    chooseKernMaster(id);
  };

  const handleFreezeInstance = () => {
    const wght = Math.round(location.wght ?? 400);
    const label =
      wght <= 250
        ? "Thin"
        : wght <= 350
          ? "Light"
          : wght <= 450
            ? "Regular"
            : wght <= 550
              ? "Medium"
              : wght <= 650
                ? "SemiBold"
                : wght <= 750
                  ? "Bold"
                  : "Black";
    const staticProj = instantiateProject(project, location, `${label} (Static)`);
    dispatch({ type: "COMMIT_PROJECT", project: staticProj });
  };

  const updateActiveMetrics = (patch: Partial<typeof project.metrics>) => {
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        metrics: { ...project.metrics, ...patch }
      }
    });
  };

  const wghtVal = location.wght ?? project.axes.find((a) => a.tag === "wght")?.default ?? 400;
  const wdthVal = location.wdth ?? project.axes.find((a) => a.tag === "wdth")?.default ?? 100;
  const slntVal = location.slnt ?? project.axes.find((a) => a.tag === "slnt")?.default ?? 0;

  const masterOptions: MenuOption[] = useMemo(
    () => [
      ...project.masters.map((m) => ({ value: m.id, label: m.name })),
      { value: "__add__", label: "+ New Master…", dividerBefore: true }
    ],
    [project.masters]
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        {/* Top 2 Character-panel Comboboxes: Family & Active Master */}
        <div className="ai-char-select-wrap" title="Font Family Name">
          <input
            type="text"
            className="ai-char-select-input"
            style={{ cursor: "text" }}
            value={project.familyName}
            onChange={(e) =>
              dispatch({
                type: "COMMIT_PROJECT",
                project: { ...project, familyName: e.target.value }
              })
            }
          />
        </div>

        <MenuSelect
          className="ai-menu-select--char"
          width="100%"
          value={project.activeMasterId}
          options={masterOptions}
          onChange={handleSelectMaster}
        />

      {/* Block 1: 2×2 Variable Axes */}
      <div className="ai-char-grid">
        <StepperField
          icon={<FieldIcon name="weight" width={21} height={19} />}
          title="Weight (wght)"
          value={wghtVal}
          min={100}
          max={900}
          step={10}
          presets={WEIGHT_PRESETS}
          onChange={(v) => ensureAndSetAxis("wght", v)}
        />
        <StepperField
          icon={<FieldIcon name="em" width={21} height={19} />}
          title="Units Per Em"
          value={project.metrics.unitsPerEm}
          min={256}
          max={4096}
          step={100}
          presets={UPM_PRESETS}
          onChange={(v) => updateActiveMetrics({ unitsPerEm: v })}
        />
        <StepperField
          icon={<FieldIcon name="scaleHorizontal" width={21} height={19} />}
          title="Width (wdth)"
          value={wdthVal}
          min={75}
          max={125}
          step={1}
          suffix="%"
          presets={WIDTH_PRESETS}
          onChange={(v) => ensureAndSetAxis("wdth", v)}
        />
        <StepperField
          icon={<FieldIcon name="italicAngle" width={21} height={19} />}
          title="Slant (slnt)"
          value={slntVal}
          min={-15}
          max={15}
          step={1}
          suffix="°"
          presets={SLANT_PRESETS}
          onChange={(v) => ensureAndSetAxis("slnt", v)}
        />
      </div>

      <div className="ai-char-divider" />

      {/* Block 2: 2×2 Vertical Metrics */}
      <div className="ai-char-grid">
        <StepperField
          icon={<FieldIcon name="capHeight" width={21} height={19} />}
          title="Cap Height"
          value={project.metrics.capHeight}
          min={0}
          max={2000}
          step={10}
          presets={CAP_PRESETS}
          onChange={(v) => updateActiveMetrics({ capHeight: v })}
        />
        <StepperField
          icon={<FieldIcon name="xHeight" width={21} height={19} />}
          title="x-Height"
          value={project.metrics.xHeight}
          min={0}
          max={2000}
          step={10}
          presets={XH_PRESETS}
          onChange={(v) => updateActiveMetrics({ xHeight: v })}
        />
        <StepperField
          icon={<FieldIcon name="ascender" width={21} height={19} />}
          title="Ascender"
          value={project.metrics.ascender}
          min={0}
          max={2000}
          step={10}
          presets={ASC_PRESETS}
          onChange={(v) => updateActiveMetrics({ ascender: v })}
        />
        <StepperField
          icon={<FieldIcon name="descender" width={21} height={19} />}
          title="Descender"
          value={project.metrics.descender}
          min={-1000}
          max={0}
          step={10}
          presets={DESC_PRESETS}
          onChange={(v) => updateActiveMetrics({ descender: v })}
        />
      </div>

      </div>

      {/* Exact same 26px native footer height & 22x20 icon size as left panel */}
      <ToolbarFooter>
        <button
          type="button"
          className={`ai-flat-icon-btn ${livePreview ? "is-active" : ""}`}
          title="Live Variable Preview on Artboard"
          onClick={() => setLivePreview((v) => !v)}
        >
          <Icon name="eye" width={13} />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Sync Metric Guides to Artboards"
          onClick={() => {
            if (isRunningInIllustrator()) {
              syncGuidesInIllustrator(project.metrics).catch(() => {});
            }
          }}
        >
          <Icon name="metricLines" width={13} />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Optical Auto-Space All Drawn Glyphs"
          onClick={() => {
            const res = autoSpaceProject(project);
            if (res.spaced.length > 0) {
              dispatch({ type: "COMMIT_PROJECT", project: res.project });
            }
          }}
        >
          <Icon name="autoSpace" width={13} />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Optical Auto-Kern Drawn Pairs"
          onClick={() => {
            const res = autoKernProject(project, { masterId: project.activeMasterId });
            if (res.pairsAdded > 0) {
              dispatch({ type: "COMMIT_PROJECT", project: res.project });
            }
          }}
        >
          <Icon name="autoKern" width={13} />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Instantiate Static Font at Current Coordinates"
          onClick={handleFreezeInstance}
        >
          <Icon name="instance" width={13} />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Add New Master"
          onClick={handleAddMaster}
        >
          <Icon name="plus" width={13} />
        </button>
      </ToolbarFooter>
    </div>
  );
}
