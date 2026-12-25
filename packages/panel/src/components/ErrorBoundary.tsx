import React from "react";
import { reasonOf } from "../lib/alert";

interface State {
  error: unknown;
}

/** Stands in for a panel that cannot be drawn, instead of an empty one. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error };
  }

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="ai-crash" role="alert">
        <p className="ai-crash-title">Ductus cannot show this panel</p>
        <p>{reasonOf(this.state.error)}</p>
        <p>Your artwork is not affected. The font is saved in the document, with a copy beside it.</p>
        <button type="button" className="ai-dialog-button is-default" onClick={() => window.location.reload()}>
          Reload Panel
        </button>
      </div>
    );
  }
}
