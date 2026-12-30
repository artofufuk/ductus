import { useState } from "react";

export type SlantWay = "slant" | "master" | "number";

interface SlantChoiceProps {
  masterName: string;
  /** Italic angles as they read in the panel, positive to the right. */
  from: number;
  to: number;
  /** Whether another master can be made of this one. */
  canAdd: boolean;
  onChoose: (way: SlantWay) => void;
  onCancel: () => void;
}

/** Another italic angle can mean three things, and only the person knows which. Nothing changes before that is said. */
export function SlantChoice({ masterName, from, to, canAdd, onChoose, onCancel }: SlantChoiceProps) {
  const by = to - from;
  const ways: { way: SlantWay; label: string; note: string }[] = [
    { way: "slant", label: `Slant the letters of ${masterName} by ${by}°`, note: `${from}° → ${to}°. The letters are changed, and only by the difference.` },
    ...(canAdd ? [{ way: "master" as const, label: `Keep ${masterName}, and add a slanted master`, note: "The new one begins with these letters, slanted." }] : []),
    { way: "number", label: "Set the angle only", note: "For letters that are drawn so already." }
  ];
  const [way, setWay] = useState<SlantWay>("slant");
  return (
    <div className="ai-choice" role="radiogroup" aria-label={`Italic Angle ${to}°`}>
      {ways.map((own) => (
        <button key={own.way} type="button" role="radio" aria-checked={way === own.way} aria-label={own.label} className={`ai-choice-row ${way === own.way ? "is-active" : ""}`} onClick={() => setWay(own.way)}>
          <span className="ai-choice-dot" aria-hidden="true" />
          <span>
            {own.label}
            <small>{own.note}</small>
          </span>
        </button>
      ))}
      {to !== 0 && <p>Slanted letters are an oblique. An italic has shapes of its own as well, such as a, e and f, and those are for you to draw.</p>}
      <div className="ai-contour-edit-buttons">
        <button type="button" className="ai-dialog-button" onClick={onCancel}>Cancel</button>
        <button type="button" className="ai-dialog-button is-default" onClick={() => onChoose(way)}>Apply</button>
      </div>
    </div>
  );
}
