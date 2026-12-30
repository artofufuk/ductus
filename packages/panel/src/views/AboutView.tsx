import { useEffect, useRef, useState } from "react";
import { ReleasePicture } from "../components/UpdateCard";
import { reasonOf } from "../lib/alert";
import { copyText } from "../lib/clipboard";
import { hostVersion } from "../lib/cep";
import { onPanelMessage, tellPanels, type AboutSection } from "../lib/panel-messages";
import { SHORTCUTS } from "../lib/shortcuts";
import { checkForUpdates, isNewer, openPage, releaseHistory, type ReleaseNote } from "../lib/updates";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { BUILD, VERSION } from "../lib/version";

const SECTIONS: readonly [AboutSection, string][] = [
  ["overview", "Overview"],
  ["news", "What\u2019s New"],
  ["guide", "Quick Guide"],
  ["shortcuts", "Shortcuts"]
];

const GUIDE: readonly (readonly [title: string, text: string])[] = [
  ["Begin", "Click a letter in the sheet. It gets an artboard with its guides. Draw in black, without strokes, from the baseline up."],
  ["Bring a font", "Open Font… reads OTF, TTF, WOFF2, UFO, designspace and Glyphs files. Letters are placed on artboards, and the rest of a large font stays in the panel."],
  ["Space and kern", "Spacing sets the sides of letters. The stage at the bottom kerns pairs: drag a letter, or use the arrow keys. Hinting is in the same place."],
  ["Accents and languages", "Anchors say where marks go. Build All in Diacritics makes the letters whose parts are there. Languages shows which letters a language still lacks."],
  ["Weights", "Masters adds a bold or slanted drawing of all letters. Styles between them are made by themselves when their points match."],
  ["Look for mistakes", "Problems leads to the letter and says what to do. Notes keeps what the team says about it."],
  ["Save", "Save Project in the menu of the panel keeps everything in one file. The Illustrator document has the font, too, once it is saved."],
  ["Export", "Export Font… writes OTF, TTF and WOFF2, also as one variable font. Checks shows what is critical before you do."]
];

function Overview() {
  const [copied, setCopied] = useState("");
  const host = hostVersion();
  const facts = [["Version", BUILD], ["Illustrator", host ?? "Not running in Illustrator"], ["Browser engine", /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? "Unknown"]] as const;
  return (
    <>
      <h1>Ductus</h1>
      <p>Type design inside Adobe Illustrator: letters on artboards, spacing, kerning, OpenType features, variable fonts and export.</p>
      <dl className="ai-about-facts">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="ai-about-links">
        <button type="button" className="ai-dialog-button" onClick={() => void checkForUpdates()}>
          Check for Updates…
        </button>
        <button type="button" className="ai-dialog-button" title="For a report about something that does not work" onClick={() => void copyText(facts.map((fact) => fact.join(": ")).join("\n"), "Copied").then(setCopied)}>
          {copied || "Copy Versions"}
        </button>
      </div>
      <p className="ai-about-links">
        <button type="button" className="ai-warning-link" onClick={() => openPage("project")}>
          Project on GitHub
        </button>
        <button type="button" className="ai-warning-link" onClick={() => openPage("issues")}>
          Report a Problem
        </button>
        <button type="button" className="ai-warning-link" onClick={() => openPage("license")}>
          License
        </button>
      </p>
    </>
  );
}

/** Releases with what each has brought. They are asked for only when somebody looks here. */
function News({ wanted }: { wanted: string }) {
  const [notes, setNotes] = useState<readonly ReleaseNote[]>([]);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [trouble, setTrouble] = useState("");
  const [isLoading, setLoading] = useState(true);
  const [chosen, setChosen] = useState(wanted);
  useEffect(() => setChosen(wanted), [wanted]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setTrouble("");
    releaseHistory(page, controller.signal)
      .then((found) => {
        if (controller.signal.aborted) return;
        setNotes((known) => [...known, ...found.notes.filter(({ version }) => !known.some((own) => own.version === version))]);
        setHasMore(found.hasMore);
        setLoading(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setTrouble(reasonOf(error));
        setLoading(false);
      });
    return () => controller.abort();
  }, [page, attempt]);

  const shown = notes.find(({ version }) => version === chosen) ?? notes.find(({ version }) => version === VERSION) ?? notes[0];
  return (
    <div className="ai-about-news">
      <div className="ai-about-versions">
        <div role="listbox" aria-label="Versions">
          {notes.map(({ version }) => (
            <button key={version} type="button" role="option" aria-selected={version === shown?.version} className={version === shown?.version ? "is-active" : ""} onClick={() => setChosen(version)}>
              {version}
              {version === VERSION ? <small>Installed</small> : isNewer(version, VERSION) ? <small>New</small> : null}
            </button>
          ))}
        </div>
        {hasMore && (
          <button type="button" className="ai-warning-link" disabled={isLoading} onClick={() => setPage(page + 1)}>
            Older Versions
          </button>
        )}
        <button type="button" className="ai-warning-link" onClick={() => openPage("releases")}>
          All on GitHub
        </button>
      </div>
      <article className="ai-about-notes" aria-live="polite">
        {isLoading && notes.length === 0 && <p>Asking GitHub for the versions…</p>}
        {trouble && (
          <p>
            {`${trouble} You have ${BUILD}. `}
            <button type="button" className="ai-warning-link" onClick={() => setAttempt(attempt + 1)}>
              Try Again
            </button>
          </p>
        )}
        {shown && (
          <>
            <h2>{`Ductus ${shown.version}`}</h2>
            <ReleasePicture key={shown.version} note={shown} className="ai-about-picture" />
            <div className="ai-about-text">{shown.text || "This version came without notes."}</div>
          </>
        )}
      </article>
    </div>
  );
}

/** What Ductus is, what is new, how to begin, and the keys. Only the versions need a connection. */
export function AboutView() {
  useIllustratorTheme();
  const [section, setSection] = useState<AboutSection>(() => (new URLSearchParams(window.location.search).get("section") as AboutSection | null) ?? "overview");
  const [version, setVersion] = useState("");
  const body = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const stop = onPanelMessage((message) => {
      if (message.type !== "about") return;
      setSection(message.section);
      setVersion(message.version ?? "");
    });
    // The panel that has opened this window tells what it is for
    tellPanels({ type: "aboutOpened" });
    return stop;
  }, []);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [section]);
  useEffect(() => {
    const onKey = ({ key }: KeyboardEvent) => key === "Escape" && window.__adobe_cep__?.closeExtension?.();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="ai-about">
      <nav aria-label="Sections">
        {SECTIONS.map(([id, name]) => (
          <button key={id} type="button" aria-current={section === id ? "page" : undefined} className={section === id ? "is-active" : ""} onClick={() => setSection(id)}>
            {name}
          </button>
        ))}
      </nav>
      <div ref={body} className={`ai-about-body ${section === "news" ? "is-split" : ""}`}>
        {section === "overview" && <Overview />}
        {section === "news" && <News wanted={version} />}
        {section === "guide" && (
          <>
            <h1>Quick Guide</h1>
            <ol className="ai-about-guide">
              {GUIDE.map(([title, text]) => (
                <li key={title}>
                  <strong>{title}</strong> {text}
                </li>
              ))}
            </ol>
          </>
        )}
        {section === "shortcuts" && (
          <>
            <h1>Shortcuts</h1>
            <p>They work in the panels of Ductus and change no shortcut of Illustrator.</p>
            {SHORTCUTS.map(({ title, where, keys }) => (
              <section key={title}>
                <h2>{title}</h2>
                <p className="ai-parts-head">{where}</p>
                <dl className="ai-about-keys">
                  {keys.map(([combination, what]) => (
                    <div key={combination}>
                      <dt>{combination}</dt>
                      <dd>{what}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
