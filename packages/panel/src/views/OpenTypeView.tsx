import React, { useMemo, useState } from "react";
import { generateFeatures } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";

interface OtFeatureDef {
  tag: string;
  name: string;
  group: "GPOS" | "GSUB";
}

const OPENTYPE_FEATURES: OtFeatureDef[] = [
  { tag: "liga", name: "Standard Ligatures", group: "GSUB" },
  { tag: "dlig", name: "Discretionary Ligatures", group: "GSUB" },
  { tag: "calt", name: "Contextual Alternates", group: "GSUB" },
  { tag: "locl", name: "Localized Forms (TRK)", group: "GSUB" },
  { tag: "smcp", name: "Small Capitals", group: "GSUB" },
  { tag: "c2sc", name: "Caps to Small Caps", group: "GSUB" },
  { tag: "onum", name: "Oldstyle Figures", group: "GSUB" },
  { tag: "lnum", name: "Lining Figures", group: "GSUB" },
  { tag: "tnum", name: "Tabular Figures", group: "GSUB" },
  { tag: "pnum", name: "Proportional Figures", group: "GSUB" },
  { tag: "zero", name: "Slashed Zero", group: "GSUB" },
  { tag: "frac", name: "Fractions", group: "GSUB" },
  { tag: "sups", name: "Superscript", group: "GSUB" },
  { tag: "subs", name: "Subscript", group: "GSUB" },
  { tag: "ss01", name: "Stylistic Set 01", group: "GSUB" },
  { tag: "kern", name: "Kerning", group: "GPOS" },
  { tag: "mark", name: "Mark Positioning", group: "GPOS" },
  { tag: "mkmk", name: "Mark to Mark", group: "GPOS" }
];

export function OpenTypeView() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [filter, setFilter] = useState("");
  const [showCode, setShowCode] = useState(false);
  const generatedFea = useMemo(() => generateFeatures(project), [project]);

  const isEnabled = (tag: string) =>
    (project.rawFeaHeader ?? "").includes(`feature ${tag}`) ||
    generatedFea.includes(`feature ${tag}`);

  const toggleFeature = (tag: string) => {
    const current = project.rawFeaHeader ?? "";
    const regex = new RegExp(`feature ${tag}\\s*\\{[\\s\\S]*?\\}\\s*${tag};\\n?`, "g");
    if (regex.test(current)) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: { ...project, rawFeaHeader: current.replace(regex, "").trim() }
      });
    } else {
      const stub = `feature ${tag} {\n  # ${tag} rules\n} ${tag};`;
      dispatch({
        type: "COMMIT_PROJECT",
        project: {
          ...project,
          rawFeaHeader: current ? `${current.trim()}\n\n${stub}` : stub
        }
      });
    }
  };

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return OPENTYPE_FEATURES;
    return OPENTYPE_FEATURES.filter(
      (f) => f.tag.includes(q) || f.name.toLowerCase().includes(q) || f.group.toLowerCase().includes(q)
    );
  }, [filter]);

  const handleCopyFea = () => {
    try {
      navigator.clipboard?.writeText(generatedFea).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied compiled FEA" });
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div
        className="ai-kern-filter-wrap"
        style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 10px 6px 10px" }}
      >
        <input
          className="ai-kern-filter-input"
          style={{ flex: 1, minWidth: 0 }}
          placeholder="Filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      {showCode ? (
        <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto", paddingTop: 0 }}>
          <div className="ai-char-subhead">
            <span>Custom FEA</span>
            <span className="ai-mono" style={{ fontSize: 10, color: "#9c9c9c" }}>editable</span>
          </div>
          <textarea
            className="ai-textarea ai-mono"
            style={{
              minHeight: 110,
              borderRadius: 2,
              background: "#404040",
              borderColor: "#636363",
              color: "#f0f0f0"
            }}
            placeholder={"feature liga {\n  sub f i by f_i;\n} liga;"}
            value={project.rawFeaHeader ?? ""}
            onChange={(e) =>
              dispatch({
                type: "COMMIT_PROJECT",
                project: { ...project, rawFeaHeader: e.target.value }
              })
            }
          />
          <div className="ai-char-subhead">
            <span>Compiled FEA</span>
            <span className="ai-mono" style={{ fontSize: 10, color: "#9c9c9c" }}>
              {generatedFea.split("\n").length} lines
            </span>
          </div>
          <textarea
            className="ai-textarea ai-mono"
            style={{
              flex: 1,
              minHeight: 140,
              borderRadius: 2,
              background: "#3b3b3b",
              borderColor: "#575757",
              color: "#c8c8c8"
            }}
            readOnly
            value={generatedFea}
          />
        </div>
      ) : (
        <div className="ai-kern-list">
          {visible.map((feat) => {
            const active = isEnabled(feat.tag);
            return (
              <div
                key={feat.tag}
                className="ai-kern-row"
                style={{ gridTemplateColumns: "16px 46px 1fr 42px" }}
                onClick={() => toggleFeature(feat.tag)}
              >
                <button
                  type="button"
                  className="ai-kern-plus"
                  title={active ? `Disable ${feat.tag}` : `Enable ${feat.tag}`}
                >
                  <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                    <rect
                      x="1.2"
                      y="1.2"
                      width="9.6"
                      height="9.6"
                      rx="1.5"
                      stroke={active ? "#dcdcdc" : "#787878"}
                      strokeWidth="1.15"
                      fill={active ? "#555555" : "transparent"}
                    />
                    {active && (
                      <path
                        d="M3.2 6.2L5.1 8.1L8.8 3.9"
                        stroke="#ffffff"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}
                  </svg>
                </button>
                <div className="ai-kern-chip ai-mono" style={{ fontSize: 10, color: "#dcdcdc" }}>
                  {feat.tag}
                </div>
                <div className="ai-kern-chip" style={{ justifyContent: "flex-start", padding: "0 6px" }}>
                  {feat.name}
                </div>
                <div className="ai-kern-chip ai-mono" style={{ fontSize: 9.5, color: "#9c9c9c" }}>
                  {feat.group}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Uniform 26px Native Footer */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className={`ai-flat-icon-btn ${showCode ? "is-active" : ""}`}
          title="Toggle OpenType FEA Code View"
          aria-label="Toggle FEA Code"
          onClick={() => setShowCode((v) => !v)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5.5 4.5L2.2 8l3.3 3.5M10.5 4.5L13.8 8l-3.3 3.5M8.8 3.5L7.2 12.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Compiled OpenType FEA"
          aria-label="Copy FEA"
          onClick={handleCopyFea}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5.5" y="5.5" width="7.5" height="8" rx="1" />
            <path d="M10.5 5.5V3.5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h1.5" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
