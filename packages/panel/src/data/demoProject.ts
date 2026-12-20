import type { FontProject, GlyphContour, GlyphNode } from "@glyphometry-studio/shared";

function lineNode(x: number, y: number): GlyphNode {
  return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
}

function rectContour(x: number, y: number, w: number, h: number, ccw = false): GlyphContour {
  const pts: [number, number][] = ccw
    ? [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h]
      ]
    : [
        [x, y],
        [x, y + h],
        [x + w, y + h],
        [x + w, y]
      ];
  return { closed: true, nodes: pts.map(([px, py]) => lineNode(px, py)) };
}

function ovalContour(cx: number, cy: number, rx: number, ry: number, ccw = false): GlyphContour {
  const k = 0.5522847498;
  const kx = Math.round(rx * k);
  const ky = Math.round(ry * k);

  if (!ccw) {
    // Clockwise exterior (y-up)
    return {
      closed: true,
      nodes: [
        { x: cx, y: cy + ry, inX: cx - kx, inY: cy + ry, outX: cx + kx, outY: cy + ry, degree: 3, smooth: true },
        { x: cx + rx, y: cy, inX: cx + rx, inY: cy + ky, outX: cx + rx, outY: cy - ky, degree: 3, smooth: true },
        { x: cx, y: cy - ry, inX: cx + kx, inY: cy - ry, outX: cx - kx, outY: cy - ry, degree: 3, smooth: true },
        { x: cx - rx, y: cy, inX: cx - rx, inY: cy - ky, outX: cx - rx, outY: cy + ky, degree: 3, smooth: true }
      ]
    };
  }

  // Counter-clockwise hole (y-up)
  return {
    closed: true,
    nodes: [
      { x: cx, y: cy + ry, inX: cx + kx, inY: cy + ry, outX: cx - kx, outY: cy + ry, degree: 3, smooth: true },
      { x: cx - rx, y: cy, inX: cx - rx, inY: cy + ky, outX: cx - rx, outY: cy - ky, degree: 3, smooth: true },
      { x: cx, y: cy - ry, inX: cx - kx, inY: cy - ry, outX: cx + kx, outY: cy - ry, degree: 3, smooth: true },
      { x: cx + rx, y: cy, inX: cx + rx, inY: cy - ky, outX: cx + rx, outY: cy + ky, degree: 3, smooth: true }
    ]
  };
}

export const DEMO_PROJECT: FontProject = {
  schemaVersion: "1.0",
  id: "kesit-sans",
  familyName: "Kesit Sans",
  styleName: "Regular",
  postscriptName: "KesitSans-Regular",
  versionMajor: 0,
  versionMinor: 1,
  designer: "artofufuk",
  copyright: "Copyright (c) 2026 Glyphometry Studio",
  metrics: {
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    capHeight: 720,
    xHeight: 520,
    baseline: 0,
    italicAngle: 0,
    lineGap: 0
  },
  axes: [
    { tag: "wght", name: "Weight", min: 100, default: 400, max: 900 },
    { tag: "wdth", name: "Width", min: 75, default: 100, max: 125 }
  ],
  masters: [
    {
      id: "regular",
      name: "Regular",
      illustratorLayerName: "Master_Regular",
      location: { wght: 400, wdth: 100 },
      metrics: {
        unitsPerEm: 1000,
        ascender: 800,
        descender: -200,
        capHeight: 720,
        xHeight: 520,
        baseline: 0,
        italicAngle: 0,
        lineGap: 0
      }
    },
    {
      id: "bold",
      name: "Bold",
      illustratorLayerName: "Master_Bold",
      location: { wght: 700, wdth: 100 },
      metrics: {
        unitsPerEm: 1000,
        ascender: 800,
        descender: -200,
        capHeight: 720,
        xHeight: 530,
        baseline: 0,
        italicAngle: 0,
        lineGap: 0
      }
    }
  ],
  activeMasterId: "regular",
  glyphs: {
    A: {
      name: "A",
      unicode: 0x0041,
      character: "A",
      status: "approved",
      advanceWidth: 660,
      contours: [
        {
          closed: true,
          nodes: [
            lineNode(40, 0),
            lineNode(285, 720),
            lineNode(375, 720),
            lineNode(620, 0),
            lineNode(515, 0),
            lineNode(455, 190),
            lineNode(205, 190),
            lineNode(145, 0)
          ]
        },
        {
          closed: true,
          nodes: [
            lineNode(235, 275),
            lineNode(425, 275),
            lineNode(330, 585)
          ]
        }
      ],
      anchors: [
        { name: "top", x: 330, y: 740 },
        { name: "bottom", x: 330, y: 0 }
      ],
      components: []
    },
    H: {
      name: "H",
      unicode: 0x0048,
      character: "H",
      status: "approved",
      advanceWidth: 700,
      contours: [
        {
          closed: true,
          nodes: [
            lineNode(80, 0),
            lineNode(80, 720),
            lineNode(175, 720),
            lineNode(175, 410),
            lineNode(525, 410),
            lineNode(525, 720),
            lineNode(620, 720),
            lineNode(620, 0),
            lineNode(525, 0),
            lineNode(525, 325),
            lineNode(175, 325),
            lineNode(175, 0)
          ]
        }
      ],
      anchors: [{ name: "top", x: 350, y: 740 }],
      components: []
    },
    O: {
      name: "O",
      unicode: 0x004f,
      character: "O",
      status: "approved",
      advanceWidth: 740,
      contours: [
        ovalContour(370, 360, 315, 372, false),
        ovalContour(370, 360, 215, 282, true)
      ],
      anchors: [{ name: "top", x: 370, y: 750 }],
      components: []
    },
    V: {
      name: "V",
      unicode: 0x0056,
      character: "V",
      status: "review",
      advanceWidth: 640,
      contours: [
        {
          closed: true,
          nodes: [
            lineNode(40, 720),
            lineNode(145, 720),
            lineNode(320, 145),
            lineNode(495, 720),
            lineNode(600, 720),
            lineNode(370, 0),
            lineNode(270, 0)
          ]
        }
      ],
      anchors: [],
      components: []
    },
    T: {
      name: "T",
      unicode: 0x0054,
      character: "T",
      status: "approved",
      advanceWidth: 600,
      contours: [
        {
          closed: true,
          nodes: [
            lineNode(40, 635),
            lineNode(40, 720),
            lineNode(560, 720),
            lineNode(560, 635),
            lineNode(348, 635),
            lineNode(348, 0),
            lineNode(252, 0),
            lineNode(252, 635)
          ]
        }
      ],
      anchors: [{ name: "top", x: 300, y: 740 }],
      components: []
    },
    I: {
      name: "I",
      unicode: 0x0049,
      character: "I",
      status: "approved",
      advanceWidth: 270,
      contours: [rectContour(88, 0, 94, 720, false)],
      anchors: [{ name: "top", x: 135, y: 740 }],
      components: []
    },
    Idotaccent: {
      name: "Idotaccent",
      unicode: 0x0130,
      character: "İ",
      status: "approved",
      advanceWidth: 270,
      contours: [
        rectContour(88, 0, 94, 720, false),
        ovalContour(135, 815, 48, 48, false)
      ],
      anchors: [{ name: "top", x: 135, y: 880 }],
      components: []
    },
    n: {
      name: "n",
      unicode: 0x006e,
      character: "n",
      status: "draft",
      advanceWidth: 560,
      contours: [
        rectContour(75, 0, 88, 520, false),
        rectContour(395, 0, 88, 430, false),
        rectContour(163, 430, 320, 90, false)
      ],
      anchors: [{ name: "top", x: 280, y: 540 }],
      components: []
    },
    o: {
      name: "o",
      unicode: 0x006f,
      character: "o",
      status: "approved",
      advanceWidth: 580,
      contours: [
        ovalContour(290, 260, 240, 270, false),
        ovalContour(290, 260, 150, 190, true)
      ],
      anchors: [{ name: "top", x: 290, y: 550 }],
      components: []
    }
  },
  kerning: [
    { left: "@MMK_L_A", right: "@MMK_R_V", value: -70 },
    { left: "@MMK_L_V", right: "@MMK_R_A", value: -70 },
    { left: "@MMK_L_T", right: "@MMK_R_o", value: -65 },
    { left: "@MMK_L_T", right: "@MMK_R_A", value: -55 },
    { left: "@MMK_L_A", right: "@MMK_R_T", value: -55 },
    { left: "V", right: "o", value: -45, exception: true }
  ],
  kerningClasses: {
    left: {
      "@MMK_L_A": ["A"],
      "@MMK_L_V": ["V"],
      "@MMK_L_T": ["T"],
      "@MMK_L_O": ["O"]
    },
    right: {
      "@MMK_R_A": ["A"],
      "@MMK_R_V": ["V"],
      "@MMK_R_T": ["T"],
      "@MMK_R_o": ["o"]
    }
  },
  features: [
    {
      tag: "kern",
      title: "Kerning",
      enabled: true,
      autoGenerate: true,
      code: "# Auto-generated from kerning classes and pairs\nfeature kern {\n  pos @MMK_L_A @MMK_R_V -70;\n  pos @MMK_L_V @MMK_R_A -70;\n  pos @MMK_L_T @MMK_R_o -65;\n} kern;"
    },
    {
      tag: "liga",
      title: "Standard Ligatures",
      enabled: true,
      autoGenerate: true,
      code: "feature liga {\n  # sub f i by f_i;\n} liga;"
    },
    {
      tag: "locl",
      title: "Localized Forms (TRK)",
      enabled: true,
      autoGenerate: false,
      code: "feature locl {\n  script latn;\n  language TRK;\n  sub i by i.trk;\n} locl;"
    },
    {
      tag: "mark",
      title: "Mark Positioning",
      enabled: true,
      autoGenerate: true,
      code: "# Auto-generated from named anchors (top, _top, bottom, _bottom)"
    }
  ]
};
