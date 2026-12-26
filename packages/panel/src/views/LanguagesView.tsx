import React, { useMemo, useState } from "react";
import { buildAllComposites, generateFeatures, glyphNameForCodepoint } from "@ductus/font-engine";
import { projectLanguages, sampleText, type LanguageCoverage } from "@ductus/font-engine/languages";
import { Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { useStudio } from "../state/project-store";

interface LanguagesViewProps {
  onOpenGlyph: (name: string, character: string, unicode: number | null) => void;
}

const names = (type: "language" | "region") => {
  try {
    const own = new Intl.DisplayNames(["en"], { type });
    return (code: string) => own.of(code) ?? code;
  } catch {
    return (code: string) => code;
  }
};
const languageName = names("language");
const countryName = names("region");

/** Of a script with thousands of letters only the first are shown. */
const MAX_SHOWN = 240;
const SHOWS = ["all", "partly", "complete"] as const;
const SHOW_TITLES = { all: "All Languages", partly: "Languages with Letters Missing", complete: "Supported Languages" };

const percent = ({ share, missing }: LanguageCoverage) => (missing.length === 0 ? "100%" : `${Math.min(99, Math.floor(share * 100))}%`);
/** A combining mark needs a letter to stand on. */
const shown = (cp: number) => (/\p{M}/u.test(String.fromCodePoint(cp)) ? `\u25cc${String.fromCodePoint(cp)}` : String.fromCodePoint(cp));

export function LanguagesView({ onOpenGlyph }: LanguagesViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const [isSearching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<(typeof SHOWS)[number]>("all");
  const [openTag, setOpenTag] = useState<string | null>(null);

  const languages = useMemo(() => projectLanguages(project, generateFeatures(project)), [project]);
  const complete = languages.filter(({ missing }) => missing.length === 0).length;
  const countries = useMemo(() => new Set(languages.filter(({ missing }) => missing.length === 0).flatMap(({ language }) => language.countries)).size, [languages]);

  const rows = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return languages.filter(({ language, missing, share }) => {
      if (show === "complete" && missing.length > 0) return false;
      if (show === "partly" && (missing.length === 0 || share === 0)) return false;
      if (!wanted) return true;
      const words = [languageName(language.tag), language.tag, language.script, ...language.countries.map(countryName)];
      return words.some((word) => word.toLowerCase().includes(wanted));
    });
  }, [languages, query, show]);

  const buildAccents = () => {
    const { project: next, built } = buildAllComposites(project);
    if (built.length > 0) dispatch({ type: "COMMIT_PROJECT", project: next, message: `Built ${built.length} composite(s)` });
    else dispatch({ type: "SET_STATUS", message: "No accented letter can be built: letters or anchors are missing" });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      {isSearching && (
        <div className="ai-kern-filter-wrap ai-search-row">
          <input
            className="ai-kern-filter-input"
            autoFocus
            style={{ flex: 1, minWidth: 0 }}
            placeholder="Language, country or script..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              setQuery("");
              setSearching(false);
            }}
          />
        </div>
      )}
      <div className="ai-language-sum">
        {complete} of {languages.length} languages, official in {countries} {countries === 1 ? "country or territory" : "countries and territories"}
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div className="ai-term-box ai-mono">
          {rows.map((row, i) => {
            const { language, missing, missingFeatures } = row;
            const isOpen = openTag === language.tag;
            return (
              <React.Fragment key={language.tag}>
                <div
                  className={`ai-term-row ${isOpen ? "is-selected" : ""}`}
                  style={{ gridTemplateColumns: "25px minmax(0, 1fr) 44px" }}
                  title={[languageName(language.tag), language.countries.map(countryName).join(", ")].filter(Boolean).join(" — ")}
                  onClick={() => setOpenTag(isOpen ? null : language.tag)}
                >
                  <span className="ai-term-ln">{i + 1}</span>
                  <span className="ai-term-label" style={{ color: missing.length === 0 || isOpen ? "var(--ink-ff)" : "var(--ink-bd)" }}>
                    {languageName(language.tag)}
                  </span>
                  <span style={{ textAlign: "right", color: missing.length === 0 ? "var(--ink-ff)" : "var(--ink-88)" }}>{percent(row)}</span>
                </div>
                {isOpen && (
                  <div className="ai-language-detail">
                    {missing.length === 0 ? (
                      <p>{sampleText(language)}</p>
                    ) : (
                      <>
                        <p>{missing.length === 1 ? "1 letter is missing:" : `${missing.length} letters are missing:`}</p>
                        <div className="ai-language-letters">
                          {missing.slice(0, MAX_SHOWN).map((cp) => (
                            <button
                              key={cp}
                              type="button"
                              title={`U+${cp.toString(16).toUpperCase().padStart(4, "0")} ${glyphNameForCodepoint(cp)} — opens an artboard for it`}
                              onClick={() => onOpenGlyph(glyphNameForCodepoint(cp), String.fromCodePoint(cp), cp)}
                            >
                              {shown(cp)}
                            </button>
                          ))}
                        </div>
                        {missing.length > MAX_SHOWN && <p>and {missing.length - MAX_SHOWN} more</p>}
                      </>
                    )}
                    {missingFeatures.length > 0 && <p>Its letters join only with the features {missingFeatures.join(", ")}.</p>}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>
      <ToolbarFooter>
        <button
          type="button"
          className={`ai-flat-icon-btn ${isSearching ? "is-active" : ""}`}
          title="Search Languages and Countries"
          aria-label="Search Languages"
          onClick={() => {
            setQuery("");
            setSearching(!isSearching);
          }}
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${show === "all" ? "" : "is-active"}`}
          title={SHOW_TITLES[show]}
          aria-label="Which Languages"
          onClick={() => setShow(SHOWS[(SHOWS.indexOf(show) + 1) % SHOWS.length])}
        >
          <Icon name="checkAll" />
        </button>
        <button type="button" className="ai-flat-icon-btn" title="Build All Accented Letters" aria-label="Build Accented Letters" onClick={buildAccents}>
          <Icon name="accents" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
