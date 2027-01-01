import { autoKernProject, autoSpaceProject, checkCompatibility, defaultMasterId, draftGlyphs, masterLayer, masterPlace, masterStem, renameMaster, restyleMaster, setMaster, setMasterPlace, setUnitsPerEm, sortedStyles, styleNameAt, undrawnGlyphs } from "@ductus/font-engine";
import type { FontMaster, FontProject, FontVerticalMetrics } from "@ductus/shared";
import { useEffect, useMemo, useState } from "react";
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
import { SlantChoice } from "./SlantChoice";

/** `isDrawnAnew`: letters changed, and the artboards have to show it. */
export type Commit = (next: FontProject, message: string, isDrawnAnew?: boolean) => void;

const EM_PRESETS = [1000, 1024, 2048];
const presetsOf = (values: readonly number[]) => values.map((value) => ({ label: String(value), value }));
const MOST_NAMED = { letters: 40, misfits: 8 };

interface MasterTabProps {
  project: FontProject;
  master: FontMaster;
  commit: Commit;
}

/** What the name of a master says, and where it comes from. */
function nameNote(name: string, place: Place): string {
  const usual = styleNameAt(place);
  const shape = [`weight ${place.wght}`, ...(place.wdth !== 100 ? [`width ${place.wdth}%`] : []), ...(place.slnt !== 0 ? [`angle ${-place.slnt}°`] : [])].join(", ");
  return name === usual ? `Named after ${shape}. Another place gives another name.` : `The name was typed or came with the font. By ${shape} it would be ${usual}.`;
}

/** The name of a master, its place among the others and the letters that it lacks. */
export function MasterFields({ project, master, commit, onAddSlanted }: MasterTabProps & { /** Adds a master like this one at another angle. */ onAddSlanted: (place: Place) => void }) {
  const place = useMemo(() => masterPlace(project, master.id), [project, master.id]);
  const stem = useMemo(() => masterStem(project, master.id), [project, master.id]);
  /** An angle that somebody has typed, until it is clear what it means. */
  const [angle, setAngle] = useState<number | null>(null);
  useEffect(() => setAngle(null), [master.id, place.slnt]);
  const hasLetters = useMemo(() => Object.keys(project.glyphs).some((name) => (masterLayer(project, name, master.id)?.contours.length ?? 0) > 0), [project, master.id]);

  const movePlace = (tag: keyof Place, value: number, slants = false) => {
    try {
      const moved = setMasterPlace(project, master.id, tag, value);
      const next = slants ? restyleMaster(moved, master.id, { slant: place.slnt - value }) : moved;
      commit(next, `${master.name}: ${tag === "slnt" ? `${value === 0 ? 0 : -value}°` : value}`, slants);
      if (tag === "slnt" && !slants && isRunningInIllustrator()) syncGuidesInIllustrator({ ...master.metrics, ...(next.masters.find(({ id }) => id === master.id)?.metrics ?? {}) }).catch(() => {});
    } catch (error) {
      void showAlert("The Master Cannot Be There", reasonOf(error));
    }
  };
  const chooseAngle = (value: number) => (hasLetters && value !== place.slnt ? setAngle(value) : movePlace("slnt", value));

  return (
    <>
      <NameInput title="Name of the Master" value={master.name} onCommit={(name) => commit(renameMaster(project, master.id, name), name)} />
      <p className="ai-master-note">{nameNote(master.name, place)}</p>
      <div className="ai-char-grid">
        <PlaceFields place={angle === null ? place : { ...place, slnt: angle }} onChange={(tag, value) => (tag === "slnt" ? chooseAngle(value) : movePlace(tag, value))} />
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
      {angle !== null && (
        <SlantChoice
          masterName={master.name}
          from={place.slnt === 0 ? 0 : -place.slnt}
          to={angle === 0 ? 0 : -angle}
          canAdd={angle !== 0}
          onCancel={() => setAngle(null)}
          onChoose={(way) => {
            setAngle(null);
            if (way === "master") onAddSlanted({ ...place, slnt: angle });
            else movePlace("slnt", angle, way === "slant");
          }}
        />
      )}
      <BehindMenu masters={sortedStyles(project.masters).filter(({ id }) => id !== master.id)} />
      <LettersToDraw project={project} master={master} commit={commit} />
    </>
  );
}

/** The heights of the letters of a master, and the em that all of them share. */
export function HeightFields({ project, master, commit }: MasterTabProps) {
  const { unitsPerEm } = project.metrics;
  const changeMetrics = (metrics: Partial<Omit<FontVerticalMetrics, "unitsPerEm">>) => {
    commit(setMaster(project, master.id, { metrics }), Object.values(metrics).join());
    if (isRunningInIllustrator()) syncGuidesInIllustrator({ ...master.metrics, ...metrics }).catch(() => {});
  };
  return (
    <div className="ai-char-grid">
      {METRIC_FIELDS.map(([field, icon, title, min, max, step, presets]) => (
        <StepperField
          key={field}
          icon={<FieldIcon name={icon} width={21} height={19} />}
          title={title}
          value={master.metrics[field] ?? 0}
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
  onAdd: () => void;
  onDelete: () => void;
}

/** The buttons below the masters. */
export function MasterTools({ project, master, commit, onAdd, onDelete }: MasterToolsProps) {
  return (
    <>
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
