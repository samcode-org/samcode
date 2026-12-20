/**
 * The SamCode logo for the welcome box, drawn with half blocks (`▀ ▄ █`): the `{ ■ }` symbol (pixel
 * braces around one block, on the brand 5 × 3 grid) and the `SamCode` wordmark, 3 rows tall. The
 * symbol is 6 pixels high and the capitals 5, the same 1.2 ratio as the vector logo
 * (docs/assets/brand). Each brace cell overlaps the next by one pixel, so the braces are one shape.
 * ASCII-only terminals get `#`.
 */

/** `{ ■ }`: 10 × 6 pixels; each grid cell is 2 × 2 pixels (one square terminal cell pair). */
// biome-ignore format: the rows are the picture.
const SYMBOL: readonly string[] = [
  '.##....##.',
  '.##....##.',
  '##..##..##',
  '##..##..##',
  '.##....##.',
  '.##....##.',
];

/** 5-pixel capitals with a 4-pixel x-height. */
const FONT: Record<string, readonly string[]> = {
  S: ['.###', '#...', '.##.', '...#', '###.'],
  a: ['....', '.###', '#..#', '#..#', '.###'],
  m: ['.....', '####.', '#.#.#', '#.#.#', '#.#.#'],
  C: ['.###', '#...', '#...', '#...', '.###'],
  o: ['....', '.##.', '#..#', '#..#', '.##.'],
  d: ['...#', '.###', '#..#', '#..#', '.###'],
  e: ['....', '.##.', '####', '#...', '.###'],
};

const PIXEL_ROWS = SYMBOL.length;
/** The wordmark sits on the symbol's bottom edge: one blank pixel row above the capitals. */
const WORD_OFFSET = 1;
/** Columns between the symbol and the wordmark (0.75 of a grid cell, rounded up). */
const GAP = 3;
export const LOGO_HEIGHT = Math.ceil(PIXEL_ROWS / 2);

function cell(top: boolean, bottom: boolean, ascii: boolean): string {
  if (ascii) return top || bottom ? '#' : ' ';
  return top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
}

function halfBlocks(pixels: readonly string[], ascii: boolean): string[] {
  const rows: string[] = [];
  for (let r = 0; r < PIXEL_ROWS; r += 2) {
    const top = pixels[r] ?? '';
    const bottom = pixels[r + 1] ?? '';
    let out = '';
    for (let x = 0; x < top.length; x++) out += cell(top[x] === '#', bottom[x] === '#', ascii);
    rows.push(out);
  }
  return rows;
}

function wordPixels(text: string): string[] {
  const rows: string[] = [];
  for (let r = 0; r < PIXEL_ROWS; r++) {
    const g = r - WORD_OFFSET;
    rows.push(
      [...text]
        .map((ch) => {
          const glyph = FONT[ch] ?? [];
          const w = glyph[0]?.length ?? 0;
          return glyph[g] ?? '.'.repeat(w);
        })
        .join('.'),
    );
  }
  return rows;
}

/** Rows of the symbol and of the wordmark; print them side by side with `gap` spaces between. */
export function logo(ascii = false): { symbol: string[]; word: string[]; gap: number; width: number } {
  const symbol = halfBlocks(SYMBOL, ascii);
  const word = halfBlocks(wordPixels('SamCode'), ascii);
  return { symbol, word, gap: GAP, width: (symbol[0]?.length ?? 0) + GAP + (word[0]?.length ?? 0) };
}
