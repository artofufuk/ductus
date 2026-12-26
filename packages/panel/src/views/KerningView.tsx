import React, { useEffect, useMemo, useState } from "react";
import { Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import {
  autoKernProject,
  getKerningValue,
  kernedPair,
  kernPair,
  setKerningException,
  setKerningPair,
  withoutKerningOf
} from "@ductus/font-engine";
import {
  deleteGlyphArtboardInIllustrator,
  isRunningInIllustrator
} from "../lib/cep";
import { KerningClasses } from "../components/KerningClasses";
import { KernMasterSelect } from "../components/KernMasterSelect";
import { useKernMaster } from "../lib/kern-master";
import { useStudio } from "../state/project-store";

interface KerningViewProps {
  selectedSequence?: string[];
  onSelectPair?: (left: string, right: string) => void;
}

interface DisplayPair {
  left: string;
  right: string;
  leftChar: string;
  rightChar: string;
  value: number;
  isExplicit: boolean;
}

function highlightText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="ai-fea-match">
        {p}
      </mark>
    ) : (
      <React.Fragment key={i}>{p}</React.Fragment>
    )
  );
}

/** Classes, letters, then figures and punctuation; marks, which nobody kerns by hand, come last. */
const rankOf = (label: string) => (label.startsWith("@") && label.length > 1 ? 0 : /^\p{L}/u.test(label) ? 1 : /^[\p{N}\p{P}\p{S}]/u.test(label) ? 2 : 3);
const inReadingOrder = (a: string, b: string) => rankOf(a) - rankOf(b) || a.localeCompare(b);

export function KerningView({ selectedSequence = [], onSelectPair }: KerningViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const { masterId, view } = useKernMaster(project);

  const [tab, setTab] = useState<"pairs" | "classes">("pairs");
  const [showFilter, setShowFilter] = useState(false);
  const [pairFilter, setPairFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [activeKey, setActiveKey] = useState<string>("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftVal, setDraftVal] = useState<string>("");
  const [hiddenKeys, setHiddenKeys] = useState<Record<string, boolean>>({});
  const [newPairLeft, setNewPairLeft] = useState("");
  const [newPairRight, setNewPairRight] = useState("");
  const [newPairVal, setNewPairVal] = useState("-20");

  const activeQuery = showFilter ? pairFilter.trim() : "";

  const shortLabel = (s: string) => {
    if (s.startsWith("@MMK_L_") || s.startsWith("@MMK_R_")) {
      return `@${s.replace(/^@MMK_[LR]_/, "")}`;
    }
    const g = project.glyphs[s];
    if (g?.character) return g.character;
    return s;
  };

  // Include ALL open/created glyph artboards automatically (even before contours are drawn)
  const openGlyphs = useMemo(() => {
    return Object.values(project.glyphs)
      .filter((g) => g.name !== ".notdef" && g.name !== "space")
      .sort((a, b) => {
        return inReadingOrder(a.character ?? a.name, b.character ?? b.name);
      });
  }, [project.glyphs]);

  // Combine multi-selected sequence pairs + explicit kerning pairs + auto-generated pairs
  const allPairs = useMemo<DisplayPair[]>(() => {
    const map = new Map<string, DisplayPair>();

    if (selectedSequence.length >= 2) {
      for (let i = 0; i < selectedSequence.length - 1; i++) {
        const l = selectedSequence[i];
        const r = selectedSequence[i + 1];
        const key = `${l}|${r}`;
        if (!map.has(key)) {
          map.set(key, {
            left: l,
            right: r,
            leftChar: shortLabel(l),
            rightChar: shortLabel(r),
            value: getKerningValue(view, l, r).value,
            isExplicit: true
          });
        }
      }
      return Array.from(map.values());
    }

    for (const p of view.kerning) {
      const key = `${p.left}|${p.right}`;
      map.set(key, {
        left: p.left,
        right: p.right,
        leftChar: shortLabel(p.left),
        rightChar: shortLabel(p.right),
        value: p.value,
        isExplicit: true
      });
    }

    const maxAuto = 300;
    let added = 0;
    for (let i = 0; i < openGlyphs.length && added < maxAuto; i++) {
      for (let j = 0; j < openGlyphs.length && added < maxAuto; j++) {
        const l = openGlyphs[i];
        const r = openGlyphs[j];
        const key = `${l.name}|${r.name}`;
        if (!map.has(key)) {
          map.set(key, {
            left: l.name,
            right: r.name,
            leftChar: l.character ?? l.name,
            rightChar: r.character ?? r.name,
            value: getKerningValue(view, l.name, r.name).value,
            isExplicit: false
          });
          added++;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      return inReadingOrder(a.leftChar, b.leftChar) || inReadingOrder(a.rightChar, b.rightChar);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, openGlyphs, selectedSequence]);

  const visiblePairs = useMemo(() => {
    const q = activeQuery.toLowerCase();
    return allPairs.filter((p) => {
      const key = `${p.left}|${p.right}`;
      if (hiddenKeys[key] && !p.isExplicit) return false;
      if (!q) return true;
      return (
        p.leftChar.toLowerCase().includes(q) ||
        p.rightChar.toLowerCase().includes(q) ||
        p.left.toLowerCase().includes(q) ||
        p.right.toLowerCase().includes(q) ||
        `${p.leftChar}${p.rightChar}`.toLowerCase().includes(q) ||
        `${p.leftChar}/${p.rightChar}`.toLowerCase().includes(q) ||
        String(p.value).includes(q)
      );
    });
  }, [allPairs, activeQuery, hiddenKeys]);

  useEffect(() => {
    if (visiblePairs.length === 0) return;
    if (activeKey && visiblePairs.some((p) => `${p.left}|${p.right}` === activeKey)) {
      return;
    }
    const matching = visiblePairs.find((p) => p.left === selectedGlyphName);
    const pick = matching ?? visiblePairs[0];
    setActiveKey(`${pick.left}|${pick.right}`);
  }, [visiblePairs, activeKey, selectedGlyphName]);

  const activePair = useMemo(() => {
    return visiblePairs.find((p) => `${p.left}|${p.right}` === activeKey) ?? visiblePairs[0] ?? null;
  }, [visiblePairs, activeKey]);

  const activeKern = useMemo(() => (activePair ? kernedPair(project, activePair.left, activePair.right, masterId) : null), [project, activePair, masterId]);

  // Sync active pair to the inline bottom KerningStage (never opens a separate Illustrator artboard)
  useEffect(() => {
    if (!activePair || !onSelectPair) return;
    onSelectPair(activePair.left, activePair.right);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePair?.left, activePair?.right]);

  const updatePairValue = (left: string, right: string, nextVal: number) => {
    if (Number.isNaN(nextVal)) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: kernPair(project, left, right, Math.round(nextVal), masterId),
      message: `${shortLabel(left)}/${shortLabel(right)}: ${Math.round(nextVal)}`
    });
  };

  const commitDraftValue = (pair: DisplayPair, raw: string) => {
    setEditingKey(null);
    const n = Number(raw.trim());
    if (raw.trim() === "" || Number.isNaN(n)) return;
    if (Math.round(n) !== pair.value) {
      updatePairValue(pair.left, pair.right, n);
    }
  };

  const handleDeleteGlyphArtboard = (glyphName: string) => {
    const nextGlyphs = { ...project.glyphs };
    delete nextGlyphs[glyphName];
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...withoutKerningOf(project, [glyphName]), glyphs: nextGlyphs },
      message: `Deleted '${glyphName}' artboard`
    });
    if (isRunningInIllustrator()) {
      deleteGlyphArtboardInIllustrator({ glyphName }).catch(() => {});
    }
  };

  const removeActivePair = () => {
    if (!activePair) return;
    const key = `${activePair.left}|${activePair.right}`;
    if (activePair.left === activePair.right && !activePair.isExplicit) {
      handleDeleteGlyphArtboard(activePair.left);
      return;
    }
    if (activePair.isExplicit || activePair.value !== 0) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: setKerningPair(project, activePair.left, activePair.right, 0, masterId),
        message: `Reset ${activePair.leftChar}/${activePair.rightChar}`
      });
    } else {
      setHiddenKeys((prev) => ({ ...prev, [key]: true }));
    }
  };

  const resolvePairToken = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    const byChar = Object.values(project.glyphs).find((g) => g.character === trimmed);
    return byChar ? byChar.name : trimmed;
  };

  const handleAddPair = () => {
    const left = resolvePairToken(newPairLeft);
    const right = resolvePairToken(newPairRight);
    const val = Number(newPairVal);
    if (!left || !right || Number.isNaN(val)) return;
    updatePairValue(left, right, val);
    setActiveKey(`${left}|${right}`);
    setNewPairLeft("");
    setNewPairRight("");
    setShowAddRow(false);
  };

  const handleCopyKerningFea = () => {
    const lines = view.kerning
      .filter((p) => p.value !== 0 || p.exception)
      .map((p) => `  pos ${p.left} ${p.right} ${p.value};`);
    const text = `feature kern {\n${lines.join("\n")}\n} kern;`;
    try {
      navigator.clipboard?.writeText(text).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied kerning FEA" });
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <KernMasterSelect className="ai-kern-master" />
      <div className="ai-subtabs ai-subtabs--list" role="tablist">
        {(["pairs", "classes"] as const).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`ai-subtab ${tab === id ? "is-active" : ""}`} onClick={() => setTab(id)}>
            {id === "pairs" ? "Pairs" : "Classes"}
          </button>
        ))}
      </div>
      {tab === "classes" ? (
        <KerningClasses project={project} masterId={masterId} onChange={(next, message) => dispatch({ type: "COMMIT_PROJECT", project: next, message })} />
      ) : (
      <>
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
            placeholder="Search pair (e.g. AV or -20)..."
            value={pairFilter}
            onChange={(e) => setPairFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setPairFilter("");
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
            gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) 56px",
            gap: 6,
            padding: "7px 8px",
            borderBottom: "1px solid var(--ai-border)",
            alignItems: "center"
          }}
        >
          <input
            className="ai-kern-val"
            autoFocus
            placeholder="A"
            value={newPairLeft}
            onChange={(e) => setNewPairLeft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddPair();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <input
            className="ai-kern-val"
            placeholder="V"
            value={newPairRight}
            onChange={(e) => setNewPairRight(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddPair();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <input
            type="number"
            className="ai-kern-val"
            value={newPairVal}
            onChange={(e) => setNewPairVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddPair();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
        </div>
      )}

      {/* Full-Bleed IDE / Terminal Kerning List (matches Unicode, Ligatures, Diacritics) */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div className="ai-term-box ai-mono">
          {visiblePairs.length === 0 ? (
            <div className="ai-empty-note" style={{ fontFamily: "inherit", paddingLeft: 28 }}>
              Open glyphs on artboards or click + to add a pair.
            </div>
          ) : (
            visiblePairs.map((pair, idx) => {
              const key = `${pair.left}|${pair.right}`;
              const isSelected = activePair && `${activePair.left}|${activePair.right}` === key;
              const isEditing = editingKey === key;
              const valStr = pair.value > 0 ? `+${pair.value}` : String(pair.value);
              return (
                <div
                  key={key}
                  className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                  style={{ gridTemplateColumns: "25px minmax(0, 1fr) 56px" }}
                  onClick={() => setActiveKey(key)}
                  title={`${pair.left} / ${pair.right} · ${valStr} UPM`}
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span className="ai-term-label">
                    {highlightText(`${pair.leftChar}  ${pair.rightChar}`, activeQuery)}
                  </span>
                  {isEditing ? (
                    <input
                      type="number"
                      className="ai-term-edit ai-mono"
                      autoFocus
                      value={draftVal}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setDraftVal(e.target.value)}
                      onBlur={() => commitDraftValue(pair, draftVal)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") {
                          commitDraftValue(pair, draftVal);
                        } else if (e.key === "Escape") {
                          setEditingKey(null);
                        } else if (e.key === "ArrowUp") {
                          e.preventDefault();
                          const next = (Number(draftVal) || 0) + (e.shiftKey ? 10 : 1);
                          setDraftVal(String(next));
                          updatePairValue(pair.left, pair.right, next);
                        } else if (e.key === "ArrowDown") {
                          e.preventDefault();
                          const next = (Number(draftVal) || 0) - (e.shiftKey ? 10 : 1);
                          setDraftVal(String(next));
                          updatePairValue(pair.left, pair.right, next);
                        }
                      }}
                    />
                  ) : (
                    <span
                      className="ai-term-hex"
                      style={{
                        color:
                          pair.value !== 0
                            ? "var(--ink-ff)"
                            : isSelected
                              ? "var(--ink-d4)"
                              : "var(--ink-88)"
                      }}
                      title="Click to edit kerning value (UPM)"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveKey(key);
                        setEditingKey(key);
                        setDraftVal(String(pair.value));
                      }}
                    >
                      {highlightText(valStr, activeQuery)}
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Uniform 26px Native Footer (Filter + Add + Auto-Kern + Copy FEA + Delete/Reset) */}
      <ToolbarFooter>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Search Kerning Pairs"
          aria-label="Filter"
          onClick={() =>
            setShowFilter((v) => {
              if (v) setPairFilter("");
              return !v;
            })
          }
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
          title="Add Kerning Pair"
          aria-label="Add Pair"
          onClick={() => setShowAddRow((v) => !v)}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Kern Open Glyphs"
          aria-label="Auto Kern"
          onClick={() => {
            const res = autoKernProject(project, { masterId });
            if (res.pairsAdded > 0) {
              dispatch({ type: "COMMIT_PROJECT", project: res.project });
            }
          }}
        >
          <Icon name="autoKern" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${activeKern?.isException ? "is-active" : ""}`}
          title={activeKern?.isException ? "Kern These Two with Their Classes Again" : "Kern These Two Apart from Their Classes"}
          aria-label="Kerning Exception"
          disabled={!activeKern?.hasClass}
          onClick={() => {
            if (!activePair || !activeKern) return;
            dispatch({ type: "COMMIT_PROJECT", project: setKerningException(project, activePair.left, activePair.right, !activeKern.isException, masterId), message: activeKern.isException ? "With their classes" : "Apart from their classes" });
          }}
        >
          <Icon name={activeKern?.isException ? "unlock" : "lock"} />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Kerning FEA Rules"
          aria-label="Copy FEA"
          onClick={handleCopyKerningFea}
        >
          <Icon name="copy" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Reset / Remove Selected Pair"
          aria-label="Remove Pair"
          disabled={!activePair}
          onClick={removeActivePair}
        >
          <Icon name="trash" />
        </button>
      </ToolbarFooter>
      </>
      )}
    </div>
  );
}
