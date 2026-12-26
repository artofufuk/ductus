import { verticalFields } from "@ductus/compiler";
import { shareGlyphs } from "../lib/share-glyphs";
import React, { createContext, useContext, useEffect, useReducer, useRef } from "react";
import type { FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { correctDirection, defaultMasterId } from "@ductus/font-engine";
import { DEMO_PROJECT } from "../data/demo-project";
import {
  broadcastProjectSync,
  isRunningInIllustrator,
  onProjectRequest,
  readLiveProjectSync,
  requestProjectSync,
  subscribeProjectSync
} from "../lib/cep";

import { takeOver } from "../lib/handover";

const STORAGE_KEY = "ductus.project.v1";
const MAX_HISTORY = 100;
export const BROADCAST_INTERVAL_MS = 100;
/** Requests for the font, half a second apart, before the main panel is opened. */
const ASKED_IN_VAIN = 6;

export interface SelectedNodeRef {
  contourIndex: number;
  nodeIndex: number;
}

export interface StudioState {
  project: FontProject;
  past: FontProject[];
  future: FontProject[];
  selectedGlyphName: string;
  selectedNodes: SelectedNodeRef[];
  statusMessage: string;
  /** Counts undo and redo, whose outlines have to go back to the artboards. */
  historySteps: number;
}

export type StudioAction =
  | { type: "COMMIT_PROJECT"; project: FontProject; message?: string }
  | { type: "REPLACE_PROJECT_TRANSIENT"; project: FontProject }
  | { type: "LOAD_PROJECT"; project: FontProject }
  | { type: "UNDO" }
  | { type: "REDO" }
  | { type: "SELECT_GLYPH"; name: string }
  | { type: "SELECT_NODES"; nodes: SelectedNodeRef[] }
  | { type: "SET_ACTIVE_MASTER"; masterId: string }
  | { type: "SET_STATUS"; message: string };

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
    kerningClasses: { left: {}, right: {} }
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
    if (isSecondaryPanel()) {
      const synced = readLiveProjectSync();
      if (synced) {
        try {
          const parsed = JSON.parse(synced.projectJson) as FontProject;
          if (parsed && parsed.schemaVersion === "1.0" && parsed.glyphs) {
            return { project: parsed, selectedGlyphName: synced.selectedGlyphName };
          }
        } catch {
          // Fall back to blank project
        }
      }
    }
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

function reducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case "COMMIT_PROJECT": {
      const merged = action.project;
      const nextPast = [...state.past, state.project].slice(-MAX_HISTORY);
      const validSelection = merged.glyphs[state.selectedGlyphName]
        ? state.selectedGlyphName
        : Object.keys(merged.glyphs)[0] ?? "";
      return {
        ...state,
        project: merged,
        past: nextPast,
        future: [],
        selectedGlyphName: validSelection,
        statusMessage: action.message ?? state.statusMessage
      };
    }
    case "REPLACE_PROJECT_TRANSIENT":
      return {
        ...state,
        project: action.project
      };
    case "LOAD_PROJECT":
      return {
        ...state,
        project: action.project,
        past: [],
        future: [],
        selectedNodes: [],
        selectedGlyphName: action.project.glyphs[state.selectedGlyphName]
          ? state.selectedGlyphName
          : Object.keys(action.project.glyphs)[0] ?? ""
      };
    case "UNDO": {
      if (state.past.length === 0) return state;
      const previous = withShownMaster(state.past[state.past.length - 1], state.project);
      if (!previous) return { ...state, statusMessage: OTHER_MASTER_FIRST };
      return {
        ...state,
        project: previous,
        past: state.past.slice(0, -1),
        future: [state.project, ...state.future].slice(0, MAX_HISTORY),
        selectedNodes: [],
        historySteps: state.historySteps + 1,
        statusMessage: "Undo"
      };
    }
    case "REDO": {
      if (state.future.length === 0) return state;
      const next = withShownMaster(state.future[0], state.project);
      if (!next) return { ...state, statusMessage: OTHER_MASTER_FIRST };
      return {
        ...state,
        project: next,
        past: [...state.past, state.project].slice(-MAX_HISTORY),
        future: state.future.slice(1),
        selectedNodes: [],
        historySteps: state.historySteps + 1,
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
        statusMessage: action.message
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
export function isDrawn(project: FontProject, glyph: GlyphData): boolean {
  const layer = project.activeMasterId === defaultMasterId(project) ? glyph : glyph.layers?.[project.activeMasterId];
  return Boolean(layer && (layer.contours.length > 0 || (layer.components?.length ?? 0) > 0));
}

export function getActiveGlyphLayer(
  project: FontProject,
  glyph: GlyphData
): GlyphLayer {
  const defId = defaultMasterId(project);
  if (project.activeMasterId === defId || !glyph.layers?.[project.activeMasterId]) {
    return {
      advanceWidth: glyph.advanceWidth,
      ...verticalFields(glyph),
      contours: glyph.contours,
      anchors: glyph.anchors,
      components: glyph.components
    };
  }
  return glyph.layers[project.activeMasterId];
}

export function updateActiveGlyphLayer(
  project: FontProject,
  glyphName: string,
  updater: (layer: GlyphLayer) => GlyphLayer
): FontProject {
  const glyph = project.glyphs[glyphName];
  if (!glyph) return project;
  const defId = defaultMasterId(project);
  const current = getActiveGlyphLayer(project, glyph);
  const nextLayer = updater(current);

  if (project.activeMasterId === defId) {
    // A place in vertical text that is as usual is left out
    const { advanceHeight: _height, verticalOrigin: _origin, ...plain } = glyph;
    return {
      ...project,
      glyphs: {
        ...project.glyphs,
        [glyphName]: {
          ...plain,
          ...verticalFields(nextLayer),
          advanceWidth: nextLayer.advanceWidth,
          contours: nextLayer.contours,
          anchors: nextLayer.anchors,
          components: nextLayer.components ?? glyph.components
        }
      }
    };
  }

  return {
    ...project,
    glyphs: {
      ...project.glyphs,
      [glyphName]: {
        ...glyph,
        layers: {
          ...(glyph.layers ?? {}),
          [project.activeMasterId]: nextLayer
        }
      }
    }
  };
}

const StudioContext = createContext<{
  state: StudioState;
  dispatch: React.Dispatch<StudioAction>;
} | null>(null);

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const sourceIdRef = useRef(`panel-${Math.random().toString(36).slice(2)}`);
  const lastAppliedSigRef = useRef<string>("");

  const [state, dispatch] = useReducer(reducer, undefined, () => {
    const { project, selectedGlyphName } = loadInitialProject();
    return {
      project,
      past: [],
      future: [],
      selectedGlyphName:
        selectedGlyphName ?? (project.glyphs.A ? "A" : Object.keys(project.glyphs)[0] ?? ""),
      selectedNodes: [],
      statusMessage: "",
      historySteps: 0
    };
  });

  const stateRef = useRef(state);
  stateRef.current = state;
  const lastJsonRef = useRef<{ project: FontProject; json: string } | null>(null);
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
      if (lastJsonRef.current?.project !== project) {
        lastJsonRef.current = { project, json: JSON.stringify(project) };
      }
      const { json } = lastJsonRef.current;
      const sig = `${selectedGlyphName}|${json}`;
      if (sig !== lastAppliedSigRef.current) {
        lastAppliedSigRef.current = sig;
        broadcastProjectSync(sourceIdRef.current, json, selectedGlyphName);
      }
    };
    const wait = lastBroadcastRef.current + BROADCAST_INTERVAL_MS - performance.now();
    if (wait <= 0) broadcast();
    else broadcastTimerRef.current = window.setTimeout(broadcast, wait);
  }, [state.project, state.selectedGlyphName]);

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
    return subscribeProjectSync(sourceIdRef.current, (envelope) => {
      // A newer edit of this panel is about to go out and would overwrite this one
      if (broadcastTimerRef.current !== null) return;
      const sig = `${envelope.selectedGlyphName ?? ""}|${envelope.projectJson}`;
      if (sig === lastAppliedSigRef.current) return;
      try {
        const parsed = JSON.parse(envelope.projectJson) as FontProject;
        if (parsed && parsed.schemaVersion === "1.0" && parsed.glyphs) {
          lastAppliedSigRef.current = sig;
          hasProjectRef.current = true;
          dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: shareGlyphs(stateRef.current.project, parsed) });
          if (envelope.selectedGlyphName) {
            dispatch({ type: "SELECT_GLYPH", name: envelope.selectedGlyphName });
          }
        }
      } catch {
        // Ignore malformed payloads
      }
    });
  }, []);

  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    if (!isSecondaryPanel()) {
      return onProjectRequest(sourceIdRef.current, () => {
        isHeardRef.current = true;
        const { project, selectedGlyphName } = stateRef.current;
        broadcastProjectSync(sourceIdRef.current, JSON.stringify(project), selectedGlyphName);
      });
    }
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
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "REDO" : "UNDO" });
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
