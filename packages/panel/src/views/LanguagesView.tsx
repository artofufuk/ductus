import { hexOf } from "../lib/codepoints";
import type { FontProject } from "@ductus/shared";
import React, { useMemo, useState } from "react";
import { generateFeatures, glyphNameForCharacter, glyphNameForCodepoint } from "@ductus/font-engine";
import { countryName, projectLanguages, type LanguageCoverage } from "@ductus/font-engine/languages";
import { GlyphPicture } from "../components/GlyphPicture";
import { Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { buildAccents } from "../lib/build-accents";
import { useStudio } from "../state/project-store";

interface LanguagesViewProps {
  onOpenGlyph: (name: string, character: string, unicode: number | null) => void;
}

/** Of a script with thousands of letters so many are shown at a time. */
const LETTERS_AT_ONCE = 240;
const SHOWS = ["all", "partly", "complete"] as const;
const SHOW_TITLES = { all: "All Languages", partly: "Languages with Letters Missing", complete: "Supported Languages" };

const percent = ({ share, missing }: LanguageCoverage) => (missing.length === 0 ? "100%" : `${Math.min(99, Math.floor(share * 100))}%`);
/** A combining mark needs a letter to stand on. */
const shown = (cp: number) => (/\p{M}/u.test(String.fromCodePoint(cp)) ? `\u25cc${String.fromCodePoint(cp)}` : String.fromCodePoint(cp));

/** All letters of a language in the order of its alphabet, as the font has them. Those that it lacks are marked. */
function LanguageLetters({ coverage: { language, missing }, project, onOpenGlyph }: { coverage: LanguageCoverage; project: FontProject } & LanguagesViewProps) {
  const [count, setCount] = useState(LETTERS_AT_ONCE);
  const [hidesPresent, setHidesPresent] = useState(false);
  const lacking = useMemo(() => new Set(missing), [missing]);
  const letters = hidesPresent ? missing : language.letters;
  const total = language.letters.length;
  return (
    <>
      <p>
        {missing.length === 0 ? `All ${total} letters are in the font.` : `${missing.length} of ${total} ${missing.length === 1 ? "letters is" : "letters are"} missing.`}
        {missing.length > 0 && missing.length < total && (
          <button type="button" className="ai-warning-link" onClick={() => setHidesPresent(!hidesPresent)}>
            {hidesPresent ? "Show All" : "Show Missing Only"}
          </button>
        )}
      </p>
      <div className="ai-language-letters">
        {letters.slice(0, count).map((cp) => {
          const name = glyphNameForCharacter(project, cp) ?? glyphNameForCodepoint(cp);
          const isMissing = lacking.has(cp);
          const picture = GlyphPicture({ project, glyphName: name, height: 20 });
          const what = isMissing ? "is missing: a click opens an artboard for it" : picture ? "opens its artboard" : "is put together from its parts: a click opens an artboard for a drawing of its own";
          return (
            <button key={cp} type="button" className={isMissing ? "is-missing" : picture ? "" : "is-from-parts"} aria-label={`${String.fromCodePoint(cp)} ${name}${isMissing ? ", missing" : ""}`} title={`${hexOf(cp)} ${name} ${what}`} onClick={() => onOpenGlyph(name, String.fromCodePoint(cp), cp)}>
              {picture ?? shown(cp)}
            </button>
          );
        })}
      </div>
      {letters.length > count && (
        <button type="button" className="ai-warning-link" onClick={() => setCount(count + LETTERS_AT_ONCE)}>
          {`Show ${Math.min(LETTERS_AT_ONCE, letters.length - count)} More of ${letters.length - count}`}
        </button>
      )}
    </>
  );
}

export function LanguagesView({ onOpenGlyph }: LanguagesViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const [isSearching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<(typeof SHOWS)[number]>("all");
  const [openTag, setOpenTag] = useState<string | null>(null);

  const languages = useMemo(() => projectLanguages(project, generateFeatures(project)), [project]);
  const rows = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return languages.filter(({ language, missing, share }) => {
      if (show === "complete" && missing.length > 0) return false;
      if (show === "partly" && (missing.length === 0 || share === 0)) return false;
      if (!wanted) return true;
      const words = [language.name, language.tag, language.script, ...language.countries.map(countryName)];
      return words.some((word) => word.toLowerCase().includes(wanted));
    });
  }, [languages, query, show]);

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
                  title={[language.name, language.countries.map(countryName).join(", ")].filter(Boolean).join(": ")}
                  onClick={() => setOpenTag(isOpen ? null : language.tag)}
                >
                  <span className="ai-term-ln">{i + 1}</span>
                  <span className="ai-term-label" style={{ color: missing.length === 0 || isOpen ? "var(--ink-ff)" : "var(--ink-bd)" }}>
                    {language.name}
                  </span>
                  <span style={{ textAlign: "right", color: missing.length === 0 ? "var(--ink-ff)" : "var(--ink-88)" }}>{percent(row)}</span>
                </div>
                {isOpen && (
                  <div className="ai-language-detail">
                    <LanguageLetters coverage={row} project={project} onOpenGlyph={onOpenGlyph} />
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
        <button type="button" className="ai-flat-icon-btn" title="Build All Accented Letters" aria-label="Build Accented Letters" onClick={() => buildAccents(project, dispatch)}>
          <Icon name="accents" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
