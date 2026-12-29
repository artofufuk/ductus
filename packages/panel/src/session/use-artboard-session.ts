import type { FontProject } from "@ductus/shared";
import React, { useEffect, useState } from "react";
import { useOutlinesBehind } from "../lib/behind";
import { connectMcpBridge } from "../lib/bridge";
import { isRunningInIllustrator } from "../lib/cep";
import { onCrowdedCanvas, onRefusedLetters, onRevertGlyphs, onRollbackDeletes, onUnboardedLetters } from "../lib/write-back";
import type { StudioAction, StudioState } from "../state/project-store";
import { ArtboardSession } from "./artboard-session";

/** What connects the font of the main panel with Illustrator, as long as the panel is open. */
export function useArtboardSession({ project }: StudioState, dispatch: React.Dispatch<StudioAction>): { session: ArtboardSession; isMcpConnected: boolean } {
  const [session] = useState(() => new ArtboardSession(project, dispatch));
  session.font = project;
  const [isMcpConnected, setMcpConnected] = useState(false);

  useEffect(() => (isRunningInIllustrator() ? session.watch() : undefined), [session]);
  useSavedFont(session, project);
  useOutlinesBehind(project, session.isBusyNow);
  useEffect(() => onCrowdedCanvas(() => session.report("The canvas is full: some artboards lie on others. A smaller scale makes room again")), [session]);
  useEffect(() => onRefusedLetters((reason) => session.report(reason.includes("is locked") || reason.includes("are locked") ? reason : `The artboards keep the letters as they were: ${reason}`)), [session]);
  useEffect(
    () =>
      onRevertGlyphs((reverted) => {
        const glyphs = { ...session.font.glyphs };
        let changed = false;
        for (const [name, previous] of Object.entries(reverted)) {
          if (previous) {
            glyphs[name] = previous;
            changed = true;
          }
        }
        if (changed) dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: { ...session.font, glyphs } });
      }),
    [session, dispatch]
  );
  useEffect(
    () =>
      onUnboardedLetters((names) => {
        const glyphs = { ...session.font.glyphs };
        let changed = false;
        for (const name of names) {
          const own = glyphs[name];
          if (own?.sourceDrawing) {
            const { sourceDrawing: _, ...without } = own;
            glyphs[name] = without;
            changed = true;
          }
        }
        if (changed) dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: { ...session.font, glyphs } });
      }),
    [session, dispatch]
  );
  useEffect(
    () =>
      onRollbackDeletes((names, snapshot) => {
        const glyphs = { ...session.font.glyphs };
        for (const name of names) if (snapshot.glyphs[name]) glyphs[name] = snapshot.glyphs[name];
        dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: { ...session.font, glyphs, kerning: snapshot.kerning, kerningClasses: snapshot.kerningClasses } });
      }),
    [session, dispatch]
  );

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
