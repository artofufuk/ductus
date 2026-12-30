import { hintPreview, type HintedLetter } from "@ductus/compiler";
import { hintingOf, masterProject } from "@ductus/font-engine";
import type { FontMaster, FontProject } from "@ductus/shared";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icons";
import { NumberInput, TextInput } from "./NumberInput";

const SAMPLE = "Hamburgefonstiv";

function trace(context: CanvasRenderingContext2D, rings: HintedLetter["hinted"], x: number, baseline: number, scale = 1): void {
  context.beginPath();
  for (const ring of rings) {
    const n = ring.length;
    const at = (i: number) => ring[((i % n) + n) % n];
    const middle = (i: number) => ({ x: (at(i).x + at(i + 1).x) / 2, y: (at(i).y + at(i + 1).y) / 2 });
    const place = (point: { x: number; y: number }) => [x + point.x * scale, baseline - point.y * scale] as const;
    const first = ring.findIndex(({ onCurve }) => onCurve);
    context.moveTo(...place(first >= 0 ? at(first) : middle(-1)));
    const from = first >= 0 ? first + 1 : 0;
    for (let i = from; i < from + n; i++) {
      if (at(i).onCurve) context.lineTo(...place(at(i)));
      else context.quadraticCurveTo(...place(at(i)), ...place(at(i + 1).onCurve ? at(i + 1) : middle(i)));
    }
    context.closePath();
  }
}

interface HintPreviewProps {
  project: FontProject;
  master: FontMaster;
  /** The letters to show until somebody types others. */
  sample: readonly string[];
  /** The one of them to show large, until somebody clicks another. */
  glyphName: string;
  /** How high the letter in large is, in pixels, at least. */
  height: number;
  onChange: (project: FontProject, message: string) => void;
}

/**
 * Letters as the TrueType font has them at a size: the panel runs the same
 * instructions as the screen of a reader. A height of the letter in large can
 * be moved by a pixel at this size alone.
 */
export function HintPreview({ project, master, sample, glyphName, height, onChange }: HintPreviewProps) {
  const [size, setSize] = useState(16);
  const [text, setText] = useState("");
  const [isHinted, setHinted] = useState(true);
  const [chosen, setChosen] = useState("");
  useEffect(() => setChosen(""), [glyphName]);
  const word = useRef<HTMLCanvasElement | null>(null);
  const large = useRef<HTMLCanvasElement | null>(null);

  const byCharacter = useMemo(() => new Map(Object.values(project.glyphs).flatMap(({ character, name }) => (character ? [[character, name] as const] : []))), [project.glyphs]);
  const isDrawn = (name: string | undefined): name is string => name !== undefined && project.glyphs[name] !== undefined && (project.glyphs[name].contours.length > 0 || project.glyphs[name].components.length > 0);
  const typed = text ? [...text].map((character) => byCharacter.get(character)) : sample.length > 2 ? sample : [...sample, ...[...SAMPLE].map((character) => byCharacter.get(character))];
  const drawn = typed.filter(isDrawn);
  // A new font has few letters, and not those of the sample
  const names = drawn.length > 0 ? drawn : Object.keys(project.glyphs).filter(isDrawn).slice(0, 12);
  const name = names.includes(chosen) ? chosen : names.includes(glyphName) ? glyphName : names[0];

  const letters = useMemo(() => {
    const own = masterProject(project, master.id);
    const read = hintPreview(own, hintingOf(project, master.id), size);
    return (glyphName: string) => {
      try {
        return read(glyphName);
      } catch {
        return null;
      }
    };
  }, [project, master.id, size]);
  const shown = useMemo(() => names.map((own) => letters(own)), [letters, names.join(" ")]);
  const letter = name ? letters(name) : null;
  const { unitsPerEm, ascender, descender } = master.metrics;
  const above = Math.ceil((ascender * size) / unitsPerEm) + 2;
  const below = Math.ceil((-descender * size) / unitsPerEm) + 2;
  const cell = Math.max(2, Math.floor(height / (above + below)));

  useEffect(() => {
    const canvas = word.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    canvas.width = Math.max(1, shown.reduce((sum, own) => sum + (own?.advance ?? 0), 4));
    canvas.height = above + below;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#000000";
    let x = 2;
    for (const own of shown) {
      if (!own) continue;
      trace(context, isHinted ? own.hinted : own.plain, x, above);
      context.fill();
      x += own.advance;
    }
  }, [shown, isHinted, above, below]);

  useEffect(() => {
    const canvas = large.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !letter) return;
    const rings = isHinted ? letter.hinted : letter.plain;
    const [columns, rows] = [letter.advance + 4, above + below];
    // The pixels first, one for one, and then each as a square
    const pixels = document.createElement("canvas");
    [pixels.width, pixels.height] = [columns, rows];
    const small = pixels.getContext("2d")!;
    trace(small, rings, 2, above);
    small.fill();
    const ratio = window.devicePixelRatio || 1;
    [canvas.width, canvas.height] = [columns * cell * ratio, rows * cell * ratio];
    context.scale(ratio, ratio);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, columns * cell, rows * cell);
    context.imageSmoothingEnabled = false;
    context.globalAlpha = 0.5;
    context.drawImage(pixels, 0, 0, columns * cell, rows * cell);
    context.globalAlpha = 1;
    context.strokeStyle = "rgba(0,0,0,0.12)";
    context.lineWidth = 1;
    context.beginPath();
    for (let x = 0; x <= columns; x++) context.rect(x * cell + 0.5, 0, 0, rows * cell);
    for (let y = 0; y <= rows; y++) context.rect(0, y * cell + 0.5, columns * cell, 0);
    context.stroke();
    context.strokeStyle = "#1a1a1a";
    trace(context, rings, 2 * cell, above * cell, cell);
    context.stroke();
  }, [letter, isHinted, cell, above, below]);

  const nudge = (at: number, by: number) => {
    const glyph = project.glyphs[name];
    const others = (glyph.nudges ?? []).filter((own) => own.size !== size || Math.abs(own.at - at) > 3);
    const before = (glyph.nudges ?? []).find((own) => own.size === size && Math.abs(own.at - at) <= 3)?.by ?? 0;
    const nudges = before + by === 0 ? others : [...others, { size, at, by: before + by }];
    const { nudges: _old, ...plain } = glyph;
    onChange({ ...project, glyphs: { ...project.glyphs, [name]: nudges.length > 0 ? { ...plain, nudges } : plain } }, `${glyph.character ?? name} at ${size} px`);
  };

  if (!name) return null;
  const pick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    let x = ((event.clientX - box.left) / box.width) * event.currentTarget.width - 2;
    const i = shown.findIndex((own) => (x -= own?.advance ?? 0) < 0);
    if (i >= 0) setChosen(names[i]);
  };
  return (
    <>
      <div className="ai-hint-bar">
        <TextInput title="Letters to Look At" value={text} onCommit={setText} placeholder={SAMPLE} />
        <NumberInput title="Size in Pixels" value={size} onCommit={(value) => setSize(Math.max(6, Math.min(72, Math.round(value))))} />
        <span>px</span>
        <button type="button" className={`ai-flat-icon-btn ${isHinted ? "is-active" : ""}`} title={isHinted ? "Show without Hints" : "Show with Hints"} aria-label="Hints in the Preview" aria-pressed={isHinted} onClick={() => setHinted((own) => !own)}>
          <Icon name={isHinted ? "eye" : "eyeOff"} />
        </button>
      </div>
      <div className="ai-hint-word">
        <canvas ref={word} title="Click a letter to see it large" onClick={pick} />
      </div>
      <div className="ai-hint-large">
        <canvas ref={large} style={{ width: ((letter?.advance ?? 0) + 4) * cell, height: (above + below) * cell }} />
        {isHinted && letter && (
          <div className="ai-hint-lines" style={{ height: (above + below) * cell }}>
            {spread(letter.lines.map(({ at, y }) => ({ at, top: (above - y) * cell }))).map(({ at, top }) => (
              <span key={at} className="ai-hint-line" style={{ top: top - 8 }}>
                <button type="button" title={`Height ${at}: one pixel down at ${size} px`} aria-label={`Lower ${at}`} onClick={() => nudge(at, -1)}>−</button>
                <span>{at}</span>
                <button type="button" title={`Height ${at}: one pixel up at ${size} px`} aria-label={`Raise ${at}`} onClick={() => nudge(at, 1)}>+</button>
              </span>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** Labels that would lie on each other move apart; heights that are the same are one. */
function spread(lines: { at: number; top: number }[]): { at: number; top: number }[] {
  const kept: { at: number; top: number }[] = [];
  for (const line of [...lines].sort((a, b) => b.top - a.top)) {
    const last = kept[kept.length - 1];
    if (last && last.at === line.at) continue;
    kept.push({ at: line.at, top: last ? Math.min(line.top, last.top - 17) : line.top });
  }
  return kept;
}
