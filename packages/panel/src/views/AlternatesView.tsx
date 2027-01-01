import { highlightText } from "../lib/highlight";
import { useMemo, useState } from "react";
import { GlyphPicture } from "../components/GlyphPicture";
import { Icon } from "../components/Icons";
import { Windowed } from "../components/Windowed";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { codepointForGlyphName, glyphNameForCharacter, hasFeatureRule, isPart, setFeatureRule } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { copyText } from "../lib/clipboard";
import { withGlyphFor } from "../lib/new-glyph";
import type { PanelActions } from "../panels";
import { useStudio } from "../state/project-store";

interface AlternatesViewProps {
  onOpenGlyph: PanelActions["openGlyph"];
}

interface FeatureRow {
  tag: string | null;
  input: string;
  target: string;
  label: string;
  unicode: number | null;
}

const KNOWN_FEATURE_TAGS = new Set([
  "aalt", "c2sc", "calt", "case", "ccmp", "dlig", "dnom", "frac", "hist", "kern",
  "liga", "lnum", "mark", "numr", "onum", "ordn", "pnum", "rlig", "rvrn", "salt",
  "sinf", "smcp", "subs", "sups", "swsh", "titl", "tnum", "vert", "zero"
]);

const VALID_CUSTOM_TAG = /^[A-Za-z0-9]{1,4}$/;

/** Letters can be drawn later. Parts, missing names and letters left out of the font cannot take part in a rule. */
function excludedGlyph(project: FontProject, row: FeatureRow): string | undefined {
  return [row.target, ...row.input.split(" ")].find((name) =>
    isPart(name) || project.glyphs[name]?.export === false || name.split(".", 1)[0].split("_").includes("")
  );
}

function isKnownFeatureTag(tag: string): boolean {
  return KNOWN_FEATURE_TAGS.has(tag) || /^ss(0[1-9]|1[0-9]|20)$/.test(tag) || /^cv(0[1-9]|[1-9][0-9])$/.test(tag);
}

function featureTagForSuffix(base: string, ext: string): string | null {
  if (ext === "sc") return /^[A-Z]/.test(base) ? "c2sc" : "smcp";
  if (ext === "tf") return "tnum";
  if (ext === "osf") return "onum";
  if (ext === "slash" && base === "zero") return "zero";
  if (ext === "sinf") return "subs";
  return isKnownFeatureTag(ext) ? ext : null;
}

/** What a letter without a drawing is shown by: its character, or the letters it is for. The font need not have either. */
const previewOf = (row: FeatureRow) =>
  (row.tag === "liga" || row.tag === "dlig") && row.unicode != null && !row.target.includes(".")
    ? String.fromCodePoint(row.unicode)
    : row.label;

const DEFAULT_LIGATURES: FeatureRow[] = [
  { tag: "liga", input: "f i", target: "f_i", label: "fi", unicode: 0xfb01 },
  { tag: "liga", input: "f l", target: "f_l", label: "fl", unicode: 0xfb02 },
  { tag: "liga", input: "f f", target: "f_f", label: "ff", unicode: 0xfb00 },
  { tag: "liga", input: "f f i", target: "f_f_i", label: "ffi", unicode: 0xfb03 },
  { tag: "liga", input: "f f l", target: "f_f_l", label: "ffl", unicode: 0xfb04 },
  { tag: "liga", input: "i j", target: "i_j", label: "ij", unicode: 0x0133 },
  { tag: "liga", input: "T h", target: "T_h", label: "Th", unicode: null },
  { tag: "dlig", input: "c t", target: "c_t", label: "ct", unicode: null },
  { tag: "dlig", input: "s t", target: "s_t", label: "st", unicode: 0xfb06 },
  { tag: "dlig", input: "s p", target: "s_p", label: "sp", unicode: null },
  { tag: "dlig", input: "c k", target: "c_k", label: "ck", unicode: null },
  { tag: "dlig", input: "c h", target: "c_h", label: "ch", unicode: null },
  { tag: "calt", input: "hyphen greater", target: "arrowright", label: "→", unicode: 0x2192 },
  { tag: "calt", input: "exclam equal", target: "notequal", label: "≠", unicode: 0x2260 },
  { tag: "calt", input: "period period period", target: "ellipsis", label: "…", unicode: 0x2026 }
];

export function AlternatesView({ onOpenGlyph }: AlternatesViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [newTag, setNewTag] = useState("liga");
  const [newInput, setNewInput] = useState("");

  const activeQuery = showFilter ? filter.trim() : "";

  /** A letter as it looks, and only what has no character by its name. */
  const charOf = (name: string) => {
    const cp = project.glyphs[name]?.unicode ?? codepointForGlyphName(name);
    return cp === null || cp === undefined ? name : String.fromCodePoint(cp);
  };
  const ruleOf = (row: FeatureRow) => `sub ${row.input} by ${row.target};`;
  const isRuleActive = (row: FeatureRow) => row.tag !== null && hasFeatureRule(project, row.tag, ruleOf(row));

  const toggleRule = (row: FeatureRow) => {
    if (!row.tag) return;
    dispatch({ type: "COMMIT_PROJECT", project: setFeatureRule(project, row.tag, ruleOf(row), !isRuleActive(row)) });
  };

  const defaults = useMemo(() => {
    return DEFAULT_LIGATURES.map((row) => {
      // A font may have it under the name of its character, such as "fi" or "uniFB01"
      const own = project.glyphs[row.target] || row.unicode === null ? undefined : glyphNameForCharacter(project, row.unicode);
      return own ? { ...row, target: own } : row;
    }).filter((row) => excludedGlyph(project, row) === undefined);
  }, [project.glyphs, project.glyphOrder]);

  const rows = useMemo<FeatureRow[]>(() => {
    const map = new Map(defaults.map((row) => [row.target, row]));
    for (const g of Object.values(project.glyphs)) {
      const dot = g.name.indexOf(".");
      if (dot === 0 || (dot < 0 && !g.name.includes("_")) || map.has(g.name)) continue;
      const base = dot < 0 ? g.name : g.name.slice(0, dot);
      const row: FeatureRow = {
        tag: dot < 0 ? "liga" : featureTagForSuffix(base, g.name.slice(dot + 1)),
        input: base.split("_").join(" "),
        target: g.name,
        label: dot < 0 ? g.name.replace(/_/g, "") : g.name,
        unicode: g.unicode
      };
      if (excludedGlyph(project, row) === undefined) map.set(g.name, row);
    }
    const q = activeQuery.toLowerCase();
    return Array.from(map.values()).filter(
      (r) =>
        !q ||
        (r.tag ?? "").toLowerCase().includes(q) ||
        r.input.toLowerCase().includes(q) ||
        // "fi" and "f i" are the same to somebody who searches
        r.input.toLowerCase().replace(/ /g, "").includes(q) ||
        r.target.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q)
    );
  }, [activeQuery, defaults, project.glyphs]);

  const handleOpenRow = (row: FeatureRow) => {
    onOpenGlyph(row.target, previewOf(row), row.unicode);
  };

  const tokens = newInput.trim().split(/\s+/).filter(Boolean);
  const defaultTag = tokens.length > 1 ? "liga" : "ss01";
  const tag = newTag.trim() || defaultTag;
  const derivedTarget = tokens.length === 1 ? `${tokens[0]}.${tag}` : tokens.join("_");

  const handleAddRule = () => {
    if (!VALID_CUSTOM_TAG.test(tag)) {
      dispatch({ type: "SET_STATUS", message: `Feature tag '${tag}' must be 1 to 4 letters or digits` });
      return;
    }
    if (tokens.length === 0 || !derivedTarget) return;
    const row: FeatureRow = {
      tag,
      input: tokens.join(" "),
      target: derivedTarget,
      label: tokens.length > 1 ? tokens.join("") : derivedTarget,
      unicode: null
    };
    const invalid = excludedGlyph(project, row);
    if (invalid !== undefined) {
      dispatch({ type: "SET_STATUS", message: `'${invalid}' cannot be used in a substitution. Choose an exported glyph with a complete name.` });
      return;
    }
    // One edit, so undo never leaves a rule pointing at a glyph that is gone.
    const char = previewOf(row);
    const font = project.glyphs[row.target] ? project : withGlyphFor({ name: row.target, char, unicode: row.unicode, drawn: false }, project);
    const next = setFeatureRule(font, tag, ruleOf(row), true);
    if (next !== project) dispatch({ type: "COMMIT_PROJECT", project: next });
    onOpenGlyph(row.target, char, row.unicode, next);
    setNewInput("");
    setShowAddRow(false);
  };

  const handleEnableStandardLiga = () => {
    const next = defaults.filter((row) => row.tag === "liga").reduce((own, row) => setFeatureRule(own, row.tag!, ruleOf(row), true), project);
    dispatch({ type: "COMMIT_PROJECT", project: next, message: "Enabled standard ligatures" });
  };

  const handleCopyFea = () => {
    const text = rows
      .filter((r) => r.tag !== null)
      .map((r) => `feature ${r.tag} { sub ${r.input} by ${r.target}; } ${r.tag};`)
      .join("\n");
    void copyText(text, "Copied ligature rules").then((message) => dispatch({ type: "SET_STATUS", message }));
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
          <input
            className="ai-kern-filter-input"
            autoFocus
            style={{ flex: 1, minWidth: 0 }}
            placeholder="Search ligature or tag..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFilter("");
                setShowFilter(false);
              }
            }}
          />
        </div>
      )}

      {showAddRow && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "46px minmax(0, 1fr) minmax(0, 1fr)",
            gap: 6,
            padding: "7px 8px",
            borderBottom: "1px solid var(--ai-border)",
            alignItems: "center"
          }}
        >
          <input
            className="ai-kern-val"
            placeholder={defaultTag}
            aria-label="Feature Tag"
            title="Feature tag (liga, dlig, ss01...)"
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddRule();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <input
            className="ai-kern-val"
            autoFocus
            placeholder="f i  or  A"
            aria-label="Input Glyphs"
            title="Input glyph sequence (press Enter to create)"
            value={newInput}
            onChange={(e) => setNewInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddRule();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <button
            type="button"
            className="ai-kern-chip"
            style={{
              cursor: derivedTarget ? "pointer" : "default",
              color: derivedTarget ? "var(--ink-ff)" : "var(--ink-8e)"
            }}
            onClick={handleAddRule}
            title="Click or press Enter to create artboard & rule"
          >
            {derivedTarget || "target"}
          </button>
        </div>
      )}

      {/* Full-Bleed IDE / Terminal Ligatures View */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div className="ai-term-box ai-mono">
          <Windowed items={rows}>{(row, idx) => {
            const active = isRuleActive(row);
            const isSelected = selectedGlyphName === row.target;
            const picture = GlyphPicture({ project, glyphName: row.target, height: 18 });
            return (
              <div
                key={row.target}
                className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                style={{ gridTemplateColumns: "25px minmax(0, 1fr) 62px 32px" }}
                onClick={() => handleOpenRow(row)}
                title={`${row.target}${row.tag ? ` (${row.tag})` : ""} ${picture ? "opens its artboard" : "has no drawing yet: a click opens an artboard for it"}`}
              >
                <span className="ai-term-ln">{idx + 1}</span>
                <span className="ai-term-label" style={{ color: active || isSelected ? "var(--ink-ff)" : "var(--ink-d0)" }}>
                  {highlightText(row.input.split(" ").map(charOf).join("  "), activeQuery)}
                </span>
                <span className="ai-term-result" style={{ color: active || isSelected ? "var(--ink-ff)" : "var(--ink-88)" }}>
                  {picture ?? (row.target.includes(".") ? row.target.slice(row.target.indexOf(".", 1) + 1) : previewOf(row))}
                </span>
                {row.tag ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    aria-label={`Toggle ${row.tag} rule for ${row.target}`}
                    title={active ? `Disable ${row.tag} rule` : `Enable ${row.tag} rule`}
                    className="ai-inline-plain ai-mono"
                    style={{
                      fontSize: 9.5,
                      textAlign: "right",
                      cursor: "pointer",
                      color: active ? "var(--ink-ff)" : "var(--ink-88)"
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleRule(row);
                    }}
                  >
                    {active ? "On" : "Off"}
                  </button>
                ) : (
                  <span />
                )}
              </div>
            );
          }}</Windowed>
          {Array.from(
            { length: Math.max(0, 26 - rows.length) },
            (_, i) => (
              <div
                key={`alt-empty-${i}`}
                className="ai-term-row"
                style={{
                  gridTemplateColumns: "25px minmax(0, 1fr)",
                  cursor: "default",
                  pointerEvents: "none"
                }}
              >
                <span className="ai-term-ln">{rows.length + i + 1}</span>
                <span className="ai-term-label" />
              </div>
            )
          )}
        </div>
      </div>

      {/* Rich Uniform 26px Footer */}
      <ToolbarFooter>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Search Ligatures & Alternates"
          aria-label="Filter"
          onClick={() =>
            setShowFilter((v) => {
              if (v) setFilter("");
              return !v;
            })
          }
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
          title="Add Custom Ligature or Alternate"
          aria-label="Add Rule"
          onClick={() => setShowAddRow((v) => !v)}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Enable Standard Ligatures (fi, fl, ff, ffi, ffl)"
          aria-label="Enable Standard"
          onClick={handleEnableStandardLiga}
        >
          <Icon name="checkAll" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Ligature FEA Rules"
          aria-label="Copy FEA"
          onClick={handleCopyFea}
        >
          <Icon name="copy" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
