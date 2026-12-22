import { expect, test, type Page } from '@playwright/test';

// Exercise both mobile Chromium and WebKit using the same off-centre point.
test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

async function open(page: Page, path = '/home') {
  await page.goto(path);
  await expect(page.locator('.viewport[data-ready]')).toBeVisible();
  await expect(page.locator('.surface')).not.toHaveClass(/is-moving/);
}

const camera = (page: Page) => page.locator('.surface').evaluate(el => {
  const m = new DOMMatrix(getComputedStyle(el).transform);
  return { x: m.e, y: m.f, scale: m.a };
});

async function doubleTap(page: Page, x: number, y: number) {
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
}

test('double-tap keeps the touched point fixed while zooming in and back out', async ({ page }) => {
  await open(page);
  const origin = await camera(page);
  const x = 90, y = 125;
  for (const factor of [2, 1]) {
    await doubleTap(page, x, y);
    const frames = await page.locator('.surface').evaluate(async el => {
      const samples = [];
      const start = performance.now();
      do {
        await new Promise(requestAnimationFrame);
        const m = new DOMMatrix(getComputedStyle(el).transform);
        samples.push({ x: m.e, y: m.f, scale: m.a });
      } while (performance.now() - start < 1200 && (samples.length < 3 || el.classList.contains('is-moving')));
      return samples;
    });
    expect(new Set(frames.map(f => f.scale)).size).toBeGreaterThan(3);
    for (const f of frames) {
      expect(f.x + (x - origin.x) * f.scale / origin.scale).toBeCloseTo(x, 1);
      expect(f.y + (y - origin.y) * f.scale / origin.scale).toBeCloseTo(y, 1);
    }
    expect(frames.at(-1)!.scale).toBeCloseTo(origin.scale * factor, 4);
    expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
    await expect(page).not.toHaveURL(/[?&]c=/);
  }
});

test('a distant map zooms in one step immediately with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/?c=500,0,0.04');
  await doubleTap(page, 70, 170);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect((await camera(page)).scale).toBeCloseTo(0.08, 4);
});

test('buttons, mouse double-clicks and widely spaced taps keep their normal behavior', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/offerings#explore-a-possibility');
  const before = await camera(page);
  // The current accordion heading is aria-disabled but still a touch target.
  const heading = page.locator('.is-focused .offering button[aria-expanded="true"]');
  const box = (await heading.boundingBox())!;
  await doubleTap(page, box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.dblclick(40, 220);
  await page.touchscreen.tap(50, 220);
  await page.touchscreen.tap(180, 220);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(await camera(page)).toEqual(before);
  await expect(page).toHaveURL('/offerings#explore-a-possibility');

  await open(page);
  const dot = page.getByRole('button', { name: /Show Our Projects/ });
  await dot.tap();
  await dot.tap();
  await expect(dot).toHaveAttribute('aria-current', 'true');
  expect((await camera(page)).scale).toBeCloseTo(before.scale, 4);
});

test('cancelled touches, drags and pinches break a tap pair', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const before = await camera(page);
  const scales = await page.locator('.viewport').evaluate(async view => {
    const surface = view.querySelector('.surface')!;
    const pointer = (type: string, x = 90, id = 1) => view.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerType: 'touch', pointerId: id, isPrimary: id === 1, clientX: x, clientY: 125,
    }));
    const tap = () => { pointer('pointerdown'); pointer('pointerup'); };
    const scale = async () => {
      await new Promise(requestAnimationFrame);
      return new DOMMatrix(getComputedStyle(surface).transform).a;
    };
    tap();
    pointer('pointerdown');
    pointer('pointercancel');
    tap();
    const cancelled = await scale();
    pointer('pointerdown');
    pointer('pointermove', 135);
    pointer('pointermove');
    pointer('pointerup');
    tap();
    const dragged = await scale();
    pointer('pointerdown');
    pointer('pointerdown', 190, 2);
    pointer('pointermove', 290, 2);
    pointer('pointerup', 290, 2);
    pointer('pointerup');
    tap();
    return [cancelled, dragged, await scale()];
  });
  expect(scales[0]).toBeCloseTo(before.scale, 4);
  expect(scales[1]).toBeCloseTo(before.scale, 4);
  expect(scales[2]).toBeCloseTo(before.scale * 2, 4);
  await doubleTap(page, 240, 125);
  await expect.poll(async () => (await camera(page)).scale).toBeCloseTo(before.scale, 4);
});
