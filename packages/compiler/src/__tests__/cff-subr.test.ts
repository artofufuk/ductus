/** Deterministic CFF and CFF2 charstring subroutinization. */
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import type { FontProject, GlyphContour } from "@ductus/shared";
import { compileOTF, compileVariableOTF, readFont, readSfntTables } from "../index.js";
import { encodeSubrNumber, subrBias } from "../glyphs/cff-subr.js";
import { cffOutlines } from "../read/cff.js";
import { buildCffTable } from "../tables/cff.js";
import { View } from "../validate/context.js";
import { ellipse, glyph, project, rect, rng } from "./helpers.js";

// A font has the second in it when it was made, and two that are compared must have the same
mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 31) });

function tableBytes(sfnt: Uint8Array, tag: string): Uint8Array {
  const data = readSfntTables(sfnt).tables.find((t) => t.tag === tag)?.data;
  assert.ok(data, `missing table '${tag}'`);
  return data;
}

function viewOf(bytes: Uint8Array): View {
  return new View(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0, bytes.byteLength);
}

function contoursEqual(a: GlyphContour[], b: GlyphContour[]): boolean {
  if (a.length !== b.length) return false;
  for (let c = 0; c < a.length; c++) {
    const ca = a[c];
    const cb = b[c];
    if (ca.closed !== cb.closed || ca.nodes.length !== cb.nodes.length) return false;
    for (let n = 0; n < ca.nodes.length; n++) {
      const na = ca.nodes[n];
      const nb = cb.nodes[n];
      if (
        Math.abs(na.x - nb.x) > 0.01 ||
        Math.abs(na.y - nb.y) > 0.01 ||
        Math.abs(na.inX - nb.inX) > 0.01 ||
        Math.abs(na.inY - nb.inY) > 0.01 ||
        Math.abs(na.outX - nb.outX) > 0.01 ||
        Math.abs(na.outY - nb.outY) > 0.01 ||
        na.degree !== nb.degree
      ) {
        return false;
      }
    }
  }
  return true;
}

function repeatedShapesProject(glyphCount: number, withBoldMaster = false): FontProject {
  const rand = rng(6501);
  // Reusable library of boxes and circles so glyphs share real outline pieces.
  const boxPool = Array.from({ length: 12 }, (_, i) => {
    const x = 40 + (i % 4) * 140;
    const y = 20 + Math.floor(i / 4) * 200;
    return rect(x, y, x + 80, y + 120);
  });
  const circlePool = Array.from({ length: 6 }, (_, i) => ellipse(140 + (i % 3) * 180, 180 + Math.floor(i / 3) * 260, 48, 52));
  const glyphs = Array.from({ length: glyphCount }, (_, i) => {
    const contours: GlyphContour[] = [];
    for (let b = 0; b < 10; b++) {
      const base = boxPool[Math.floor(rand() * boxPool.length)];
      const dx = (b % 2) * 6;
      const dy = Math.floor(rand() * 2) * 4;
      contours.push({
        closed: true,
        nodes: base.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy, inX: n.inX + dx, inY: n.inY + dy, outX: n.outX + dx, outY: n.outY + dy })),
      });
    }
    for (let c = 0; c < 3; c++) {
      const base = circlePool[Math.floor(rand() * circlePool.length)];
      const dx = c * 10;
      contours.push({
        closed: true,
        nodes: base.nodes.map((n) => ({ ...n, x: n.x + dx, inX: n.inX + dx, outX: n.outX + dx })),
      });
    }
    return glyph(`g${i}`, 0xe000 + i, contours, { advanceWidth: 700 });
  });
  const p = project(glyphs);
  if (withBoldMaster) {
    p.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    p.masters = [
      { id: "w400", name: "Regular", location: { wght: 400 }, metrics: p.metrics },
      { id: "w700", name: "Bold", location: { wght: 700 }, metrics: p.metrics },
    ];
    for (const g of Object.values(p.glyphs)) {
      g.layers = {
        w700: {
          advanceWidth: g.advanceWidth + 40,
          contours: g.contours.map((contour) => ({
            closed: contour.closed,
            nodes: contour.nodes.map((n) => ({
              ...n,
              x: n.x + 12,
              y: n.y + 8,
              inX: n.inX + 12,
              inY: n.inY + 8,
              outX: n.outX + 12,
              outY: n.outY + 8,
            })),
          })),
          anchors: [],
          components: [],
        },
      };
    }
  }
  return p;
}

describe("CFF and CFF2 charstring subroutinization", () => {
  it("preserves exact outlines and hints across static OTF and is deterministic", () => {
    const p = repeatedShapesProject(40, false);
    const plain = compileOTF(p, { subroutinize: false, autohint: true });
    const subrA = compileOTF(p, { subroutinize: true, autohint: true });
    const subrB = compileOTF(p, { subroutinize: true, autohint: true });

    assert.equal(plain.report.validation?.ok, true);
    assert.equal(subrA.report.validation?.ok, true);
    assert.deepEqual(subrA.bytes, subrB.bytes, "subroutinization must be deterministic");

    const plainBack = readFont(plain.bytes).project;
    const subrBack = readFont(subrA.bytes).project;
    for (const name of Object.keys(plainBack.glyphs)) {
      assert.ok(contoursEqual(plainBack.glyphs[name].contours, subrBack.glyphs[name].contours), `outline mismatch in ${name}`);
    }
    assert.ok(tableBytes(subrA.bytes, "CFF ").length < tableBytes(plain.bytes, "CFF ").length);
  });

  it("preserves exact variable CFF2 outlines at default, intermediate, and bold coordinates", () => {
    const p = repeatedShapesProject(30, true);
    const plain = compileVariableOTF(p, { subroutinize: false, autohint: true });
    const subr = compileVariableOTF(p, { subroutinize: true, autohint: true });

    assert.equal(plain.report.validation?.ok, true);
    assert.equal(subr.report.validation?.ok, true);
    assert.ok(tableBytes(subr.bytes, "CFF2").length < tableBytes(plain.bytes, "CFF2").length);

    const a = cffOutlines(viewOf(tableBytes(plain.bytes, "CFF2")), true);
    const b = cffOutlines(viewOf(tableBytes(subr.bytes, "CFF2")), true);
    assert.equal(a.glyphCount, b.glyphCount);
    for (const place of [[0], [0.5], [1]]) {
      for (let gid = 0; gid < a.glyphCount; gid++) {
        assert.ok(contoursEqual(a.read(gid, place).contours, b.read(gid, place).contours), `CFF2 mismatch gid=${gid} place=${place}`);
      }
    }
  });

  it("handles CFF global subroutine bias thresholds at >1,240 and >33,900 subrs", () => {
    for (const count of [1250, 33950]) {
      const bias = subrBias(count);
      const targetIndex = count - 1;
      const globalSubrs = Array.from({ length: count }, (_, i) =>
        i === targetIndex ? Uint8Array.from([139 + 50, 139 + 60, 21, 11]) : Uint8Array.from([11])
      );
      const callBytes = [...encodeSubrNumber(targetIndex - bias), 29, 139 + 10, 139 + 0, 5, 14];
      const cff = buildCffTable({
        postscriptName: "BiasTest-Regular",
        fullName: "Bias Test Regular",
        familyName: "Bias Test",
        weight: "Regular",
        unitsPerEm: 1000,
        italicAngle: 0,
        underlinePosition: -100,
        underlineThickness: 50,
        fontBBox: { xMin: 0, yMin: 0, xMax: 100, yMax: 100 },
        glyphNames: [".notdef", "A"],
        charstrings: [Uint8Array.from([14]), Uint8Array.from(callBytes)],
        globalSubrs,
      });
      const reader = cffOutlines(viewOf(cff), false);
      const outline = reader.read(1, []);
      assert.equal(outline.contours.length, 1);
      assert.equal(outline.contours[0].nodes[0].x, 50);
      assert.equal(outline.contours[0].nodes[0].y, 60);
      assert.equal(outline.contours[0].nodes[1].x, 60);
      assert.equal(outline.contours[0].nodes[1].y, 60);
    }
  });

  it("reduces a 2,000-glyph CFF and CFF2 table substantially", () => {
    const staticFont = repeatedShapesProject(2000, false);
    const t0 = performance.now();
    const sOff = compileOTF(staticFont, { subroutinize: false, validate: false });
    const sOn = compileOTF(staticFont, { subroutinize: true, validate: true });
    const staticMs = Math.round(performance.now() - t0);
    const cffBefore = tableBytes(sOff.bytes, "CFF ").length;
    const cffAfter = tableBytes(sOn.bytes, "CFF ").length;
    const staticRatio = 1 - cffAfter / cffBefore;
    assert.equal(sOn.report.validation?.ok, true);
    assert.ok(staticRatio >= 0.4, `expected >=40% CFF reduction, got ${(staticRatio * 100).toFixed(1)}% (${cffBefore} -> ${cffAfter})`);

    const varFont = repeatedShapesProject(2000, true);
    const t1 = performance.now();
    const vOff = compileVariableOTF(varFont, { subroutinize: false, validate: false });
    const vOn = compileVariableOTF(varFont, { subroutinize: true, validate: true });
    const varMs = Math.round(performance.now() - t1);
    const cff2Before = tableBytes(vOff.bytes, "CFF2").length;
    const cff2After = tableBytes(vOn.bytes, "CFF2").length;
    const varRatio = 1 - cff2After / cff2Before;
    assert.equal(vOn.report.validation?.ok, true);
    assert.ok(varRatio >= 0.4, `expected >=40% CFF2 reduction, got ${(varRatio * 100).toFixed(1)}% (${cff2Before} -> ${cff2After})`);

    console.log(
      `CFF-subr 2k metrics: static CFF ${cffBefore} -> ${cffAfter} (${(staticRatio * 100).toFixed(1)}%, ${staticMs}ms); ` +
      `variable CFF2 ${cff2Before} -> ${cff2After} (${(varRatio * 100).toFixed(1)}%, ${varMs}ms)`
    );
  });
});
