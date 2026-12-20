/**
 * Built-in GSUB compiler for the subset of OpenType feature syntax (FEA) that
 * @ductus/font-engine generateFeatures() emits and that hand-written features
 * commonly use:
 *
 *   languagesystem, glyph class definitions, feature blocks with
 *   script / language (include_dflt, exclude_dflt), single substitution
 *   (`sub a by b;`, `sub [a b] by [c d];`, `sub @A by c;`) and ligature
 *   substitution (`sub f i by fi;`, classes allowed in components).
 *
 * Positioning (`pos`, `enum pos`, `markClass`) in the kern, mark, mkmk and
 * dist features is skipped here because the compiler builds GPOS from the
 * project's kerning and anchors. Everything else (contextual or multiple
 * substitution, named lookups, lookupflag, table blocks, include, other
 * positioning) is reported in `unsupported` and not compiled, so callers can
 * fall back to a full FEA compiler when they need exact parity.
 *
 * Language-system semantics follow the Adobe FEA specification as fontTools
 * feaLib implements them: rules before the first `script` statement apply to
 * every declared language system; `script` selects its default language;
 * `language` starts from the script's default lookups so far, or from none
 * with `exclude_dflt`; a
 * new lookup starts whenever the lookup type, script or language changes.
 */
import { BinaryWriter } from "./binary.js";
import { assembleLayoutTable, splitBySize, u16, type LayoutLookup } from "./layout.js";

export interface GsubBuildResult {
  /** Encoded GSUB table, or null when no substitution was compiled. */
  gsub: Uint8Array | null;
  /** Statements that were not compiled, with their line numbers. */
  unsupported: string[];
  /** Non-fatal problems (unknown glyphs, conflicting substitutions). */
  warnings: string[];
  lookupCount: number;
  /** Longest input sequence of any compiled rule (for OS/2 usMaxContext). */
  maxContext: number;
}

interface Token {
  text: string;
  line: number;
  /** Whitespace or a comment came before this token in the source. */
  gap: boolean;
}

const SPECIALS = new Set([";", "{", "}", "[", "]", "<", ">", "=", ",", "'", "(", ")"]);

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let line = 1;
  let i = 0;
  let gap = true;
  const push = (text: string) => {
    tokens.push({ text, line, gap });
    gap = false;
  };
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n") {
      line++;
      i++;
      gap = true;
    } else if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      gap = true;
    } else if (ch === "#") {
      while (i < src.length && src[i] !== "\n") i++;
      gap = true;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') {
        if (src[j] === "\n") line++;
        j++;
      }
      push(src.slice(i, j + 1));
      i = j + 1;
    } else if (SPECIALS.has(ch)) {
      push(ch);
      i++;
    } else {
      let j = i;
      while (j < src.length && !/\s/.test(src[j]) && !SPECIALS.has(src[j]) && src[j] !== "#" && src[j] !== '"') j++;
      push(src.slice(i, j));
      i = j;
    }
  }
  return tokens;
}

/** Splits the token stream into `;`-terminated statements and `{ ... } name;` blocks. */
interface Statement {
  tokens: Token[];
  block?: Statement[];
  /** Tokens after the closing brace (block name and `;`). */
  trailer?: Token[];
  line: number;
}

function parseStatements(tokens: Token[], start: number, untilBrace: boolean): { list: Statement[]; next: number } {
  const list: Statement[] = [];
  let cur: Token[] = [];
  let i = start;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.text === "}" && untilBrace) {
      if (cur.length > 0) list.push({ tokens: cur, line: cur[0].line });
      return { list, next: i };
    }
    if (t.text === ";") {
      if (cur.length > 0) list.push({ tokens: cur, line: cur[0].line });
      cur = [];
      i++;
      continue;
    }
    if (t.text === "{") {
      const inner = parseStatements(tokens, i + 1, true);
      i = inner.next + 1; // skip "}"
      const trailer: Token[] = [];
      while (i < tokens.length && tokens[i].text !== ";") trailer.push(tokens[i++]);
      i++; // skip ";"
      list.push({ tokens: cur, block: inner.list, trailer, line: cur.length > 0 ? cur[0].line : t.line });
      cur = [];
      continue;
    }
    cur.push(t);
    i++;
  }
  if (cur.length > 0) list.push({ tokens: cur, line: cur[0].line });
  return { list, next: i };
}

function describe(st: Statement): string {
  // The statement as written, with each run of whitespace or comments as one space.
  const text = st.tokens.map((t, i) => (i > 0 && t.gap ? " " : "") + t.text).join("");
  return `line ${st.line}: ${st.block ? `${text} { ... }` : `${text};`}`;
}

type LangSysKey = string; // "script/lang" with 4-character tags

function tag4(tag: string): string {
  return (tag + "    ").slice(0, 4);
}

/**
 * Substitutions collected for one lookup, keyed by input glyph sequence. As in
 * feaLib, single and ligature rules of one run share a lookup: it is encoded as
 * a single substitution when every input is one glyph, and otherwise as a
 * ligature substitution in which single rules become one-glyph ligatures.
 */
interface Lookup {
  rules: Map<string, { input: number[]; output: number }>;
}

const POSITIONING_FEATURES = new Set(["kern", "mark", "mkmk", "dist"]);

/** Most ligatures one rule with classes in its components may expand to. */
const MAX_LIGATURE_EXPANSION = 10000;

/**
 * Compiles the substitution rules of `fea` into a GSUB table for a font whose
 * glyph IDs are given by `glyphIds`.
 */
export function buildGsubFromFea(fea: string, glyphIds: Map<string, number>): GsubBuildResult {
  const unsupported: string[] = [];
  const warnings: string[] = [];
  const classes = new Map<string, string[]>();
  const languageSystems: LangSysKey[] = [];
  const lookups: Lookup[] = [];
  // feature tag -> langsys -> lookup indices
  const featureMap = new Map<string, Map<LangSysKey, number[]>>();

  const { list } = parseStatements(tokenize(fea), 0, false);

  const resolveGlyphs = (tokens: Token[], at: number): { glyphs: string[]; next: number } | null => {
    const t = tokens[at];
    if (!t) return null;
    if (t.text === "[") {
      const glyphs: string[] = [];
      let i = at + 1;
      while (i < tokens.length && tokens[i].text !== "]") {
        const name = tokens[i].text;
        if (name.startsWith("@")) {
          const members = classes.get(name);
          if (!members) return null;
          glyphs.push(...members);
        } else if (name === "-" || (name.includes("-") && !glyphIds.has(name))) {
          return null; // glyph ranges (a-z) are not supported
        } else {
          glyphs.push(name.startsWith("\\") ? name.slice(1) : name);
        }
        i++;
      }
      if (i >= tokens.length) return null;
      return { glyphs, next: i + 1 };
    }
    if (t.text.startsWith("@")) {
      const members = classes.get(t.text);
      return members ? { glyphs: [...members], next: at + 1 } : null;
    }
    if (SPECIALS.has(t.text)) return null;
    return { glyphs: [t.text.startsWith("\\") ? t.text.slice(1) : t.text], next: at + 1 };
  };

  // Top level: language systems and classes first, as FEA requires.
  for (const st of list) {
    const head = st.tokens[0]?.text;
    if (st.block) continue;
    if (head === "languagesystem" && st.tokens.length === 3) {
      const key = `${tag4(st.tokens[1].text)}/${tag4(st.tokens[2].text)}`;
      if (!languageSystems.includes(key)) languageSystems.push(key);
    } else if (head?.startsWith("@") && st.tokens[1]?.text === "=") {
      const res = resolveGlyphs(st.tokens, 2);
      if (!res || res.next !== st.tokens.length) {
        unsupported.push(describe(st));
      } else {
        classes.set(head, res.glyphs);
      }
    } else if (head === "markClass") {
      // Mark classes feed GPOS, which the compiler builds from anchors.
    } else {
      unsupported.push(describe(st));
    }
  }
  if (languageSystems.length === 0) languageSystems.push(`DFLT/dflt`);

  const gid = (name: string, st: Statement): number | null => {
    const id = glyphIds.get(name);
    if (id === undefined) {
      warnings.push(`GSUB ${describe(st)} references glyph '${name}', which is not in the font; rule skipped`);
      return null;
    }
    return id;
  };

  for (const st of list) {
    if (!st.block) continue;
    const kind = st.tokens[0]?.text;
    if (kind !== "feature" || st.tokens.length !== 2) {
      unsupported.push(describe(st));
      continue;
    }
    const featureTag = tag4(st.tokens[1].text);
    // As in feaLib, a feature block registers lookups in a fresh table (so
    // `language` only inherits default lookups of the same block), merged into
    // the feature's registrations when the block ends.
    const registrations = new Map<LangSysKey, number[]>();

    let current: LangSysKey[] = [...languageSystems];
    // feaLib starts each feature at the first declared language system in tag order.
    const first = [...languageSystems].sort()[0];
    let script = first.split("/")[0];
    let language = first.split("/")[1];
    let lookup: Lookup | null = null;

    const currentLookup = (): Lookup => {
      if (lookup) return lookup;
      lookup = { rules: new Map() };
      lookups.push(lookup);
      const index = lookups.length - 1;
      for (const key of current) {
        const indices = registrations.get(key) ?? [];
        indices.push(index);
        registrations.set(key, indices);
      }
      return lookup;
    };

    const setLanguage = (lang: string, includeDefault: boolean) => {
      lookup = null;
      const key = `${script}/${lang}`;
      const defaults = registrations.get(`${script}/dflt`) ?? [];
      const indices = registrations.get(key) ?? [];
      if (lang === "dflt" || includeDefault) {
        for (const idx of defaults) if (!indices.includes(idx)) indices.push(idx);
        registrations.set(key, indices);
      } else {
        registrations.set(key, indices.filter((idx) => !defaults.includes(idx)));
      }
      current = [key];
      language = lang;
    };

    for (const rule of st.block) {
      const t = rule.tokens;
      const head = t[0]?.text;
      if (rule.block) {
        unsupported.push(describe(rule));
        continue;
      }
      if (head === "script" && t.length === 2) {
        const next = tag4(t[1].text);
        if (next !== script || language !== "dflt") {
          script = next;
        }
        setLanguage("dflt", true);
        continue;
      }
      if (head === "language" && t.length >= 2) {
        const flags = t.slice(2).map((x) => x.text);
        if (flags.some((f) => f !== "include_dflt" && f !== "exclude_dflt" && f !== "required")) {
          unsupported.push(describe(rule));
          continue;
        }
        // `required` makes the feature the language's required feature, which this
        // compiler does not write: the lookups still apply, and the flag is reported.
        if (flags.includes("required")) unsupported.push(describe(rule));
        setLanguage(tag4(t[1].text), !flags.includes("exclude_dflt"));
        continue;
      }
      if (head === "pos" || head === "position" || head === "enum" || head === "markClass") {
        if (!POSITIONING_FEATURES.has(featureTag.trim())) unsupported.push(describe(rule));
        continue;
      }
      if (head !== "sub" && head !== "substitute") {
        unsupported.push(describe(rule));
        continue;
      }
      const byAt = t.findIndex((x) => x.text === "by");
      if (byAt < 0 || t.some((x) => x.text === "'" || x.text === "from" || x.text === "ignore")) {
        unsupported.push(describe(rule));
        continue;
      }
      // Input sequence
      const input: string[][] = [];
      let i = 1;
      let ok = true;
      while (i < byAt) {
        const res = resolveGlyphs(t, i);
        if (!res || res.next > byAt) {
          ok = false;
          break;
        }
        input.push(res.glyphs);
        i = res.next;
      }
      const outputs: string[][] = [];
      i = byAt + 1;
      while (ok && i < t.length) {
        const res = resolveGlyphs(t, i);
        if (!res) {
          ok = false;
          break;
        }
        outputs.push(res.glyphs);
        i = res.next;
      }
      if (!ok || input.length === 0 || outputs.length !== 1) {
        unsupported.push(describe(rule));
        continue;
      }
      const output = outputs[0];

      const add = (seq: number[], out: number, names: string) => {
        const lk = currentLookup();
        const key = seq.join(",");
        const prev = lk.rules.get(key);
        if (prev && prev.output !== out) {
          warnings.push(`GSUB ${describe(rule)} substitutes '${names}' twice in one lookup; kept the first rule`);
          return;
        }
        if (!prev) lk.rules.set(key, { input: seq, output: out });
      };

      if (input.length === 1) {
        const from = input[0];
        if (output.length !== 1 && output.length !== from.length) {
          unsupported.push(describe(rule));
          continue;
        }
        for (let k = 0; k < from.length; k++) {
          const a = gid(from[k], rule);
          const b = gid(output.length === 1 ? output[0] : output[k], rule);
          if (a === null || b === null) continue;
          add([a], b, from[k]);
        }
      } else {
        if (output.length !== 1) {
          unsupported.push(describe(rule));
          continue;
        }
        const lig = gid(output[0], rule);
        if (lig === null) continue;
        // Classes in the components multiply; refuse an expansion no font needs
        // rather than build millions of ligatures.
        const expansion = input.reduce((n, options) => n * options.length, 1);
        if (expansion > MAX_LIGATURE_EXPANSION) {
          unsupported.push(describe(rule));
          warnings.push(
            `GSUB ${describe(rule)} expands to ${expansion} ligatures (limit ${MAX_LIGATURE_EXPANSION}); rule not compiled`
          );
          continue;
        }
        // Expand classes in the components (cartesian product).
        let sequences: { ids: number[]; names: string[] }[] = [{ ids: [], names: [] }];
        let valid = true;
        for (const options of input) {
          const next: { ids: number[]; names: string[] }[] = [];
          for (const name of options) {
            const id = gid(name, rule);
            if (id === null) {
              valid = false;
              break;
            }
            for (const seq of sequences) next.push({ ids: [...seq.ids, id], names: [...seq.names, name] });
          }
          if (!valid) break;
          sequences = next;
        }
        if (!valid) continue;
        for (const seq of sequences) add(seq.ids, lig, seq.names.join(" "));
      }
    }
    const merged = featureMap.get(featureTag) ?? new Map<LangSysKey, number[]>();
    for (const [key, indices] of registrations) {
      const list = merged.get(key) ?? [];
      list.push(...indices);
      merged.set(key, list);
    }
    if (merged.size > 0) featureMap.set(featureTag, merged);
  }

  if (lookups.length === 0) return { gsub: null, unsupported, warnings, lookupCount: 0, maxContext: 0 };
  let maxContext = 1;
  for (const lk of lookups) for (const r of lk.rules.values()) maxContext = Math.max(maxContext, r.input.length);
  return { gsub: encodeGsub(lookups, featureMap), unsupported, warnings, lookupCount: lookups.length, maxContext };
}

// ---------------------------------------------------------------------------
// Binary encoding

function encodeCoverage(glyphs: number[]): Uint8Array {
  const sorted = [...new Set(glyphs)].sort((a, b) => a - b);
  const ranges: [number, number][] = [];
  for (const g of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && g === last[1] + 1) last[1] = g;
    else ranges.push([g, g]);
  }
  if (ranges.length * 6 < sorted.length * 2) {
    const w = new BinaryWriter(4 + ranges.length * 6);
    w.uint16(2).uint16(u16(ranges.length, "Coverage range count"));
    let index = 0;
    for (const [s, e] of ranges) {
      w.uint16(s).uint16(e).uint16(index);
      index += e - s + 1;
    }
    return w.toUint8Array();
  }
  const w = new BinaryWriter(4 + sorted.length * 2);
  w.uint16(1).uint16(u16(sorted.length, "Coverage glyph count"));
  for (const g of sorted) w.uint16(g);
  return w.toUint8Array();
}

function encodeSinglePairs(pairs: [number, number][]): Uint8Array {
  const coverage = encodeCoverage(pairs.map((p) => p[0]));
  const delta = pairs.length > 0 ? (pairs[0][1] - pairs[0][0]) & 0xffff : 0;
  const uniform = pairs.every(([a, b]) => ((b - a) & 0xffff) === delta);
  if (uniform) {
    const w = new BinaryWriter(6 + coverage.length);
    w.uint16(1).uint16(6).uint16(delta);
    w.bytes(coverage);
    return w.toUint8Array();
  }
  const headerSize = 6 + pairs.length * 2;
  const w = new BinaryWriter(headerSize + coverage.length);
  w.uint16(2).uint16(u16(headerSize, "SingleSubst coverage offset")).uint16(pairs.length);
  for (const [, b] of pairs) w.uint16(b);
  w.bytes(coverage);
  return w.toUint8Array();
}

/** Single substitution subtables, split so that every offset fits 16 bits. */
function encodeSingle(lk: Lookup): Uint8Array[] {
  const pairs = [...lk.rules.values()].map((r) => [r.input[0], r.output] as [number, number]).sort((a, b) => a[0] - b[0]);
  // Per glyph at most a substitute and a coverage entry.
  return splitBySize(pairs, () => 4, 10).map(encodeSinglePairs);
}

function encodeLigatureSets(firsts: number[], sets: Map<number, { rest: number[]; lig: number }[]>): Uint8Array {
  const setTables = firsts.map((first) => {
    // Longer ligatures first, so that "f f i" wins over "f f".
    const ligs = (sets.get(first) ?? []).slice().sort((a, b) => b.rest.length - a.rest.length);
    const ligTables = ligs.map((l) => {
      const w = new BinaryWriter(4 + l.rest.length * 2);
      w.uint16(l.lig).uint16(u16(l.rest.length + 1, "ligature component count"));
      for (const g of l.rest) w.uint16(g);
      return w.toUint8Array();
    });
    let off = 2 + ligTables.length * 2;
    const w = new BinaryWriter(off + ligTables.reduce((s, t) => s + t.length, 0));
    w.uint16(u16(ligTables.length, "LigatureSet count"));
    for (const t of ligTables) {
      w.uint16(u16(off, "Ligature offset"));
      off += t.length;
    }
    for (const t of ligTables) w.bytes(t);
    return w.toUint8Array();
  });
  const coverage = encodeCoverage(firsts);
  const headerSize = 6 + setTables.length * 2;
  let off = headerSize + coverage.length;
  const w = new BinaryWriter(off + setTables.reduce((s, t) => s + t.length, 0));
  w.uint16(1).uint16(headerSize).uint16(setTables.length);
  for (const t of setTables) {
    w.uint16(u16(off, "LigatureSet offset"));
    off += t.length;
  }
  w.bytes(coverage);
  for (const t of setTables) w.bytes(t);
  return w.toUint8Array();
}

/** Ligature substitution subtables, split by first glyph so that every offset fits 16 bits. */
function encodeLigature(lk: Lookup): Uint8Array[] {
  const sets = new Map<number, { rest: number[]; lig: number }[]>();
  for (const r of lk.rules.values()) {
    const set = sets.get(r.input[0]) ?? [];
    set.push({ rest: r.input.slice(1), lig: r.output });
    sets.set(r.input[0], set);
  }
  const firsts = [...sets.keys()].sort((a, b) => a - b);
  // Per first glyph: an offset, a coverage entry and its LigatureSet.
  const setSize = (first: number) => 2 + sets.get(first)!.reduce((n, l) => n + 6 + l.rest.length * 2, 0);
  return splitBySize(firsts, (first) => 4 + setSize(first), 10).map((group) => encodeLigatureSets(group, sets));
}

function encodeGsub(lookups: Lookup[], featureMap: Map<string, Map<LangSysKey, number[]>>): Uint8Array {
  // One FeatureRecord per (tag, lookup list); language systems point at them.
  const featureRecords: { tag: string; lookups: number[] }[] = [];
  const langSysFeatures = new Map<LangSysKey, number[]>();
  const tags = [...featureMap.keys()].sort();
  for (const tag of tags) {
    const byLangSys = featureMap.get(tag)!;
    for (const [key, list] of byLangSys) {
      const lookupsSorted = [...new Set(list)].sort((a, b) => a - b);
      if (lookupsSorted.length === 0) continue;
      let index = featureRecords.findIndex(
        (f) => f.tag === tag && f.lookups.length === lookupsSorted.length && f.lookups.every((v, k) => v === lookupsSorted[k])
      );
      if (index < 0) {
        featureRecords.push({ tag, lookups: lookupsSorted });
        index = featureRecords.length - 1;
      }
      const feats = langSysFeatures.get(key) ?? [];
      feats.push(index);
      langSysFeatures.set(key, feats);
    }
  }
  // FeatureList must be sorted by tag; records were created tag by tag already.

  const scripts = new Map<string, Map<string, number[]>>();
  for (const [key, feats] of langSysFeatures) {
    const [script, lang] = key.split("/");
    const langs = scripts.get(script) ?? new Map<string, number[]>();
    langs.set(lang, [...new Set(feats)].sort((a, b) => a - b));
    scripts.set(script, langs);
  }

  const langSysTable = (feats: number[]) => {
    const w = new BinaryWriter(6 + feats.length * 2);
    w.uint16(0).uint16(0xffff).uint16(feats.length);
    for (const f of feats) w.uint16(f);
    return w.toUint8Array();
  };

  const scriptTables = [...scripts.keys()].sort().map((script) => {
    const langs = scripts.get(script)!;
    const dflt = langs.get("dflt");
    const others = [...langs.keys()].filter((l) => l !== "dflt").sort();
    const tables = others.map((l) => langSysTable(langs.get(l)!));
    const defaultTable = dflt ? langSysTable(dflt) : null;
    const headerSize = 4 + others.length * 6;
    let off = headerSize + (defaultTable ? defaultTable.length : 0);
    const w = new BinaryWriter(off + tables.reduce((s, t) => s + t.length, 0));
    w.uint16(defaultTable ? headerSize : 0).uint16(others.length);
    for (let i = 0; i < others.length; i++) {
      w.tag(others[i]).uint16(off);
      off += tables[i].length;
    }
    if (defaultTable) w.bytes(defaultTable);
    for (const t of tables) w.bytes(t);
    return { tag: script, data: w.toUint8Array() };
  });

  const scriptHeader = 2 + scriptTables.length * 6;
  let sOff = scriptHeader;
  const scriptList = new BinaryWriter(scriptHeader + scriptTables.reduce((s, t) => s + t.data.length, 0));
  scriptList.uint16(scriptTables.length);
  for (const s of scriptTables) {
    scriptList.tag(s.tag).uint16(sOff);
    sOff += s.data.length;
  }
  for (const s of scriptTables) scriptList.bytes(s.data);

  const featureTables = featureRecords.map((f) => {
    const w = new BinaryWriter(4 + f.lookups.length * 2);
    w.uint16(0).uint16(f.lookups.length);
    for (const l of f.lookups) w.uint16(l);
    return w.toUint8Array();
  });
  const featureHeader = 2 + featureRecords.length * 6;
  let fOff = featureHeader;
  const featureList = new BinaryWriter(featureHeader + featureTables.reduce((s, t) => s + t.length, 0));
  featureList.uint16(featureRecords.length);
  for (let i = 0; i < featureRecords.length; i++) {
    featureList.tag(featureRecords[i].tag).uint16(fOff);
    fOff += featureTables[i].length;
  }
  for (const t of featureTables) featureList.bytes(t);

  const layoutLookups: LayoutLookup[] = lookups.map((lk) => {
    const isLigature = [...lk.rules.values()].some((r) => r.input.length > 1);
    return isLigature
      ? { type: 4, flag: 0, subtables: encodeLigature(lk) }
      : { type: 1, flag: 0, subtables: encodeSingle(lk) };
  });
  return assembleLayoutTable(scriptList.toUint8Array(), featureList.toUint8Array(), layoutLookups, 7);
}
