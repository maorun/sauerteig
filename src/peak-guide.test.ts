import { describe, expect, it } from 'vitest';
import { FLOUR_LABELS, FLOUR_TYPES } from './calc';
import { getPeakGuide, renderPeakSvg } from './peak-guide';

describe('getPeakGuide', () => {
  it('returns distinct German guidance for every flour type', () => {
    const tips = new Set<string>();
    for (const flour of FLOUR_TYPES) {
      const guide = getPeakGuide(flour);
      expect(guide.flour).toBe(flour);
      expect(guide.label).toBe(FLOUR_LABELS[flour]);
      expect(guide.volumeHint.length).toBeGreaterThan(0);
      expect(guide.surface.length).toBeGreaterThan(0);
      expect(guide.bubbles.length).toBeGreaterThan(0);
      expect(guide.aroma.length).toBeGreaterThan(0);
      expect(guide.tip.length).toBeGreaterThan(0);
      tips.add(guide.tip);
    }
    expect(tips.size).toBe(FLOUR_TYPES.length);
  });

  it('orders peak rise factor from lowest for rye-whole to highest for wheat-white', () => {
    expect(getPeakGuide('rye-whole').visual.riseFactor).toBeLessThan(getPeakGuide('rye').visual.riseFactor);
    expect(getPeakGuide('rye').visual.riseFactor).toBeLessThan(getPeakGuide('wheat-whole').visual.riseFactor);
    expect(getPeakGuide('wheat-whole').visual.riseFactor).toBeLessThan(getPeakGuide('wheat-white').visual.riseFactor);
  });

  it('falls back to default flour for unknown values', () => {
    // @ts-expect-error testing runtime fallback for invalid input
    const fallback = getPeakGuide('unknown');
    expect(fallback.flour).toBe('wheat-white');
  });
});

describe('renderPeakSvg', () => {
  it('renders an accessible SVG with flour label and volume hint for every flour type', () => {
    for (const flour of FLOUR_TYPES) {
      const guide = getPeakGuide(flour);
      const svg = renderPeakSvg(flour);
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      expect(svg).toContain('role="img"');
      expect(svg).toContain(guide.label);
      expect(svg).toContain(guide.volumeHint);
      expect(svg).toContain('Start 1×');
      expect(svg).toContain('Peak');
    }
  });

  it('includes flour-specific visual details', () => {
    const ryeWholeSvg = renderPeakSvg('rye-whole');
    const wheatWhiteSvg = renderPeakSvg('wheat-white');
    expect(ryeWholeSvg).not.toBe(wheatWhiteSvg);
    // Wheat white has a higher dome and larger bubbles than rye-whole.
    expect(getPeakGuide('wheat-white').visual.domeHeight).toBeGreaterThan(getPeakGuide('rye-whole').visual.domeHeight);
  });
});
