import { privateHints, type Hinting } from "@ductus/compiler";
import { hintingOf, setHinting } from "@ductus/font-engine";
import type { AlignmentZone, FontMaster, FontProject, MasterHinting } from "@ductus/shared";
import { useMemo } from "react";
import { HintPreview } from "./HintPreview";
import { Icon } from "./Icons";
import { NumberInput, TextInput } from "./NumberInput";

/** What a zone is at, by the metrics of the master. */
function zoneName({ position }: AlignmentZone, { metrics }: FontMaster): string {
  const near = metrics.unitsPerEm * 0.012;
  const names: readonly [string, number][] = [["Baseline", 0], ["x-Height", metrics.xHeight], ["Cap Height", metrics.capHeight], ["Ascender", metrics.ascender], ["Descender", metrics.descender]];
  return names.find(([, height]) => Math.abs(height - position) <= near)?.[0] ?? (position < 0 ? "Below" : "Other");
}

const listOf = (text: string) => text.split(/[\s,;]+/).map(Number).filter((value) => Number.isFinite(value) && value > 0).map(Math.round);

/** Numbers that few fonts need to change. The first two are for TrueType, the others for PostScript outlines. */
const TUNING: readonly { key: "largestSize" | "roundUpBelow" | "blueScale" | "blueShift" | "blueFuzz"; label: string; usual: (hinting: Hinting) => number; title: string }[] = [
  { key: "largestSize", label: "Hint Up To, px", usual: () => 200, title: "Larger letters have pixels enough (TrueType)" },
  { key: "roundUpBelow", label: "Taller x Below, px", usual: () => 15, title: "Below this size small letters are rounded up more often (TrueType)" },
  { key: "blueScale", label: "BlueScale", usual: (hinting) => privateHints(hinting).blueScale, title: "The size from which overshoots show (OpenType)" },
  { key: "blueShift", label: "BlueShift", usual: () => 7, title: "Overshoots smaller than this stay hidden longer (OpenType)" },
  { key: "blueFuzz", label: "BlueFuzz", usual: () => 0, title: "How far around a zone letters still belong to it (OpenType)" }
];

/** Alignment zones and stems of a master, measured until somebody changes them. */
export function HintingEditor({ project, master, onChange }: { project: FontProject; master: FontMaster; onChange: (project: FontProject, message: string) => void }) {
  const hinting = useMemo(() => hintingOf(project, master.id), [project, master.id]);
  const set = (own: MasterHinting, message: string) => onChange(setHinting(project, master.id, { ...master.hinting, ...own }), message);
  // From the top down, as the letters stand
  const zones = [...hinting.zones].sort((a, b) => b.position - a.position);
  const setZones = (next: AlignmentZone[], message: string) => set({ zones: next }, message);
  return (
    <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
      <HintPreview project={project} master={master} onChange={onChange} />
      {zones.length > 0 && <div className="ai-char-divider" />}
      {zones.length > 0 && (
        <div className="ai-axis-row ai-zone-row ai-axis-head">
          <span />
          <span>Height</span>
          <span>Overshoot</span>
          <span />
        </div>
      )}
      {zones.map((zone, i) => {
        const name = zoneName(zone, master);
        const replace = (change: Partial<AlignmentZone>) => setZones(zones.map((own, k) => (k === i ? { ...own, ...change } : own)), name);
        return (
          <div key={`${zone.position} ${i}`} className="ai-axis-row ai-zone-row">
            <span className="ai-axis-name">{name}</span>
            <NumberInput title={`${name}: height of flat letters`} value={zone.position} onCommit={(position) => replace({ position })} />
            <NumberInput title={`${name}: how far round letters go beyond`} value={zone.overshoot} onCommit={(overshoot) => replace({ overshoot })} />
            <button type="button" className="ai-flat-icon-btn" title={`Delete ${name}`} aria-label={`Delete Zone ${name}`} onClick={() => setZones(zones.filter((_, k) => k !== i), `Deleted ${name}`)}>
              <Icon name="trash" />
            </button>
          </div>
        );
      })}
      {zones.length > 0 && <div className="ai-char-divider" />}
      {(
        [
          ["horizontalStems", "Horizontal Stems"],
          ["verticalStems", "Vertical Stems"]
        ] as const
      ).map(([key, label]) => (
        <label key={key} className="ai-stem-row">
          <span>{label}</span>
          <TextInput title={`${label}, the usual one first`} value={hinting[key].join(", ")} onCommit={(text) => set({ [key]: listOf(text) }, label)} />
        </label>
      ))}
      <div className="ai-char-divider" />
      {TUNING.map(({ key, label, usual, title }) => (
        <label key={key} className="ai-stem-row" title={title}>
          <span>{label}</span>
          <NumberInput title={title} value={master.hinting?.[key] ?? usual(hinting)} onCommit={(value) => set({ [key]: Math.max(0, value) }, label)} />
        </label>
      ))}
    </div>
  );
}
