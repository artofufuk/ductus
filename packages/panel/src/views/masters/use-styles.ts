/** The styles of a variable font, and the one that is looked at. */
import { interpolateGlyph, missingStyles, sortedStyles, styleNameAt } from "@ductus/font-engine";
import type { FontInstance, FontProject } from "@ductus/shared";
import { useEffect, useMemo, useState } from "react";
import { isRunningInIllustrator } from "../../lib/cep";
import { previewVariableGlyphInIllustrator } from "../../lib/illustrator";
import { isDrawn } from "../../state/project-store";
import type { Commit } from "./MasterTab";

/** A dragged field does not ask Illustrator for every value on the way. */
const PREVIEW_DELAY_MS = 90;

export function useStyles(project: FontProject, commit: Commit) {
  const { axes } = project;
  const styles = useMemo(() => sortedStyles(project.instances ?? []), [project.instances]);
  const absent = useMemo(() => missingStyles(project), [project]);
  const [location, setLocation] = useState<Record<string, number>>({});
  /** A place on every axis, within its ends. */
  const at = useMemo(() => Object.fromEntries(axes.map(({ tag, min, max, default: usual }) => [tag, Math.max(min, Math.min(max, location[tag] ?? usual))])), [axes, location]);
  const chosen = styles.find((style) => axes.every(({ tag, default: usual }) => (style.location[tag] ?? usual) === at[tag]));
  const set = (instances: FontInstance[], message: string) => commit({ ...project, instances: sortedStyles(instances) }, message);

  return {
    styles,
    absent,
    at,
    chosen,
    goTo: setLocation,
    rename: (style: FontInstance, name: string) => {
      // Its PostScript name follows from the new one
      const { postscriptName: _old, ...rest } = style;
      set(styles.map((own) => (own === style ? { ...rest, name } : own)), name);
    },
    addMissing: () => set([...styles, ...absent], `Added ${absent.length} styles`),
    addHere: () => set([...styles, { name: styleNameAt(at), location: at }], styleNameAt(at)),
    remove: () => set(styles.filter((style) => style !== chosen), `Deleted ${chosen?.name}`)
  };
}

/** Shows a letter at a place of the axes over the letter on its artboard. */
export function useStylePreview(project: FontProject, glyphName: string, at: Record<string, number>, isOn: boolean): void {
  const glyph = project.glyphs[glyphName];
  const isShown = isOn && project.axes.length > 0 && Boolean(glyph && isDrawn(project, glyph));
  const { unitsPerEm, descender } = project.metrics;
  useEffect(() => {
    if (!isRunningInIllustrator() || !isShown) return;
    const show = (name: string, contours: FontProject["glyphs"][string]["contours"]) => void previewVariableGlyphInIllustrator({ glyphName: name, unitsPerEm, descender, contours }).catch(() => {});
    const timer = window.setTimeout(() => show(glyphName, interpolateGlyph(project, glyphName, at)?.contours ?? []), PREVIEW_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      show("", []);
    };
  }, [isShown, glyphName, project, at, unitsPerEm, descender]);
}
