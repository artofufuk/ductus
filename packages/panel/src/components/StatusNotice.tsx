import { useEffect } from "react";
import { useStudio } from "../state/project-store";

const MESSAGE_MS = 4000;

/** The whole panel is available for notices, even with a drawer covering the sheet. */
export function StatusNotice() {
  const { state: { statusMessage: message }, dispatch } = useStudio();
  useEffect(() => {
    if (!message) return;
    // Clear the message at its source so that the same error can appear again.
    const id = window.setTimeout(() => dispatch({ type: "SET_STATUS", message: "" }), MESSAGE_MS);
    return () => window.clearTimeout(id);
  }, [message, dispatch]);
  return message ? <div className="ai-status-notice" role="status" title={message}>{message}</div> : null;
}
