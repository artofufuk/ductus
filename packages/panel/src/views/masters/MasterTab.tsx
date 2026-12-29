import { autoKernProject, autoSpaceProject, checkCompatibility, defaultMasterId, draftGlyphs, masterPlace, masterStem, renameMaster, restyleMaster, setMaster, setMasterPlace, setUnitsPerEm, sortedStyles, undrawnGlyphs } from "@ductus/font-engine";
import type { FontMaster, FontProject, FontVerticalMetrics } from "@ductus/shared";
import { useMemo } from "react";
import { FieldIcon, Icon } from "../../components/Icons";
import { MenuSelect, type MenuOption } from "../../components/MenuSelect";
import { StepperField } from "../../components/StepperField";
import { reasonOf, showAlert } from "../../lib/alert";
import { ALL_MASTERS, showBehind, useBehind } from "../../lib/behind";
import { isRunningInIllustrator } from "../../lib/cep";
import { syncGuidesInIllustrator } from "../../lib/illustrator";
import { NameInput } from "./NameInput";
import { PlaceFields } from "./PlaceFields";
import { METRIC_FIELDS, type Place } from "./places";

/** `isDrawnAnew`: letters changed, and the artboards have to show it. */
export type Commit = (next: FontProject, message: string, isDrawnAnew?: boolean) => void;

const EM_PRESETS = [1000, 1024, 2048];
const presetsOf = (values: readonly number[]) => values.map((value) => ({ label: String(value), value }));
const MOST_NAMED = { letters: 40, misfits: 8 };

interface MasterTabProps {
  project: FontProject;
  master: FontMaster;
  /** Another italic angle slants the letters, too. */
  slantsLetters: boolean;
  commit: Commit;
}

/** The place, the heights and the letters of one master. */
export function MasterTab({ project, master, slantsLetters, commit }: MasterTabProps) {
  const place = useMemo(() => masterPlace(project, master.id), [project, master.id]);
  const stem = useMemo(() => masterStem(project, master.id), [project, master.id]);
  const { unitsPerEm } = project.metrics;

  const movePlace = (tag: keyof Place, value: number) => {
    try {
      const moved = setMasterPlace(project, master.id, tag, value);
      const slants = tag === "slnt" && slantsLetters;
      const next = slants ? restyleMaster(moved, master.id, { slant: place.slnt - value }) : moved;
      commit(next, `${master.name}: ${tag === "slnt" ? `${-value}°` : value}`, slants);
      if (tag === "slnt" && !slants && isRunningInIllustrator()) syncGuidesInIllustrator(master.metrics).catch(() => {});
    } catch (error) {
      void showAlert("The Master Cannot Be There", reasonOf(error));
    }
  };
  const changeMetrics = (metrics: Partial<Omit<FontVerticalMetrics, "unitsPerEm">>) => {
    // Editing the vertical line heights drops preserved table lines so the new values apply everywhere.
    const next = "ascender" in metrics || "descender" in metrics || "lineGap" in metrics ? { ...metrics, lines: undefined } : metrics;
    commit(setMaster(project, master.id, { metrics: next }), Object.values(metrics).join());
    if (isRunningInIllustrator()) syncGuidesInIllustrator({ ...master.metrics, ...next }).catch(() => {});
  };

  return (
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
            presets={presetsOf(presets)}
            onChange={(value) => changeMetrics({ [field]: value })}
          />
        ))}
        <StepperField
          icon={<FieldIcon name="em" width={21} height={19} />}
          title="Units per Em, of All Masters"
          value={unitsPerEm}
          min={256}
          max={4096}
          step={100}
          presets={presetsOf(EM_PRESETS)}
          // On the artboards nothing moves: letters and guides have other numbers, and the same size
          onChange={(value) => commit(setUnitsPerEm(project, value), String(value))}
        />
      </div>
      <BehindMenu masters={sortedStyles(project.masters).filter(({ id }) => id !== master.id)} />
      <LettersToDraw project={project} master={master} commit={commit} />
    </div>
  );
}

/** Which other masters show behind the letters on the artboards. */
function BehindMenu({ masters }: { masters: readonly FontMaster[] }) {
  const behind = useBehind();
  if (masters.length === 0) return null;
  const options: MenuOption[] = [
    { value: "", label: "Nothing Behind" },
    ...masters.map(({ name }, i) => ({ value: name, label: `${name} Behind`, dividerBefore: i === 0 })),
    ...(masters.length > 1 ? [{ value: ALL_MASTERS, label: "All Masters Behind", dividerBefore: true }] : [])
  ];
  return <MenuSelect className="ai-menu-select--char" width="100%" direction="up" value={options.some(({ value }) => value === behind) ? behind : ""} options={options} onChange={showBehind} />;
}

/** Letters that the master does not have yet, and those that do not fit to the ones of the default master. */
function LettersToDraw({ project, master, commit }: { project: FontProject; master: FontMaster; commit: Commit }) {
  const defaultId = defaultMasterId(project);
  const undrawn = useMemo(() => undrawnGlyphs(project, master.id), [project, master.id]);
  const misfits = useMemo(() => {
    if (master.id === defaultId) return [];
    return Object.keys(project.glyphs).filter((name) => checkCompatibility(project, name).some(({ severity, message }) => severity === "error" && message.includes(`'${master.id}'`)));
  }, [project, master.id, defaultId]);
  return (
    <>
      {undrawn.length > 0 && (
        <button type="button" className="ai-dialog-button ai-master-wide" title={undrawn.slice(0, MOST_NAMED.letters).join(" ")} onClick={() => commit(draftGlyphs(project, master.id, undrawn), `Drafted ${undrawn.length} letters`, true)}>
          Draft {undrawn.length} Missing {undrawn.length === 1 ? "Letter" : "Letters"}
        </button>
      )}
      {misfits.length > 0 && (
        <p className="ai-master-note" title={misfits.join(" ")}>
          {misfits.length} {misfits.length === 1 ? "letter has" : "letters have"} other points than {project.masters.find(({ id }) => id === defaultId)?.name}:{" "}
          {misfits
            .slice(0, MOST_NAMED.misfits)
            .map((name) => project.glyphs[name].character ?? name)
            .join(" ")}
        </p>
      )}
    </>
  );
}

interface MasterToolsProps extends MasterTabProps {
  onToggleSlanting: () => void;
  onAdd: () => void;
  onDelete: () => void;
}

/** The buttons below the tabs of the master and of the axes. */
export function MasterTools({ project, master, slantsLetters, commit, onToggleSlanting, onAdd, onDelete }: MasterToolsProps) {
  return (
    <>
      <button type="button" className={`ai-flat-icon-btn ${slantsLetters ? "is-active" : ""}`} title="Slant the Letters with the Italic Angle" aria-label="Slant Letters" onClick={onToggleSlanting}>
        <Icon name="slantLetters" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Space All Letters of the Master by Their Shapes"
        aria-label="Auto-Space Master"
        onClick={() => {
          const { project: next, spaced, keptMarks, keptTabular } = autoSpaceProject(project, { masterId: master.id });
          const kept = [keptMarks > 0 ? `${keptMarks} marks` : "", keptTabular ? "the width of the figures" : ""].filter(Boolean);
          commit(next, `Spaced ${spaced.length} letters${kept.length > 0 ? `, kept ${kept.join(" and ")}` : ""}`, true);
        }}
      >
        <Icon name="autoSpace" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Kern All Letters of the Master by Their Shapes" aria-label="Auto-Kern Master" onClick={() => commit(autoKernProject(project, { masterId: master.id }).project, "Kerned")}>
        <Icon name="autoKern" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="New Master" aria-label="New Master" onClick={onAdd}>
        <Icon name="plus" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Delete Master" aria-label="Delete Master" disabled={master.id === defaultMasterId(project)} onClick={onDelete}>
        <Icon name="trash" />
      </button>
    </>
  );
}
