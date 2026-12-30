/** The info window. Illustrator passes nothing on to a window that it opens, so the window asks what it is for. */
import { isRunningInIllustrator } from "./cep";
import { onPanelMessage, tellPanels, type AboutSection } from "./panel-messages";

let wanted: { section: AboutSection; version?: string } | null = null;

export function openAbout(section: AboutSection = "overview", version?: string): void {
  wanted = { section, ...(version && { version }) };
  // It may be open already
  tellPanels({ type: "about", ...wanted });
  if (isRunningInIllustrator()) window.__adobe_cep__?.requestOpenExtension?.("com.artofufuk.ductus.about", "");
  else window.open(`${window.location.pathname}?view=about&section=${section}`, "ductus-about", "popup,width=660,height=460");
}

/** For the panel that opens it. */
export const answerAboutWindow = (): (() => void) =>
  onPanelMessage((message) => {
    if (message.type === "aboutOpened" && wanted) tellPanels({ type: "about", ...wanted });
  });
