/** The menu behind the three lines in the corner of the panel, which Illustrator draws itself. */
import { isRunningInIllustrator } from "./cep";

export interface MenuItem {
  id: string;
  label: string;
  disabled?: boolean;
  checked?: boolean;
}

interface CepMenus {
  invokeSync?: (name: string, data: string) => void;
  addEventListener: (type: string, listener: (event?: { data?: unknown }) => void) => void;
  removeEventListener?: (type: string, listener: (event?: { data?: unknown }) => void) => void;
}

const CLICKED = "com.adobe.csxs.events.flyoutMenuClicked";
const cep = () => window.__adobe_cep__ as unknown as CepMenus;
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Shows `items`, with a line where null stands. */
export function setPanelMenu(items: (MenuItem | null)[]): void {
  if (!isRunningInIllustrator()) return;
  const lines = items.map((item) =>
    item
      ? `<MenuItem Id="${item.id}" Label="${escape(item.label)}" Enabled="${!item.disabled}" Checked="${Boolean(item.checked)}"/>`
      : `<MenuItem Label="---"/>`
  );
  try {
    cep().invokeSync?.("setPanelFlyoutMenu", `<Menu>${lines.join("")}</Menu>`);
  } catch {
    // A version without panel menus has the buttons all the same
  }
}

export function onPanelMenu(run: (id: string) => void): () => void {
  if (!isRunningInIllustrator()) return () => {};
  const listener = (event?: { data?: unknown }) => {
    try {
      const data = typeof event?.data === "string" ? (JSON.parse(event.data) as unknown) : event?.data;
      const id = (data as { menuId?: string } | null)?.menuId;
      if (id) run(id);
    } catch {
      // Not a click on this menu
    }
  };
  cep().addEventListener(CLICKED, listener);
  return () => cep().removeEventListener?.(CLICKED, listener);
}
