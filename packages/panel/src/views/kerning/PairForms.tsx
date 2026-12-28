import { useState } from "react";

const ROW = { padding: "7px 8px", borderBottom: "1px solid var(--ai-border)", alignItems: "center", gap: 6 } as const;

/** What the list is searched for. */
export function PairSearch({ query, onChange, onClose }: { query: string; onChange: (query: string) => void; onClose: () => void }) {
  return (
    <div className="ai-kern-filter-wrap" style={{ display: "flex", ...ROW }}>
      <input
        className="ai-kern-filter-input"
        autoFocus
        style={{ flex: 1, minWidth: 0 }}
        placeholder="Search pair (e.g. AV or -20)..."
        value={query}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      />
    </div>
  );
}

/** Two letters and their kerning. The form stays open when `onAdd` does not take them. */
export function NewPair({ onAdd, onClose }: { onAdd: (left: string, right: string, value: number) => boolean; onClose: () => void }) {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [value, setValue] = useState("-20");
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    if (e.key !== "Enter" || !left.trim() || !right.trim() || value.trim() === "" || Number.isNaN(Number(value))) return;
    if (onAdd(left, right, Math.round(Number(value)))) onClose();
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) 56px", ...ROW }}>
      <input className="ai-kern-val" autoFocus placeholder="A" value={left} onChange={(e) => setLeft(e.target.value)} onKeyDown={onKeyDown} />
      <input className="ai-kern-val" placeholder="V" value={right} onChange={(e) => setRight(e.target.value)} onKeyDown={onKeyDown} />
      <input type="number" className="ai-kern-val" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onKeyDown} />
    </div>
  );
}
