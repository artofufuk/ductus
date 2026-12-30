import React, { lazy, Suspense } from "react";
import { StudioShell } from "./components/StudioShell";
import { isPanelView } from "./panels";
import { StudioProvider } from "./state/project-store";

const AboutView = lazy(() => import("./views/AboutView").then((m) => ({ default: m.AboutView })));
const ExportView = lazy(() => import("./views/ExportView").then((m) => ({ default: m.ExportView })));
const SpacingView = lazy(() => import("./views/SpacingView").then((m) => ({ default: m.SpacingView })));
const DetachedPanel = lazy(() => import("./views/DetachedPanel").then((m) => ({ default: m.DetachedPanel })));

/** Each panel of Illustrator's own opens the same page, and says in its address which one it is. */
function contentOf(view: string | null): React.ReactNode {
  if (view === "spacing") return <SpacingView />;
  if (view === "about") return <AboutView />;
  if (view === "export") return <ExportView standalone />;
  if (view === "stage" || isPanelView(view)) return <DetachedPanel view={view} />;
  return <StudioShell />;
}

export function App() {
  const view = new URLSearchParams(window.location.search).get("view");
  // It needs no font, and would ask for one
  if (view === "about") return <Suspense fallback={null}>{contentOf(view)}</Suspense>;
  return (
    <StudioProvider>
      <Suspense fallback={null}>{contentOf(view)}</Suspense>
    </StudioProvider>
  );
}
