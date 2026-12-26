/** The fvar, avar and STAT tables: axes, named instances, and their names. */
import type { DesignAxis, FontInstance } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import type { NameRecord } from "../tables/name.js";

const FIRST_OWN_NAME_ID = 256;
const NO_NAME = 0xffff;
const ELIDABLE_AXIS_VALUE_NAME = 0x0002;

/** Name IDs for strings that the standard ones do not cover; equal strings share one. */
class NameIds {
  private readonly ids = new Map<string, number>();

  id(value: string): number {
    const id = this.ids.get(value) ?? FIRST_OWN_NAME_ID + this.ids.size;
    this.ids.set(value, id);
    return id;
  }

  get records(): NameRecord[] {
    return [...this.ids].map(([value, nameID]) => ({ nameID, value }));
  }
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

/** A name for a position on one axis. */
interface AxisValue {
  axis: number;
  value: number;
  nameID: number;
  /** The axis default, whose name font menus leave out. */
  elidable: boolean;
}

/** Segment maps, which need the ends and the middle of the scale in place. */
function encodeAvar(axes: DesignAxis[]): Uint8Array | null {
  const maps = axes.map(({ map = [] }) => {
    const inner = map.filter(([from]) => from > -1 && from < 1 && from !== 0);
    return ([[-1, -1], [0, 0], [1, 1], ...inner] as [number, number][]).sort(([a], [b]) => a - b);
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

function encodeStat(axes: NamedAxis[], values: AxisValue[]): Uint8Array {
  const axesAt = 20;
  const valueOffsetsAt = axesAt + axes.length * 8;
  const w = new BinaryWriter(valueOffsetsAt + values.length * 14);
  w.uint16(1).uint16(1).uint16(8).uint16(axes.length).uint32(axesAt);
  w.uint16(values.length).uint32(values.length > 0 ? valueOffsetsAt : 0).uint16(2); // elided fallback: the style name
  axes.forEach(({ tag, nameID }, i) => w.tag(tag).uint16(nameID).uint16(i));
  values.forEach((_, i) => w.uint16(values.length * 2 + i * 12));
  for (const { axis, value, nameID, elidable } of values) {
    w.uint16(1).uint16(axis).uint16(elidable ? ELIDABLE_AXIS_VALUE_NAME : 0).uint16(nameID).fixed1616(value);
  }
  return w.toUint8Array();
}

/** The axis an instance's name describes: the only one off its default, or the only one there is. */
function describedAxis(coords: number[], axes: DesignAxis[]): number | null {
  const moved = [...axes.keys()].filter((i) => coords[i] !== axes[i].default);
  if (moved.length === 1) return moved[0];
  return moved.length === 0 && axes.length === 1 ? 0 : null;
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

export function buildAxisTables(designAxes: DesignAxis[], designInstances: FontInstance[], warnings: string[]): AxisTables {
  const names = new NameIds();
  const axes = designAxes.map((axis): NamedAxis => ({ ...axis, nameID: names.id(axis.name || axis.tag) }));
  const instances: NamedInstance[] = [];
  const values = new Map<string, AxisValue>();
  for (const { name, postscriptName, location } of designInstances) {
    const coords = axes.map(({ tag, default: def }) => location[tag] ?? def);
    if (coords.some((v, i) => v < axes[i].min || v > axes[i].max)) {
      warnings.push(`instance '${name}' lies outside the axes and was left out of fvar`);
      continue;
    }
    const psNameID = postscriptName ? names.id(postscriptName) : NO_NAME;
    const nameID = names.id(name);
    instances.push({ nameID, psNameID, coords });
    const axis = describedAxis(coords, axes);
    if (axis === null) continue;
    const value = coords[axis];
    const key = `${axis}:${value}`;
    if (!values.has(key)) values.set(key, { axis, value, nameID, elidable: value === axes[axis].default });
  }
  return {
    fvar: encodeFvar(axes, instances),
    stat: encodeStat(axes, [...values.values()]),
    avar: encodeAvar(axes),
    names: names.records,
    instanceCount: instances.length,
  };
}
