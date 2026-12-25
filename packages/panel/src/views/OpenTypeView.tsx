import React, { useMemo, useRef, useState } from "react";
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

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function OpenTypeView() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [filter, setFilter] = useState("");
  const [showCode, setShowCode] = useState(false);

  const gutterRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLPreElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const generatedFea = useMemo(() => generateFeatures(project), [project]);

  // Unified FEA text: shows user's edited FEA if present, otherwise live compiled FEA
  const unifiedFea = project.rawFeaHeader && project.rawFeaHeader.trim().length > 0
    ? project.rawFeaHeader
    : generatedFea;

  const lineCount = useMemo(() => Math.max(1, unifiedFea.split("\n").length), [unifiedFea]);

  const { highlightedNodes, matchCount } = useMemo(() => {
    const q = filter.trim();
    if (!q) {
      return { highlightedNodes: unifiedFea + "\n", matchCount: 0 };
    }
    const re = new RegExp(`(${escapeRegExp(q)})`, "gi");
    const parts = unifiedFea.split(re);
    let count = 0;
    const nodes = parts.map((part, idx) => {
      if (idx % 2 === 1) {
        count++;
        return (
          <mark key={idx} className="ai-fea-match">
            {part}
          </mark>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
    nodes.push(<React.Fragment key="trail">{"\n"}</React.Fragment>);
    return { highlightedNodes: nodes, matchCount: count };
  }, [unifiedFea, filter]);

  const handleCodeScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const top = e.currentTarget.scrollTop;
    const left = e.currentTarget.scrollLeft;
    if (gutterRef.current) gutterRef.current.scrollTop = top;
    if (backdropRef.current) {
      backdropRef.current.scrollTop = top;
      backdropRef.current.scrollLeft = left;
    }
  };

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
      navigator.clipboard?.writeText(unifiedFea).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied OpenType FEA" });
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <div
        className="ai-kern-filter-wrap"
        style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 10px 6px 10px" }}
      >
        <div style={{ position: "relative", flex: 1, minWidth: 0, display: "flex", alignItems: "center" }}>
          <input
            className="ai-kern-filter-input"
            style={{ width: "100%", paddingRight: showCode && filter.trim() ? 34 : 7 }}
            placeholder="Filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {showCode && filter.trim() && (
            <span
              className="ai-mono"
              style={{
                position: "absolute",
                right: 6,
                fontSize: 9.5,
                color: matchCount > 0 ? "#ffffff" : "#8e8e8e",
                pointerEvents: "none"
              }}
            >
              {matchCount}
            </span>
          )}
        </div>
      </div>

      {showCode ? (
        <div style={{ flex: 1, minHeight: 0, padding: "0 10px 10px 10px", display: "flex" }}>
          <div className="ai-fea-ide">
            <div ref={gutterRef} className="ai-fea-gutter ai-mono" aria-hidden="true">
              {Array.from({ length: lineCount }, (_, i) => (
                <div key={i + 1} className="ai-fea-ln">
                  {i + 1}
                </div>
              ))}
            </div>
            <div className="ai-fea-editor-wrap">
              <pre ref={backdropRef} className="ai-fea-backdrop ai-mono" aria-hidden="true">
                {highlightedNodes}
              </pre>
              <textarea
                ref={textareaRef}
                className="ai-fea-input ai-mono"
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
                wrap="off"
                value={unifiedFea}
                onScroll={handleCodeScroll}
                onChange={(e) =>
                  dispatch({
                    type: "COMMIT_PROJECT",
                    project: { ...project, rawFeaHeader: e.target.value }
                  })
                }
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="ai-kern-list">
          {visible.map((feat) => {
            const active = isEnabled(feat.tag);
            return (
              <div
                key={feat.tag}
                className="ai-kern-row"
                style={{ gridTemplateColumns: "16px 46px minmax(0, 1fr) 42px" }}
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
          title="Copy OpenType FEA"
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
