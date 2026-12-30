/** What the team says about letters: remarks, answers, and whether they are settled. They are kept with the letter in the project. */
import type { FontProject, GlyphData, ReviewThread } from "@ductus/shared";

const AUTHOR_KEY = "ductus.author.v1";
export const LONGEST_NOTE = 4000;

/** The name that notes are signed with, on this computer. */
export function readAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? "";
  } catch {
    return "";
  }
}

export function writeAuthor(name: string): void {
  try {
    localStorage.setItem(AUTHOR_KEY, name);
  } catch {
    // It is only not remembered
  }
}

export const openThreads = ({ reviews = [] }: Pick<GlyphData, "reviews">): ReviewThread[] => reviews.filter(({ resolved }) => !resolved);

/** How many notes are open. A large font is gone through with every edit, so nothing is made for letters without notes. */
export function countOpenNotes({ glyphs }: Pick<FontProject, "glyphs">): number {
  let count = 0;
  for (const name in glyphs) if (glyphs[name].reviews) count += openThreads(glyphs[name]).length;
  return count;
}

/** Letters that somebody still has something to say about, those with the newest remark first. */
export function lettersWithNotes({ glyphs }: FontProject): { glyph: GlyphData; open: number }[] {
  const newest = (glyph: GlyphData) => openThreads(glyph).reduce((last, { comments }) => comments.reduce((own, { at }) => (at > own ? at : own), last), "");
  return Object.values(glyphs)
    .filter(({ reviews }) => reviews)
    .map((glyph) => ({ glyph, open: openThreads(glyph).length }))
    .filter(({ open }) => open > 0)
    .sort((a, b) => (newest(a.glyph) < newest(b.glyph) ? 1 : -1));
}

function withThreads(project: FontProject, name: string, change: (threads: readonly ReviewThread[]) => ReviewThread[]): FontProject {
  const glyph = project.glyphs[name];
  if (!glyph) return project;
  const { reviews: before = [], ...rest } = glyph;
  const reviews = change(before);
  return { ...project, glyphs: { ...project.glyphs, [name]: reviews.length > 0 ? { ...rest, reviews } : rest } };
}

const changeThread = (project: FontProject, name: string, id: string, change: (thread: ReviewThread) => ReviewThread) =>
  withThreads(project, name, (threads) => threads.map((thread) => (thread.id === id ? change(thread) : thread)));

const comment = (author: string, text: string, now: Date) => ({ author, at: now.toISOString(), text: text.trim().slice(0, LONGEST_NOTE) });

/** Two computers may give a note at the same moment, and their numbers must not be the same. */
const newId = (now: Date) => `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const addNote = (project: FontProject, name: string, author: string, text: string, now = new Date()): FontProject =>
  withThreads(project, name, (threads) => [...threads, { id: newId(now), comments: [comment(author, text, now)] }]);

/** An answer to a note that was settled opens it again. */
export const answerNote = (project: FontProject, name: string, id: string, author: string, text: string, now = new Date()): FontProject =>
  changeThread(project, name, id, ({ resolved: _settled, ...thread }) => ({ ...thread, comments: [...thread.comments, comment(author, text, now)] }));

export const resolveNote = (project: FontProject, name: string, id: string, author: string, now = new Date()): FontProject =>
  changeThread(project, name, id, (thread) => ({ ...thread, resolved: { author, at: now.toISOString() } }));

export const reopenNote = (project: FontProject, name: string, id: string): FontProject => changeThread(project, name, id, ({ resolved: _settled, ...thread }) => thread);

export const deleteNote = (project: FontProject, name: string, id: string): FontProject => withThreads(project, name, (threads) => threads.filter((thread) => thread.id !== id));
