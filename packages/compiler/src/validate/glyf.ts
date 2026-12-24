/** loca and glyf. */
import { OutOfBounds, withinBounds, type Validation, type View } from "./context.js";

export function checkGlyf(v: Validation): void {
  const loca = v.tables.get("loca");
  const glyf = v.tables.get("glyf");
  const head = v.tables.get("head");
  if (!loca || !glyf || !head || v.numGlyphs < 0) return;
  const long = head.u16(50) === 1;
  const needed = (v.numGlyphs + 1) * (long ? 4 : 2);
  if (loca.length < needed) return v.error("loca", `table is ${loca.length} bytes, ${v.numGlyphs} glyphs need ${needed}`);

  const offsets = Array.from({ length: v.numGlyphs + 1 }, (_, i) => (long ? loca.u32(i * 4) : loca.u16(i * 2) * 2));
  if (offsets[0] !== 0) v.warn("loca", `first offset is ${offsets[0]}, expected 0`);
  let usable = true;
  for (let gid = 0; gid < v.numGlyphs; gid++) {
    const [start, end] = [offsets[gid], offsets[gid + 1]];
    if (start <= end && end <= glyf.length) continue;
    usable = false;
    if (end < start) v.error("loca", `offsets decrease at glyph ${gid} (${start} > ${end})`);
    else v.error("loca", `glyph ${gid} ends at ${end}, past glyf length ${glyf.length}`);
  }
  if (!usable) return;
  const components = new Map<number, number[]>();
  for (let gid = 0; gid < v.numGlyphs; gid++) {
    const [start, end] = [offsets[gid], offsets[gid + 1]];
    if (start === end) continue;
    withinBounds(
      () => checkGlyph(v, gid, glyf.part(start, end - start), components),
      () => v.error("glyf", `glyph ${gid}: data runs past its loca length`)
    );
  }
  checkCycles(v, components);
}

/** `components` holds the glyphs that each composite refers to. */
function checkCycles(v: Validation, components: ReadonlyMap<number, number[]>): void {
  const done = new Set<number>();
  for (const start of components.keys()) {
    // Depth first with a stack of its own, since a damaged font can nest components deeply.
    const path: { gid: number; next: number }[] = [{ gid: start, next: 0 }];
    const onPath = new Set([start]);
    while (path.length > 0) {
      const top = path[path.length - 1];
      const base = done.has(top.gid) ? undefined : components.get(top.gid)?.[top.next++];
      if (base === undefined) {
        done.add(top.gid);
        onPath.delete(top.gid);
        path.pop();
      } else if (onPath.has(base)) {
        if (base !== top.gid) v.error("glyf", `glyph ${top.gid}: its component ${base} contains it`);
      } else if (!done.has(base)) {
        v.tick();
        onPath.add(base);
        path.push({ gid: base, next: 0 });
      }
    }
  }
}

function checkGlyph(v: Validation, gid: number, t: View, components: Map<number, number[]>): void {
  v.tick();
  if (t.length < 10) return v.error("glyf", `glyph ${gid}: ${t.length} bytes, shorter than a glyph header`);
  const contours = t.i16(0);
  if (contours > 0) checkContours(v, gid, t, contours);
  if (contours >= 0) return;
  if (contours !== -1) v.warn("glyf", `glyph ${gid}: numberOfContours ${contours}, composites use -1`);
  components.set(gid, checkComponents(v, gid, t));
}

function checkContours(v: Validation, gid: number, t: View, contours: number): void {
  let last = -1;
  for (let i = 0; i < contours; i++) {
    const end = t.u16(10 + i * 2);
    if (end <= last) return v.error("glyf", `glyph ${gid}: endPtsOfContours not increasing at contour ${i}`);
    last = end;
  }
  const count = last + 1;
  let at = 12 + contours * 2 + t.u16(10 + contours * 2); // after the instructions
  const flags = new Uint8Array(count);
  for (let i = 0; i < count; ) {
    const flag = t.u8(at++);
    const repeat = flag & 0x08 ? t.u8(at++) : 0;
    if (i + 1 + repeat > count) return v.error("glyf", `glyph ${gid}: flag repeat runs past the point count`);
    flags.fill(flag, i, i + 1 + repeat);
    i += 1 + repeat;
  }
  v.tick(count);

  /** Whether every position on one axis is between `min` and `max`. */
  const axisFits = (short: number, sameOrPositive: number, min: number, max: number): boolean => {
    let value = 0;
    let fits = true;
    for (const flag of flags) {
      if (flag & short) value += flag & sameOrPositive ? t.u8(at++) : -t.u8(at++);
      else if (!(flag & sameOrPositive)) {
        value += t.i16(at);
        at += 2;
      }
      if (value < min || value > max) fits = false;
    }
    return fits;
  };
  const xFits = axisFits(0x02, 0x10, t.i16(2), t.i16(6));
  const yFits = axisFits(0x04, 0x20, t.i16(4), t.i16(8));
  if (!xFits || !yFits) v.error("glyf", `glyph ${gid}: points lie outside its bounding box`);
}

/** Returns the glyphs that the composite refers to. */
function checkComponents(v: Validation, gid: number, t: View): number[] {
  const bases: number[] = [];
  let at = 10;
  for (let more = true; more; ) {
    v.tick();
    const flags = t.u16(at);
    const base = t.u16(at + 2);
    bases.push(base);
    if (!v.hasGlyph(base)) v.error("glyf", `glyph ${gid}: component refers to glyph ${base}, past numGlyphs ${v.numGlyphs}`);
    if (base === gid) v.error("glyf", `glyph ${gid}: component refers to itself`);
    const offsetBytes = flags & 0x0001 ? 4 : 2;
    const scaleBytes = flags & 0x0008 ? 2 : flags & 0x0040 ? 4 : flags & 0x0080 ? 8 : 0;
    at += 4 + offsetBytes + scaleBytes;
    if (at > t.length) throw new OutOfBounds();
    more = (flags & 0x0020) !== 0;
  }
  return bases;
}
