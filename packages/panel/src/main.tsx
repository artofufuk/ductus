import "./lib/old-browsers";
import React from "react";
import { createRoot } from "react-dom/client";
import "./styles/themes.css";
import "./styles/illustrator-spectrum.css";
import { App } from "./App";
import { behaveLikeAPanel } from "./lib/native-behaviour";
import { ErrorBoundary } from "./components/ErrorBoundary";

behaveLikeAPanel();

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}
