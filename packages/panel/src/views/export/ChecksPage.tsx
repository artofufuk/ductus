import { SeverityIcon } from "../../components/Icons";
import { ListRow } from "../../components/ListRow";
import type { ExportCheck } from "../../lib/export-checks";

/** So many are listed. The Problems panel has all of them. */
const MOST_LISTED = 200;
const NAMES = { critical: "Critical", suggestion: "Suggestion" } as const;

/** What was found, the critical things first. One that is about a letter leads to it. */
export function ChecksPage({ checks, onShowGlyph }: { checks: readonly ExportCheck[]; onShowGlyph: (name: string) => void }) {
  if (checks.length === 0) return <p className="ai-empty-note">Nothing was found that stands in the way.</p>;
  return (
    <div role="listbox" aria-label="Checks" className="ai-export-checks">
      {checks.slice(0, MOST_LISTED).map(({ level, text, letter, glyphName }, i) => (
        <ListRow
          key={i}
          selected={false}
          focusable={i === 0}
          style={{ gridTemplateColumns: "18px 66px 30px minmax(0, 1fr)", padding: "0 8px", cursor: glyphName ? "pointer" : "default" }}
          title={glyphName ? `Go to ${glyphName}` : text}
          onClick={() => glyphName && onShowGlyph(glyphName)}
        >
          <SeverityIcon severity={level === "critical" ? "error" : "warning"} width={12} height={11} label={NAMES[level]} />
          <span>{NAMES[level]}</span>
          <strong className="ai-term-label">{letter}</strong>
          <span className="ai-term-label">{text}</span>
        </ListRow>
      ))}
      {checks.length > MOST_LISTED && <p className="ai-parts-head">{`and ${checks.length - MOST_LISTED} more in the Problems panel`}</p>}
    </div>
  );
}
