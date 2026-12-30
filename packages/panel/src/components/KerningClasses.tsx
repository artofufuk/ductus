import { autoKerningClasses, glyphNameForChar, removeKerningClass, setGlyphClass } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { useState } from "react";
import { useStudio } from "../state/project-store";
import { Icon } from "./Icons";
import { TextInput } from "./NumberInput";
import { ToolbarFooter } from "./ToolbarFooter";

type Side = "left" | "right";
const PREFIX: Record<Side, string> = { left: "@MMK_L_", right: "@MMK_R_" };
const shortName = (name: string) => `@${name.replace(/^@MMK_[LR]_|^public\.kern[12]\./, "")}`;

/** Letters that are kerned alike: those that stand first in a pair by their right side, those that follow by their left. */
export function KerningClasses({ masterId }: { masterId: string }) {
  const { state: { project }, dispatch } = useStudio();
  const onChange = (next: FontProject, message: string) => dispatch({ type: "COMMIT_PROJECT", project: next, message });
  const [side, setSide] = useState<Side>("left");
  const [chosen, setChosen] = useState("");
  const [isAdding, setAdding] = useState(false);
  const classes = Object.entries(project.kerningClasses[side]).sort(([a], [b]) => a.localeCompare(b));
  const hasGlyph = (name: string) => Object.prototype.hasOwnProperty.call(project.glyphs, name);
  const letterOf = (name: string) => {
    const character = project.glyphs[name]?.character;
    if (!character || /[,\s]/.test(character) || hasGlyph(character)) return name;
    return glyphNameForChar(project, character) === name ? character : name;
  };
  /** Exact names take precedence, even if another glyph encodes the same letter. A class may have names from `before` that the font has lost. */
  const glyphsIn = (text: string, before: readonly string[] = []) => {
    const members = new Set<string>();
    for (const word of text.split(/\s+/)) {
      if (hasGlyph(word) || before.includes(word)) {
        members.add(word);
        continue;
      }
      for (const character of word) {
        const name = glyphNameForChar(project, character) ?? character;
        if (!hasGlyph(name)) {
          dispatch({ type: "SET_STATUS", message: `The font has no ${character}` });
          return null;
        }
        members.add(name);
      }
    }
    if (members.size === 0) {
      dispatch({ type: "SET_STATUS", message: "Enter at least one letter" });
      return null;
    }
    return [...members];
  };

  const setMembers = (name: string, text: string) => {
    const before = project.kerningClasses[side][name];
    const members = glyphsIn(text, before);
    if (!members || (members.length === before.length && members.every((member, i) => member === before[i]))) return;
    onChange(setGlyphClass(project, side, name, members), shortName(name));
  };
  const add = (text: string) => {
    const members = glyphsIn(text);
    if (!members) return;
    setAdding(false);
    let name = `${PREFIX[side]}${members[0]}`;
    for (let n = 2; project.kerningClasses[side][name]; n++) name = `${PREFIX[side]}${members[0]}_${n}`;
    setChosen(name);
    onChange(setGlyphClass(project, side, name, members), shortName(name));
  };
  const makeAll = () => {
    const { project: next, classes: made } = autoKerningClasses(project, masterId);
    onChange(next, made > 0 ? `Made ${made} classes` : "No letters look alike enough");
  };

  return (
    <>
      <div className="ai-class-sides" role="radiogroup" aria-label="Side">
        {(["left", "right"] as const).map((own) => (
          <button key={own} type="button" role="radio" aria-checked={side === own} className={`ai-class-side ${side === own ? "is-active" : ""}`} onClick={() => setSide(own)}>
            {own === "left" ? "First Letter" : "Second Letter"}
          </button>
        ))}
      </div>
      {isAdding && (
        <div className="ai-class-edit">
          <TextInput title="Letters of the New Class" value="" onCommit={add} autoFocus />
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div className="ai-term-box ai-mono">
          {classes.length === 0 && !isAdding && <div className="ai-empty-note" style={{ fontFamily: "inherit", paddingLeft: 28 }}>No classes yet. Letters that look alike can be found.</div>}
          {classes.map(([name, members], i) => (
            <div key={name} className={`ai-term-row ${chosen === name ? "is-selected" : ""}`} style={{ gridTemplateColumns: "25px 46px minmax(0, 1fr)" }} onClick={() => setChosen(name)} title={`${name}: ${members.join(" ")}`}>
              <span className="ai-term-ln">{i + 1}</span>
              <span className="ai-term-label" style={{ color: "var(--ink-a8)" }}>{shortName(name)}</span>
              {chosen === name ? (
                <TextInput title={`Letters of ${shortName(name)}`} value={members.map(letterOf).join(" ")} onCommit={(text) => setMembers(name, text)} />
              ) : (
                <span className="ai-term-label">{members.map(letterOf).join(" ")}</span>
              )}
            </div>
          ))}
        </div>
      </div>
      <ToolbarFooter>
        <button type="button" className="ai-flat-icon-btn" title="Make Classes of Letters That Look Alike" aria-label="Make Classes" onClick={makeAll}>
          <Icon name="checkAll" />
        </button>
        <button type="button" className={`ai-flat-icon-btn ${isAdding ? "is-active" : ""}`} title="New Class" aria-label="New Class" onClick={() => setAdding((adding) => !adding)}>
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Delete Class, with Its Kerning"
          aria-label="Delete Class"
          disabled={!project.kerningClasses[side][chosen]}
          onClick={() => {
            onChange(removeKerningClass(project, side, chosen), `Deleted ${shortName(chosen)}`);
            setChosen("");
          }}
        >
          <Icon name="trash" />
        </button>
      </ToolbarFooter>
    </>
  );
}
