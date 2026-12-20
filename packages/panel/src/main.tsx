import React from "react";
import { createRoot } from "react-dom/client";
import "@spectrum-css/tokens/dist/css/index.css";
import "@spectrum-css/actionbutton/dist/index.css";
import "@spectrum-css/actiongroup/dist/index.css";
import "@spectrum-css/textfield/dist/index.css";
import "@spectrum-css/picker/dist/index.css";
import "./styles/illustrator-spectrum.css";
import { App } from "./App";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
