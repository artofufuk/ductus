/**
 * What the browsers of older Illustrators lack: 2021 has Chromium 74 (CEP 10)
 * or 88 (CEP 11), 2025 up to 29.5.0 has 88. The build turns newer syntax into
 * older; these are the functions. Imported before everything else.
 */
type List = { readonly length: number; readonly [index: number]: unknown };

function at(this: List, index: number): unknown {
  const n = Math.trunc(index) || 0;
  return this[n < 0 ? n + this.length : n];
}

const TypedArray = Object.getPrototypeOf(Uint8Array.prototype) as object;
for (const prototype of [Array.prototype, String.prototype, TypedArray]) {
  if (!("at" in prototype)) Object.defineProperty(prototype, "at", { value: at, writable: true, configurable: true });
}

/** A deep copy of plain data, as the browser's own makes it: with undefined, NaN, dates, maps, sets, typed arrays and circles. */
export function clone<T>(value: T, known = new Map<unknown, unknown>()): T {
  if (typeof value === "function" || typeof value === "symbol") throw new TypeError("This value cannot be copied");
  if (typeof value !== "object" || value === null) return value;
  if (known.has(value)) return known.get(value) as T;
  const keep = <C>(copy: C): C => {
    known.set(value, copy);
    return copy;
  };
  if (Array.isArray(value)) {
    const copy = keep(new Array<unknown>(value.length));
    for (const key of Object.keys(value)) copy[Number(key)] = clone(value[Number(key)], known);
    return copy as T;
  }
  if (value instanceof Date) return keep(new Date(value.getTime())) as T;
  if (value instanceof RegExp) return keep(new RegExp(value.source, value.flags)) as T;
  if (value instanceof ArrayBuffer) return keep(value.slice(0)) as T;
  if (ArrayBuffer.isView(value)) {
    const { buffer, byteOffset, byteLength, constructor } = value;
    return keep(new (constructor as new (buffer: ArrayBufferLike, offset: number, length?: number) => T)(clone(buffer, known), byteOffset, value instanceof DataView ? byteLength : (value as unknown as Uint8Array).length)) as T;
  }
  if (value instanceof Map) {
    const copy = keep(new Map<unknown, unknown>());
    value.forEach((own, key) => copy.set(clone(key, known), clone(own, known)));
    return copy as T;
  }
  if (value instanceof Set) {
    const copy = keep(new Set<unknown>());
    value.forEach((own) => copy.add(clone(own, known)));
    return copy as T;
  }
  const copy = keep<Record<string, unknown>>({});
  for (const [key, own] of Object.entries(value)) copy[key] = clone(own, known);
  return copy as T;
}

if (typeof globalThis.structuredClone !== "function") globalThis.structuredClone = ((value: unknown) => clone(value)) as typeof structuredClone;
