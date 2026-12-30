import type { FontProject } from "@ductus/shared";
import React, { useEffect, useState } from "react";
import { useOutlinesBehind } from "../lib/behind";
import { connectMcpBridge } from "../lib/bridge";
import { isRunningInIllustrator } from "../lib/cep";
import { onCrowdedCanvas } from "../lib/write-back";
import type { StudioAction, StudioState } from "../state/project-store";
import { ArtboardSession } from "./artboard-session";
import { ProjectFiles } from "./project-files";

/** Illustrator is about to end, as somebody wants it to. */
const BEFORE_QUIT = "applicationBeforeQuit";

/** What connects the font of the main panel with Illustrator, as long as the panel is open. */
export function useArtboardSession({ project }: StudioState, dispatch: React.Dispatch<StudioAction>): { session: ArtboardSession; files: ProjectFiles; isMcpConnected: boolean } {
  const [session] = useState(() => new ArtboardSession(project, dispatch));
  session.font = project;
  const [files] = useState(() => new ProjectFiles(session));
  const [isMcpConnected, setMcpConnected] = useState(false);

  // Before the first font of this start is noted as work
  useEffect(() => (isRunningInIllustrator() ? files.offerRecovery() : undefined), [files]);
  useEffect(() => (isRunningInIllustrator() ? session.watch() : undefined), [session]);
  useEffect(() => files.noteWork(project), [files, project]);
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    window.addEventListener("pagehide", files.leave);
    window.__adobe_cep__!.addEventListener(BEFORE_QUIT, files.leave);
    return () => {
      window.removeEventListener("pagehide", files.leave);
      window.__adobe_cep__?.removeEventListener?.(BEFORE_QUIT, files.leave);
    };
  }, [files]);
  useSavedFont(session, project);
  useOutlinesBehind(project, session.isBusyNow, session.documentName);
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
  return { session, files, isMcpConnected };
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
