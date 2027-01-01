import { autoKernProject, hasManualPositioning, kernedPair, kerningCode, kernPair, setKerningException, setKerningPair, setVerticalKerningPair } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { useEffect, useMemo, useState } from "react";
import { KerningClasses } from "../components/KerningClasses";
import { KernMasterSelect } from "../components/KernMasterSelect";
import { copyText } from "../lib/clipboard";
import { useKernMaster } from "../lib/kern-master";
import { useStableCallback } from "../lib/use-stable-callback";
import { useStudio } from "../state/project-store";
import { NewPair, PairSearch } from "./kerning/PairForms";
import { PairHead } from "./kerning/PairHead";
import { PairList } from "./kerning/PairList";
import { displayPairs, kernedGlyphs, matchingPairs, pairKey, shortLabel, sideOf } from "./kerning/pairs";
import { PairTools } from "./kerning/PairTools";

interface KerningViewProps {
  selectedSequence?: string[];
  onSelectPair?: (left: string, right: string) => void;
}

/** The pairs of the master that is kerned. The classes are behind a button of the toolbar. */
export function KerningView(props: KerningViewProps) {
  const { state } = useStudio();
  const { project } = state;
  const { masterId } = useKernMaster(project);
  const [showsClasses, setShowsClasses] = useState(false);
  const [vertical, setVertical] = useState(false);
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <KernMasterSelect className="ai-kern-master" />
        <button
          type="button"
          className={`ai-flat-icon-btn ${vertical ? "is-active" : ""}`}
          title={vertical ? "Vertical Kerning (vkrn). Click for Horizontal" : "Horizontal Kerning (kern). Click for Vertical"}
          aria-label="Toggle Vertical Kerning"
          style={{ width: 22, fontSize: 10, fontWeight: 600 }}
          onClick={() => setVertical((v) => !v)}
        >
          {vertical ? "V" : "H"}
        </button>
      </div>
      {showsClasses ? (
        <>
          <button type="button" className="ai-disclosure-title ai-back-row" aria-label="Pairs" title="Back to the Pairs" onClick={() => setShowsClasses(false)}>
            <svg width="7" height="7" viewBox="0 0 7 7" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <path d="M5 .8L2 3.5l3 2.7" />
            </svg>
            <span>Classes</span>
          </button>
          <KerningClasses key={state.openedFonts} masterId={masterId} />
        </>
      ) : (
        <Pairs key={`${state.openedFonts}-${vertical ? "v" : "h"}`} {...props} vertical={vertical} onShowClasses={() => setShowsClasses(true)} />
      )}
    </div>
  );
}

const NOBODY: string[] = [];

function Pairs({ selectedSequence = NOBODY, onSelectPair, onShowClasses, vertical }: KerningViewProps & { onShowClasses: () => void; vertical: boolean }) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const { masterId, view } = useKernMaster(project);
  const modeView = useMemo(
    () => (vertical ? { ...view, kerning: view.verticalKerning ?? [], kerningClasses: view.verticalKerningClasses ?? { left: {}, right: {} } } : view),
    [view, vertical]
  );
  const [search, setSearch] = useState<string | null>(null);
  const [isAdding, setAdding] = useState(false);
  const [chosenKey, setChosenKey] = useState("");
  /** Offered pairs that somebody does not want to see. */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  const query = search?.trim() ?? "";
  const letters = useMemo(() => kernedGlyphs(project.glyphs), [project.glyphs]);
  const all = useMemo(() => displayPairs(modeView, letters, selectedSequence), [modeView, letters, selectedSequence]);
  const pairs = useMemo(() => matchingPairs(all, query).filter(({ key, isExplicit }) => isExplicit || !hidden.has(key)), [all, query, hidden]);
  const active = useMemo(() => pairs.find(({ key }) => key === chosenKey) ?? pairs.find(({ left }) => left === selectedGlyphName) ?? pairs[0] ?? null, [pairs, chosenKey, selectedGlyphName]);
  const kerned = useMemo(() => (active ? kernedPair(project, active.left, active.right, masterId) : null), [project, active, masterId]);

  // The pair stays the one that is worked on when another letter is chosen
  const activeKey = active?.key;
  useEffect(() => setChosenKey((key) => activeKey ?? key), [activeKey]);

  // It is shown in the kerning stage, too
  const selectPair = useStableCallback((left: string, right: string) => onSelectPair?.(left, right));
  const [left, right] = [active?.left, active?.right];
  useEffect(() => {
    if (left !== undefined && right !== undefined) selectPair(left, right);
  }, [left, right, selectPair]);

  const commit = (next: FontProject, message?: string) => dispatch({ type: "COMMIT_PROJECT", project: next, ...(message !== undefined && { message }) });
  const report = (message: string) => dispatch({ type: "SET_STATUS", message });
  const kern = (first: string, second: string, value: number) =>
    commit(
      vertical ? setVerticalKerningPair(project, first, second, value, masterId) : kernPair(project, first, second, value, masterId),
      `${shortLabel(project.glyphs, first)}/${shortLabel(project.glyphs, second)}: ${value}`
    );

  const addPair = (typedLeft: string, typedRight: string, value: number): boolean => {
    const [first, second] = [sideOf(project, "left", typedLeft), sideOf(project, "right", typedRight)];
    if (first === null || second === null) {
      report(`The font has no ${(first === null ? typedLeft : typedRight).trim()}`);
      return false;
    }
    kern(first, second, value);
    setChosenKey(pairKey(first, second));
    return true;
  };
  const removePair = () => {
    if (!active) return;
    if (modeView.kerning.some((own) => own.left === active.left && own.right === active.right)) {
      commit(
        vertical ? setVerticalKerningPair(project, active.left, active.right, 0, masterId) : setKerningPair(project, active.left, active.right, 0, masterId),
        `Reset ${active.leftChar}/${active.rightChar}`
      );
    } else setHidden((keys) => new Set([...keys, active.key]));
  };
  const autoKern = () => {
    // It measures the room beside letters, and would change the pairs that are not shown
    if (vertical) return report("Automatic kerning is for horizontal text");
    const { project: next, pairsAdded } = autoKernProject(project, { masterId });
    if (pairsAdded > 0) commit(next);
  };
  const toggleException = () => {
    if (active && kerned) commit(setKerningException(project, active.left, active.right, !kerned.isException, masterId), kerned.isException ? "With their classes" : "Apart from their classes");
  };
  const copyCode = () => {
    if (vertical) return report("The code of vertical kerning is in the OpenType panel");
    const code = kerningCode(view);
    if (code === "") report("There is no kerning yet");
    else void copyText(code, "Copied kerning FEA").then(report);
  };

  return (
    <>
      {hasManualPositioning(project, vertical ? "vkrn" : "kern") && (
        <div className="ai-empty-note" role="status" style={{ padding: "4px 8px", borderBottom: "1px solid var(--ai-border)", fontSize: 11 }}>
          Manual {vertical ? "vkrn" : "kern"} feature code replaces these pairs on export.
        </div>
      )}
      {active && <PairHead view={modeView} pair={active} kerned={vertical ? null : kerned} onKern={(value) => kern(active.left, active.right, value)} />}
      {search !== null && <PairSearch query={search} onChange={setSearch} onClose={() => setSearch(null)} />}
      {isAdding && <NewPair onAdd={addPair} onClose={() => setAdding(false)} />}
      <PairList pairs={pairs} activeKey={activeKey} query={query} onActivate={setChosenKey} onKern={(pair, value) => kern(pair.left, pair.right, value)} />
      <PairTools
        isSearching={search !== null}
        isAdding={isAdding}
        hasPair={active !== null}
        kerned={vertical ? null : kerned}
        onToggleSearch={() => setSearch((own) => (own === null ? "" : null))}
        onToggleAdding={() => setAdding((v) => !v)}
        onAutoKern={autoKern}
        onToggleException={toggleException}
        onShowClasses={onShowClasses}
        onCopy={copyCode}
        onRemove={removePair}
      />
    </>
  );
}
