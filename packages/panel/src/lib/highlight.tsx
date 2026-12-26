import React from "react";

/** The text with what was searched for marked in it. */
export function highlightText(text: string, query: string): React.ReactNode {
  const wanted = query.trim();
  if (!wanted) return text;
  const parts = text.split(new RegExp(`(${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="ai-fea-match">
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}
