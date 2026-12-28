import React, { useMemo } from "react";
import type { FontProject, QADiagnostic } from "@ductus/shared";
import { UNICODE_BLOCKS } from "../data/unicode-blocks";
import { filtersInUse, SHEET_FILTERS } from "../lib/letters";
import type { GlyphSlot } from "../views/GlyphsView";
import { CodepointReadout, type HoverListener } from "./CodepointReadout";
import { LettersMenu } from "./LettersMenu";
import { MenuSelect, type MenuOption } from "./MenuSelect";
import { WarningsMenu } from "./WarningsMenu";

/** Blocks that a new group in the list begins with. */
const FIRST_OF_GROUP = new Set([2, 7, 19]);

interface TopBarProps {
  glyphs: FontProject["glyphs"];
  /** The block of Unicode or the list that the sheet shows. */
  blockId: string;
  onChangeBlock: (id: string) => void;
  selectedSlot: GlyphSlot | null;
  chosenNames: readonly string[];
  onChosenDeleted: () => void;
  message: string;
  hoverListener: React.RefObject<HoverListener | null>;
  warnings: readonly QADiagnostic[];
  onShowProblems: () => void;
}

/** What the sheet shows, the letter that is pointed at, commands for the chosen letters, and warnings. */
export function TopBar({ glyphs, blockId, onChangeBlock, selectedSlot, chosenNames, onChosenDeleted, message, hoverListener, warnings, onShowProblems }: TopBarProps) {
  const usedFilters = useMemo(() => filtersInUse(glyphs), [glyphs]);
  const blocks: MenuOption[] = useMemo(
    () => [
      ...UNICODE_BLOCKS.map(({ id, label }, i) => ({ value: id, label, dividerBefore: FIRST_OF_GROUP.has(i) })),
      // Only labels that some letter has
      ...SHEET_FILTERS.filter((filter) => filter.id === blockId || usedFilters.includes(filter)).map(({ id, label }, i) => ({ value: id, label, dividerBefore: i === 0 }))
    ],
    [usedFilters, blockId]
  );

  return (
    <header className="ai-native-topbar">
      <div className="ai-row" style={{ flex: 1, minWidth: 0 }}>
        <span style={{ color: "var(--ai-text-muted)", fontSize: 11, minWidth: 33 }}>Show:</span>
        <MenuSelect value={blockId} options={blocks} onChange={onChangeBlock} width={148} />
        <CodepointReadout selectedSlot={selectedSlot} message={message} hoverListener={hoverListener} />
      </div>
      <LettersMenu names={chosenNames.length > 0 ? [...chosenNames] : selectedSlot ? [selectedSlot.name] : []} onDeleted={onChosenDeleted} />
      <WarningsMenu warnings={warnings} onShowProblems={onShowProblems} />
    </header>
  );
}
