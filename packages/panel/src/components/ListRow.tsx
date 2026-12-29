import type { CSSProperties, KeyboardEvent, ReactNode } from "react";

interface ListRowProps {
  selected: boolean;
  focusable: boolean;
  className?: string;
  style?: CSSProperties;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}

/** Keyboard-navigable listbox row with roving tabIndex and arrow/Enter support. */
export function ListRow({ selected, focusable, className, style, title, onClick, children }: ListRowProps) {
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const parent = e.currentTarget.parentElement;
    if (!parent) return;
    const siblings: HTMLElement[] = [];
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === 1 && (node as HTMLElement).getAttribute("role") === "option") {
        siblings.push(node as HTMLElement);
      }
    }
    const index = siblings.indexOf(e.currentTarget);
    if (index < 0 || siblings.length === 0) return;
    e.preventDefault();
    const target =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? siblings.length - 1
          : e.key === "ArrowDown"
            ? Math.min(siblings.length - 1, index + 1)
            : Math.max(0, index - 1);
    siblings[target]?.focus();
  };

  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={focusable ? 0 : -1}
      className={`ai-term-row ${selected ? "is-selected" : ""}${className ? ` ${className}` : ""}`}
      style={style}
      title={title}
      onClick={onClick}
      onKeyDown={handleKeyDown}
    >
      {children}
    </div>
  );
}
