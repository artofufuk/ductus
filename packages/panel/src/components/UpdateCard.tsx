import { useState } from "react";
import { summaryOf, type ReleaseNote } from "../lib/updates";
import { Icon } from "./Icons";

const prefersStillness = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The picture of a release, there only once it is loaded whole. Without one, and where it does not load, nothing takes its place. */
export function ReleasePicture({ note: { version, image }, className }: { note: ReleaseNote; className: string }) {
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  // A film would move all the time
  if (!image || state === "failed" || (/\.gif$/i.test(image) && prefersStillness())) return null;
  return (
    <div className={`${className} ${state === "shown" ? "is-shown" : ""}`}>
      <img src={image} alt={`What is new in Ductus ${version}`} referrerPolicy="no-referrer" draggable={false} onLoad={() => setState("shown")} onError={() => setState("failed")} />
    </div>
  );
}

interface UpdateCardProps {
  note: ReleaseNote;
  onUpdate: () => void;
  onDetails: () => void;
  onClose: () => void;
}

/** Tells about a new version from the corner of the panel, until somebody closes it. */
export function UpdateCard({ note, onUpdate, onDetails, onClose }: UpdateCardProps) {
  return (
    <section className="ai-update-card" aria-label={`Ductus ${note.version} is available`}>
      <button type="button" className="ai-flat-icon-btn ai-update-close" title="Close. This version is not shown again" aria-label="Close Update Notice" onClick={onClose}>
        <Icon name="close" width={10} />
      </button>
      <ReleasePicture key={note.version} note={note} className="ai-update-media" />
      <div className="ai-update-text">
        <strong role="status">{`Ductus ${note.version}`}</strong>
        <p>{summaryOf(note) || "A new version is available."}</p>
        <div className="ai-update-buttons">
          <button type="button" className="ai-dialog-button" onClick={onDetails}>
            Details
          </button>
          <button type="button" className="ai-dialog-button is-default" onClick={onUpdate}>
            Update…
          </button>
        </div>
      </div>
    </section>
  );
}
