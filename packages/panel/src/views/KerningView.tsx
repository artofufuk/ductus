import { autoKernProject, kernedPair, kerningCode, kernPair, setKerningException, setKerningPair } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { useEffect, useMemo, useState } from "react";
import { KerningClasses } from "../components/KerningClasses";
import { KernMasterSelect } from "../components/KernMasterSelect";
import { copyText } from "../lib/clipboard";
import { useKernMaster } from "../lib/kern-master";
import { useStableCallback } from "../lib/use-stable-callback";
import { useStudio } from "../state/project-store";
import { NewPair, PairSearch } from "./kerning/PairForms";
import { PairList } from "./kerning/PairList";
import { displayPairs, kernedGlyphs, matchingPairs, pairKey, shortLabel, sideOf } from "./kerning/pairs";
import { PairTools } from "./kerning/PairTools";

const TABS = [["pairs", "Pairs"], ["classes", "Classes"]] as const;
type Tab = (typeof TABS)[number][0];

interface KerningViewProps {
  selectedSequence?: string[];
  onSelectPair?: (left: string, right: string) => void;
}

/** The pairs and the classes of the master that is kerned. */
export function KerningView(props: KerningViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const { masterId } = useKernMaster(project);
  const [tab, setTab] = useState<Tab>("pairs");
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <KernMasterSelect className="ai-kern-master" />
      <div className="ai-subtabs ai-subtabs--list" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`ai-subtab ${tab === id ? "is-active" : ""}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === "classes" ? <KerningClasses project={project} masterId={masterId} onChange={(next, message) => dispatch({ type: "COMMIT_PROJECT", project: next, message })} /> : <Pairs {...props} />}
    </div>
  );
}

const NOBODY: string[] = [];

function Pairs({ selectedSequence = NOBODY, onSelectPair }: KerningViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const { masterId, view } = useKernMaster(project);
  const [search, setSearch] = useState<string | null>(null);
  const [isAdding, setAdding] = useState(false);
  const [chosenKey, setChosenKey] = useState("");
  /** Offered pairs that somebody does not want to see. */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  const query = search?.trim() ?? "";
  const letters = useMemo(() => kernedGlyphs(project.glyphs), [project.glyphs]);
  const all = useMemo(() => displayPairs(view, letters, selectedSequence), [view, letters, selectedSequence]);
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
    commit(kernPair(project, first, second, value, masterId), `${shortLabel(project.glyphs, first)}/${shortLabel(project.glyphs, second)}: ${value}`);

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
    if (view.kerning.some((own) => own.left === active.left && own.right === active.right)) commit(setKerningPair(project, active.left, active.right, 0, masterId), `Reset ${active.leftChar}/${active.rightChar}`);
    else setHidden((keys) => new Set([...keys, active.key]));
  };
  const autoKern = () => {
    const { project: next, pairsAdded } = autoKernProject(project, { masterId });
    if (pairsAdded > 0) commit(next);
  };
  const toggleException = () => {
    if (active && kerned) commit(setKerningException(project, active.left, active.right, !kerned.isException, masterId), kerned.isException ? "With their classes" : "Apart from their classes");
  };
  const copyCode = () => {
    const code = kerningCode(view);
    if (code === "") report("There is no kerning yet");
    else void copyText(code, "Copied kerning FEA").then(report);
  };

  return (
    <>
      {search !== null && <PairSearch query={search} onChange={setSearch} onClose={() => setSearch(null)} />}
      {isAdding && <NewPair onAdd={addPair} onClose={() => setAdding(false)} />}
      <PairList pairs={pairs} activeKey={activeKey} query={query} onActivate={setChosenKey} onKern={(pair, value) => kern(pair.left, pair.right, value)} />
      <PairTools
        isSearching={search !== null}
        isAdding={isAdding}
        hasPair={active !== null}
        kerned={kerned}
        onToggleSearch={() => setSearch((own) => (own === null ? "" : null))}
        onToggleAdding={() => setAdding((v) => !v)}
        onAutoKern={autoKern}
        onToggleException={toggleException}
        onCopy={copyCode}
        onRemove={removePair}
      />
    </>
  );
}
