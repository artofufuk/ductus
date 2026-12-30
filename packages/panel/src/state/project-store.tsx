import React, { createContext, useContext, useEffect, useReducer, useRef } from "react";
import type { FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { artboardMasterId, correctDirection, defaultLayer, defaultMasterId, hasOutline, withLayer } from "@ductus/font-engine";
import { DEMO_PROJECT } from "../data/demo-project";
import { broadcastProjectSync, isRunningInIllustrator, onProjectRequest, requestProjectSync, subscribeProjectSync } from "../lib/cep";
import { syncGuidesInIllustrator } from "../lib/illustrator";
import { onRefusedLetters, onRevertGlyphs, onRollbackDeletes, onUnboardedLetters, withLettersBack, writeChangesBack } from "../lib/write-back";

import { LARGE_FONT } from "../lib/font-data";
import { takeOver } from "../lib/handover";
import { carriedOver, NO_HISTORY, putAwayOutlines, remember, withoutNewest, type History } from "../lib/history";
import { leaveProject, readLeftProject } from "../lib/project-file";
import { SharedProject } from "../lib/project-sync";
import { inSlices } from "../lib/slices";

const STORAGE_KEY = "ductus.project.v1";
export const BROADCAST_INTERVAL_MS = 100;
/** The outlines before an edit rest for so long, for a field that is dragged or a quick undo. */
const PUT_AWAY_AFTER_MS = 1000;
/** Requests for the font, half a second apart, before the main panel is opened. */
const ASKED_IN_VAIN = 6;

export interface SelectedNodeRef {
  contourIndex: number;
  nodeIndex: number;
}

export interface StudioState {
  project: FontProject;
  past: History;
  future: History;
  selectedGlyphName: string;
  selectedNodes: SelectedNodeRef[];
  statusMessage: string;
  /** Ends the work that the message is about, where somebody may stop it. */
  stopWork: (() => void) | null;
  /** Counts undo and redo, whose outlines have to go back to the artboards. */
  historySteps: number;
  /** Counts the fonts that were opened, one with every document. What is typed for one is not for the next. */
  openedFonts: number;
  /** Whether the last of them was an undo. */
  isUndone: boolean;
}

export type StudioAction =
  | { type: "COMMIT_PROJECT"; project: FontProject; message?: string }
  | { type: "PATCH_PROJECT"; fields: Partial<FontProject>; message?: string }
  | { type: "REPLACE_PROJECT_TRANSIENT"; project: FontProject }
  /** The same for something that may come at any time: `change` gets the font as it is by then. */
  | { type: "CHANGE_PROJECT_TRANSIENT"; change: (project: FontProject) => FontProject }
  | { type: "LOAD_PROJECT"; project: FontProject }
  | { type: "UNDO" }
  | { type: "REDO" }
  | { type: "SELECT_GLYPH"; name: string }
  | { type: "SELECT_NODES"; nodes: SelectedNodeRef[] }
  | { type: "SET_ACTIVE_MASTER"; masterId: string }
  | { type: "SET_STATUS"; message: string; stop?: () => void };

function normalizeDemoProject(raw: FontProject): FontProject {
  const glyphs: Record<string, GlyphData> = {};
  for (const [name, g] of Object.entries(raw.glyphs)) {
    const normalizedLayers: Record<string, GlyphLayer> | undefined = g.layers
      ? Object.fromEntries(
          Object.entries(g.layers).map(([mid, layer]) => [
            mid,
            { ...layer, contours: correctDirection(layer.contours) }
          ])
        )
      : undefined;
    glyphs[name] = {
      ...g,
      contours: correctDirection(g.contours),
      layers: normalizedLayers
    };
  }
  return { ...raw, glyphs };
}

export function createBlankProject(): FontProject {
  return {
    ...DEMO_PROJECT,
    id: "ductus-font",
    familyName: "My Font",
    styleName: "Regular",
    postscriptName: "MyFont-Regular",
    glyphs: {
      space: {
        name: "space",
        unicode: 0x0020,
        character: " ",
        status: "approved",
        advanceWidth: 260,
        contours: [],
        anchors: [],
        components: []
      }
    },
    kerning: [],
    kerningClasses: { left: {}, right: {} },
    // Do not inherit demo's manual `locl` rule (`sub i by i.trk;`) into a blank font.
    features: DEMO_PROJECT.features.filter((feature) => feature.tag !== "locl")
  };
}

/** All panels but the main one show its font. */
function isSecondaryPanel(): boolean {
  const view = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("view") : null;
  return view !== null;
}

function loadInitialProject(): { project: FontProject; selectedGlyphName?: string } {
  if (isRunningInIllustrator()) {
    const handed = new URLSearchParams(window.location.search).get("view") === "export" ? takeOver() : null;
    if (handed) return { project: handed };
    // Inside Adobe Illustrator, start completely blank so only glyphs drawn on artboards appear black
    return { project: createBlankProject() };
  }
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as FontProject;
        if (parsed && parsed.schemaVersion === "1.0" && parsed.glyphs) {
          return { project: parsed };
        }
      }
    } catch {
      // Ignore corrupt local storage
    }
  }
  return { project: normalizeDemoProject(DEMO_PROJECT) };
}

/** The letter that the sheet marks at first. It stays the chosen one in an empty document, where a space would have no outline to change. */
const FIRST_LETTER = "A";

/** What is chosen after a font was opened: what was before, or its first letter. */
function chosenIn({ glyphs }: FontProject, before: string): string {
  if (glyphs[before]) return before;
  const names = Object.keys(glyphs).filter((name) => name !== "space" && name !== ".notdef");
  return names.length === 0 || glyphs[FIRST_LETTER] ? FIRST_LETTER : names[0];
}

function reducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case "COMMIT_PROJECT": {
      const merged = action.project;
      const validSelection = merged.glyphs[state.selectedGlyphName]
        ? state.selectedGlyphName
        : Object.keys(merged.glyphs)[0] ?? "";
      return {
        ...state,
        project: merged,
        past: remember(state.past, state.project),
        future: NO_HISTORY,
        selectedGlyphName: validSelection,
        statusMessage: action.message ?? state.statusMessage
      };
    }
    case "PATCH_PROJECT": {
      const merged = { ...state.project, ...action.fields };
      const validSelection = merged.glyphs[state.selectedGlyphName]
        ? state.selectedGlyphName
        : Object.keys(merged.glyphs)[0] ?? "";
      return {
        ...state,
        project: merged,
        past: remember(state.past, state.project),
        future: NO_HISTORY,
        selectedGlyphName: validSelection,
        statusMessage: action.message ?? state.statusMessage
      };
    }
    case "REPLACE_PROJECT_TRANSIENT":
      return {
        ...state,
        project: action.project,
        past: carriedOver(state.past, state.project, action.project),
        future: carriedOver(state.future, state.project, action.project)
      };
    case "CHANGE_PROJECT_TRANSIENT": {
      const project = action.change(state.project);
      return project === state.project ? state : reducer(state, { type: "REPLACE_PROJECT_TRANSIENT", project });
    }
    case "LOAD_PROJECT":
      return {
        ...state,
        project: action.project,
        past: NO_HISTORY,
        future: NO_HISTORY,
        selectedNodes: [],
        statusMessage: "",
        openedFonts: state.openedFonts + 1,
        selectedGlyphName: chosenIn(action.project, state.selectedGlyphName)
      };
    case "UNDO": {
      if (!state.past.newest) return state;
      const previous = withShownMaster(state.past.newest, state.project);
      if (!previous) return { ...state, statusMessage: OTHER_MASTER_FIRST };
      return {
        ...state,
        project: previous,
        past: withoutNewest(state.past),
        future: remember(state.future, state.project),
        selectedNodes: [],
        historySteps: state.historySteps + 1,
        isUndone: true,
        statusMessage: "Undo"
      };
    }
    case "REDO": {
      if (!state.future.newest) return state;
      const next = withShownMaster(state.future.newest, state.project);
      if (!next) return { ...state, statusMessage: OTHER_MASTER_FIRST };
      return {
        ...state,
        project: next,
        past: remember(state.past, state.project),
        future: withoutNewest(state.future),
        selectedNodes: [],
        historySteps: state.historySteps + 1,
        isUndone: false,
        statusMessage: "Redo"
      };
    }
    case "SELECT_GLYPH":
      return {
        ...state,
        selectedGlyphName: action.name,
        selectedNodes: []
      };
    case "SELECT_NODES":
      return {
        ...state,
        selectedNodes: action.nodes
      };
    case "SET_ACTIVE_MASTER":
      return {
        ...state,
        project: { ...state.project, activeMasterId: action.masterId },
        selectedNodes: [],
        statusMessage: state.project.masters.find(({ id }) => id === action.masterId)?.name ?? ""
      };
    case "SET_STATUS":
      return {
        ...state,
        statusMessage: action.message,
        stopWork: action.stop ?? null
      };
    default:
      return state;
  }
}

/** Which master is shown is no edit, so undo and redo leave it alone. Null when `project` does not have that master. */
function withShownMaster(project: FontProject, { activeMasterId, artboardMasterId, masters }: FontProject): FontProject | null {
  if (project.activeMasterId === activeMasterId && project.artboardMasterId === artboardMasterId) return project;
  if (!project.masters.some(({ id }) => id === activeMasterId)) return null;
  // Nor are the layers of the document that its letters are on
  const layersOf = new Map(masters.map((master) => [master.id, master.moreLayers]));
  return { ...project, activeMasterId, artboardMasterId, masters: project.masters.map((master) => ({ ...master, moreLayers: layersOf.get(master.id) ?? master.moreLayers })) };
}

const OTHER_MASTER_FIRST = "Choose another master first";

/** Whether the glyph has an outline or parts in the master that is worked on. */
export function isDrawn(project: Pick<FontProject, "axes" | "masters" | "activeMasterId">, glyph: GlyphData): boolean {
  const layer = project.activeMasterId === defaultMasterId(project) ? glyph : glyph.layers?.[project.activeMasterId];
  return Boolean(layer && (hasOutline(layer) || (layer.components?.length ?? 0) > 0));
}

/** What holds the drawing that is worked on: the layer of the active master, or the glyph itself for the default one. */
export function activeDrawing(project: FontProject, glyph: GlyphData): GlyphData | GlyphLayer {
  return (project.activeMasterId !== defaultMasterId(project) && glyph.layers?.[project.activeMasterId]) || glyph;
}

export function getActiveGlyphLayer(project: FontProject, glyph: GlyphData): GlyphLayer {
  const drawing = activeDrawing(project, glyph);
  return drawing === glyph ? defaultLayer(glyph) : drawing;
}

export function updateActiveGlyphLayer(project: FontProject, glyphName: string, updater: (layer: GlyphLayer) => GlyphLayer): FontProject {
  return updateActiveGlyphLayers(project, [glyphName], updater);
}

/** Many letters at once. One by one each would copy the list of all glyphs. A letter whose layer comes back as it was stays the same object. */
export function updateActiveGlyphLayers(project: FontProject, glyphNames: Iterable<string>, updater: (layer: GlyphLayer, glyph: GlyphData) => GlyphLayer): FontProject {
  const glyphs = { ...project.glyphs };
  let isChanged = false;
  for (const name of glyphNames) {
    const glyph = glyphs[name];
    if (!glyph) continue;
    const layer = getActiveGlyphLayer(project, glyph);
    const next = updater(layer, glyph);
    if (next === layer) continue;
    glyphs[name] = withLayer(project, glyph, project.activeMasterId, next);
    isChanged = true;
  }
  return isChanged ? { ...project, glyphs } : project;
}

/** A large font goes to the other panels in a file, and only the news of it in an event. */
const SYNC_FILE = {
  leave: (project: FontProject, revision: string) => isRunningInIllustrator() && Object.keys(project.glyphs).length >= LARGE_FONT && leaveProject("sync", project, revision),
  read: (revision: string) => readLeftProject("sync", revision)
};

/** `project` with other glyphs in the place of those of `names` that it has. */
function withGlyphs(project: FontProject, names: readonly string[], other: (glyph: GlyphData, name: string) => GlyphData | undefined): FontProject {
  const glyphs = { ...project.glyphs };
  for (const name of names) if (glyphs[name]) glyphs[name] = other(glyphs[name], name) ?? glyphs[name];
  return { ...project, glyphs };
}

const StudioContext = createContext<{
  state: StudioState;
  dispatch: React.Dispatch<StudioAction>;
} | null>(null);

/** The heights that the guides show on the artboards. */
const metricsOnArtboards = (font: FontProject) => font.masters.find(({ id }) => id === artboardMasterId(font))?.metrics ?? font.metrics;

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const sourceIdRef = useRef(`panel-${Math.random().toString(36).slice(2)}`);
  const sharedRef = useRef<SharedProject | null>(null);
  const shared = (sharedRef.current ??= new SharedProject(sourceIdRef.current, SYNC_FILE, !isRunningInIllustrator()));

  const [state, dispatch] = useReducer(reducer, undefined, () => {
    const { project, selectedGlyphName } = loadInitialProject();
    return {
      project,
      past: NO_HISTORY,
      future: NO_HISTORY,
      selectedGlyphName: selectedGlyphName ?? chosenIn(project, FIRST_LETTER),
      selectedNodes: [],
      statusMessage: "",
      stopWork: null,
      openedFonts: 0,
      historySteps: 0,
      isUndone: false
    };
  });

  useEffect(() => inSlices((hasTime) => putAwayOutlines(state.past, hasTime) && putAwayOutlines(state.future, hasTime), undefined, PUT_AWAY_AFTER_MS), [state.past, state.future]);

  const historyRef = useRef({ project: state.project, historySteps: state.historySteps });
  useEffect(() => {
    const last = historyRef.current;
    historyRef.current = { project: state.project, historySteps: state.historySteps };
    if (last.historySteps === state.historySteps) return;
    writeChangesBack(last.project, state.project, state.isUndone);
    const heights = metricsOnArtboards(state.project);
    if (metricsOnArtboards(last.project) !== heights && isRunningInIllustrator()) syncGuidesInIllustrator(heights).catch(() => {});
  }, [state.project, state.historySteps]);

  // Every panel has a queue of its own, so each brings its font back to what the artboards show
  useEffect(() => {
    const change = (own: (project: FontProject) => FontProject) => dispatch({ type: "CHANGE_PROJECT_TRANSIENT", change: own });
    onRefusedLetters((reason) => dispatch({ type: "SET_STATUS", message: /\b(is|are) locked\b/.test(reason) ? reason : `The artboards keep the letters as they were: ${reason}` }));
    onRevertGlyphs((earlier) => change((project) => withGlyphs(project, Object.keys(earlier), (_glyph, name) => earlier[name])));
    onUnboardedLetters((names) => change((project) => withGlyphs(project, names, ({ sourceDrawing: _gone, ...glyph }) => glyph)));
    onRollbackDeletes((names, snapshot) => change((project) => withLettersBack(project, names, snapshot)));
  }, []);

  const stateRef = useRef(state);
  stateRef.current = state;
  const broadcastTimerRef = useRef<number | null>(null);
  const lastBroadcastRef = useRef(-BROADCAST_INTERVAL_MS);

  // The first edit goes to the other panels at once; those that follow within
  // the interval (a kerning drag, a held arrow key) go together when it ends.
  // A panel that has just opened has nothing to tell, and would overwrite the font.
  /** Another panel has asked for the font. Until then nobody listens, and a large font is megabytes per edit. */
  const isHeardRef = useRef(!isRunningInIllustrator() || isSecondaryPanel());
  const hasProjectRef = useRef(!(isRunningInIllustrator() && isSecondaryPanel()));

  useEffect(() => {
    if (broadcastTimerRef.current !== null || !hasProjectRef.current || !isHeardRef.current) return;
    const broadcast = () => {
      broadcastTimerRef.current = null;
      lastBroadcastRef.current = performance.now();
      const { project, selectedGlyphName } = stateRef.current;
      const message = shared.tell(project, selectedGlyphName);
      if (message) broadcastProjectSync(sourceIdRef.current, message);
    };
    const wait = lastBroadcastRef.current + BROADCAST_INTERVAL_MS - performance.now();
    if (wait <= 0) broadcast();
    else broadcastTimerRef.current = window.setTimeout(broadcast, wait);
  }, [shared, state.project, state.selectedGlyphName]);

  useEffect(() => {
    if (isRunningInIllustrator()) return;
    const id = window.setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.project));
      } catch {
        // Ignore quota errors
      }
    }, 500);
    return () => window.clearTimeout(id);
  }, [state.project]);

  useEffect(() => {
    return subscribeProjectSync(sourceIdRef.current, (message, from) => {
      // A newer edit of this panel is about to go out and would overwrite this one
      if (broadcastTimerRef.current !== null) return;
      const heard = shared.hear(message);
      if (heard === "missed") {
        const isUnread = message.kind === "whole";
        if (isUnread || (hasProjectRef.current && message.kind === "changes")) requestProjectSync(sourceIdRef.current, from, isUnread);
      } else if (heard) {
        hasProjectRef.current = true;
        dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: heard.project });
        if (heard.selected) dispatch({ type: "SELECT_GLYPH", name: heard.selected });
      }
    });
  }, [shared]);

  useEffect(
    () =>
      onProjectRequest(sourceIdRef.current, (from, isUnread) => {
        isHeardRef.current = true;
        if (from === null ? isSecondaryPanel() : from !== sourceIdRef.current) return;
        const { project, selectedGlyphName } = stateRef.current;
        broadcastProjectSync(sourceIdRef.current, shared.tellAll(project, selectedGlyphName, isUnread));
      }),
    [shared]
  );

  useEffect(() => {
    if (!isRunningInIllustrator() || !isSecondaryPanel()) return;
    // The main panel may be busy with Illustrator, so it is asked until it answers
    requestProjectSync(sourceIdRef.current);
    let asked = 0;
    const id = window.setInterval(() => {
      if (hasProjectRef.current) window.clearInterval(id);
      else requestProjectSync(sourceIdRef.current);
      // It has the font, so it has to be open
      if (!hasProjectRef.current && ++asked === ASKED_IN_VAIN) window.__adobe_cep__?.requestOpenExtension?.("com.artofufuk.ductus.panel", "");
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "REDO" : "UNDO" });
      } else if (e.ctrlKey && !e.metaKey && !e.shiftKey && key === "y") {
        e.preventDefault();
        dispatch({ type: "REDO" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <StudioContext.Provider value={{ state, dispatch }}>
      {children}
    </StudioContext.Provider>
  );
}

export function useStudio() {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error("useStudio must be used inside StudioProvider");
  return ctx;
}
