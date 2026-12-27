import React from "react";

interface AddCharacterBarProps {
  text: string;
  onChange: (text: string) => void;
  onAdd: () => void;
  onClose: () => void;
}

/** A field for a character that the sheet does not list. */
export function AddCharacterBar({ text, onChange, onAdd, onClose }: AddCharacterBarProps) {
  return (
    <div className="ai-inline-add-bar">
      <input
        className="ai-form-input"
        style={{ flex: 1, minWidth: 0 }}
        autoFocus
        placeholder="Type any char in the world or U+XXXX (Enter)..."
        value={text}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onAdd();
          if (e.key === "Escape") onClose();
        }}
      />
      <button type="button" className="ai-kern-chip" style={{ padding: "0 10px", cursor: "pointer", flexShrink: 0 }} onClick={onAdd}>
        Add
      </button>
    </div>
  );
}
