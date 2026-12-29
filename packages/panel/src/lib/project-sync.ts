/**
 * The font in several panels at once. Each edit goes out as what has changed
 * since the last message; the whole font only to a panel that has just opened,
 * or that has missed something.
 */
import type { FontProject } from "@ductus/shared";
import { packGlyphs, packProject, unpackGlyphs, unpackProject } from "@ductus/font-engine";
import { shareGlyphs } from "./share-glyphs";

export interface ProjectChanges {
  /** All but the glyphs, where it is new. */
  fields: Partial<FontProject>;
  /** Names of fields that are gone. */
  cleared: string[];
  /** Of `packGlyphs`. */
  glyphs: string;
  /** Names of glyphs that are gone. */
  removed: string[];
}

export type SyncMessage = { revision: string; selectedGlyphName: string } & (
  | { kind: "changes"; base: string; changes: ProjectChanges }
  /** `parts` of `packProject`, or null when they are in a file. */
  | { kind: "whole"; parts: string[] | null }
);

/** Where a large font is left for the other panels. */
export interface ProjectStore {
  leave: (project: FontProject, revision: string) => boolean;
  read: (revision: string) => FontProject | null;
}

/** Null when it takes more than changes, because the glyphs are in another order. */
export function changesBetween(before: FontProject, after: FontProject): ProjectChanges | null {
  const fields: Record<string, unknown> = {};
  const [old, now] = [before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>];
  for (const key in now) if (key !== "glyphs" && now[key] !== undefined && now[key] !== old[key]) fields[key] = now[key];
  const cleared = Object.keys(old).filter((key) => old[key] !== undefined && now[key] === undefined);

  const removed: string[] = [];
  const order: string[] = [];
  for (const name in before.glyphs) (Object.prototype.hasOwnProperty.call(after.glyphs, name) ? order : removed).push(name);
  const changed = [];
  let i = 0;
  for (const name in after.glyphs) {
    // The new ones come after all others
    if (i < order.length && order[i] !== name) return null;
    i++;
    if (after.glyphs[name] !== before.glyphs[name]) changed.push(after.glyphs[name]);
  }
  return { fields: fields as Partial<FontProject>, cleared, glyphs: packGlyphs(changed), removed };
}

export function applyChanges(project: FontProject, { fields, cleared, glyphs, removed }: ProjectChanges): FontProject {
  const next: FontProject = { ...project, ...fields, glyphs: { ...project.glyphs } };
  for (const key of cleared) delete (next as unknown as Record<string, unknown>)[key];
  for (const name of removed) delete next.glyphs[name];
  for (const glyph of unpackGlyphs(glyphs)) next.glyphs[glyph.name] = glyph;
  return next;
}

/** What one panel and the others last agreed on. */
export class SharedProject {
  private project: FontProject | null = null;
  private selected = "";
  private revision = "";
  private count = 0;
  private whole: SyncMessage | null = null;

  constructor(
    private readonly sourceId: string,
    private readonly store: ProjectStore,
    /** Panels that cannot ask, as in a browser, get the whole font each time. */
    private readonly isWholeOnly: boolean
  ) {}

  /** What to tell the others. Null when they know. */
  tell(project: FontProject, selected: string): SyncMessage | null {
    if (project === this.project && selected === this.selected) return null;
    if (this.isWholeOnly) return this.tellAll(project, selected);
    const base = this.revision;
    const changes = this.project && changesBetween(this.project, project);
    if (!changes) return this.tellAll(project, selected);
    this.agree(project, selected, this.nextRevision());
    return { kind: "changes", revision: this.revision, base, changes, selectedGlyphName: selected };
  }

  /**
   * The whole font, for a panel that has asked. Several may ask, and several
   * times. `isUnread`: the panel could not read the file. Another Illustrator
   * writes under the same name, and the system clears such files away; then the
   * font is in the message, or the panel would ask for the same file for ever.
   */
  tellAll(project: FontProject, selected: string, isUnread = false): SyncMessage {
    if (this.whole?.revision === this.revision && project === this.project && selected === this.selected) {
      if (isUnread && this.whole.kind === "whole" && !this.whole.parts) this.whole = { ...this.whole, parts: [...packProject(project)] };
      return this.whole;
    }
    this.agree(project, selected, this.nextRevision());
    const parts = !isUnread && this.store.leave(project, this.revision) ? null : [...packProject(project)];
    return (this.whole = { kind: "whole", revision: this.revision, parts, selectedGlyphName: selected });
  }

  /** The font after a message, null when it is known already, "missed" when an earlier message is missing. */
  hear(message: SyncMessage): { project: FontProject; selected: string } | "missed" | null {
    if (message.revision === this.revision) return null;
    let project: FontProject | null;
    if (message.kind === "changes") {
      if (!this.project || message.base !== this.revision) return "missed";
      project = applyChanges(this.project, message.changes);
    } else {
      const own = this.project;
      project = message.parts ? unpackProject(message.parts) : this.store.read(message.revision);
      if (!project) return "missed";
      if (own) project = shareGlyphs(own, project);
    }
    this.agree(project, message.selectedGlyphName, message.revision);
    return { project, selected: message.selectedGlyphName };
  }

  private nextRevision(): string {
    return `${this.sourceId}:${++this.count}`;
  }

  private agree(project: FontProject, selected: string, revision: string): void {
    [this.project, this.selected, this.revision] = [project, selected, revision];
    this.whole = null;
  }
}
