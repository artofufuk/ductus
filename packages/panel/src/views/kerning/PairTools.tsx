import type { kernedPair } from "@ductus/font-engine";
import { Icon } from "../../components/Icons";
import { ToolbarFooter } from "../../components/ToolbarFooter";

interface PairToolsProps {
  isSearching: boolean;
  isAdding: boolean;
  hasPair: boolean;
  /** How the pair that is worked on is kerned. */
  kerned: ReturnType<typeof kernedPair> | null;
  onToggleSearch: () => void;
  onToggleAdding: () => void;
  onAutoKern: () => void;
  onToggleException: () => void;
  onShowClasses: () => void;
  onCopy: () => void;
  onRemove: () => void;
}

export function PairTools({ isSearching, isAdding, hasPair, kerned, onToggleSearch, onToggleAdding, onAutoKern, onToggleException, onShowClasses, onCopy, onRemove }: PairToolsProps) {
  const isException = kerned?.isException ?? false;
  return (
    <ToolbarFooter>
      <button type="button" className={`ai-flat-icon-btn ${isSearching ? "is-active" : ""}`} title="Search Kerning Pairs" aria-label="Filter" onClick={onToggleSearch}>
        <Icon name="search" />
      </button>
      <button type="button" className={`ai-flat-icon-btn ${isAdding ? "is-active" : ""}`} title="Add Kerning Pair" aria-label="Add Pair" onClick={onToggleAdding}>
        <Icon name="plus" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Auto-Kern Open Glyphs" aria-label="Auto Kern" onClick={onAutoKern}>
        <Icon name="autoKern" />
      </button>
      <button
        type="button"
        className={`ai-flat-icon-btn ${isException ? "is-active" : ""}`}
        title={isException ? "Kern These Two with Their Classes Again" : "Kern These Two Apart from Their Classes"}
        aria-label="Kerning Exception"
        disabled={!kerned?.hasClass}
        onClick={onToggleException}
      >
        <Icon name={isException ? "unlock" : "lock"} />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Classes: Letters That Are Kerned Alike" aria-label="Classes" onClick={onShowClasses}>
        <Icon name="classes" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Copy Kerning FEA Rules" aria-label="Copy FEA" onClick={onCopy}>
        <Icon name="copy" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Reset / Remove Selected Pair" aria-label="Remove Pair" disabled={!hasPair} onClick={onRemove}>
        <Icon name="trash" />
      </button>
    </ToolbarFooter>
  );
}
