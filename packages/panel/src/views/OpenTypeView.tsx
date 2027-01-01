import { highlightText } from "../lib/highlight";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { compileFeaLayout, layoutAxes, type FeaDiagnostic } from "@ductus/compiler";
import { applyFeatureCode, generateFeatures, hasFeature, setFeatureEnabled } from "@ductus/font-engine";
import { copyText } from "../lib/clipboard";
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
  { tag: "tnum", name: "Tabular Figures", group: "GSUB" },
  { tag: "frac", name: "Fractions", group: "GSUB" },
  { tag: "ss01", name: "Stylistic Set 01", group: "GSUB" },
  { tag: "kern", name: "Kerning", group: "GPOS" },
  { tag: "mark", name: "Mark Positioning", group: "GPOS" }
];

const FEATURE_NAMES: Record<string, string> = {
  aalt: "All Alternates",
  c2sc: "Small Capitals from Capitals",
  case: "Case-Sensitive Forms",
  ccmp: "Glyph Composition",
  curs: "Cursive Positioning",
  dnom: "Denominators",
  fin2: "Terminal Forms #2",
  fin3: "Terminal Forms #3",
  fina: "Terminal Forms",
  halt: "Alternate Half Widths",
  hist: "Historical Forms",
  init: "Initial Forms",
  isol: "Isolated Forms",
  lnum: "Lining Figures",
  med2: "Medial Forms #2",
  medi: "Medial Forms",
  numr: "Numerators",
  onum: "Oldstyle Figures",
  ordn: "Ordinals",
  palt: "Proportional Alternate Widths",
  pnum: "Proportional Figures",
  rlig: "Required Ligatures",
  rvrn: "Required Variation Alternates",
  salt: "Stylistic Alternates",
  sinf: "Scientific Inferiors",
  subs: "Subscript",
  sups: "Superscript",
  swsh: "Swash",
  titl: "Titling Alternates",
  vhal: "Alternate Vertical Half Metrics",
  vkrn: "Vertical Kerning",
  vpal: "Proportional Alternate Vertical Metrics",
  zero: "Slashed Zero"
};

function featureName(tag: string): string {
  const set = /^ss(\d\d)$/.exec(tag)?.[1];
  const variant = /^cv(\d\d)$/.exec(tag)?.[1];
  return FEATURE_NAMES[tag] ?? (set ? `Stylistic Set ${set}` : variant ? `Character Variant ${variant}` : tag);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function FilterIcon() {
  return (
    <Icon name="search" />
  );
}

export function OpenTypeView() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const { axes } = project;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [showCode, setShowCode] = useState(false);

  const gutterRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLPreElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const generatedFea = useMemo(() => generateFeatures(project), [project]);

  /** What is being typed; it is taken over when the typing stops, or the text would move under the cursor. */
  const [draft, setDraft] = useState<string | null>(null);
  const unifiedFea = draft ?? generatedFea;
  const commitDraft = () => {
    if (draft === null) return;
    const next = applyFeatureCode(project, draft);
    if (next !== project) dispatch({ type: "COMMIT_PROJECT", project: next });
    setDraft(null);
  };
  const commitRef = useRef(commitDraft);
  commitRef.current = commitDraft;
  useEffect(() => () => commitRef.current(), []);

  const lineCount = useMemo(() => Math.max(1, unifiedFea.split("\n").length), [unifiedFea]);

  const glyphIds = useMemo(() => {
    const names = [
      ".notdef",
      "space",
      ...(project.glyphOrder ?? []),
      ...Object.keys(project.glyphs),
    ];
    const ids = new Map<string, number>();
    for (const name of names) {
      if (!ids.has(name) && (name === ".notdef" || name === "space" || project.glyphs[name])) {
        ids.set(name, ids.size);
      }
    }
    return ids;
  }, [project.glyphOrder, project.glyphs]);

  const [diagnostics, setDiagnostics] = useState<FeaDiagnostic[]>([]);
  /** How long the last look took: in a large font the next one waits longer, so that typing stays quick. */
  const lookTime = useRef(0);
  useEffect(() => {
    if (!showCode) return;
    const timer = window.setTimeout(() => {
      const start = performance.now();
      try {
        const result = compileFeaLayout(unifiedFea, glyphIds, { positioningFromData: [], ...(axes.length > 0 && { axes: layoutAxes(axes) }) });
        setDiagnostics(result.diagnostics);
      } catch (err) {
        setDiagnostics([{ line: 1, severity: "error", message: err instanceof Error ? err.message : String(err) }]);
      }
      lookTime.current = performance.now() - start;
    }, Math.min(3000, 250 + lookTime.current * 4));
    return () => window.clearTimeout(timer);
  }, [showCode, unifiedFea, glyphIds, axes]);

  const diagnosticsByLine = useMemo(() => {
    const map = new Map<number, FeaDiagnostic[]>();
    for (const entry of diagnostics) {
      const list = map.get(entry.line);
      if (list) list.push(entry);
      else map.set(entry.line, [entry]);
    }
    return map;
  }, [diagnostics]);

  const jumpToLine = (line: number) => {
    const el = textareaRef.current;
    if (!el) return;
    const lines = unifiedFea.split("\n");
    const target = Math.max(1, Math.min(lines.length, line));
    let offset = 0;
    for (let i = 0; i < target - 1; i++) offset += lines[i].length + 1;
    el.focus();
    el.setSelectionRange(offset, offset + (lines[target - 1]?.length ?? 0));
    el.scrollTop = Math.max(0, (target - 3) * 16);
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
    if (backdropRef.current) backdropRef.current.scrollTop = el.scrollTop;
  };

  const { highlightedNodes, matchCount } = useMemo(() => {
    const q = showFilter ? filter.trim() : "";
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
  }, [unifiedFea, filter, showFilter]);

  const handleCodeScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const top = e.currentTarget.scrollTop;
    const left = e.currentTarget.scrollLeft;
    if (gutterRef.current) gutterRef.current.scrollTop = top;
    if (backdropRef.current) {
      backdropRef.current.scrollTop = top;
      backdropRef.current.scrollLeft = left;
    }
  };

  const isEnabled = (tag: string) => hasFeature(project, tag, generatedFea);

  const toggleFeature = (tag: string) =>
    dispatch({ type: "COMMIT_PROJECT", project: setFeatureEnabled(project, tag, !isEnabled(tag)) });

  /** The usual features, and whatever else the font has. */
  const features = useMemo(() => {
    const known = new Set(OPENTYPE_FEATURES.map(({ tag }) => tag));
    const own = new Set([...project.features.filter(({ code }) => code.trim()).map(({ tag }) => tag), ...[...generatedFea.matchAll(/^feature (\w{4}) /gm)].map(([, tag]) => tag)]);
    const others = [...own].filter((tag) => !known.has(tag) && tag !== "mkmk").sort();
    const GPOS_TAGS = new Set(["kern", "vkrn", "mark", "mkmk", "curs", "dist", "palt", "halt", "vpal", "vhal"]);
    return [...OPENTYPE_FEATURES, ...others.map((tag): OtFeatureDef => ({ tag, name: featureName(tag), group: GPOS_TAGS.has(tag) ? "GPOS" : "GSUB" }))];
  }, [project.features, generatedFea]);

  const visible = useMemo(() => {
    const q = showFilter ? filter.trim().toLowerCase() : "";
    if (!q) return features;
    return features.filter(
      (f) => f.tag.includes(q) || f.name.toLowerCase().includes(q) || f.group.toLowerCase().includes(q)
    );
  }, [features, filter, showFilter]);

  const handleCopyFea = () => {
    void copyText(unifiedFea, "Copied OpenType FEA").then((message) => dispatch({ type: "SET_STATUS", message }));
  };

  const toggleFilterBar = () => {
    setShowFilter((v) => {
      if (v) setFilter("");
      return !v;
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      {showFilter && (
        <div
          className="ai-kern-filter-wrap"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "7px 8px",
            borderBottom: "1px solid var(--ai-border)"
          }}
        >
          <div style={{ position: "relative", flex: 1, minWidth: 0, display: "flex", alignItems: "center" }}>
            <input
              className="ai-kern-filter-input"
              autoFocus
              style={{ width: "100%", paddingRight: showCode && filter.trim() ? 32 : 7 }}
              placeholder={showCode ? "Search FEA..." : "Filter"}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setFilter("");
                  setShowFilter(false);
                }
              }}
            />
            {showCode && filter.trim() && (
              <span
                className="ai-mono"
                style={{
                  position: "absolute",
                  right: 6,
                  fontSize: 9.5,
                  color: matchCount > 0 ? "var(--ink-ff)" : "var(--ink-8e)",
                  pointerEvents: "none"
                }}
              >
                {matchCount}
              </span>
            )}
          </div>
        </div>
      )}

      {showCode ? (
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          <div className="ai-fea-ide">
            <div ref={gutterRef} className="ai-fea-gutter ai-mono" aria-hidden="true">
              {Array.from({ length: lineCount }, (_, i) => {
                const ln = i + 1;
                const entries = diagnosticsByLine.get(ln);
                const severity = entries?.some((d) => d.severity === "error")
                  ? "is-error"
                  : entries?.length
                    ? "is-warning"
                    : "";
                return (
                  <div
                    key={ln}
                    className={`ai-fea-ln ${severity}`}
                    title={entries?.map((d) => d.message).join("\n")}
                  >
                    {ln}
                  </div>
                );
              })}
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
                onBlur={commitDraft}
                onScroll={handleCodeScroll}
                onChange={(e) => setDraft(e.target.value)}
              />
            </div>
          </div>
          {diagnostics.length > 0 && (
            <div className="ai-fea-diagnostics ai-mono" role="log" aria-label="OpenType diagnostics">
              {diagnostics.slice(0, 20).map((entry, idx) => (
                <button
                  key={`${entry.line}-${idx}`}
                  type="button"
                  className={`ai-fea-diag-row ${entry.severity === "error" ? "is-error" : "is-warning"}`}
                  onClick={() => jumpToLine(entry.line)}
                  title={entry.message}
                >
                  <span className="ai-fea-diag-ln">L{entry.line}</span>
                  <span className="ai-fea-diag-msg">{entry.message}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
          <div className="ai-term-box ai-mono">
            {visible.map((feat, idx) => {
              const active = isEnabled(feat.tag);
              const q = showFilter ? filter.trim() : "";
              return (
                <div
                  key={feat.tag}
                  className={`ai-term-row ${active ? "is-selected" : ""}`}
                  style={{ gridTemplateColumns: "25px 46px minmax(0, 1fr)" }}
                  onClick={() => toggleFeature(feat.tag)}
                  title={
                    active
                      ? `Active (${feat.tag} · ${feat.group}) — click to disable`
                      : `Inactive (${feat.tag} · ${feat.group}) — click to enable`
                  }
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span
                    style={{
                      paddingLeft: 8,
                      paddingRight: 4,
                      fontSize: 10.5,
                      color: active ? "var(--ink-ff)" : "var(--ink-9c)",
                      fontWeight: active ? 600 : 400,
                      whiteSpace: "nowrap"
                    }}
                  >
                    {highlightText(feat.tag, q)}
                  </span>
                  <span
                    className="ai-term-label"
                    style={{
                      paddingLeft: 4,
                      color: active ? "var(--ink-ff)" : "var(--ink-bd)"
                    }}
                  >
                    {highlightText(feat.name, q)}
                  </span>
                </div>
              );
            })}
            {Array.from(
              { length: Math.max(0, 26 - visible.length) },
              (_, i) => (
                <div
                  key={`ot-empty-${i}`}
                  className="ai-term-row"
                  style={{
                    gridTemplateColumns: "25px minmax(0, 1fr)",
                    cursor: "default",
                    pointerEvents: "none"
                  }}
                >
                  <span className="ai-term-ln">{visible.length + i + 1}</span>
                  <span className="ai-term-label" />
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Uniform 26px Native Footer */}
      <ToolbarFooter>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Filter / Search"
          aria-label="Filter"
          onClick={toggleFilterBar}
        >
          <FilterIcon />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showCode ? "is-active" : ""}`}
          title="Toggle OpenType FEA Code View"
          aria-label="Toggle FEA Code"
          onClick={() => setShowCode((v) => !v)}
        >
          <Icon name="code" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy OpenType FEA"
          aria-label="Copy FEA"
          onClick={handleCopyFea}
        >
          <Icon name="copy" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
