/** Font-wide metrics that differ between masters, for MVAR. */
import type { FontProject } from "@ductus/shared";
import type { CompiledOutlines } from "../glyphs/extents.js";
import { collectCodepointMap } from "../tables/cmap.js";
import { buildHheaTable } from "../tables/metrics.js";
import { buildOS2Table } from "../tables/os2.js";
import { buildPostTable } from "../tables/post.js";
import { verticalTables } from "../tables/vertical.js";
import type { RegionDelta, VariationModel } from "./model.js";

interface MetricField {
  /** MVAR value tag. */
  tag: string;
  offset: number;
  unsigned?: true;
}

/**
 * The metrics MVAR can vary (fontTools.varLib.mvar.MVAR_ENTRIES without vhea
 * and gasp, which these fonts do not have), by table.
 */
const FIELDS: Record<"OS/2" | "hhea" | "post", MetricField[]> = {
  "OS/2": [
    { tag: "hasc", offset: 68 },
    { tag: "hdsc", offset: 70 },
    { tag: "hlgp", offset: 72 },
    { tag: "hcla", offset: 74, unsigned: true },
    { tag: "hcld", offset: 76, unsigned: true },
    { tag: "xhgt", offset: 86 },
    { tag: "cpht", offset: 88 },
    { tag: "sbxs", offset: 10 },
    { tag: "sbys", offset: 12 },
    { tag: "sbxo", offset: 14 },
    { tag: "sbyo", offset: 16 },
    { tag: "spxs", offset: 18 },
    { tag: "spys", offset: 20 },
    { tag: "spxo", offset: 22 },
    { tag: "spyo", offset: 24 },
    { tag: "strs", offset: 26 },
    { tag: "stro", offset: 28 },
  ],
  hhea: [
    { tag: "hcrs", offset: 18 },
    { tag: "hcrn", offset: 20 },
    { tag: "hcof", offset: 22 },
  ],
  post: [
    { tag: "undo", offset: 8 },
    { tag: "unds", offset: 10 },
  ],
};

const VHEA_FIELDS: MetricField[] = [
  { tag: "vasc", offset: 4 },
  { tag: "vdsc", offset: 6 },
  { tag: "vlgp", offset: 8 },
];

type MetricValues = Map<string, number>;

function metricValues(project: FontProject, outlines: CompiledOutlines, vertical: boolean): MetricValues {
  const tables: Record<string, Uint8Array> = {
    "OS/2": buildOS2Table(project, outlines, collectCodepointMap(outlines.glyphs, []), 0),
    hhea: buildHheaTable(project, outlines),
    post: buildPostTable(project, outlines.glyphs),
    ...(vertical && { vhea: verticalTables(project, outlines.glyphs, false)[0].data }),
  };
  const values: MetricValues = new Map();
  const list: readonly (readonly [string, MetricField[]])[] = [
    ["OS/2", FIELDS["OS/2"]],
    ["hhea", FIELDS.hhea],
    ["post", FIELDS.post],
    ...(vertical ? [["vhea", VHEA_FIELDS] as const] : []),
  ];
  for (const [table, fields] of list) {
    const { buffer, byteOffset, byteLength } = tables[table];
    const view = new DataView(buffer, byteOffset, byteLength);
    for (const { tag, offset, unsigned } of fields) values.set(tag, unsigned ? view.getUint16(offset) : view.getInt16(offset));
  }
  return values;
}

/** MVAR records of the metrics that differ, as varLib picks them. */
export function metricVariations(
  masters: { project: FontProject; outlines: CompiledOutlines }[],
  model: VariationModel
): { tag: string; deltas: RegionDelta[] }[] {
  const vertical = masters.some(({ project }) => project.verticalText);
  const byMaster = masters.map(({ project, outlines }) => metricValues(project, outlines, Boolean(vertical)));
  return [...byMaster[0].keys()].flatMap((tag) => {
    const values = byMaster.map((master) => master.get(tag)!);
    return values.some((v) => v !== values[0]) ? { tag, deltas: model.regionDeltas(values) } : [];
  });
}
