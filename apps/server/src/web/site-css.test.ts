import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The stylesheet's two looks (M-65): every colour token holds a light and a dark value, both
// readable, so a colour added later for the light look alone fails here instead of on a page.

const css = readFileSync(new URL('./static/site.css', import.meta.url), 'utf8');

/** The tokens of the first `:root` block, by name, each value on one line. */
function rootTokens(): Map<string, string> {
  const block = /^:root \{\n([\s\S]*?)\n\}/m.exec(css)?.[1];
  if (block === undefined) throw new Error('site.css has no :root block');
  const tokens = new Map<string, string>();
  const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of withoutComments.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)) {
    tokens.set(match[1] ?? '', (match[2] ?? '').replace(/\s+/g, ' ').trim());
  }
  return tokens;
}

const tokens = rootTokens();

/** Colours that are the same in both looks on purpose. */
const SAME_IN_BOTH = new Set([
  // The bar's text, on a bar that is dark in both looks.
  '--bar-text',
  '--bar-muted',
  // Fills with white text on them.
  '--win-fill',
  '--loss-fill',
  '--info-fill',
  '--live',
  // Coloured bars and marks, with their own text colour where they carry any.
  '--zone-champion',
  '--zone-promotion',
  '--zone-barrage_promotion',
  '--zone-barrage_relegation',
  '--zone-relegation',
  // A league's colours are its own; `--league-ink` lightens the primary where it is text.
  '--league-primary',
  '--league-secondary',
  '--league-accent',
  '--league-on-primary',
]);

const isColour = (value: string) => /#[0-9a-f]{3,8}\b|rgba?\(|light-dark\(/i.test(value);

type Look = 'light' | 'dark';

/** A token's colour in one look, as #rrggbb, following `var()` and `light-dark()`. */
function resolve(name: string, look: Look): string {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`No token ${name}`);
  return resolveValue(value, look);
}

function resolveValue(value: string, look: Look): string {
  // Prettier may break a long light-dark() over lines, which leaves spaces inside the brackets.
  const pair = /^light-dark\((.+?),(.+)\)$/.exec(value);
  if (pair) return resolveValue(((look === 'light' ? pair[1] : pair[2]) ?? '').trim(), look);
  const reference = /^var\((--[a-z0-9_-]+)\)$/.exec(value);
  if (reference) return resolve(reference[1] ?? '', look);
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  throw new Error(`Cannot resolve ${value}`);
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** WCAG contrast ratio between two colours. */
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

describe('the stylesheet in both looks', () => {
  it('gives every colour token a dark value, unless it is the same in both on purpose', () => {
    const lightOnly = [...tokens]
      .filter(([name, value]) => isColour(value) && !SAME_IN_BOTH.has(name))
      .filter(([, value]) => !value.startsWith('light-dark(') && !value.startsWith('var('))
      .map(([name]) => name);
    expect(lightOnly).toEqual([]);
  });

  it('follows the system setting by default', () => {
    expect(tokens.has('color-scheme')).toBe(false);
    expect(css).toMatch(/^:root \{\n {2}color-scheme: light dark;/m);
    // Nothing later undoes it: only a look chosen by hand sets another one.
    const others = [...css.matchAll(/^([^\n{}]+) \{[^{}]*?[\n ]color-scheme: [a-z ]+;/gm)];
    expect(others.map((match) => match[1])).toEqual([
      ':root',
      ":root[data-theme='light']",
      ":root[data-theme='dark']",
    ]);
  });

  it.each(['light', 'dark'] as const)('keeps text readable in the %s look', (look) => {
    const ratio = (fore: string, back: string) =>
      contrast(resolve(fore, look), resolve(back, look));
    for (const back of ['--panel', '--page', '--panel-head', '--row-alt']) {
      expect(ratio('--text', back), `--text on ${back}`).toBeGreaterThanOrEqual(7);
      expect(ratio('--muted', back), `--muted on ${back}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio('--faint', back), `--faint on ${back}`).toBeGreaterThanOrEqual(3);
    }
    for (const fore of ['--win', '--loss', '--warn', '--info']) {
      expect(ratio(fore, '--panel'), `${fore} on --panel`).toBeGreaterThanOrEqual(4.5);
    }
    for (const fill of ['--win-fill', '--loss-fill', '--info-fill', '--live']) {
      expect(contrast('#ffffff', resolve(fill, look)), `white on ${fill}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
    expect(ratio('--bar-muted', '--bar')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('--bar-text', '--bar-2')).toBeGreaterThanOrEqual(4.5);
  });

  it('paints no surface plain white, except the login button on the bar', () => {
    const white: string[] = [];
    let selector = '';
    for (const line of css.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.endsWith('{')) selector = trimmed;
      if (/^background(-color)?:\s*(#fff|#ffffff|white)\b/i.test(trimmed)) white.push(selector);
    }
    expect(white).toEqual(['.login {']);
  });
});
