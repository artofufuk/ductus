/** The menu that Illustrator shows at the corner of the main panel. */
import { useEffect } from "react";
import { onPanelMenu, setPanelMenu, type MenuItem } from "./panel-menu";
import { useStableCallback } from "./use-stable-callback";
import { BUILD } from "./version";

export type ShellCommand = "open" | "openProject" | "saveProject" | "saveProjectAs" | "openVersion" | "recoverProject" | "export" | "add" | "sync" | "nextLetters" | "arrange" | "autofit" | "spacing" | "stageType" | "languages" | "problems" | "notes" | "info" | "removeLiveFonts" | "about" | "updates";

export interface ShellMenuState {
  hasLetters: boolean;
  /** Letters are in the font that have no artboard. */
  hasMoreLetters: boolean;
  /** Commands with a check mark. */
  checked: readonly ShellCommand[];
}

const NEEDS_LETTERS = new Set<ShellCommand>(["saveProject", "saveProjectAs", "export", "sync", "arrange", "spacing", "stageType", "notes"]);

const MENU: readonly ({ id: ShellCommand; label: string } | null)[] = [
  { id: "openProject", label: "Open Project…" },
  { id: "saveProject", label: "Save Project" },
  { id: "saveProjectAs", label: "Save Project As…" },
  { id: "openVersion", label: "Open Earlier Version…" },
  { id: "recoverProject", label: "Recover Project…" },
  null,
  { id: "open", label: "Open Font…" },
  { id: "export", label: "Export Font…" },
  null,
  { id: "add", label: "Add Character…" },
  { id: "sync", label: "Read Artboards Again" },
  { id: "nextLetters", label: "Next Glyphs on Artboards" },
  { id: "arrange", label: "Arrange Artboards" },
  { id: "autofit", label: "Fit Artboards to Glyphs" },
  null,
  { id: "spacing", label: "Spacing…" },
  { id: "stageType", label: "Type in the Kerning Stage" },
  { id: "languages", label: "Languages" },
  { id: "problems", label: "Problems" },
  { id: "notes", label: "Notes" },
  { id: "info", label: "Font Info" },
  null,
  { id: "removeLiveFonts", label: "Remove Live Fonts…" },
  null,
  { id: "about", label: "Ductus Info…" },
  { id: "updates", label: "Check for Updates…" }
];

const CHECKABLE = new Set<ShellCommand>(["autofit", "stageType", "languages", "problems", "notes", "info"]);

export function useShellMenu({ hasLetters, hasMoreLetters, checked }: ShellMenuState, commands: Record<ShellCommand, () => void>): void {
  const run = useStableCallback((id: string) => commands[id as ShellCommand]?.());
  useEffect(() => onPanelMenu(run), [run]);

  const marks = checked.join();
  useEffect(() => {
    const marked = new Set(marks.split(","));
    const items = MENU.map((item): MenuItem | null => item && {
      ...item,
      ...(NEEDS_LETTERS.has(item.id) && { disabled: !hasLetters }),
      ...(item.id === "nextLetters" && { disabled: !hasMoreLetters }),
      ...(CHECKABLE.has(item.id) && { checked: marked.has(item.id) })
    });
    // Says which build is installed, and does nothing
    setPanelMenu([...items, { id: "version", label: `Ductus ${BUILD}`, disabled: true }]);
  }, [hasLetters, hasMoreLetters, marks]);
}
