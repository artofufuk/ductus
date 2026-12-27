import type { FontProject } from "@ductus/shared";
import React, { useEffect, useRef, useState } from "react";
import { useOutlinesBehind } from "../lib/behind";
import { connectMcpBridge } from "../lib/bridge";
import { isRunningInIllustrator } from "../lib/cep";
import { syncGuidesInIllustrator } from "../lib/illustrator";
import { onCrowdedCanvas, writeChangesBack } from "../lib/write-back";
import type { StudioAction, StudioState } from "../state/project-store";
import { ArtboardSession, metricsOnArtboards } from "./artboard-session";

/** What connects the font of the main panel with Illustrator, as long as the panel is open. */
export function useArtboardSession({ project, historySteps }: StudioState, dispatch: React.Dispatch<StudioAction>): { session: ArtboardSession; isMcpConnected: boolean } {
  const [session] = useState(() => new ArtboardSession(project, dispatch));
  session.font = project;
  const [isMcpConnected, setMcpConnected] = useState(false);

  useEffect(() => (isRunningInIllustrator() ? session.watch() : undefined), [session]);
  useSavedFont(session, project);
  useHistoryOnArtboards(project, historySteps);
  useOutlinesBehind(project, session.isBusyNow);
  useEffect(() => onCrowdedCanvas(() => session.report("The canvas is full: some artboards lie on others. A smaller scale makes room again")), [session]);

  useEffect(
    () =>
      connectMcpBridge({
        getProject: () => session.font,
        setProject: (next) => dispatch({ type: "COMMIT_PROJECT", project: next, message: "Synced from MCP" }),
        drawFont: (next, names) => session.draw(next, names),
        onStatusChange: (isConnected) => {
          setMcpConnected(isConnected);
          if (isConnected) session.report("MCP client connected");
        }
      }),
    [session, dispatch]
  );
  return { session, isMcpConnected };
}

/** Kerning, features and names are kept in the document, a moment after the last edit. */
function useSavedFont(session: ArtboardSession, project: FontProject): void {
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    const id = window.setTimeout(() => void session.save().catch(() => {}), session.keeper.delayMs);
    return () => window.clearTimeout(id);
  }, [session, project]);

  // Somebody who leaves the panel may be about to save the document
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    const saveBeforeLeaving = () => {
      if (session.keeper.isSlow) void session.save().catch(() => {});
    };
    const { documentElement } = window.document;
    documentElement.addEventListener("mouseleave", saveBeforeLeaving);
    window.addEventListener("blur", saveBeforeLeaving);
    return () => {
      documentElement.removeEventListener("mouseleave", saveBeforeLeaving);
      window.removeEventListener("blur", saveBeforeLeaving);
    };
  }, [session]);
}

/** Undo and redo change outlines that the artboards have, too. */
function useHistoryOnArtboards(project: FontProject, historySteps: number): void {
  const before = useRef({ project, historySteps });
  useEffect(() => {
    const last = before.current;
    before.current = { project, historySteps };
    if (last.historySteps === historySteps) return;
    writeChangesBack(last.project, project);
    const heights = metricsOnArtboards(project);
    if (metricsOnArtboards(last.project) !== heights && isRunningInIllustrator()) syncGuidesInIllustrator(heights).catch(() => {});
  }, [project, historySteps]);
}
