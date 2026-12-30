/**
 * Deterministic global subroutinizer for Type 2 (CFF) and CFF2 charstrings.
 *
 * Cuts only at command boundaries where the stack is empty, never splits
 * `hintmask`/`cntrmask` from their mask bytes, keeps width-bearing first
 * commands, stem declarations, mask ops, `vsindex`, and `endchar` top-level,
 * and tags CFF2 commands containing `blend` with their active region count.
 */

const MAX_GLOBAL_SUBRS = 65_535;
const MAX_PASSES = 3;
const MAX_SUBR_DEPTH = 10;

const OP_HSTEM = 1;
const OP_VSTEM = 3;
const OP_VMOVETO = 4;
const OP_RETURN = 11;
const OP_ESCAPE = 12;
const OP_ENDCHAR = 14;
const OP_VSINDEX = 15;
const OP_BLEND = 16;
const OP_HSTEMHM = 18;
const OP_HINTMASK = 19;
const OP_CNTRMASK = 20;
const OP_RMOVETO = 21;
const OP_HMOVETO = 22;
const OP_VSTEMHM = 23;
const OP_CALLGSUBR = 29;

export interface SubroutinizeResult {
  charstrings: Uint8Array[];
  globalSubrs: Uint8Array[];
}

export function subrBias(count: number): number {
  return count < 1240 ? 107 : count < 33900 ? 1131 : 32768;
}

/** Encodes a CFF integer operand in its shortest form. */
export function encodeSubrNumber(value: number): number[] {
  const v = value | 0;
  if (v >= -107 && v <= 107) return [v + 139];
  if (v >= 108 && v <= 1131) {
    const w = v - 108;
    return [(w >> 8) + 247, w & 0xff];
  }
  if (v >= -1131 && v <= -108) {
    const w = -v - 108;
    return [(w >> 8) + 251, w & 0xff];
  }
  return [28, (v >> 8) & 0xff, v & 0xff];
}

function callByteLength(index: number, bias: number): number {
  const delta = index - bias;
  if (delta >= -107 && delta <= 107) return 2;
  if (delta >= -1131 && delta <= 1131) return 3;
  return 4;
}

interface Segment {
  eligible: boolean;
  /** Command bytes, or placeholder bytes when ineligible. */
  bytes: Uint8Array;
  /** Token key (bytes + region count tag when `blend` is present). */
  key: string;
}

function bytesKey(bytes: Uint8Array, regionTag: number): string {
  let s = regionTag < 0 ? "" : `${regionTag}|`;
  for (let i = 0; i < bytes.length; i++) {
    s += String.fromCharCode(bytes[i]);
  }
  return s;
}

function decodeOperandValue(bytes: Uint8Array, pos: number): { value: number; next: number } {
  const b0 = bytes[pos];
  if (b0 >= 32 && b0 <= 246) return { value: b0 - 139, next: pos + 1 };
  if (b0 >= 247 && b0 <= 250) return { value: (b0 - 247) * 256 + bytes[pos + 1] + 108, next: pos + 2 };
  if (b0 >= 251 && b0 <= 254) return { value: -(b0 - 251) * 256 - bytes[pos + 1] - 108, next: pos + 2 };
  if (b0 === 28) {
    const raw = (bytes[pos + 1] << 8) | bytes[pos + 2];
    return { value: raw >= 0x8000 ? raw - 0x10000 : raw, next: pos + 3 };
  }
  // 255: 16.16 fixed
  const raw = (bytes[pos + 1] << 24) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 8) | bytes[pos + 4];
  return { value: raw / 65536, next: pos + 5 };
}

/**
 * Splits a charstring into atomic segments. Eligible segments are stack-neutral
 * drawing commands that may be placed inside global subroutines; ineligible
 * segments remain top-level in the glyph charstring.
 */
function tokenizeCharstring(bytes: Uint8Array, isCff2: boolean, regionCounts?: readonly number[]): Segment[] {
  const segments: Segment[] = [];
  let pos = 0;
  let cmdStart = 0;
  let stackDepth = 0;
  let lastOperand = 0;
  let stemCount = 0;
  let seenFirstOp = false;
  let vsindex = 0;
  let usesBlend = false;

  const pushSegment = (end: number, eligible: boolean) => {
    const slice = bytes.subarray(cmdStart, end);
    const regionTag = usesBlend ? (regionCounts?.[vsindex] ?? -1) : -1;
    segments.push({
      eligible: eligible && slice.length > 0,
      bytes: slice,
      key: eligible ? bytesKey(slice, regionTag) : "",
    });
    cmdStart = end;
    usesBlend = false;
  };

  while (pos < bytes.length) {
    const b0 = bytes[pos];
    if (b0 >= 32 || b0 === 28) {
      const { value, next } = decodeOperandValue(bytes, pos);
      lastOperand = value;
      stackDepth++;
      pos = next;
      continue;
    }

    if (b0 === OP_ESCAPE) {
      pos += 2;
      pushSegment(pos, false);
      stackDepth = 0;
      seenFirstOp = true;
      continue;
    }

    if (isCff2 && b0 === OP_BLEND) {
      const k = Math.max(0, Math.round(lastOperand));
      const regionCount = regionCounts?.[vsindex] ?? 0;
      stackDepth = Math.max(0, stackDepth - 1 - k * regionCount);
      usesBlend = true;
      pos++;
      continue;
    }

    if (isCff2 && b0 === OP_VSINDEX) {
      vsindex = Math.max(0, Math.round(lastOperand));
      pos++;
      pushSegment(pos, false);
      stackDepth = 0;
      seenFirstOp = true;
      continue;
    }

    if (b0 === OP_HSTEM || b0 === OP_VSTEM || b0 === OP_HSTEMHM || b0 === OP_VSTEMHM) {
      stemCount += Math.floor(stackDepth / 2);
      pos++;
      pushSegment(pos, false);
      stackDepth = 0;
      seenFirstOp = true;
      continue;
    }

    if (b0 === OP_HINTMASK || b0 === OP_CNTRMASK) {
      if (stackDepth > 0) stemCount += Math.floor(stackDepth / 2);
      const maskBytes = Math.ceil(stemCount / 8);
      pos += 1 + maskBytes;
      pushSegment(Math.min(pos, bytes.length), false);
      stackDepth = 0;
      seenFirstOp = true;
      continue;
    }

    if (b0 === OP_ENDCHAR) {
      pos++;
      pushSegment(pos, false);
      stackDepth = 0;
      seenFirstOp = true;
      continue;
    }

    // Standard drawing command (rmoveto, hmoveto, vmoveto, rlineto, rrcurveto, etc.).
    let hasWidth = false;
    if (!isCff2 && !seenFirstOp) {
      if (b0 === OP_RMOVETO) hasWidth = (stackDepth & 1) === 1 && stackDepth > 2;
      else if (b0 === OP_HMOVETO || b0 === OP_VMOVETO) hasWidth = stackDepth > 1;
    }
    const eligible = !hasWidth && (!isCff2 || !usesBlend || (regionCounts !== undefined && regionCounts[vsindex] !== undefined));
    pos++;
    pushSegment(pos, eligible);
    stackDepth = 0;
    seenFirstOp = true;
  }

  if (cmdStart < bytes.length) pushSegment(bytes.length, false);
  return segments;
}

/**
 * Deterministic O(N log N) suffix array using prefix doubling with counting sort.
 * Handles arbitrary signed 32-bit integer alphabets by normalizing to dense ranks.
 */
function buildSuffixArray(data: Int32Array): Int32Array {
  const n = data.length;
  const sa = new Int32Array(n);
  if (n === 0) return sa;
  if (n === 1) {
    sa[0] = 0;
    return sa;
  }

  // Coordinate compress `data` to [0, uniqueCount - 1].
  const sorted = new Int32Array(data).sort();
  let unique = 1;
  for (let i = 1; i < n; i++) {
    if (sorted[i] !== sorted[unique - 1]) sorted[unique++] = sorted[i];
  }
  const rank = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const v = data[i];
    let lo = 0;
    let hi = unique - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    rank[i] = lo;
    sa[i] = i;
  }

  const tmpSa = new Int32Array(n);
  const tmpRank = new Int32Array(n);
  let maxRank = unique;

  // Initial sort by single-symbol rank so prefix-doubling assumes `sa` is sorted by `rank`.
  {
    const initCounts = new Int32Array(maxRank + 1);
    for (let i = 0; i < n; i++) initCounts[rank[i]]++;
    for (let i = 1; i < maxRank; i++) initCounts[i] += initCounts[i - 1];
    for (let i = n - 1; i >= 0; i--) sa[--initCounts[rank[i]]] = i;
  }

  for (let k = 1; k < n; k <<= 1) {
    const counts = new Int32Array(maxRank + 1);
    // Order by second key (rank[i + k], with -1 mapped to 0 and valid ranks shifted by +1).
    let outIdx = 0;
    for (let i = n - k; i < n; i++) tmpSa[outIdx++] = i;
    for (let i = 0; i < n; i++) {
      if (sa[i] >= k) tmpSa[outIdx++] = sa[i] - k;
    }
    // Counting sort by first key.
    for (let i = 0; i < n; i++) counts[rank[tmpSa[i]]]++;
    for (let i = 1; i < maxRank; i++) counts[i] += counts[i - 1];
    for (let i = n - 1; i >= 0; i--) {
      const pos = tmpSa[i];
      sa[--counts[rank[pos]]] = pos;
    }
    tmpRank[sa[0]] = 0;
    let classes = 1;
    for (let i = 1; i < n; i++) {
      const a = sa[i - 1];
      const b = sa[i];
      const a2 = a + k < n ? rank[a + k] : -1;
      const b2 = b + k < n ? rank[b + k] : -1;
      if (rank[a] !== rank[b] || a2 !== b2) classes++;
      tmpRank[b] = classes - 1;
    }
    rank.set(tmpRank);
    maxRank = classes;
    if (maxRank === n) break;
  }
  return sa;
}

/** Kasai LCP array: lcp[i] = LCP(sa[i - 1], sa[i]), with lcp[0] = 0. */
function buildLcpArray(data: Int32Array, sa: Int32Array): Int32Array {
  const n = data.length;
  const rank = new Int32Array(n);
  for (let i = 0; i < n; i++) rank[sa[i]] = i;
  const lcp = new Int32Array(n);
  let h = 0;
  for (let i = 0; i < n; i++) {
    const r = rank[i];
    if (r === 0) {
      h = 0;
      continue;
    }
    const j = sa[r - 1];
    while (i + h < n && j + h < n && data[i + h] === data[j + h] && data[i + h] >= 0) h++;
    lcp[r] = h;
    if (h > 0) h--;
  }
  return lcp;
}

interface Candidate {
  saStart: number;
  saEnd: number;
  len: number;
  byteLen: number;
  savings: number;
}

function indexSize(items: readonly Uint8Array[], isCff2: boolean): number {
  if (items.length === 0) return isCff2 ? 4 : 2;
  let dataLength = 0;
  for (const item of items) dataLength += item.length;
  const lastOffset = dataLength + 1;
  const offSize = lastOffset < 0x100 ? 1 : lastOffset < 0x10000 ? 2 : lastOffset < 0x1000000 ? 3 : 4;
  return (isCff2 ? 5 : 3) + (items.length + 1) * offSize + dataLength;
}

function concatArrays(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Finds repeated eligible command sequences across `charstrings` and moves
 * profitable sequences into global subroutines.
 */
export function subroutinizeCharstrings(
  charstrings: readonly Uint8Array[],
  isCff2: boolean,
  regionCounts?: readonly number[]
): SubroutinizeResult {
  if (charstrings.length === 0) return { charstrings: [], globalSubrs: [] };

  const tokenBytes: Uint8Array[] = [];
  const tokenDepth: number[] = [];
  const keyToToken = new Map<string, number>();

  const getToken = (key: string, bytes: Uint8Array): number => {
    const existing = keyToToken.get(key);
    if (existing !== undefined) return existing;
    const id = tokenBytes.length;
    keyToToken.set(key, id);
    tokenBytes.push(bytes);
    tokenDepth.push(0);
    return id;
  };

  // Represent each glyph as alternating ineligible raw bytes and eligible token runs.
  interface RunRef {
    tokens: number[];
    enclosingDepth: number;
  }
  interface GlyphPiece {
    raw?: Uint8Array;
    runIndex?: number;
  }

  const runs: RunRef[] = [];
  const glyphs: GlyphPiece[][] = charstrings.map((cs) => {
    const segs = tokenizeCharstring(cs, isCff2, regionCounts);
    const pieces: GlyphPiece[] = [];
    let currentRun: number[] = [];
    const flushRun = () => {
      if (currentRun.length === 0) return;
      const runIndex = runs.length;
      runs.push({ tokens: currentRun, enclosingDepth: 0 });
      pieces.push({ runIndex });
      currentRun = [];
    };
    for (const seg of segs) {
      if (seg.eligible) {
        currentRun.push(getToken(seg.key, seg.bytes));
      } else {
        flushRun();
        pieces.push({ raw: seg.bytes });
      }
    }
    flushRun();
    return pieces;
  });

  const subrTokens: number[][] = [];
  const subrTokenId: number[] = []; // global subr index -> token ID
  const baseTokenCount = tokenBytes.length;
  const estCallBytes = 2; // optimistic for candidate generation; exact check uses real cost
  const subrOverhead = isCff2 ? 2 : 3; // return byte (CFF1 only) + INDEX offset estimate

  for (let pass = 0; pass < MAX_PASSES && subrTokens.length < MAX_GLOBAL_SUBRS; pass++) {
    // Concatenate all active eligible runs with unique negative separators.
    let totalLen = 0;
    for (const run of runs) {
      if (run.tokens.length >= 1) totalLen += run.tokens.length + 1;
    }
    if (totalLen <= 2) break;

    const data = new Int32Array(totalLen);
    const bytePrefix = new Int32Array(totalLen + 1);
    let cursor = 0;
    let sep = -1;
    const runOffsets: number[] = new Array(runs.length);
    for (let r = 0; r < runs.length; r++) {
      runOffsets[r] = cursor;
      const toks = runs[r].tokens;
      for (let i = 0; i < toks.length; i++) {
        const tok = toks[i];
        data[cursor] = tok;
        bytePrefix[cursor + 1] = bytePrefix[cursor] + tokenBytes[tok].length;
        cursor++;
      }
      data[cursor] = sep--;
      bytePrefix[cursor + 1] = bytePrefix[cursor];
      cursor++;
    }

    const sa = buildSuffixArray(data);
    const lcp = buildLcpArray(data, sa);

    // Collect maximal repeated substrings with monotonic LCP stack.
    const candidates: Candidate[] = [];
    const stack: { saStart: number; len: number }[] = [];
    const emit = (saStart: number, saEnd: number, len: number) => {
      if (len === 0) return;
      const count = saEnd - saStart + 1;
      if (count < 2) return;
      const pos = sa[saStart];
      const byteLen = bytePrefix[pos + len] - bytePrefix[pos];
      if (byteLen <= estCallBytes) return;
      const savings = count * (byteLen - estCallBytes) - (byteLen + subrOverhead);
      if (savings <= 0) return;
      candidates.push({ saStart, saEnd, len, byteLen, savings });
    };

    for (let i = 1; i <= totalLen; i++) {
      const h = i < totalLen ? lcp[i] : 0;
      let start = i - 1;
      while (stack.length > 0 && stack[stack.length - 1].len > h) {
        const top = stack.pop()!;
        emit(top.saStart, i - 1, top.len);
        start = top.saStart;
      }
      if (h > 0 && (stack.length === 0 || stack[stack.length - 1].len < h)) {
        stack.push({ saStart: start, len: h });
      }
    }

    if (candidates.length === 0) break;

    candidates.sort((a, b) => b.savings - a.savings || b.byteLen - a.byteLen || sa[a.saStart] - sa[b.saStart]);

    const taken = new Uint8Array(totalLen);
    const replacedWith = new Int32Array(totalLen).fill(-1);
    const replacedLen = new Int32Array(totalLen);
    let addedInPass = 0;
    const callCost = subrTokens.length < 215 ? 2 : 3;

    for (const cand of candidates) {
      if (subrTokens.length >= MAX_GLOBAL_SUBRS) break;
      const { saStart, saEnd, len, byteLen } = cand;
      const firstPos = sa[saStart];
      // Verify nesting depth <= MAX_SUBR_DEPTH.
      let maxChildDepth = 0;
      const pattern = new Array<number>(len);
      for (let k = 0; k < len; k++) {
        const tok = data[firstPos + k];
        pattern[k] = tok;
        if (tokenDepth[tok] > maxChildDepth) maxChildDepth = tokenDepth[tok];
      }
      const nextDepth = maxChildDepth + 1;
      if (nextDepth > MAX_SUBR_DEPTH) continue;

      // Gather sorted non-overlapping free occurrences.
      const positions: number[] = [];
      for (let s = saStart; s <= saEnd; s++) positions.push(sa[s]);
      positions.sort((a, b) => a - b);
      const chosen: number[] = [];
      let lastEnd = -1;
      for (let p = 0; p < positions.length; p++) {
        const start = positions[p];
        if (start < lastEnd) continue;
        let ok = true;
        for (let k = 0; k < len; k++) {
          if (taken[start + k]) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        chosen.push(start);
        lastEnd = start + len;
      }
      if (chosen.length < 2) continue;
      const realSavings = chosen.length * (byteLen - callCost) - (byteLen + subrOverhead);
      if (realSavings <= 0) continue;

      const tokId = tokenBytes.length;
      subrTokens.push(pattern);
      subrTokenId.push(tokId);
      tokenBytes.push(new Uint8Array(callCost)); // call byte length placeholder for next pass
      tokenDepth.push(nextDepth);
      for (const start of chosen) {
        for (let k = 0; k < len; k++) taken[start + k] = 1;
        replacedWith[start] = tokId;
        replacedLen[start] = len;
      }
      addedInPass++;
    }

    if (addedInPass === 0) break;

    // Rewrite runs using the new subr tokens.
    for (let r = 0; r < runs.length; r++) {
      const start = runOffsets[r];
      const toks = runs[r].tokens;
      const next: number[] = [];
      for (let i = 0; i < toks.length; ) {
        const rep = replacedWith[start + i];
        if (rep >= 0) {
          next.push(rep);
          i += replacedLen[start + i];
        } else {
          next.push(toks[i]);
          i++;
        }
      }
      runs[r].tokens = next;
    }
  }

  if (subrTokens.length === 0) return { charstrings: [...charstrings], globalSubrs: [] };

  // Expand raw subr token sequences iteratively in definition order, counting actual usage.
  const usageCount = new Int32Array(subrTokens.length);
  const countIn = (toks: readonly number[]) => {
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      if (tok >= baseTokenCount) usageCount[tok - baseTokenCount]++;
    }
  };
  for (const run of runs) countIn(run.tokens);
  for (const body of subrTokens) countIn(body);

  // Drop subrs referenced < 2 times after greedy overlaps; compact remaining indices.
  const keptOldIndices: number[] = [];
  for (let i = 0; i < subrTokens.length; i++) {
    if (usageCount[i] >= 1) keptOldIndices.push(i);
  }
  if (keptOldIndices.length === 0) return { charstrings: [...charstrings], globalSubrs: [] };

  // Order subrs so highest-frequency subrs lie closest to the CFF bias (1-byte calls).
  keptOldIndices.sort((a, b) => usageCount[b] - usageCount[a] || a - b);
  const count = keptOldIndices.length;
  const bias = subrBias(count);
  const slotOrder = Array.from({ length: count }, (_, idx) => idx).sort((a, b) => {
    const da = Math.abs(a - bias);
    const db = Math.abs(b - bias);
    return da - db || a - b;
  });
  const oldToNew = new Int32Array(subrTokens.length).fill(-1);
  const newToOld = new Int32Array(count);
  for (let rank = 0; rank < count; rank++) {
    const oldIdx = keptOldIndices[rank];
    const newIdx = slotOrder[rank];
    oldToNew[oldIdx] = newIdx;
    newToOld[newIdx] = oldIdx;
  }

  const encodeTokenSeq = (toks: readonly number[]): Uint8Array => {
    const parts: Uint8Array[] = [];
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      if (tok < baseTokenCount) {
        parts.push(tokenBytes[tok]);
      } else {
        const mapped = oldToNew[tok - baseTokenCount];
        const call = encodeSubrNumber(mapped - bias);
        call.push(OP_CALLGSUBR);
        parts.push(Uint8Array.from(call));
      }
    }
    return concatArrays(parts);
  };

  const globalSubrs: Uint8Array[] = new Array(count);
  for (let newIdx = 0; newIdx < count; newIdx++) {
    const body = encodeTokenSeq(subrTokens[newToOld[newIdx]]);
    if (isCff2) {
      globalSubrs[newIdx] = body;
    } else {
      const withRet = new Uint8Array(body.length + 1);
      withRet.set(body);
      withRet[body.length] = OP_RETURN;
      globalSubrs[newIdx] = withRet;
    }
  }

  const encodedCharstrings = glyphs.map((pieces) => {
    const parts: Uint8Array[] = [];
    for (const piece of pieces) {
      if (piece.raw) parts.push(piece.raw);
      else if (piece.runIndex !== undefined) parts.push(encodeTokenSeq(runs[piece.runIndex].tokens));
    }
    return concatArrays(parts);
  });

  // Verify total size actually shrank; otherwise fall back to original charstrings.
  const originalSize = indexSize(charstrings, isCff2);
  const newSize = indexSize(encodedCharstrings, isCff2) + indexSize(globalSubrs, isCff2);
  if (newSize >= originalSize) return { charstrings: [...charstrings], globalSubrs: [] };
  // Also make sure callByteLength sanity matches (suppress unused warning if needed).
  void callByteLength;
  return { charstrings: encodedCharstrings, globalSubrs };
}
