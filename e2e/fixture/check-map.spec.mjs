// @ts-check
// The map's folder names, measured from the canvas: the pixels under each name just before it is written, against the
// colour that then stands there.
import { expect, needEnv, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;

for (const [name, hash, size] of /** @type {[string, string, {width: number, height: number}][]} */ ([
  ['first screen', 'check&noprojects&recording=real', { width: 1440, height: 900 }],
  ['results', 'check&run=done', { width: 1440, height: 900 }],
  ['real results, narrow', 'check&run=real', { width: 720, height: 900 }],
  ['gadget', 'gadget', { width: 700, height: 280 }],
])) {
  test(`folder names on the map have a contrast of at least 4.5 (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.addInitScript(() => {
      const seen = /** @type {any} */ (window).__names = /** @type {Record<string, number>} */ ({});
      const write = CanvasRenderingContext2D.prototype.fillText;
      const light = (/** @type {number[] | Uint8ClampedArray} */ p) => {
        const [r, g, b] = [p[0], p[1], p[2]].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
        if (this.fillStyle !== '#98a1cf' || this.globalAlpha < 1) return write.call(this, text, x, y, ...rest);
        const k = this.getTransform().a, w = this.measureText(text).width;
        const box = /** @type {[number, number, number, number]} */ ([Math.round(x * k), Math.round((y - 5) * k), Math.ceil(w * k), Math.ceil(10 * k)]);
        const under = this.getImageData(...box).data;
        write.call(this, text, x, y, ...rest);
        const over = this.getImageData(...box).data;
        // the pixels the letters cover, as they were and as they are; the strongest letter pixel is the stroke's true colour
        let ink = 0;
        /** @type {number[]} */
        const back = [];
        for (let i = 0; i < over.length; i += 4) {
          if (Math.abs(over[i] - under[i]) + Math.abs(over[i + 1] - under[i + 1]) < 24) continue;
          back.push(light(under.subarray(i, i + 3)));
          ink = Math.max(ink, light(over.subarray(i, i + 3)));
        }
        if (back.length) seen[text] = (ink + 0.05) / (Math.max(...back) + 0.05);
      };
    });
    await page.goto(at(hash));
    await expect.poll(() => page.evaluate(() => Object.keys(/** @type {any} */ (window).__names).length)).toBeGreaterThan(3);
    await page.waitForTimeout(1500);
    const names = await page.evaluate(() => /** @type {Record<string, number>} */ (/** @type {any} */ (window).__names));
    console.log(name, Object.entries(names).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', '));
    for (const [folder, ratio] of Object.entries(names)) expect(ratio, folder).toBeGreaterThanOrEqual(4.5);
  });
}
