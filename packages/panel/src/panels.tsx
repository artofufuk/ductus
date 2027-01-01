/** The panels beside the letters. Each can stand in a drawer of the main panel, or be a panel of its own in Illustrator. */
import React, { lazy, Suspense } from "react";
import type { FontProject } from "@ductus/shared";
import type { MasterAction } from "./lib/panel-messages";

const loaders: (() => Promise<unknown>)[] = [];
const lazyView = <Name extends string, Props>(load: () => Promise<Record<Name, React.ComponentType<Props>>>, name: Name) => {
  loaders.push(load);
  return lazy(() => load().then((module) => ({ default: module[name] as React.ComponentType<Props> })));
};

const KerningView = lazyView(() => import("./views/KerningView"), "KerningView");
const MastersView = lazyView(() => import("./views/MastersView"), "MastersView");
const FeaturesView = lazyView(() => import("./views/FeaturesView"), "FeaturesView");
const OpenTypeView = lazyView(() => import("./views/OpenTypeView"), "OpenTypeView");
const NotesView = lazyView(() => import("./views/NotesView"), "NotesView");
const ProofView = lazyView(() => import("./views/ProofView"), "ProofView");
const AccentsView = lazyView(() => import("./views/AccentsView"), "AccentsView");
const AlternatesView = lazyView(() => import("./views/AlternatesView"), "AlternatesView");
const UnicodeView = lazyView(() => import("./views/UnicodeView"), "UnicodeView");
const LanguagesView = lazyView(() => import("./views/LanguagesView"), "LanguagesView");
const MetricsView = lazyView(() => import("./views/MetricsView"), "MetricsView");
const OutlineView = lazyView(() => import("./views/OutlineView"), "OutlineView");
const AnchorsView = lazyView(() => import("./views/AnchorsView"), "AnchorsView");
const DiagnosticsView = lazyView(() => import("./views/DiagnosticsView"), "DiagnosticsView");

export interface PanelActions {
  /** Goes to an artboard or makes one. A panel that just added the glyph can pass the font before the next render. */
  openGlyph: (name: string, character: string, unicode: number | null, font?: FontProject) => void;
  showGlyph: (name: string) => void;
  selectPair: (left: string, right: string) => void;
  /** Puts the letters of a master on the artboards, draws them again, or deletes it. */
  master: (action: MasterAction, masterId: string) => void;
  /** Shows the letters of the stage with their hints, and opens it. */
  openHinting: () => void;
  /** Opens the export dialog, as the button of the main panel does. */
  exportFont: () => void;
  /** Letters chosen in the sheet, whose pairs the kerning list shows. */
  chosenNames?: string[];
}

interface Panel {
  title: string;
  render: (actions: PanelActions) => React.ReactNode;
  /** Works before the font has a glyph. */
  worksWithoutGlyphs?: boolean;
}

/** By the name that the extension in cep/CSXS/manifest.xml has at its end. */
export const PANELS = {
  unicode: { title: "Unicode", render: ({ openGlyph }) => <UnicodeView onOpenGlyph={openGlyph} /> },
  accents: { title: "Diacritics", render: ({ openGlyph }) => <AccentsView onOpenGlyph={openGlyph} />, worksWithoutGlyphs: true },
  alternates: { title: "Ligatures", render: ({ openGlyph }) => <AlternatesView onOpenGlyph={openGlyph} />, worksWithoutGlyphs: true },
  languages: { title: "Languages", render: ({ openGlyph }) => <LanguagesView onOpenGlyph={openGlyph} />, worksWithoutGlyphs: true },
  outline: { title: "Outline", render: ({ chosenNames }) => <OutlineView chosenNames={chosenNames} /> },
  anchors: { title: "Anchors", render: () => <AnchorsView /> },
  metrics: { title: "Metrics", render: ({ chosenNames }) => <MetricsView chosenNames={chosenNames} /> },
  kerning: { title: "Kerning", render: ({ chosenNames, selectPair }) => <KerningView selectedSequence={chosenNames} onSelectPair={selectPair} /> },
  proof: { title: "Proof", render: () => <ProofView /> },
  masters: { title: "Masters", render: ({ master, openHinting }) => <MastersView onMaster={master} onOpenHinting={openHinting} />, worksWithoutGlyphs: true },
  features: { title: "OpenType Features", render: () => <OpenTypeView />, worksWithoutGlyphs: true },
  info: { title: "Metadata", render: ({ exportFont }) => <FeaturesView onExport={exportFont} />, worksWithoutGlyphs: true },
  problems: { title: "Problems", render: ({ showGlyph, openGlyph }) => <DiagnosticsView onSelectGlyph={showGlyph} onOpenGlyph={openGlyph} />, worksWithoutGlyphs: true },
  notes: { title: "Notes", render: ({ showGlyph }) => <NotesView onSelectGlyph={showGlyph} /> }
} satisfies Record<string, Panel>;

export type PanelView = keyof typeof PANELS;

export const isPanelView = (view: string | null): view is PanelView => view !== null && view in PANELS;
export const panelOf = (view: PanelView): Panel => PANELS[view];

export function PanelContent({ view, actions }: { view: PanelView; actions: PanelActions }) {
  return (
    <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
      <Suspense fallback={null}>{panelOf(view).render(actions)}</Suspense>
    </div>
  );
}

/** Loads what the drawers show, so that one opens with its content and not empty at first. */
export const loadPanels = () => loaders.forEach((load) => void load().catch(() => {}));
