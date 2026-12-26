
import React from "react";

interface FactTableProps {
  techRows: { key: string; val: string; tone: string; }[];
}

/** What there is to know about the letter that is worked on. */
export function FactTable({ techRows }: FactTableProps) {
  return (
    <div
      className="ai-term-box ai-term-box--right-gutter ai-mono"
      style={{ ["--rg-w" as string]: "86px" }}
    >
      {techRows.map((row, idx) => (
        <div
          key={row.key}
          className="ai-term-row"
          style={{
            gridTemplateColumns: "25px minmax(0, 1fr) 87px",
            paddingRight: 0,
            cursor: "default"
          }}
        >
          <span className="ai-term-ln">{idx + 1}</span>
          <span className="ai-term-label" style={{ color: "var(--ink-a8)" }}>
            {row.key}
          </span>
          <span className="ai-term-rg" style={{ color: row.tone, fontSize: 10 }}>
            {row.val}
          </span>
        </div>
      ))}
    </div>
  );
}
