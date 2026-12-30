import type { FontProject, GlyphAnchor } from "@ductus/shared";
import { useEffect, useRef } from "react";
import { glyphOutline } from "../lib/outlines";
import { activeDrawing } from "../state/project-store";

const HEIGHT = 150;

interface AnchorPictureProps {
  project: FontProject;
  glyphName: string;
  anchors: readonly GlyphAnchor[];
  selected: number;
  onSelect: (index: number) => void;
  /** While one is dragged; `isFirst` for the first move of a drag. */
  onMove: (index: number, x: number, y: number, isFirst: boolean) => void;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A letter with its anchors, which can be dragged. */
export function AnchorPicture({ project, glyphName, anchors, selected, onSelect, onMove }: AnchorPictureProps) {
  const svg = useRef<SVGSVGElement | null>(null);
  const drag = useRef<{ index: number; startX: number; startY: number; x: number; y: number; perPixel: number; box: Box; last: string } | null>(null);
  const { path, highest, lowest } = glyphOutline(project, glyphName);
  const { ascender, descender, xHeight, unitsPerEm } = project.metrics;
  const width = activeDrawing(project, project.glyphs[glyphName]).advanceWidth;

  const all = { x: [0, width, ...anchors.map(({ x }) => x)], y: [descender, ascender, highest, lowest, ...anchors.map(({ y }) => y)] };
  const pad = unitsPerEm * 0.08;
  const [left, right, top, bottom] = [Math.min(...all.x) - pad, Math.max(...all.x) + pad, Math.max(...all.y) + pad, Math.min(...all.y) - pad];
  // It stands still while one is dragged, or the letter would run away from the pointer
  const box = drag.current?.box ?? { x: left, y: ascender - top, width: right - left, height: top - bottom };
  const pixel = box.height / HEIGHT;

  const move = useRef(onMove);
  move.current = onMove;
  useEffect(() => {
    const onDrag = (e: MouseEvent) => {
      const own = drag.current;
      if (!own) return;
      const x = Math.round(own.x + (e.clientX - own.startX) * own.perPixel);
      const y = Math.round(own.y - (e.clientY - own.startY) * own.perPixel);
      const place = `${x},${y}`;
      if (place === (own.last || `${Math.round(own.x)},${Math.round(own.y)}`)) return;
      move.current(own.index, x, y, own.last === "");
      own.last = place;
    };
    const onUp = () => (drag.current = null);
    window.addEventListener("mousemove", onDrag);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onDrag);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);
  // Another letter or anchor list change is no place to go on with a drag
  useEffect(() => () => void (drag.current = null), [glyphName, anchors.length]);

  const take = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    onSelect(index);
    const shown = svg.current!.getBoundingClientRect();
    const perPixel = Math.max(box.width / Math.max(1, shown.width), box.height / Math.max(1, shown.height));
    drag.current = { index, startX: e.clientX, startY: e.clientY, x: anchors[index].x, y: anchors[index].y, perPixel, box, last: "" };
  };

  return (
    <svg ref={svg} className="ai-anchor-picture" style={{ height: HEIGHT }} viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`} role="img" aria-label={`${glyphName} with ${anchors.length} ${anchors.length === 1 ? "anchor" : "anchors"}`}>
      <path className="is-line" d={`M0 ${box.y}V${box.y + box.height}M${width} ${box.y}V${box.y + box.height}M${box.x} ${ascender}H${box.x + box.width}M${box.x} ${ascender - xHeight}H${box.x + box.width}`} strokeWidth={pixel} />
      <path className="is-letter" d={path} />
      {anchors.map(({ name, x, y }, index) => (
        <g key={index} className={`ai-anchor-point ${index === selected ? "is-selected" : ""}`} transform={`translate(${x} ${ascender - y})`} onMouseDown={(e) => take(index, e)}>
          <title>{`${name}: ${Math.round(x)}, ${Math.round(y)}. Drag to move`}</title>
          {/* Larger than what is seen, to be hit */}
          <circle r={9 * pixel} fill="transparent" stroke="none" />
          <circle r={3.5 * pixel} strokeWidth={1.5 * pixel} />
          <text x={7 * pixel} y={-5 * pixel} fontSize={10 * pixel}>{name}</text>
        </g>
      ))}
    </svg>
  );
}
