import { DEFAULT_FLOUR, FLOUR_LABELS, isFlourType, type FlourType } from './calc';

export interface PeakGuideVisual {
  /** Relative height factor shown in the jar (1 = start height). */
  riseFactor: number;
  /** Dome curvature in SVG units (0 = nearly flat, higher = pronounced dome). */
  domeHeight: number;
  /** Typical surface cracks/craters at peak (characteristic for rye). */
  cracks: boolean;
  /** Visible gluten webbing along the jar wall (wheat/spelt). */
  webbing: boolean;
  /** Visible bran speckles (whole-grain flours). */
  speckles: boolean;
  /** Bubble size profile. */
  bubbleSize: 'small' | 'medium' | 'large';
  /** Dough fill color (works well in both light and dark themes). */
  doughFill: string;
  /** Dough stroke/accent color. */
  doughStroke: string;
}

export interface PeakGuideInfo {
  flour: FlourType;
  label: string;
  volumeHint: string;
  surface: string;
  bubbles: string;
  aroma: string;
  tip: string;
  visual: PeakGuideVisual;
}

const PEAK_GUIDES: Readonly<Record<FlourType, Omit<PeakGuideInfo, 'flour' | 'label'>>> = {
  'rye-whole': {
    volumeHint: 'ca. 1,5–2× Volumen',
    surface: 'Flach bis leicht gewölbt, oft mit feinen Rissen und kleinen Kratern.',
    bubbles: 'Viele kleine, gleichmäßige Poren; kompakte, cremige Mousse-Struktur.',
    aroma: 'Kräftig, frisch-säuerlich und leicht fruchtig.',
    tip: 'Roggenvollkorn bildet kaum Klebergerüst und wölbt sich weniger stark. Sobald die Oberfläche abflacht und erste Risse zeigt, ist der Peak erreicht.',
    visual: {
      riseFactor: 1.75,
      domeHeight: 4,
      cracks: true,
      webbing: false,
      speckles: true,
      bubbleSize: 'small',
      doughFill: '#b89f82',
      doughStroke: '#7d6245',
    },
  },
  rye: {
    volumeHint: 'ca. 2× Volumen',
    surface: 'Leicht gewölbt bis flach, mit kleinen Luftbläschen und feinen Rissen.',
    bubbles: 'Gleichmäßige, feine bis mittlere Blasen am Glasrand; weich-cremig.',
    aroma: 'Mild-säuerlich, malzig.',
    tip: 'Nicht auf eine hohe Weizen-Kuppel warten: Bei doppeltem Volumen, vielen Bläschen am Glas und beginnender Abflachung ist er bereit.',
    visual: {
      riseFactor: 2.0,
      domeHeight: 6,
      cracks: true,
      webbing: false,
      speckles: false,
      bubbleSize: 'small',
      doughFill: '#ccb79b',
      doughStroke: '#8d7355',
    },
  },
  'wheat-whole': {
    volumeHint: 'ca. 2–2,5× Volumen',
    surface: 'Deutlich gewölbte Kuppel, durch Kleiepartikel etwas matter und rauer.',
    bubbles: 'Fein- bis mittelporiges Netz am Glasrand; faserig-teigige Struktur.',
    aroma: 'Warm-getreidig, mild-säuerlich bis joghurtartig.',
    tip: 'Wenn sich die Kuppel oben spannt und am Rand erste kleine Falten oder Blasen durchbrechen, steht der Starter am Peak.',
    visual: {
      riseFactor: 2.3,
      domeHeight: 13,
      cracks: false,
      webbing: true,
      speckles: true,
      bubbleSize: 'medium',
      doughFill: '#d9be97',
      doughStroke: '#96784e',
    },
  },
  spelt: {
    volumeHint: 'ca. 2–2,5× Volumen',
    surface: 'Sanft gewölbte, glatte Kuppel; flacht etwas schneller ab als Weizen.',
    bubbles: 'Mittelgroße bis größere Blasen, weiche und dehnbare Struktur.',
    aroma: 'Nussig-mild, leicht süßlich-säuerlich.',
    tip: 'Dinkel hat ein empfindlicheres Glutengerüst. Rechtzeitig verwenden, solange die Kuppel noch leicht gewölbt ist.',
    visual: {
      riseFactor: 2.35,
      domeHeight: 14,
      cracks: false,
      webbing: true,
      speckles: false,
      bubbleSize: 'medium',
      doughFill: '#ead5b3',
      doughStroke: '#a68756',
    },
  },
  'wheat-white': {
    volumeHint: 'ca. 2,5–3× Volumen',
    surface: 'Ausgeprägte, gespannte Kuppel („Dom“) mit einzelnen Blasen unter der Haut.',
    bubbles: 'Große, unregelmäßige Luftblasen und deutliches Glutennetz („Webbing“) im Glas.',
    aroma: 'Mild, joghurtartig-süßlich bis leicht fruchtig.',
    tip: 'Weizen 550 hält am meisten Gas. Sobald die Kuppel oben abflacht oder leicht einsinkt, ist der Peak überschritten.',
    visual: {
      riseFactor: 2.75,
      domeHeight: 18,
      cracks: false,
      webbing: true,
      speckles: false,
      bubbleSize: 'large',
      doughFill: '#f3e3c8',
      doughStroke: '#b08e5a',
    },
  },
};

export function getPeakGuide(flour: FlourType = DEFAULT_FLOUR): PeakGuideInfo {
  const key = isFlourType(flour) ? flour : DEFAULT_FLOUR;
  return {
    flour: key,
    label: FLOUR_LABELS[key],
    ...PEAK_GUIDES[key],
  };
}

interface BubbleSpec {
  cx: number;
  cy: number;
  r: number;
}

function buildBubbles(topY: number, bottomY: number, size: PeakGuideVisual['bubbleSize']): BubbleSpec[] {
  const span = bottomY - topY;
  const scale = size === 'large' ? 1.35 : size === 'medium' ? 1.05 : 0.72;
  const anchors: readonly [number, number, number][] = [
    [66, 0.78, 3.2],
    [82, 0.62, 4.4],
    [98, 0.82, 2.8],
    [114, 0.52, 4.8],
    [130, 0.74, 3.4],
    [72, 0.38, 3.8],
    [92, 0.3, 4.6],
    [110, 0.24, 3.5],
    [126, 0.42, 4.1],
    [78, 0.16, 2.7],
    [102, 0.14, 3.1],
    [120, 0.18, 2.5],
  ];
  return anchors.map(([cx, relY, r]) => ({
    cx,
    cy: Number((topY + span * relY).toFixed(1)),
    r: Number((r * scale).toFixed(1)),
  }));
}

/** Renders an accessible SVG jar illustration showing how the starter looks at peak for the given flour. */
export function renderPeakSvg(flour: FlourType = DEFAULT_FLOUR): string {
  const guide = getPeakGuide(flour);
  const { visual } = guide;

  const jarLeft = 52;
  const jarRight = 140;
  const jarTop = 26;
  const jarBottom = 172;
  const jarInnerBottom = 166;
  const startHeight = 36;
  const startY = jarInnerBottom - startHeight;
  const peakY = Math.max(jarTop + 16, Math.round(jarInnerBottom - startHeight * visual.riseFactor));
  const doughLeft = jarLeft + 4;
  const doughRight = jarRight - 4;
  const midX = (doughLeft + doughRight) / 2;
  const domeControlY = peakY - visual.domeHeight;

  const doughPath = [
    `M ${doughLeft} ${jarInnerBottom - 6}`,
    `L ${doughLeft} ${peakY}`,
    `Q ${midX} ${domeControlY} ${doughRight} ${peakY}`,
    `L ${doughRight} ${jarInnerBottom - 6}`,
    `Q ${doughRight} ${jarInnerBottom} ${doughRight - 6} ${jarInnerBottom}`,
    `L ${doughLeft + 6} ${jarInnerBottom}`,
    `Q ${doughLeft} ${jarInnerBottom} ${doughLeft} ${jarInnerBottom - 6} Z`,
  ].join(' ');

  const bubbles = buildBubbles(peakY + 4, jarInnerBottom - 6, visual.bubbleSize)
    .map(
      (b) =>
        `<circle cx="${b.cx}" cy="${b.cy}" r="${b.r}" fill="#ffffff" fill-opacity="0.52" stroke="${visual.doughStroke}" stroke-opacity="0.45" stroke-width="1" />`,
    )
    .join('');

  const speckles = visual.speckles
    ? [
        [63, 0.28],
        [75, 0.55],
        [88, 0.44],
        [96, 0.68],
        [108, 0.36],
        [119, 0.6],
        [131, 0.3],
        [84, 0.85],
        [115, 0.82],
        [69, 0.72],
      ]
        .map(([cx, relY]) => {
          const cy = (peakY + (jarInnerBottom - peakY) * relY).toFixed(1);
          return `<circle cx="${cx}" cy="${cy}" r="1.2" fill="${visual.doughStroke}" fill-opacity="0.55" />`;
        })
        .join('')
    : '';

  const webbing = visual.webbing
    ? `<path d="M ${doughLeft + 2} ${peakY + 10} Q ${doughLeft + 14} ${peakY + 24} ${doughLeft + 6} ${peakY + 40} M ${doughRight - 2} ${peakY + 14} Q ${doughRight - 14} ${peakY + 28} ${doughRight - 6} ${peakY + 44}" fill="none" stroke="${visual.doughStroke}" stroke-opacity="0.32" stroke-width="1.2" stroke-linecap="round" />`
    : '';

  const cracks = visual.cracks
    ? `<path d="M ${midX - 18} ${peakY - 1} l 7 5 l 6 -3 M ${midX + 6} ${peakY - 1} l 5 4 l 7 -2" fill="none" stroke="${visual.doughStroke}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />`
    : '';

  const ariaLabel = `Schematische Darstellung im Glas für ${guide.label} am Peak: ${guide.volumeHint}. ${guide.surface}`;

  return [
    `<svg class="peak-guide-svg" viewBox="0 0 210 190" role="img" aria-label="${ariaLabel}">`,
    // Jar lid/rim
    `<rect x="${jarLeft + 6}" y="${jarTop - 8}" width="${jarRight - jarLeft - 12}" height="8" rx="3" fill="none" stroke="var(--border)" stroke-width="2" />`,
    // Dough fill
    `<path d="${doughPath}" fill="${visual.doughFill}" stroke="${visual.doughStroke}" stroke-width="1.5" />`,
    webbing,
    bubbles,
    speckles,
    cracks,
    // Start & Peak reference lines
    `<line x1="${jarLeft - 6}" y1="${startY}" x2="${jarRight + 6}" y2="${startY}" stroke="var(--muted)" stroke-width="1.2" stroke-dasharray="3 3" />`,
    `<line x1="${jarLeft - 6}" y1="${peakY}" x2="${jarRight + 6}" y2="${peakY}" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 3" />`,
    // Jar outline on top
    `<rect x="${jarLeft}" y="${jarTop}" width="${jarRight - jarLeft}" height="${jarBottom - jarTop}" rx="10" fill="none" stroke="var(--text)" stroke-opacity="0.65" stroke-width="2" />`,
    // Labels
    `<text x="${jarRight + 10}" y="${startY + 4}" class="peak-svg-label">Start 1×</text>`,
    `<text x="${jarRight + 10}" y="${peakY + 4}" class="peak-svg-label peak-svg-accent">Peak</text>`,
    `<text x="${midX}" y="185" text-anchor="middle" class="peak-svg-label">${guide.volumeHint}</text>`,
    '</svg>',
  ].join('');
}
