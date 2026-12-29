import { useEffect, useState } from "react";
import { isRunningInIllustrator } from "../../lib/cep";
import { getActiveGlyphFromIllustrator, type ActiveIllustratorGlyph } from "../../lib/illustrator";
import { useStudio } from "../../state/project-store";

const LOOK_INTERVAL_MS = 350;
/** Illustrator stands still while it answers, in a document with a thousand artboards for long: for a tenth of the time at most. */
const REST_SHARE = 9;
const LONGEST_REST_MS = 4000;

/** The letter that is worked on in Illustrator, as it is drawn right now. The panel closes when a document has none at the start. */
export function useLiveGlyph(onAutoFit: (isOn: boolean) => void): ActiveIllustratorGlyph | null {
  const { state, dispatch } = useStudio();
  const { unitsPerEm } = state.project.metrics;
  const { selectedGlyphName } = state;
  const [glyph, setGlyph] = useState<ActiveIllustratorGlyph | null>(null);

  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    let isAsking = false;
    let isFirst = true;
    let nextAsk = 0;
    const look = async () => {
      if (isAsking || Date.now() < nextAsk) return;
      isAsking = true;
      const asked = Date.now();
      try {
        const now = await getActiveGlyphFromIllustrator(unitsPerEm);
        if (now.glyphName) {
          // Every tick gives a new object; the panel is drawn again only for new values
          setGlyph((last) => (last && JSON.stringify(last) === JSON.stringify(now) ? last : now));
          if (typeof now.autoFit === "boolean") onAutoFit(now.autoFit);
          if (now.glyphName !== selectedGlyphName) dispatch({ type: "SELECT_GLYPH", name: now.glyphName });
        } else if (isFirst) window.__adobe_cep__?.closeExtension?.();
        isFirst = false;
      } catch {
        // Ignore transient busy states during drag
      } finally {
        isAsking = false;
        nextAsk = Date.now() + Math.min(LONGEST_REST_MS, (Date.now() - asked) * REST_SHARE);
      }
    };
    void look();
    const id = window.setInterval(look, LOOK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [dispatch, onAutoFit, unitsPerEm, selectedGlyphName]);

  return glyph;
}
