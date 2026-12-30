import { applyMetricsKeys, autoSpaceProject, hasSameOutline } from "@ductus/font-engine";
import type { FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { useMemo, useState } from "react";
import { FieldIcon, Icon } from "../components/Icons";
import { MenuSelect } from "../components/MenuSelect";
import { StepperField } from "../components/StepperField";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { VerticalPlaceFields } from "../components/VerticalPlaceFields";
import { isEqual } from "../lib/is-equal";
import { withSpacing } from "../lib/spacing";
import { writeChangesBack } from "../lib/write-back";
import { activeDrawing, useStudio } from "../state/project-store";
import { KEY_FIELDS, OPTICAL_FIELDS, WIDTH_PRESETS, type MetricsKey } from "./metrics/fields";
import { KeyField } from "./metrics/KeyField";
import { SpacingComparison } from "./metrics/SpacingComparison";
import { centered, lettersIn, scopesWith, spacedOptically, STANDARD_SPACING, type OpticalSpacing, type Scope } from "./metrics/optical-spacing";

/** What values can be multiples of. */
const GRIDS = [1, 2, 5, 10];

/** Whether a letter stands in its width as before. */
const isSameSpace = (a: GlyphLayer | GlyphData, b: GlyphLayer | GlyphData) => a.advanceWidth === b.advanceWidth && hasSameOutline(a, b, (one, other) => one === other || isEqual(one, other));

const NOBODY: readonly string[] = [];

/** Spaces many letters by their shapes, and one by keys and its width. */
export function MetricsView({ chosenNames = NOBODY }: { chosenNames?: readonly string[] }) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const glyph = project.glyphs[selectedGlyphName];

  const [wantedScope, setScope] = useState<Scope>("all");
  // They may not be chosen any more
  const scope = wantedScope === "chosen" && chosenNames.length < 2 ? "selected" : wantedScope;
  const [isComparing, setComparing] = useState(false);
  const [spacing, setSpacing] = useState<OpticalSpacing>(STANDARD_SPACING);
  const [grid, setGrid] = useState(1);
  const names = useMemo(() => lettersIn(project, scope, selectedGlyphName, chosenNames), [project, scope, selectedGlyphName, chosenNames]);

  const commit = (next: FontProject, message?: string) => {
    writeChangesBack(project, next);
    dispatch({ type: "COMMIT_PROJECT", project: next, ...(message !== undefined && { message }) });
  };
  const space = (wanted: OpticalSpacing, step = grid) => {
    if (names.length === 0) return;
    const { project: next, changed } = spacedOptically(project, names, wanted, step);
    commit(next, `Spaced ${changed} glyph(s)`);
  };
  const change = (key: keyof OpticalSpacing, value: number) => {
    const next = { ...spacing, [key]: value };
    setSpacing(next);
    space(next);
  };
  const changeGrid = () => {
    const next = GRIDS[(GRIDS.indexOf(grid) + 1) % GRIDS.length];
    setGrid(next);
    if (next > 1) space(spacing, next);
  };
  const reset = () => {
    setSpacing(STANDARD_SPACING);
    setGrid(1);
  };
  const setKey = (key: MetricsKey, value: string) => {
    const withKey = { ...project, glyphs: { ...project.glyphs, [glyph.name]: { ...glyph, [key]: value || undefined } } };
    commit(applyMetricsKeys(withKey, undefined, project.activeMasterId).project);
  };
  const applyKeys = () => {
    const { project: next, changed } = applyMetricsKeys(project, undefined, project.activeMasterId);
    if (changed.length > 0) commit(next);
  };
  /** By the shapes of the letters. It takes a while in a large font, and is worked out only when somebody asks. */
  const suggestion = useMemo(() => {
    if (!isComparing) return null;
    const found = autoSpaceProject(project, { masterId: project.activeMasterId, ...(scope !== "all" && { names }) });
    return { ...found, changed: Object.keys(project.glyphs).filter((name) => found.project.glyphs[name] !== project.glyphs[name] && !isSameSpace(activeDrawing(project, project.glyphs[name]), activeDrawing(found.project, found.project.glyphs[name]))) };
  }, [isComparing, project, scope, names]);
  const applySuggestion = () => {
    if (!suggestion) return;
    const { project: next, changed, keptMarks, keptTabular } = suggestion;
    const kept = [keptMarks > 0 ? `${keptMarks} marks` : "", keptTabular ? "the width of the figures" : ""].filter(Boolean);
    commit(next, `Spaced ${changed.length} letters${kept.length > 0 ? `, kept ${kept.join(" and ")}` : ""}`);
    setComparing(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        <MenuSelect value={scope} options={scopesWith(chosenNames)} onChange={(value) => setScope(value as Scope)} className="ai-menu-select--char" width="100%" />
        <div className="ai-char-grid">
          {OPTICAL_FIELDS.map(({ key, icon, ...field }) => (
            <StepperField key={key} {...field} icon={<FieldIcon name={icon} />} step={5} value={spacing[key]} onChange={(value) => change(key, value)} />
          ))}
        </div>

        {suggestion && <SpacingComparison now={project} suggested={suggestion.project} names={suggestion.changed} onApply={applySuggestion} onCancel={() => setComparing(false)} />}

        <div className="ai-char-divider" />
        <div className="ai-char-grid">
          {KEY_FIELDS.map(({ key, icon, title }) => (
            <KeyField key={`${selectedGlyphName} ${key}`} icon={icon} title={title} isDisabled={!glyph} value={glyph?.[key] ?? ""} onCommit={(value) => setKey(key, value)} />
          ))}
          <StepperField
            icon={<FieldIcon name="advance" />}
            value={glyph ? Math.round(activeDrawing(project, glyph).advanceWidth) : 0}
            min={0}
            max={2000}
            step={10}
            title={glyph ? `${glyph.name} — Advance Width (UPM)` : "Advance Width (UPM)"}
            presets={WIDTH_PRESETS}
            onChange={(width) => glyph && commit(withSpacing(project, glyph.name, { width }))}
          />
        </div>
        <VerticalPlaceFields project={project} glyphName={glyph?.name ?? ""} onChange={(next, message) => dispatch({ type: "COMMIT_PROJECT", project: next, message })} />
      </div>

      <ToolbarFooter>
        <button type="button" className="ai-flat-icon-btn" title="Reset Optical Parameters to Defaults" aria-label="Reset Defaults" onClick={reset}>
          <Icon name="reset" />
        </button>
        <button type="button" className={`ai-flat-icon-btn ${grid > 1 ? "is-active" : ""}`} title={`Metrics Snap Grid: ${grid} UPM (click to cycle 1 / 2 / 5 / 10)`} aria-label="Grid Snap" onClick={changeGrid}>
          <span className="ai-mono" style={{ fontSize: 10, fontWeight: 600 }}>
            {grid}
          </span>
        </button>
        <button type="button" className="ai-flat-icon-btn" title="Center / Equalize Left & Right Sidebearings" aria-label="Equalize Sidebearings" disabled={names.length === 0} onClick={() => commit(centered(project, names), `Centered ${names.length} glyph(s)`)}>
          <Icon name="equalize" />
        </button>
        <button type="button" className="ai-flat-icon-btn" title="Recalculate All Parametric Metrics Keys (=)" aria-label="Apply Metrics Keys" onClick={applyKeys}>
          <Icon name="applyKeys" />
        </button>
        <button type="button" className={`ai-flat-icon-btn ${isComparing ? "is-active" : ""}`} title="Suggest Spacing by the Shapes, and Compare It First" aria-label="Suggest Spacing" disabled={names.length === 0} onClick={() => setComparing(!isComparing)}>
          <Icon name="autoSpace" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
