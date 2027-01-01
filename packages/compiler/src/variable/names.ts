/** The fvar, avar and STAT tables: axes, named instances, and their names. */
import type { DesignAxis, FontInstance } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import { sanitizePostScriptName, type NameRecord } from "../tables/name.js";

const FIRST_OWN_NAME_ID = 256;
const VARIATION_PS_PREFIX_ID = 25;
const ELIDABLE_AXIS_VALUE_NAME = 0x0002;
/** What style names leave out: "Bold" is the Regular made bold, and "Condensed" is no "Condensed Regular". */
const ELIDED_NAMES = new Set(["Regular", "Normal", "Roman", "Upright"]);
/** Where the parts of a style name stand: "Display Condensed Bold Italic". Axes of a font's own come before all but the size. */
const NAME_ORDER = ["opsz", "", "wdth", "wght", "slnt", "ital"];

const STANDARD_VALUES: Readonly<Record<string, readonly [value: number, name: string][]>> = {
  wght: [
    [100, "Thin"],
    [200, "ExtraLight"],
    [300, "Light"],
    [400, "Regular"],
    [500, "Medium"],
    [600, "SemiBold"],
    [700, "Bold"],
    [800, "ExtraBold"],
    [900, "Black"],
  ],
  wdth: [
    [50, "UltraCondensed"],
    [62.5, "ExtraCondensed"],
    [75, "Condensed"],
    [87.5, "SemiCondensed"],
    [100, "Normal"],
    [112.5, "SemiExpanded"],
    [125, "Expanded"],
    [150, "ExtraExpanded"],
    [200, "UltraExpanded"],
  ],
  ital: [
    [0, "Roman"],
    [1, "Italic"],
  ],
  slnt: [[0, "Upright"]],
};

const standardValueName = (tag: string, value: number): string | undefined =>
  STANDARD_VALUES[tag]?.find(([at]) => Math.abs(at - value) < 1e-3)?.[1];

/**
 * Name IDs for strings that the standard ones do not cover; equal strings share
 * one. Of the standard IDs only the two for names of styles may stand for one
 * here: a style called as the family is has an ID of its own all the same.
 */
class NameIds {
  private readonly ids = new Map<string, number>();
  private readonly standard = new Map<string, number>();
  private readonly fixed = new Map<number, string>();
  private readonly localized: NameRecord[] = [];
  private nextId = FIRST_OWN_NAME_ID;

  constructor(existing: readonly NameRecord[] = []) {
    for (const { nameID, value } of existing) {
      if ((nameID === 2 || nameID === 17) && !this.standard.has(value)) this.standard.set(value, nameID);
    }
  }

  id(value: string): number {
    const std = this.standard.get(value);
    if (std !== undefined) return std;
    return this.ownId(value);
  }

  /** Always returns a font-specific name ID (>= 256), required by fvar postScriptNameID. */
  ownId(value: string): number {
    let id = this.ids.get(value);
    if (id === undefined) {
      id = this.nextId++;
      this.ids.set(value, id);
    }
    return id;
  }

  setFixed(nameID: number, value: string): void {
    if (!this.fixed.has(nameID)) this.fixed.set(nameID, value);
  }

  addLocalized(nameID: number, entries: Record<string, string> | undefined): void {
    if (!entries) return;
    for (const [language, value] of Object.entries(entries)) {
      if (value) this.localized.push({ nameID, language, value });
    }
  }

  get records(): NameRecord[] {
    return [
      ...[...this.fixed].map(([nameID, value]) => ({ nameID, value })),
      ...[...this.ids].map(([value, nameID]) => ({ nameID, value })),
      ...this.localized,
    ];
  }
}

interface StatAxis {
  tag: string;
  nameID: number;
  ordering: number;
}

interface NamedAxis extends DesignAxis {
  nameID: number;
}

interface NamedInstance {
  nameID: number;
  psNameID: number;
  /** A position on every axis. */
  coords: number[];
}

/** A STAT axis value entry (format 1, format 3 linked, or format 4 multi-axis). */
type StatValue =
  | { format: 1; axis: number; value: number; nameID: number; flags: number }
  | { format: 3; axis: number; value: number; linkedValue: number; nameID: number; flags: number }
  | { format: 4; coords: { axis: number; value: number }[]; nameID: number; flags: number };

/** Segment maps, which need the ends and the middle of the scale in place, deduplicated and monotonic. */
function encodeAvar(axes: DesignAxis[]): Uint8Array | null {
  const maps = axes.map(({ map = [] }) => {
    const byFrom = new Map<number, number>([
      [-1, -1],
      [0, 0],
      [1, 1],
    ]);
    for (const [from, to] of map) {
      if (from > -1 && from < 1 && from !== 0) byFrom.set(from, Math.max(-1, Math.min(1, to)));
    }
    const sorted = [...byFrom.entries()].sort(([a], [b]) => a - b);
    // Ensure non-decreasing output coordinates across segments.
    let prevTo = -1;
    return sorted.map(([from, to]): [number, number] => {
      const clamped = Math.max(prevTo, to);
      prevTo = clamped;
      return [from, clamped];
    });
  });
  if (maps.every((map) => map.every(([from, to]) => from === to))) return null;
  const w = new BinaryWriter(8 + maps.length * 14);
  w.uint16(1).uint16(0).uint16(0).uint16(maps.length);
  for (const map of maps) {
    w.uint16(map.length);
    for (const [from, to] of map) w.f2dot14(from).f2dot14(to);
  }
  return w.toUint8Array();
}

function encodeFvar(axes: NamedAxis[], instances: NamedInstance[]): Uint8Array {
  const instanceSize = 4 + axes.length * 4 + 2;
  const w = new BinaryWriter(16 + axes.length * 20 + instances.length * instanceSize);
  w.uint16(1).uint16(0).uint16(16).uint16(2);
  w.uint16(axes.length).uint16(20).uint16(instances.length).uint16(instanceSize);
  for (const { tag, min, default: def, max, nameID } of axes) {
    w.tag(tag).fixed1616(min).fixed1616(def).fixed1616(max).uint16(0).uint16(nameID);
  }
  for (const { nameID, psNameID, coords } of instances) {
    w.uint16(nameID).uint16(0);
    for (const c of coords) w.fixed1616(c);
    w.uint16(psNameID);
  }
  return w.toUint8Array();
}

function statValueSize(entry: StatValue): number {
  if (entry.format === 1) return 12;
  if (entry.format === 3) return 16;
  return 8 + entry.coords.length * 6;
}

/** STAT version 1.2 with Format 1, Format 3 (style linking), and Format 4 (multi-axis combinations). */
function encodeStat(axes: StatAxis[], values: StatValue[], elidedFallbackNameID: number): Uint8Array {
  const axesAt = 20;
  const valueOffsetsAt = axesAt + axes.length * 8;
  const recordsBytes = values.reduce((sum, v) => sum + statValueSize(v), 0);
  const w = new BinaryWriter(valueOffsetsAt + values.length * 2 + recordsBytes);
  w.uint16(1).uint16(2).uint16(8).uint16(axes.length).uint32(axesAt);
  w.uint16(values.length).uint32(values.length > 0 ? valueOffsetsAt : 0).uint16(elidedFallbackNameID);
  for (const { tag, nameID, ordering } of axes) w.tag(tag).uint16(nameID).uint16(ordering);
  let cursor = values.length * 2;
  for (const entry of values) {
    w.uint16(cursor);
    cursor += statValueSize(entry);
  }
  for (const entry of values) {
    if (entry.format === 1) {
      w.uint16(1).uint16(entry.axis).uint16(entry.flags).uint16(entry.nameID).fixed1616(entry.value);
    } else if (entry.format === 3) {
      w.uint16(3).uint16(entry.axis).uint16(entry.flags).uint16(entry.nameID).fixed1616(entry.value).fixed1616(entry.linkedValue);
    } else {
      w.uint16(4).uint16(entry.coords.length).uint16(entry.flags).uint16(entry.nameID);
      for (const { axis, value } of entry.coords) w.uint16(axis).fixed1616(value);
    }
  }
  return w.toUint8Array();
}

function uniquePsName(base: string, used: Set<string>): string {
  const clean = sanitizePostScriptName(base, "Instance");
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const candidate = `${clean.slice(0, Math.max(1, 63 - suffix.length))}${suffix}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

function normalizeStyleWords(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export interface AxisTables {
  fvar: Uint8Array;
  stat: Uint8Array;
  /** Null when every axis is even. */
  avar: Uint8Array | null;
  /** Name records that fvar and STAT refer to. */
  names: NameRecord[];
  instanceCount: number;
}

export interface AxisTableMeta {
  familyName?: string;
  styleName?: string;
  isItalic?: boolean;
  existingNames?: readonly NameRecord[];
}

export function buildAxisTables(
  designAxes: DesignAxis[],
  designInstances: FontInstance[],
  warnings: string[],
  meta: AxisTableMeta = {}
): AxisTables {
  const existing = meta.existingNames ?? [];
  const names = new NameIds(existing);
  const psPrefix = (meta.familyName || "Font").replace(/[^A-Za-z0-9]/g, "").slice(0, 63) || "Font";
  names.setFixed(VARIATION_PS_PREFIX_ID, psPrefix);

  const axes = designAxes.map((axis): NamedAxis => {
    const nameID = names.ownId(axis.name || axis.tag);
    names.addLocalized(nameID, axis.localizedNames);
    return { ...axis, nameID };
  });
  const statAxes: StatAxis[] = axes.map(({ tag, nameID }) => ({ tag, nameID, ordering: 0 }));
  const hasItalAxis = axes.some(({ tag }) => tag === "ital");
  const extraItalAxis = !hasItalAxis && Boolean(meta.isItalic);
  if (extraItalAxis) {
    statAxes.push({ tag: "ital", nameID: names.ownId("Italic"), ordering: 0 });
  }
  const placeOf = (tag: string) => NAME_ORDER.indexOf(NAME_ORDER.includes(tag) ? tag : "");
  // Programs go by the ordering, and fontTools by the place in the list
  const sortedAxes = [...statAxes].sort((a, b) => placeOf(a.tag) - placeOf(b.tag)).map((axis, ordering) => ({ ...axis, ordering }));
  const statIndex = statAxes.map(({ tag }) => sortedAxes.findIndex((axis) => axis.tag === tag));

  const singleAxisNames = new Map<string, string>(); // `${axis}:${value}` -> label
  /** Defaults that are only called as their axis is. */
  const unnamed = new Set<string>();
  const instances: NamedInstance[] = [];
  const usedPsNames = new Set<string>();
  const keptInstances: { name: string; nameID: number; coords: number[]; moved: number[] }[] = [];

  for (const { name, postscriptName, location, localizedNames } of designInstances) {
    const coords = axes.map(({ tag, default: def }) => location[tag] ?? def);
    if (coords.some((v, i) => v < axes[i].min || v > axes[i].max)) {
      warnings.push(`instance '${name}' lies outside the axes and was left out of fvar`);
      continue;
    }
    const rawPs = postscriptName ? postscriptName : `${psPrefix}-${name.replace(/[^A-Za-z0-9_]/g, "") || "Instance"}`;
    const psName = uniquePsName(rawPs, usedPsNames);
    const psNameID = names.ownId(psName);
    const nameID = names.id(name);
    names.addLocalized(nameID, localizedNames);
    instances.push({ nameID, psNameID, coords });
    const moved = [...axes.keys()].filter((i) => coords[i] !== axes[i].default);
    keptInstances.push({ name, nameID, coords, moved });
    if (moved.length === 1) {
      const axis = moved[0];
      const key = `${axis}:${coords[axis]}`;
      if (!singleAxisNames.has(key)) singleAxisNames.set(key, name);
    } else if (moved.length === 0 && axes.length === 1) {
      const key = `0:${coords[0]}`;
      if (!singleAxisNames.has(key)) singleAxisNames.set(key, name);
    }
  }

  // Ensure every axis has an entry for its default value.
  for (let i = 0; i < axes.length; i++) {
    const axis = axes[i];
    const key = `${i}:${axis.default}`;
    if (!singleAxisNames.has(key)) {
      const own = standardValueName(axis.tag, axis.default) ?? (axis.tag === "wght" ? "Regular" : axis.tag === "wdth" ? "Normal" : axis.tag === "ital" ? "Roman" : undefined);
      if (own === undefined) unnamed.add(key);
      singleAxisNames.set(key, own ?? (axis.name || axis.tag));
    }
  }

  // Build single-axis STAT entries (Format 1, or Format 3 for style-linked defaults).
  const statValues: StatValue[] = [];
  const addedSingle = new Set<string>();
  const addSingle = (axisIndex: number, value: number, label: string, elidable: boolean) => {
    const key = `${axisIndex}:${value}`;
    if (addedSingle.has(key)) return;
    addedSingle.add(key);
    const axis = axes[axisIndex];
    const nameID = names.id(label);
    const flags = elidable ? ELIDABLE_AXIS_VALUE_NAME : 0;
    if (axis.tag === "wght" && Math.abs(value - 400) < 1e-3 && axis.min <= 400 && axis.max >= 700) {
      statValues.push({ format: 3, axis: axisIndex, value, linkedValue: 700, nameID, flags });
    } else if (axis.tag === "ital" && Math.abs(value) < 1e-3 && axis.min <= 0 && axis.max >= 1) {
      statValues.push({ format: 3, axis: axisIndex, value, linkedValue: 1, nameID, flags });
    } else {
      statValues.push({ format: 1, axis: axisIndex, value, nameID, flags });
    }
  };

  for (const [key, label] of singleAxisNames) {
    const [axisStr, valStr] = key.split(":");
    const axisIndex = Number(axisStr);
    const value = Number(valStr);
    const isDefault = Math.abs(value - axes[axisIndex].default) < 1e-3;
    addSingle(axisIndex, value, label, isDefault && (unnamed.has(key) || ELIDED_NAMES.has(label)));
  }

  // Handle multi-axis instances: decompose when parts are known, otherwise emit Format 4.
  for (const { name, nameID, coords, moved } of keptInstances) {
    if (moved.length < 2) continue;
    const partLabels = moved.map((axisIndex) => singleAxisNames.get(`${axisIndex}:${coords[axisIndex]}`) ?? standardValueName(axes[axisIndex].tag, coords[axisIndex]));
    const canDecompose =
      partLabels.every((label) => label !== undefined) &&
      partLabels.every((label) => normalizeStyleWords(name).includes(normalizeStyleWords(label!))) &&
      normalizeStyleWords(name).length === partLabels.reduce((sum, label) => sum + normalizeStyleWords(label!).length, 0);
    if (canDecompose) {
      moved.forEach((axisIndex, idx) => {
        addSingle(axisIndex, coords[axisIndex], partLabels[idx]!, false);
      });
    } else {
      statValues.push({
        format: 4,
        coords: moved.map((axis) => ({ axis, value: coords[axis] })),
        nameID,
        flags: 0,
      });
    }
  }

  if (extraItalAxis) {
    statValues.push({
      format: 1,
      axis: statAxes.length - 1,
      value: 1,
      nameID: names.id("Italic"),
      flags: 0,
    });
  }

  const regularRec = existing.find(({ nameID }) => nameID === 2);
  const elidedFallbackNameID = regularRec && regularRec.value === "Regular" ? 2 : names.id("Regular");

  return {
    fvar: encodeFvar(axes, instances),
    stat: encodeStat(
      sortedAxes,
      statValues.map((entry) => (entry.format === 4 ? { ...entry, coords: entry.coords.map(({ axis, value }) => ({ axis: statIndex[axis], value })).sort((a, b) => a.axis - b.axis) } : { ...entry, axis: statIndex[entry.axis] })),
      elidedFallbackNameID
    ),
    avar: encodeAvar(axes),
    names: names.records,
    instanceCount: instances.length,
  };
}
