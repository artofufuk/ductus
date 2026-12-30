import React, { useEffect, useMemo, useRef, useState } from "react";
import { FieldIcon, Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { compileTTF } from "@ductus/compiler";
import { generateFeatures, hasOutline, isColorFont, isLeftToGenerator } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";
import { drawnCharacters } from "@ductus/font-engine/languages";
import { reasonOf, showAlert } from "../lib/alert";
import { StepperField, type StepperPreset } from "../components/StepperField";

const PRESETS: { id: string; icon: React.ComponentProps<typeof Icon>["name"]; label: string; text: string }[] = [
  { id: "ham", icon: "proof", label: "Hamburgefonstiv", text: "Hamburgefonstiv\nAVO To Wa Ta Ya" },
  { id: "tr", icon: "languages", label: "Türkçe", text: "Pijamalı hasta yağız şoföre çabucak güvendi.\nÇĞİÖŞÜ çğıöşü" },
  { id: "num", icon: "figures", label: "Figures and Currency", text: "0123456789\n€$£₺ %&@# 2026" },
  { id: "sp", icon: "spacing", label: "Spacing (HHOHOO nnonoo)", text: "HHAHHOHH OOAOOHOO\nnnanonn ooaoonoo" },
  { id: "spn", icon: "metrics", label: "Spacing of Figures and Turkish Letters", text: "00100 00200 00300 00400 00500 00600 00700 00800 00900\nnçnğnınönşnün HÇHĞHİHÖHŞHÜH" },
  { id: "wf", icon: "waterfall", label: "Waterfall: All Sizes", text: "Hamburgefonstiv AVO" }
];

/** What shaping needs, and what no program lets people switch off. */
const ALWAYS_ON = new Set(["ccmp", "locl", "mark", "mkmk", "rlig", "rvrn", "init", "medi", "fina", "isol"]);
const ON_BY_DEFAULT = new Set(["kern", "liga", "clig", "calt", "curs"]);

const SIZE_PRESETS: StepperPreset[] = [
  { label: "18 pt", value: 18 },
  { label: "24 pt", value: 24 },
  { label: "36 pt", value: 36 },
  { label: "48 pt", value: 48 },
  { label: "64 pt", value: 64 }
];

const WATERFALL_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80, 96];

const TRACKING_PRESETS: StepperPreset[] = [
  { label: "-50", value: -50 },
  { label: "0", value: 0 },
  { label: "50", value: 50 },
  { label: "100", value: 100 }
];

/** Cuts a text where drawn letters and others meet. */
function splitRuns(text: string, drawn: ReadonlySet<string>): { run: string; isDrawn: boolean }[] {
  const runs: { run: string; isDrawn: boolean }[] = [];
  for (const character of text) {
    const isDrawn = drawn.has(character);
    const last = runs.at(-1);
    if (last && last.isDrawn === isDrawn) last.run += character;
    else runs.push({ run: character, isDrawn });
  }
  return runs;
}

export function ProofView() {
  const { state } = useStudio();
  const { project } = state;

  const [presetId, setPresetId] = useState("ham");
  const [text, setText] = useState(PRESETS[0].text);
  const [fontSize, setFontSize] = useState(34);
  const [tracking, setTracking] = useState(0);
  const [inverted, setInverted] = useState(false);
  const faceRef = useRef<FontFace | null>(null);
  const [fontFamilyCss, setFontFamilyCss] = useState<string>("sans-serif");

  const drawnCount = useMemo(
    () =>
      Object.values(project.glyphs).filter(
        (g) => g.name !== ".notdef" && g.name !== "space" && hasOutline(g)
      ).length,
    [project.glyphs]
  );

  // Compile live TTF into browser FontFace for instant WYSIWYG specimen rendering
  useEffect(() => {
    if (drawnCount === 0 || typeof FontFace === "undefined") return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      try {
        const { bytes } = compileTTF(project, {
          features: generateFeatures(project), includeColor: isColorFont(project),
          format: "ttf",
          quadraticTolerance: 1,
          includeKerning: true,
          includeMarks: true,
          includeCursive: isLeftToGenerator(project, "curs")
        });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const fam = `DuctusProof_${Date.now()}`;
        const face = new FontFace(fam, copy.buffer);
        face
          .load()
          .then((loaded) => {
            if (cancelled) return;
            if (faceRef.current) document.fonts.delete(faceRef.current);
            faceRef.current = loaded;
            document.fonts.add(loaded);
            setFontFamilyCss(`"${fam}", sans-serif`);
          })
          .catch(() => {});
      } catch {
        // Ignore transient compile issues while editing
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [drawnCount, project]);

  const handleWebTest = async () => {
    try {
      const { openWebTest } = await import("../lib/web-test");
      openWebTest(project);
    } catch (error) {
      await showAlert("The Web Test Could Not Be Opened", reasonOf(error));
    }
  };

  const isWaterfall = presetId === "wf";
  const [isVertical, setVertical] = useState(false);
  const runsDown = isVertical && project.verticalText === true && !isWaterfall;

  // Features that a person may switch; the others are always at work
  const tags = useMemo(() => [...new Set([...generateFeatures(project).matchAll(/^feature (\w{4}) /gm)].map(([, tag]) => tag))].filter((tag) => !ALWAYS_ON.has(tag)), [project]);
  const [switched, setSwitched] = useState<Record<string, boolean>>({});
  const isOn = (tag: string) => switched[tag] ?? ON_BY_DEFAULT.has(tag);
  const featureSettings = tags.map((tag) => `"${tag}" ${isOn(tag) ? 1 : 0}`).join(", ") || "normal";

  // The preview falls back to a system font for letters that are not drawn yet.
  // They are set in light grey, so that nobody takes them for the font's own.
  const shownCharacters = useMemo(() => {
    const characters = new Set<string>([" ", "\n"]);
    for (const code of drawnCharacters(project)) characters.add(String.fromCodePoint(code));
    return characters;
  }, [project]);
  const marked = (line: string) =>
    (Array.from(line).length > 0 ? splitRuns(line, shownCharacters) : []).map(({ run, isDrawn }, i) => (
      <span key={i} style={isDrawn ? undefined : { color: inverted ? "#5a5a5a" : "#c4c4c4" }}>
        {run}
      </span>
    ));

  const specimenStyle: React.CSSProperties = {
    fontFamily: fontFamilyCss,
    fontSize,
    letterSpacing: `${tracking / 1000}em`,
    fontFeatureSettings: featureSettings,
    lineHeight: 1.2,
    ...(runsDown && { writingMode: "vertical-rl" as const, textOrientation: "upright" as const, height: "100%" }),
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word"
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        {/* Size & Tracking Steppers */}
        <div className="ai-char-grid">
          <StepperField
            icon={
              <FieldIcon name="fontSize" width={18} height={16} />
            }
            title="Preview Size (pt)"
            value={fontSize}
            min={10}
            max={120}
            step={2}
            suffix=" pt"
            presets={SIZE_PRESETS}
            onChange={setFontSize}
          />
          <StepperField
            icon={
              <FieldIcon name="tracking" width={18} height={16} />
            }
            title="Tracking"
            value={tracking}
            min={-200}
            max={400}
            step={10}
            presets={TRACKING_PRESETS}
            onChange={setTracking}
          />
        </div>

        {tags.length > 0 && (
          <div className="ai-feature-row" role="group" aria-label="OpenType Features">
            {tags.map((tag) => {
              const icon = tag === "kern" ? "kerning" : tag === "dlig" ? "alternates" : null;
              const label = tag === "kern" ? "Kerning" : tag === "dlig" ? "Discretionary Ligatures" : tag;
              const active = isOn(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  className={`${icon ? "ai-flat-icon-btn" : "ai-feature-tag ai-mono"} ${active ? "is-active" : ""}`}
                  aria-label={label}
                  aria-pressed={active}
                  title={`${label} (${active ? "On" : "Off"})`}
                  onClick={() => setSwitched((own) => ({ ...own, [tag]: !isOn(tag) }))}
                >
                  {icon ? <Icon name={icon} /> : tag}
                </button>
              );
            })}
          </div>
        )}

        {/* Live Specimen Canvas */}
        <div
          style={{
            flex: 1,
            minHeight: 190,
            borderRadius: 0,
            border: "1px solid var(--line-57)",
            background: inverted ? "#1b1b1b" : "#ffffff",
            color: inverted ? "#f2f2f2" : "#111111",
            padding: 10,
            overflowY: "auto"
          }}
        >
          {isWaterfall ? (
            <div className="ai-waterfall">
              {WATERFALL_SIZES.map((sz) => (
                <div key={sz} className="ai-waterfall-row">
                  <span style={{ fontSize: 9, color: "#888", width: 18, flexShrink: 0 }}>{sz}</span>
                  <span
                    style={{
                      fontFamily: fontFamilyCss,
                      fontSize: sz,
                      letterSpacing: `${tracking / 1000}em`,
                      fontFeatureSettings: featureSettings,
                      lineHeight: 1.15,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis"
                    }}
                  >
                    {marked(text)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ position: "relative", minHeight: "100%" }}>
              {/* The text in its two greys, which also gives the field above it its height */}
              <div aria-hidden="true" style={{ ...specimenStyle, minHeight: 170 }}>
                {marked(text)}
                {"\u200b"}
              </div>
              <textarea
                value={text}
                aria-label="Preview Text"
                onChange={(e) => setText(e.target.value)}
                spellCheck={false}
                style={{
                  ...specimenStyle,
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: "100%",
                  padding: 0,
                  border: "none",
                  outline: "none",
                  resize: "none",
                  overflow: "hidden",
                  background: "transparent",
                  color: "transparent",
                  caretColor: inverted ? "#f2f2f2" : "#111111"
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Exact 26px Native Footer (Presets + Invert) */}
      <ToolbarFooter>
        {PRESETS.map((p) => {
          // A text that somebody has changed is no sample any more. The sizes are shown for any text
          const isShown = presetId === p.id && (p.id === "wf" || text === p.text);
          return (
          <button
            key={p.id}
            type="button"
            className={`ai-flat-icon-btn ${isShown ? "is-active" : ""}`}
            aria-label={p.label}
            aria-pressed={isShown}
            title={p.label}
            onClick={() => {
              setPresetId(p.id);
              setText(p.text);
            }}
          >
            <Icon name={p.icon} />
          </button>
          );
        })}
        {project.verticalText && (
          <button type="button" className={`ai-flat-icon-btn ${runsDown ? "is-active" : ""}`} disabled={isWaterfall} title="Text from Top to Bottom" aria-label="Vertical Text" aria-pressed={runsDown} onClick={() => setVertical((own) => !own)}>
            <Icon name="textDown" />
          </button>
        )}
        <button
          type="button"
          className={`ai-flat-icon-btn ${inverted ? "is-active" : ""}`}
          title="Invert Preview Background (Light / Dark)"
          aria-label="Invert Preview Background"
          aria-pressed={inverted}
          onClick={() => setInverted((v) => !v)}
        >
          <Icon name="invert" width={13} />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          disabled={drawnCount === 0}
          title="Web Test: All Sizes, Texts and Languages in Your Browser"
          aria-label="Web Test"
          onClick={() => void handleWebTest()}
        >
          <Icon name="browser" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
