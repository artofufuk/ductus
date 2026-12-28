import { useStudio } from "../state/project-store";
import { askUser } from "./alert";
import { isRunningInIllustrator } from "./cep";
import { deleteGlyphArtboardInIllustrator } from "./illustrator";
import { deleteLetters } from "./letters";
import { useStableCallback } from "./use-stable-callback";
import { writeChangesBack } from "./write-back";

/** Deletes letters with their artboards, after a question. False when somebody would rather keep them. */
export function useDeleteLetters(): (names: readonly string[]) => Promise<boolean> {
  const { state, dispatch } = useStudio();
  // The font may have changed while the question was open
  const remove = useStableCallback((names: readonly string[], what: string) => {
    const next = deleteLetters(state.project, names);
    writeChangesBack(state.project, next);
    dispatch({ type: "COMMIT_PROJECT", project: next, message: `Deleted ${what}` });
  });
  return async (names) => {
    const what = names.length === 1 ? (state.project.glyphs[names[0]].character ?? names[0]) : `${names.length} Letters`;
    if (!(await askUser(`Delete ${what}?`, "The artboards are deleted with their drawings, in every master, and so is the kerning."))) return false;
    remove(names, what);
    if (isRunningInIllustrator()) for (const glyphName of names) await deleteGlyphArtboardInIllustrator({ glyphName }).catch(() => {});
    return true;
  };
}
