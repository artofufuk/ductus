import { autoKerningClasses, removeKerningClass, setGlyphClass } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import React, { useMemo, useState } from "react";
import { Icon } from "./Icons";
import { TextInput } from "./NumberInput";
import { ToolbarFooter } from "./ToolbarFooter";

type Side = "left" | "right";
const PREFIX: Record<Side, string> = { left: "@MMK_L_", right: "@MMK_R_" };
const shortName = (name: string) => `@${name.replace(/^@MMK_[LR]_|^public\.kern[12]\./, "")}`;

/** Letters that are kerned alike: those that stand first in a pair by their right side, those that follow by their left. */
export function KerningClasses({ project, masterId, onChange }: { project: FontProject; masterId: string; onChange: (project: FontProject, message: string) => void }) {
  const [side, setSide] = useState<Side>("left");
  const [chosen, setChosen] = useState("");
  const [isAdding, setAdding] = useState(false);
  const byCharacter = useMemo(() => new Map(Object.values(project.glyphs).flatMap(({ character, name }) => (character ? [[character, name] as const] : []))), [project.glyphs]);
  const classes = Object.entries(project.kerningClasses[side]).sort(([a], [b]) => a.localeCompare(b));
  const letterOf = (name: string) => project.glyphs[name]?.character ?? name;
  /** Letters may be typed as they are, with or without spaces; longer names count as glyph names. */
  const glyphsIn = (text: string) =>
    [...new Set(text.trim().split(/[\s,]+/).flatMap((word) => (project.glyphs[word] && word.length > 1 ? [word] : [...word].map((character) => byCharacter.get(character) ?? character))))].filter((name) => project.glyphs[name]);

  const setMembers = (name: string, text: string) => {
    const members = glyphsIn(text);
    onChange(members.length > 0 ? setGlyphClass(project, side, name, members) : removeKerningClass(project, side, name), shortName(name));
  };
  const add = (text: string) => {
    const members = glyphsIn(text);
    setAdding(false);
    if (members.length === 0) return;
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
