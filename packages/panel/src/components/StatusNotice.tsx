import { useEffect } from "react";
import { useStudio } from "../state/project-store";

const MESSAGE_MS = 4000;

/** The whole panel is available for notices, even with a drawer covering the sheet. Work that takes long can be stopped here, or with Escape. */
export function StatusNotice() {
  const { state: { statusMessage: message, stopWork }, dispatch } = useStudio();
  useEffect(() => {
    if (!message) return;
    // Clear the message at its source so that the same error can appear again. What goes on stays until it says more.
    const id = window.setTimeout(() => dispatch({ type: "SET_STATUS", message: "" }), stopWork ? MESSAGE_MS * 10 : MESSAGE_MS);
    return () => window.clearTimeout(id);
  }, [message, stopWork, dispatch]);
  useEffect(() => {
    if (!stopWork) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && event.key === "Escape") stopWork();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stopWork]);
  if (!message) return null;
  return (
    <div className="ai-status-notice" role="status" title={message}>
      <span className="ai-status-notice-text">{message}</span>
      {stopWork && <button type="button" className="ai-status-notice-stop" onClick={stopWork}>Stop</button>}
    </div>
  );
}
