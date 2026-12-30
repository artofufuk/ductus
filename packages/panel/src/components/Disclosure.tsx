import React, { useId, useState } from "react";

interface DisclosureProps {
  title: string;
  /** What is in it, in a word, such as how many. */
  note?: string;
  isOpenAtFirst?: boolean;
  onToggle?: (isOpen: boolean) => void;
  children: React.ReactNode;
}

/** A part of a panel that opens below its title. What is in it is there only while it is open. */
export function Disclosure({ title, note, isOpenAtFirst = false, onToggle, children }: DisclosureProps) {
  const [isOpen, setOpen] = useState(isOpenAtFirst);
  const id = useId();
  return (
    <section className="ai-disclosure">
      <button
        type="button"
        className="ai-disclosure-title"
        aria-label={title}
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => {
          setOpen(!isOpen);
          onToggle?.(!isOpen);
        }}
      >
        <svg width="7" height="7" viewBox="0 0 7 7" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true" style={{ transform: isOpen ? "rotate(90deg)" : undefined }}>
          <path d="M2 .8l3 2.7-3 2.7" />
        </svg>
        <span>{title}</span>
        {note && <span className="ai-disclosure-note">{note}</span>}
      </button>
      {isOpen && (
        <div id={id} className="ai-disclosure-body">
          {children}
        </div>
      )}
    </section>
  );
}
