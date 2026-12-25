import React, { useEffect, useMemo, useState } from "react";
import { compileTTF } from "@ductus/compiler";
import { useStudio } from "../state/project-store";
import { StepperField, type StepperPreset } from "../components/StepperField";

const PRESETS: { id: string; label: string; text: string }[] = [
  { id: "ham", label: "Hamburgefonstiv", text: "Hamburgefonstiv\nAVO To Wa Ta Ya" },
  { id: "tr", label: "Türkçe", text: "Pijamalı hasta yağız şoföre çabucak güvendi.\nÇĞİÖŞÜ çğıöşü" },
  { id: "num", label: "0–9", text: "0123456789\n€$£₺ %&@# 2026" },
  { id: "wf", label: "Waterfall", text: "Hamburgefonstiv AVO" }
];

const SIZE_PRESETS: StepperPreset[] = [
  { label: "18 pt", value: 18 },
  { label: "24 pt", value: 24 },
  { label: "36 pt", value: 36 },
  { label: "48 pt", value: 48 },
  { label: "64 pt", value: 64 }
];

const TRACKING_PRESETS: StepperPreset[] = [
  { label: "-50", value: -50 },
  { label: "0", value: 0 },
  { label: "50", value: 50 },
  { label: "100", value: 100 }
];

export function ProofView() {
  const { state } = useStudio();
  const { project } = state;

  const [presetId, setPresetId] = useState("ham");
  const [text, setText] = useState(PRESETS[0].text);
  const [fontSize, setFontSize] = useState(34);
  const [tracking, setTracking] = useState(0);
  const [inverted, setInverted] = useState(false);
  const [fontFamilyCss, setFontFamilyCss] = useState<string>("sans-serif");

  const drawnCount = useMemo(
    () =>
      Object.values(project.glyphs).filter(
        (g) => g.name !== ".notdef" && g.name !== "space" && g.contours.length > 0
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
          format: "ttf",
          quadraticTolerance: 1,
          includeKerning: true,
          includeMarks: true
        });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const fam = `DuctusProof_${Date.now()}`;
        const face = new FontFace(fam, copy.buffer);
        face
          .load()
          .then((loaded) => {
            if (cancelled) return;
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

  const isWaterfall = presetId === "wf";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        {/* Size & Tracking Steppers */}
        <div className="ai-char-grid">
          <StepperField
            icon={
              <svg width="18" height="16" viewBox="0 0 18 16" fill="currentColor">
                <text x="1" y="13.5" fontSize="10" fontWeight="600" fontFamily="Georgia, serif">T</text>
                <text x="7.5" y="13.5" fontSize="14.5" fontWeight="700" fontFamily="Georgia, serif">T</text>
              </svg>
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
              <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
                <text x="2.5" y="10" fontSize="8.5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">VA</text>
                <path d="M2 13h14M4 11.4L2 13l2 1.6M14 11.4l2 1.6-2 1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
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

        {/* Live Specimen Canvas */}
        <div
          style={{
            flex: 1,
            minHeight: 190,
            borderRadius: 4,
            border: "1px solid #575757",
            background: inverted ? "#1b1b1b" : "#ffffff",
            color: inverted ? "#f2f2f2" : "#111111",
            padding: 10,
            overflowY: "auto"
          }}
        >
          {isWaterfall ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {[14, 18, 24, 32, 44].map((sz) => (
                <div key={sz} style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                  <span style={{ fontSize: 9, color: "#888", width: 18, flexShrink: 0 }}>{sz}</span>
                  <span
                    style={{
                      fontFamily: fontFamilyCss,
                      fontSize: sz,
                      letterSpacing: `${tracking / 1000}em`,
                      lineHeight: 1.15,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis"
                    }}
                  >
                    {text}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
              style={{
                width: "100%",
                height: "100%",
                minHeight: 170,
                border: "none",
                outline: "none",
                resize: "none",
                background: "transparent",
                color: "inherit",
                fontFamily: fontFamilyCss,
                fontSize,
                letterSpacing: `${tracking / 1000}em`,
                lineHeight: 1.2
              }}
            />
          )}
        </div>
      </div>

      {/* Exact 26px Native Footer (Presets + Invert) */}
      <footer className="ai-native-footer">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`ai-flat-icon-btn ${presetId === p.id ? "is-active" : ""}`}
            style={{ width: "auto", padding: "0 5px", fontSize: 10 }}
            title={p.label}
            onClick={() => {
              setPresetId(p.id);
              setText(p.text);
            }}
          >
            {p.id === "ham" ? "Aa" : p.id === "tr" ? "TR" : p.id === "num" ? "12" : "WF"}
          </button>
        ))}
        <button
          type="button"
          className={`ai-flat-icon-btn ${inverted ? "is-active" : ""}`}
          title="Invert Preview Background (Light / Dark)"
          onClick={() => setInverted((v) => !v)}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
            <circle cx="8" cy="8" r="5.5" />
            <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
