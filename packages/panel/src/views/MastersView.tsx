import {
  addAxis,
  addMaster,
  autoKernProject,
  autoSpaceProject,
  checkCompatibility,
  defaultMasterId,
  draftGlyphs,
  hasOutline,
  hintingOf,
  interpolateGlyph,
  ITALIC_ANGLE,
  masterPlace,
  masterStem,
  missingStyles,
  removeAxis,
  renameMaster,
  restyleMaster,
  setAxis,
  setHinting,
  setMaster,
  setMasterPlace,
  setUnitsPerEm,
  sortedStyles,
  STANDARD_AXES,
  styleNameAt,
  undrawnGlyphs,
  WEIGHTS,
  WIDTHS
} from "@ductus/font-engine";
import type { DesignAxis, FontInstance, FontProject, FontVerticalMetrics } from "@ductus/shared";
import React, { useEffect, useMemo, useState } from "react";
import { FieldIcon, Icon } from "../components/Icons";
import type { FieldIconName } from "../components/icon-paths";
import { HintingEditor } from "../components/HintingEditor";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { NumberInput } from "../components/NumberInput";
import { StepperField, type StepperPreset } from "../components/StepperField";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { askUser, reasonOf, showAlert } from "../lib/alert";
import { ALL_MASTERS, showBehind, useBehind } from "../lib/behind";
import { isRunningInIllustrator } from "../lib/cep";
import { previewVariableGlyphInIllustrator, syncGuidesInIllustrator } from "../lib/illustrator";
import type { PanelActions } from "../panels";
import { contoursToSvgPath } from "../lib/svg-path";
import { isDrawn, useStudio } from "../state/project-store";

type Place = { wght: number; wdth: number; slnt: number };
type Tab = "master" | "axes" | "styles" | "hinting";

const TABS: readonly [Tab, string][] = [["master", "Master"], ["axes", "Axes"], ["styles", "Styles"], ["hinting", "Hinting"]];

const WEIGHT_PRESETS: StepperPreset[] = WEIGHTS.map(({ value, name }) => ({ label: `${value} ${name}`, value }));
const WIDTH_PRESETS: StepperPreset[] = WIDTHS.map(({ value, name }) => ({ label: `${value}% ${name}`, value }));
const ANGLE_PRESETS: StepperPreset[] = [0, 6, 8, 10, 12, 14, 16].map((value) => ({ label: `${value}°`, value }));

/** What a new master may be, beside a weight. */
const SLOPES_AND_WIDTHS: readonly [name: string, place: Partial<Place>][] = [
  ["Italic", { slnt: -ITALIC_ANGLE }],
  ["Bold Italic", { wght: 700, slnt: -ITALIC_ANGLE }],
  ["Condensed", { wdth: 75 }],
  ["Expanded", { wdth: 125 }]
];
const CUSTOM = "custom";

const METRIC_FIELDS: readonly [keyof FontVerticalMetrics, FieldIconName, title: string, min: number, max: number, step: number, presets: number[]][] = [
  ["capHeight", "capHeight", "Cap Height", 0, 2000, 10, [680, 700, 720, 750]],
  ["xHeight", "xHeight", "x-Height", 0, 2000, 10, [480, 500, 520, 540]],
  ["ascender", "ascender", "Ascender", 0, 2000, 10, [750, 800, 850]],
  ["descender", "descender", "Descender", -1000, 0, 10, [-150, -200, -250]]
];

/** Letters that show weight, width and slant, as far as they are drawn. */
const SAMPLE = "Hamburgefontsiv";

/** The values of a place that are not the default ones; the weight always. */
function shortPlace(location: Record<string, number>, axes: readonly DesignAxis[]): string {
  return axes
    .filter(({ tag, default: at }) => tag === "wght" || (location[tag] ?? at) !== at)
    .map(({ tag, default: at }) => {
      const value = location[tag] ?? at;
      return tag === "wdth" ? `${value}%` : tag === "slnt" ? `${-value}°` : String(value);
    })
    .join("  ");
}

function NameInput({ value, title, onCommit, autoFocus = false, onLeave }: { value: string; title: string; onCommit: (name: string) => void; autoFocus?: boolean; onLeave?: () => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft.trim() && draft.trim() !== value) onCommit(draft.trim());
    else setDraft(value);
    onLeave?.();
  };
  return (
    <div className="ai-char-select-wrap" title={title}>
      <input
        type="text"
        className="ai-char-select-input"
        style={{ cursor: "text" }}
        aria-label={title}
        autoFocus={autoFocus}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setDraft(value);
            onLeave?.();
          }
        }}
      />
    </div>
  );
}

/** Weight, width and slant of a master or a style. The slant reads as in Illustrator: positive to the right. */
function PlaceFields({ place, only, onChange }: { place: Place; only?: ReadonlySet<string>; onChange: (tag: keyof Place, value: number) => void }) {
  const has = (tag: string) => !only || only.has(tag);
  return (
    <>
      {has("wght") && <StepperField icon={<FieldIcon name="weight" width={21} height={19} />} title="Weight" value={place.wght} min={1} max={1000} step={10} presets={WEIGHT_PRESETS} onChange={(v) => onChange("wght", v)} />}
      {has("wdth") && <StepperField icon={<FieldIcon name="scaleHorizontal" width={21} height={19} />} title="Width" value={place.wdth} min={25} max={200} step={1} suffix="%" presets={WIDTH_PRESETS} onChange={(v) => onChange("wdth", v)} />}
      {has("slnt") && <StepperField icon={<FieldIcon name="italicAngle" width={21} height={19} />} title="Italic Angle" value={-place.slnt} min={-30} max={30} step={1} suffix="°" presets={ANGLE_PRESETS} onChange={(v) => onChange("slnt", v === 0 ? 0 : -v)} />}
    </>
  );
}

export function MastersView({ onMaster }: { onMaster: PanelActions["master"] }) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const { axes, masters } = project;
  const defaultId = defaultMasterId(project);
  const master = masters.find(({ id }) => id === project.activeMasterId) ?? masters.find(({ id }) => id === defaultId) ?? masters[0];
  const isDefault = master.id === defaultId;

  const [tab, setTab] = useState<Tab>("master");
  const [isAdding, setAdding] = useState(false);
  const [slantsLetters, setSlantsLetters] = useState(true);
  const [showsPreview, setShowsPreview] = useState(true);

  /** `isDrawnAnew`: letters changed, and the artboards have to show it. */
  const commit = (next: FontProject, message: string, isDrawnAnew = false) => {
    if (next === project) return;
    dispatch({ type: "COMMIT_PROJECT", project: next, message });
    if (isDrawnAnew) onMaster("redraw", next.activeMasterId);
  };
  const attempt = (title: string, edit: () => void) => {
    try {
      edit();
    } catch (error) {
      void showAlert(title, reasonOf(error));
    }
  };

  const place = useMemo(() => masterPlace(project, master.id), [project, master.id]);
  const stem = useMemo(() => masterStem(project, master.id), [project, master.id]);
  const undrawn = useMemo(() => undrawnGlyphs(project, master.id), [project, master.id]);
  const misfits = useMemo(
    () => (isDefault ? [] : Object.keys(project.glyphs).filter((name) => checkCompatibility(project, name).some(({ severity, message }) => severity === "error" && message.includes(`'${master.id}'`)))),
    [project, master.id, isDefault]
  );

  const movePlace = (tag: keyof Place, value: number) =>
    attempt("The Master Cannot Be There", () => {
      const moved = setMasterPlace(project, master.id, tag, value);
      const slants = tag === "slnt" && slantsLetters;
      const next = slants ? restyleMaster(moved, master.id, { slant: place.slnt - value }) : moved;
      commit(next, `${master.name}: ${tag === "slnt" ? `${-value}°` : value}`, slants);
      if (tag === "slnt" && !slants && isRunningInIllustrator()) syncGuidesInIllustrator(master.metrics).catch(() => {});
    });

  const changeMetrics = (metrics: Partial<Omit<FontVerticalMetrics, "unitsPerEm">>) => {
    commit(setMaster(project, master.id, { metrics }), Object.values(metrics).join());
    if (isRunningInIllustrator()) syncGuidesInIllustrator({ ...master.metrics, ...metrics }).catch(() => {});
  };

  // On the artboards nothing moves: letters and guides have other numbers, and the same size
  const changeEm = (value: number) => commit(setUnitsPerEm(project, value), String(value));

  const deleteMaster = async () => {
    if (isDefault) return;
    if (await askUser(`Delete ${master.name}?`, "Its letters and its kerning are deleted, with the layer it has in the document.")) onMaster("delete", master.id);
  };

  // New master
  const [wanted, setWanted] = useState<Place>({ wght: 700, wdth: 100, slnt: 0 });
  const [source, setSource] = useState(`draft:${defaultId}`);
  const standard = masterPlace(project, defaultId);
  const presetOptions: MenuOption[] = [
    ...WEIGHTS.map(({ value, name }) => ({ value: String(value), label: name })),
    ...SLOPES_AND_WIDTHS.map(([name], i) => ({ value: name, label: name, dividerBefore: i % 2 === 0 })),
    { value: CUSTOM, label: "Custom", dividerBefore: true }
  ];
  const presetPlace = (value: string): Place | null => {
    const weight = WEIGHTS.find((own) => String(own.value) === value);
    const other = SLOPES_AND_WIDTHS.find(([name]) => name === value);
    return weight ? { ...standard, wght: weight.value } : other ? { ...standard, ...other[1] } : null;
  };
  const samePlace = (a: Place, b: Place) => a.wght === b.wght && a.wdth === b.wdth && a.slnt === b.slnt;
  const preset = presetOptions.find(({ value }) => {
    const own = presetPlace(value);
    return own && samePlace(own, wanted);
  })?.value ?? CUSTOM;
  const sourceOptions: MenuOption[] = [
    ...sortedStyles(masters).map(({ id, name }) => ({ value: `draft:${id}`, label: `Draft from ${name}` })),
    ...sortedStyles(masters).map(({ id, name }, i) => ({ value: `copy:${id}`, label: `Copy of ${name}`, dividerBefore: i === 0 }))
  ];

  const createMaster = () =>
    attempt("The Master Cannot Be Added", () => {
      const [how, from] = [source.slice(0, source.indexOf(":")), source.slice(source.indexOf(":") + 1)];
      const has = (tag: string) => axes.some((axis) => axis.tag === tag);
      const location = Object.fromEntries((Object.keys(wanted) as (keyof Place)[]).filter((tag) => has(tag) || wanted[tag] !== standard[tag]).map((tag) => [tag, wanted[tag]]));
      const added = addMaster(project, { location, from: masters.some(({ id }) => id === from) ? from : defaultId, isCopy: how === "copy" });
      const styles = missingStyles(added.project);
      commit({ ...added.project, instances: sortedStyles([...(added.project.instances ?? []), ...styles]) }, `Added ${added.project.masters.at(-1)!.name}`);
      onMaster("show", added.masterId);
      setAdding(false);
      setTab("master");
    });

  // Shown behind the letters
  const behind = useBehind();
  const others = sortedStyles(masters).filter(({ id }) => id !== master.id);
  const behindOptions: MenuOption[] = [
    { value: "", label: "Nothing Behind" },
    ...others.map(({ name }, i) => ({ value: name, label: `${name} Behind`, dividerBefore: i === 0 })),
    ...(others.length > 1 ? [{ value: ALL_MASTERS, label: "All Masters Behind", dividerBefore: true }] : [])
  ];

  const masterOptions: MenuOption[] = [
    ...sortedStyles(masters).map(({ id, name }) => ({ value: id, label: name || id })),
    { value: "__add__", label: "New Master…", dividerBefore: true }
  ];

  // Styles
  const styles = useMemo(() => sortedStyles(project.instances ?? []), [project.instances]);
  const [location, setLocation] = useState<Record<string, number>>({});
  const at = useMemo(() => Object.fromEntries(axes.map(({ tag, min, max, default: usual }) => [tag, Math.max(min, Math.min(max, location[tag] ?? usual))])), [axes, location]);
  const isAt = (style: FontInstance) => axes.every(({ tag, default: usual }) => (style.location[tag] ?? usual) === at[tag]);
  const chosen = styles.find(isAt);
  const [renamed, setRenamed] = useState<FontInstance | null>(null);
  const setStyles = (instances: FontInstance[], message: string) => commit({ ...project, instances: sortedStyles(instances) }, message);
  const absentStyles = useMemo(() => missingStyles(project), [project]);

  const sample = useMemo(() => {
    if (tab !== "styles") return null;
    const byCharacter = new Map(Object.values(project.glyphs).map((glyph) => [glyph.character, glyph.name]));
    const inSample = [...SAMPLE].flatMap((character) => byCharacter.get(character) ?? []);
    const drawn = Object.values(project.glyphs).filter(hasOutline).map(({ name }) => name);
    const names = (inSample.filter((name) => hasOutline(project.glyphs[name])).length >= 3 ? inSample.filter((name) => hasOutline(project.glyphs[name])) : drawn).slice(0, 12);
    let x = 0;
    const letters = names.flatMap((name) => {
      const layer = interpolateGlyph(project, name, at);
      if (!layer) return [];
      const letter = { x, path: contoursToSvgPath(layer.contours, project.metrics.ascender) };
      x += layer.advanceWidth;
      return [letter];
    });
    return { letters, width: Math.max(1, x) };
  }, [tab, project, at]);

  // The chosen style of the selected letter, over the letter on its artboard
  const { unitsPerEm, descender, ascender } = project.metrics;
  const glyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const isPreviewed = tab === "styles" && showsPreview && axes.length > 0 && Boolean(glyph && isDrawn(project, glyph));
  useEffect(() => {
    if (!isRunningInIllustrator() || !isPreviewed || !selectedGlyphName) return;
    const show = (glyphName: string, contours: FontProject["glyphs"][string]["contours"]) => previewVariableGlyphInIllustrator({ glyphName, unitsPerEm, descender, contours }).catch(() => {});
    const timer = window.setTimeout(() => void show(selectedGlyphName, interpolateGlyph(project, selectedGlyphName, at)?.contours ?? []), 90);
    return () => {
      window.clearTimeout(timer);
      void show("", []);
    };
  }, [isPreviewed, selectedGlyphName, project, at, unitsPerEm, descender]);

  const missingAxes = STANDARD_AXES.filter(({ tag }) => !axes.some((axis) => axis.tag === tag));

  const deleteAxis = async (axis: DesignAxis) => {
    const gone = masters.filter(({ location: own }) => (own[axis.tag] ?? axis.default) !== axis.default);
    const question = gone.length > 0 ? `The masters that it leads to are deleted with it: ${gone.map(({ name }) => name).join(", ")}.` : "No master is deleted.";
    if (!(await askUser(`Delete the Axis ${axis.name}?`, question))) return;
    // The artboards may have one of them
    if (gone.some(({ id }) => id === project.activeMasterId)) {
      void showAlert("Choose Another Master First", `${master.name} is on the artboards, and would be deleted with the axis.`, false);
      return;
    }
    commit(removeAxis(project, axis.tag), `Deleted ${axis.name}`);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-char-panel" style={{ flexShrink: 0, paddingBottom: 0 }}>
        <MenuSelect
          className="ai-menu-select--char"
          width="100%"
          value={isAdding ? "__add__" : master.id}
          options={masterOptions}
          onChange={(id) => {
            setAdding(id === "__add__");
            if (id !== "__add__" && id !== project.activeMasterId) onMaster("show", id);
          }}
        />
        {!isAdding && (
          <div className="ai-subtabs" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={`ai-subtab ${tab === id ? "is-active" : ""}`} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {isAdding ? (
        <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
          <MenuSelect
            className="ai-menu-select--char"
            width="100%"
            value={preset}
            options={presetOptions}
            onChange={(value) => {
              const own = presetPlace(value);
              if (own) setWanted(own);
            }}
          />
          <div className="ai-char-grid">
            <PlaceFields place={wanted} onChange={(tag, value) => setWanted((own) => ({ ...own, [tag]: value }))} />
          </div>
          <MenuSelect className="ai-menu-select--char" width="100%" value={sourceOptions.some(({ value }) => value === source) ? source : `draft:${defaultId}`} options={sourceOptions} onChange={setSource} />
          <div className="ai-master-buttons">
            <button type="button" className="ai-dialog-button" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button type="button" className="ai-dialog-button is-default" onClick={createMaster}>
              Add {styleNameAt(wanted)}
            </button>
          </div>
        </div>
      ) : tab === "master" ? (
        <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
          <NameInput title="Name of the Master" value={master.name} onCommit={(name) => commit(renameMaster(project, master.id, name), name)} />
          <div className="ai-char-grid">
            <PlaceFields place={place} onChange={movePlace} />
            {stem !== null && (
              <StepperField
                icon={<FieldIcon name="stemsVertical" width={21} height={19} />}
                title="Stem Thickness of All Letters"
                value={stem}
                min={4}
                max={600}
                step={2}
                onChange={(value) => commit(restyleMaster(project, master.id, { stem: value - stem }), `Stem: ${value}`, true)}
              />
            )}
          </div>
          <div className="ai-char-divider" />
          <div className="ai-char-grid">
            {METRIC_FIELDS.map(([field, icon, title, min, max, step, presets]) => (
              <StepperField
                key={field}
                icon={<FieldIcon name={icon} width={21} height={19} />}
                title={title}
                value={master.metrics[field]}
                min={min}
                max={max}
                step={step}
                presets={presets.map((value) => ({ label: String(value), value }))}
                onChange={(value) => changeMetrics({ [field]: value })}
              />
            ))}
            <StepperField icon={<FieldIcon name="em" width={21} height={19} />} title="Units per Em, of All Masters" value={unitsPerEm} min={256} max={4096} step={100} presets={[1000, 1024, 2048].map((value) => ({ label: String(value), value }))} onChange={changeEm} />
          </div>
          {others.length > 0 && (
            <MenuSelect
              className="ai-menu-select--char"
              width="100%"
              direction="up"
              value={behindOptions.some(({ value }) => value === behind) ? behind : ""}
              options={behindOptions}
              onChange={showBehind}
            />
          )}
          {undrawn.length > 0 && (
            <button type="button" className="ai-dialog-button ai-master-wide" title={undrawn.slice(0, 40).join(" ")} onClick={() => commit(draftGlyphs(project, master.id, undrawn), `Drafted ${undrawn.length} letters`, true)}>
              Draft {undrawn.length} Missing {undrawn.length === 1 ? "Letter" : "Letters"}
            </button>
          )}
          {misfits.length > 0 && (
            <p className="ai-master-note" title={misfits.join(" ")}>
              {misfits.length} {misfits.length === 1 ? "letter has" : "letters have"} other points than {masters.find(({ id }) => id === defaultId)?.name}: {misfits.slice(0, 8).map((name) => project.glyphs[name].character ?? name).join(" ")}
            </p>
          )}
        </div>
      ) : tab === "hinting" ? (
        <HintingEditor project={project} master={master} onChange={commit} />
      ) : tab === "axes" ? (
        <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
          {axes.length > 0 && (
            <div className="ai-axis-row ai-axis-head">
              <span />
              <span>Min</span>
              <span>Default</span>
              <span>Max</span>
              <span />
            </div>
          )}
          {axes.map((axis) => (
            <div key={axis.tag} className="ai-axis-row">
              <span className="ai-axis-name" title={`${axis.name} (${axis.tag})`}>{axis.name}</span>
              {(["min", "default", "max"] as const).map((end) => (
                <NumberInput key={end} title={`${axis.name}: ${end}`} value={axis[end]} onCommit={(value) => commit(setAxis(project, axis.tag, { [end]: value }), `${axis.name}: ${value}`)} />
              ))}
              <button type="button" className="ai-flat-icon-btn" title={`Delete ${axis.name}`} aria-label={`Delete ${axis.name}`} onClick={() => void deleteAxis(axis)}>
                <Icon name="trash" />
              </button>
            </div>
          ))}
          {missingAxes.length > 0 && (
            <MenuSelect
              className="ai-menu-select--char"
              width="100%"
              value=""
              options={[{ value: "", label: "Add Axis" }, ...missingAxes.map(({ tag, name }, i) => ({ value: tag, label: name, dividerBefore: i === 0 }))]}
              onChange={(tag) => tag && commit(addAxis(project, tag), tag)}
            />
          )}
        </div>
      ) : (
        <>
          <div className="ai-char-panel" style={{ flexShrink: 0 }}>
            {sample && sample.letters.length > 0 && (
              <svg className="ai-style-sample" viewBox={`0 0 ${sample.width} ${ascender - descender}`} preserveAspectRatio="xMidYMid meet" aria-label={chosen?.name ?? styleNameAt(at)}>
                {sample.letters.map((letter, i) => (
                  <path key={i} d={letter.path} transform={`translate(${letter.x} 0)`} />
                ))}
              </svg>
            )}
            {axes.length > 0 && (
              <div className="ai-char-grid">
                <PlaceFields only={new Set(axes.map(({ tag }) => tag))} place={{ wght: at.wght ?? 400, wdth: at.wdth ?? 100, slnt: at.slnt ?? 0 }} onChange={(tag, value) => setLocation({ ...at, [tag]: value })} />
              </div>
            )}
          </div>
          <div style={{ flex: 1, minHeight: 0, display: "flex", borderTop: "1px solid var(--ai-border)" }}>
            <div className="ai-term-box ai-mono">
              {styles.length === 0 && <div className="ai-empty-note" style={{ fontFamily: "inherit", paddingLeft: 28 }}>{axes.length === 0 ? "Add a master first, such as Bold." : "No styles yet."}</div>}
              {styles.map((style, i) => (
                <div
                  key={`${style.name}|${JSON.stringify(style.location)}`}
                  className={`ai-term-row ${style === chosen ? "is-selected" : ""}`}
                  style={{ gridTemplateColumns: "25px minmax(0, 1fr) auto" }}
                  title={`${style.name} — double-click to rename`}
                  onClick={() => setLocation(style.location)}
                  onDoubleClick={() => setRenamed(style)}
                >
                  <span className="ai-term-ln">{i + 1}</span>
                  {renamed === style ? (
                    <NameInput autoFocus title="Name of the Style" value={style.name} onLeave={() => setRenamed(null)} onCommit={(name) => setStyles(styles.map((own) => (own === style ? { ...own, name, postscriptName: undefined as never } : own)).map(({ postscriptName, ...own }) => (postscriptName ? { ...own, postscriptName } : own)), name)} />
                  ) : (
                    <span className="ai-term-label">{style.name}</span>
                  )}
                  <span className="ai-term-result">{shortPlace(style.location, axes)}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {!isAdding && (
        <ToolbarFooter>
          {tab === "styles" ? (
            <>
              <button type="button" className={`ai-flat-icon-btn ${showsPreview ? "is-active" : ""}`} title="Preview the Style on the Artboard" aria-label="Preview Style" onClick={() => setShowsPreview((v) => !v)}>
                <Icon name="eye" />
              </button>
              <button type="button" className="ai-flat-icon-btn" title="Add All Usual Styles" aria-label="Add All Styles" disabled={absentStyles.length === 0} onClick={() => setStyles([...styles, ...absentStyles], `Added ${absentStyles.length} styles`)}>
                <Icon name="checkAll" />
              </button>
              <button type="button" className="ai-flat-icon-btn" title="Add This Style" aria-label="Add Style" disabled={axes.length === 0 || chosen !== undefined} onClick={() => setStyles([...styles, { name: styleNameAt(at), location: at }], styleNameAt(at))}>
                <Icon name="plus" />
              </button>
              <button type="button" className="ai-flat-icon-btn" title="Delete Style" aria-label="Delete Style" disabled={!chosen} onClick={() => setStyles(styles.filter((style) => style !== chosen), `Deleted ${chosen?.name}`)}>
                <Icon name="trash" />
              </button>
            </>
          ) : tab === "hinting" ? (
            <>
              <button type="button" className="ai-flat-icon-btn" title="Measure Zones and Stems Again" aria-label="Measure Hinting" disabled={!master.hinting} onClick={() => commit(setHinting(project, master.id, undefined), "Measured")}>
                <Icon name="reset" />
              </button>
              <button
                type="button"
                className="ai-flat-icon-btn"
                title="Add Alignment Zone"
                aria-label="Add Zone"
                onClick={() => commit(setHinting(project, master.id, { ...master.hinting, zones: [...hintingOf(project, master.id).zones, { position: master.metrics.ascender, overshoot: Math.round(unitsPerEm * 0.012) }] }), "Added a zone")}
              >
                <Icon name="plus" />
              </button>
            </>
          ) : (
            <>
              <button type="button" className={`ai-flat-icon-btn ${slantsLetters ? "is-active" : ""}`} title="Slant the Letters with the Italic Angle" aria-label="Slant Letters" onClick={() => setSlantsLetters((v) => !v)}>
                <Icon name="slantLetters" />
              </button>
              <button type="button" className="ai-flat-icon-btn" title="Space All Letters of the Master by Their Shapes" aria-label="Auto-Space Master" onClick={() => commit(autoSpaceProject(project, { masterId: master.id }).project, "Spaced", true)}>
                <Icon name="autoSpace" />
              </button>
              <button type="button" className="ai-flat-icon-btn" title="Kern All Letters of the Master by Their Shapes" aria-label="Auto-Kern Master" onClick={() => commit(autoKernProject(project, { masterId: master.id }).project, "Kerned")}>
                <Icon name="autoKern" />
              </button>
              <button type="button" className="ai-flat-icon-btn" title="New Master" aria-label="New Master" onClick={() => setAdding(true)}>
                <Icon name="plus" />
              </button>
              <button type="button" className="ai-flat-icon-btn" title="Delete Master" aria-label="Delete Master" disabled={isDefault} onClick={() => void deleteMaster()}>
                <Icon name="trash" />
              </button>
            </>
          )}
        </ToolbarFooter>
      )}
    </div>
  );
}
