/**
 * Which marks a font places as anchors on its glyphs can say it. Anchors are
 * what people edit, so as many lookups as possible become anchors; a lookup
 * stays feature code only where the same anchors would place a mark elsewhere.
 * That is found out by making the anchors and comparing each letter and mark.
 */
import type { LayoutTable, Lookup } from "./layout.js";
import { attachmentsOf, ligatureAttachmentsOf, readAnchors, type Placed, type ReadAnchor } from "./positioning.js";

export interface MarkGlyphs {
  /** The character of a glyph, if it has one of its own. */
  codepointOf(gid: number): number | undefined;
  /** The character of a glyph or of the one that it is a form of: `beh-ar` for `beh-ar.init`. */
  characterOf(gid: number): number | undefined;
  /** Whether GDEF calls a glyph a mark; undefined where the font has no classes. */
  isMark?: ((gid: number) => boolean) | undefined;
}

const TYPE = { markToBase: 4, markToLigature: 5, markToMark: 6 } as const;
/** From right to left, no bases, no ligatures: none of them keeps a mark from the letter before it. */
const WITHOUT_EFFECT = 0x0007;
const MARK_FILTERING_SET = 0x0010;
/** Letters and marks that are compared; a font with more is read as if its lookups agreed. */
const MAX_PAIRS = 6_000_000;

/** Script names of Unicode for tags that are not the same name in small letters. */
const SCRIPT_OF: Readonly<Record<string, string>> = {
  bng2: "Beng", dev2: "Deva", gjr2: "Gujr", gur2: "Guru", knd2: "Knda", mlm2: "Mlym", mym2: "Mymr", ory2: "Orya", tml2: "Taml", tel2: "Telu",
  lao: "Laoo", nko: "Nkoo", vai: "Vaii", yi: "Yiii", "lao ": "Laoo", "nko ": "Nkoo", "vai ": "Vaii", "yi  ": "Yiii", hang: "Hang", jamo: "Hang",
};

/** Says whether a character is written in the script of a tag; null for DFLT and for tags of no script, such as `math`. */
function scriptTest(tag: string): RegExp | null {
  if (tag === "DFLT") return null;
  const name = SCRIPT_OF[tag] ?? tag.charAt(0).toUpperCase() + tag.slice(1).trim().toLowerCase();
  try {
    return new RegExp(tag === "kana" ? "[\\p{Script=Hiragana}\\p{Script=Katakana}]" : `\\p{Script=${name}}`, "u");
  } catch {
    return null;
  }
}
const OF_ALL_SCRIPTS = /[\p{Script=Common}\p{Script=Inherited}]/u;

/** How far a mark moves to each letter, as one number for x and y. */
type Offsets = Map<number, number>;
const pairKey = (base: number, component: number, mark: number) => (component * 65536 + base) * 65536 + mark;
const moveOf = (at: Placed[1] | ReadAnchor, from: Placed[1] | ReadAnchor) =>
  "x" in at && "x" in from ? pack(at.x - from.x, at.y - from.y) : !("x" in at) && !("x" in from) ? pack(at[0] - from[0], at[1] - from[1]) : NaN;
const pack = (dx: number, dy: number) => (dx + 131072) * 262144 + dy + 131072;

/** Where one lookup puts each mark on each letter, the first subtable that has both. */
function offsetsOf({ type, subtables }: Lookup): Offsets {
  const offsets: Offsets = new Map();
  const place = (base: number, at: Placed[1], component: number, marks: Placed[]) => {
    for (const [mark, from] of marks) {
      const key = pairKey(base, component, mark);
      if (!offsets.has(key)) offsets.set(key, moveOf(at, from));
    }
  };
  for (const subtable of subtables) {
    if (type === TYPE.markToLigature) {
      for (const { marks, ligatures } of ligatureAttachmentsOf(subtable)) for (const { gid, component, at } of ligatures) place(gid, at, component + 1, marks);
    } else {
      for (const { marks, bases } of attachmentsOf(subtable)) for (const [base, at] of bases) place(base, at, 0, marks);
    }
  }
  return offsets;
}

/**
 * Lookups that anchors, which have no language, can say. A lookup that some
 * languages lack can be one where no letter of theirs then goes elsewhere: at
 * most a mark gets a place that the font left open.
 */
function appliesEverywhere(gpos: LayoutTable, tag: string, offsets: ReadonlyMap<number, Offsets>, { characterOf }: MarkGlyphs): (index: number) => boolean {
  const having = new Map<string, { script: string; lookups: number[] }>();
  for (const { script, language, tag: own, lookups: all } of gpos.uses) {
    const used = own === tag ? all.filter((index) => offsets.has(index)) : [];
    if (used.length > 0) having.set(`${script}/${language}`, { script, lookups: used.sort((a, b) => a - b) });
  }
  const named = [...new Set(gpos.uses.map(({ script }) => script))].flatMap((script) => scriptTest(script) ?? []);
  /** Letters with marks that more than one lookup is about. */
  const seen = new Set<number>();
  const shared = new Set<number>();
  for (const own of offsets.values()) for (const key of own.keys()) (seen.has(key) ? shared : seen).add(key);
  /** Letters that `index` puts a mark on elsewhere than the last of `own` does. */
  const differing = (index: number, own: readonly number[]) => {
    const letters = new Set<number>();
    for (const [key, move] of offsets.get(index)!) {
      if (!shared.has(key)) continue;
      for (let i = own.length - 1; i >= 0; i--) {
        const other = offsets.get(own[i]!)?.get(key);
        if (other === undefined) continue;
        if (other !== move) letters.add(Math.floor(key / 65536) % 65536);
        break;
      }
    }
    return letters;
  };
  const isWritten = (gid: number, script: string, test: RegExp | null) => {
    const cp = characterOf(gid);
    if (cp === undefined) return true;
    const text = String.fromCodePoint(cp);
    // The default is for letters of scripts that the table does not name
    return OF_ALL_SCRIPTS.test(text) || (test ? test.test(text) : script === "DFLT" && !named.some((each) => each.test(text)));
  };
  return (index) => {
    const known = new Map<string, Set<number>>();
    const done = new Set<string>();
    return [...having.values()].every(({ script, lookups: own }) => {
      const key = own.join();
      if (own.includes(index) || done.has(`${script} ${key}`)) return true;
      done.add(`${script} ${key}`);
      const test = scriptTest(script);
      if (!test && script !== "DFLT") return true;
      const letters = known.get(key) ?? differing(index, own);
      known.set(key, letters);
      return ![...letters].some((gid) => isWritten(gid, script, test));
    });
  };
}

const LIGATURE_ANCHOR = /^([^_].*)_(\d+)$/;

/** Where the anchors put them once the font is compiled, in the order of ../positioning/marks. */
function placedByAnchors(anchors: ReadonlyMap<number, ReadAnchor[]>, isMark: (gid: number) => boolean): (base: number, component: number, mark: number) => number | undefined {
  const marksOf = new Map<string, Set<number>>();
  /** Anchors of a mark, by class. */
  const own = new Map<number, Map<string, ReadAnchor>>();
  const used = [new Set<string>(), new Set<string>()];
  for (const [gid, list] of anchors) {
    const attaching = list.filter(({ name }) => name.startsWith("_"));
    if (attaching.length > 0) own.set(gid, new Map(attaching.map((anchor) => [anchor.name.slice(1), anchor])));
    for (const { name } of list) {
      if (name.startsWith("_")) marksOf.set(name.slice(1), (marksOf.get(name.slice(1)) ?? new Set()).add(gid));
      else if (!isMark(gid)) {
        const part = LIGATURE_ANCHOR.exec(name);
        used[part ? 1 : 0]?.add(part?.[1] ?? name);
      }
    }
  }
  const inOrder = used.map((names) => {
    const groups: { classes: string[]; marks: Set<number> }[] = [];
    for (const cls of [...marksOf.keys()].filter((name) => names.has(name)).sort()) {
      const marks = marksOf.get(cls)!;
      let group = groups.find((each) => ![...marks].some((gid) => each.marks.has(gid)));
      if (!group) groups.push((group = { classes: [], marks: new Set() }));
      group.classes.push(cls);
      for (const gid of marks) group.marks.add(gid);
    }
    return groups.flatMap(({ classes }) => classes);
  });
  const rank = inOrder.map((classes) => new Map(classes.map((name, i) => [name, i])));
  /** Anchors of a letter, or of one part of a ligature, in the order in which they are looked at. */
  const places = new Map<number, { cls: string; at: ReadAnchor }[]>();
  for (const [gid, list] of anchors) {
    if (isMark(gid)) continue;
    for (const at of list) {
      const part = LIGATURE_ANCHOR.exec(at.name);
      const cls = part?.[1] ?? at.name;
      if (!rank[part ? 1 : 0]?.has(cls)) continue;
      const key = (part ? Number(part[2]) : 0) * 65536 + gid;
      let own = places.get(key);
      if (!own) places.set(key, (own = []));
      own.push({ cls, at });
    }
  }
  for (const [key, list] of places) {
    const order = rank[key < 65536 ? 0 : 1];
    list.sort((a, b) => (order?.get(a.cls) ?? 0) - (order?.get(b.cls) ?? 0));
  }
  return (base, component, mark) => {
    const onMark = own.get(mark);
    for (const { cls, at } of (onMark && places.get(component * 65536 + base)) ?? []) {
      const from = onMark!.get(cls);
      if (from) return moveOf(at, from);
    }
    return undefined;
  };
}

/** Where the anchors put a mark on another: each class has a lookup, in the order of the names, and the last one counts. */
function stackedByAnchors(anchors: ReadonlyMap<number, ReadAnchor[]>, isMark?: (gid: number) => boolean): (key: number) => number | undefined {
  return (key) => {
    const mark = key % 65536;
    const base = ((key - mark) / 65536) % 65536;
    const [onBase, onMark] = [anchors.get(base) ?? [], anchors.get(mark) ?? []];
    if (isMark ? !isMark(base) : !onBase.some(({ name }) => name.startsWith("_"))) return undefined;
    let last: { name: string; move: number } | undefined;
    for (const at of onBase) {
      const from = at.name.startsWith("_") ? undefined : onMark.find(({ name }) => name === `_${at.name}`);
      if (from && (!last || at.name > last.name)) last = { name: at.name, move: moveOf(at, from) };
    }
    return last?.move;
  };
}

/** How many letters and marks the lookups are about, counted without reading the anchors. */
const pairsIn = (gpos: LayoutTable, lookups: readonly number[]) =>
  lookups.reduce((sum, index) => sum + (gpos.lookups[index]?.subtables.reduce((own, t) => own + t.u16(t.u16(8)) * t.u16(t.u16(10)), 0) ?? 0), 0);

/** Lookups of `mark` and `mkmk` that become anchors. ./position-rules writes the others as feature code. */
export function flatMarkLookups(gpos: LayoutTable, glyphs: MarkGlyphs): Set<number> {
  const of = (tag: string, types: readonly number[]) =>
    [...new Set(gpos.uses.filter((use) => use.tag === tag).flatMap(({ lookups }) => lookups))].filter((index) => types.includes(gpos.lookups[index]?.type ?? 0)).sort((a, b) => a - b);

  const onLetters = of("mark", [TYPE.markToBase, TYPE.markToLigature]);
  const isSmall = pairsIn(gpos, onLetters) <= MAX_PAIRS;
  const offsets = new Map(isSmall ? onLetters.map((index) => [index, offsetsOf(gpos.lookups[index]!)]) : []);
  const everywhere = isSmall ? appliesEverywhere(gpos, "mark", offsets, glyphs) : () => true;
  const flat = new Set(onLetters.filter((index) => ((gpos.lookups[index]?.flag ?? 0) & ~WITHOUT_EFFECT) === 0 && everywhere(index)));
  if (isSmall) {
    // What stays code runs after the anchors, which must not be about the same letter and mark if it ran before
    const code = onLetters.filter((index) => !flat.has(index));
    for (let round = 0; flat.size > 0; round++) {
      /** The lookup that has the last word on a letter and a mark. */
      const owner = new Map<number, number>();
      for (const index of onLetters) if (flat.has(index)) for (const key of offsets.get(index)!.keys()) owner.set(key, index);
      const anchors = readAnchors(gpos, glyphs.codepointOf, flat);
      const isMark = glyphs.isMark ?? ((gid: number) => anchors.get(gid)?.some(({ name }) => name.startsWith("_")) ?? false);
      const made = placedByAnchors(anchors, isMark);
      const wrong = new Map<number, number>();
      const count = (lookup: number) => wrong.set(lookup, (wrong.get(lookup) ?? 0) + 1);
      for (const [key, lookup] of owner) {
        const mark = key % 65536;
        const target = (key - mark) / 65536;
        if (made(target % 65536, Math.floor(target / 65536), mark) !== offsets.get(lookup)!.get(key)) count(lookup);
      }
      for (const index of code) {
        for (const [key, move] of offsets.get(index)!) {
          const later = owner.get(key);
          if (later !== undefined && later > index && offsets.get(later)!.get(key) !== move) count(later);
        }
      }
      if (wrong.size === 0) break;
      // One at a time, as the others may be right without it; all at once where there are many
      const worst = round < 8 ? [...wrong].sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, 1) : [...wrong];
      for (const [lookup] of worst) {
        flat.delete(lookup);
        code.push(lookup);
      }
    }
  }

  // A mark on a mark: each class of anchors has a lookup that sees no other marks, which only a font with one such set says
  // too. Few people edit these, so a lookup that some languages lack stays as it is
  const onMarks = of("mkmk", [TYPE.markToMark]);
  const systems = new Set(gpos.uses.map(({ script, language }) => `${script}/${language}`));
  const having = (index: number) => new Set(gpos.uses.flatMap((use) => (use.tag === "mkmk" && use.lookups.includes(index) ? [`${use.script}/${use.language}`] : []))).size;
  const sets = new Set(onMarks.flatMap((index) => ((gpos.lookups[index]?.flag ?? 0) & MARK_FILTERING_SET ? [gpos.lookups[index]?.markSet] : [])));
  const usable = onMarks.filter((index) => ((gpos.lookups[index]?.flag ?? 0) & ~MARK_FILTERING_SET) === 0 && sets.size <= 1 && having(index) === systems.size);
  if (pairsIn(gpos, usable) > MAX_PAIRS) return new Set([...flat, ...usable]);
  const moves = new Map(usable.map((index) => [index, offsetsOf(gpos.lookups[index]!)]));
  const stacked = new Set(usable);
  while (stacked.size > 0) {
    const both = new Set([...flat, ...stacked]);
    const made = stackedByAnchors(readAnchors(gpos, glyphs.codepointOf, both), glyphs.isMark);
    const owner = new Map<number, number>();
    for (const index of usable) if (stacked.has(index)) for (const key of moves.get(index)!.keys()) owner.set(key, index);
    const wrong = new Set<number>();
    for (const [key, lookup] of owner) if (made(key) !== moves.get(lookup)!.get(key)) wrong.add(lookup);
    // What stays code runs after all of the anchors
    for (const index of usable) {
      if (stacked.has(index)) continue;
      for (const [key, move] of moves.get(index)!) {
        const later = owner.get(key);
        if (later !== undefined && later > index && moves.get(later)!.get(key) !== move) wrong.add(later);
      }
    }
    if (wrong.size === 0) break;
    for (const lookup of wrong) stacked.delete(lookup);
  }
  for (const index of stacked) flat.add(index);
  return flat;
}
