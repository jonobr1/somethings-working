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

// Playwright's touchscreen.tap releases immediately. Use pointer events for
// overlapping fingers and for the second press that stays down while moving.
function finger(page: Page, type: 'down' | 'move' | 'up' | 'cancel', x: number, y: number, id = 1) {
  return page.locator('.viewport').dispatchEvent('pointer' + type, {
    pointerType: 'touch', pointerId: id, isPrimary: id === 1, clientX: x, clientY: y, bubbles: true,
  });
}

async function nextFrame(page: Page) {
  await page.evaluate(() => new Promise(requestAnimationFrame));
  return camera(page);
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

test('a rapid second double-tap reverses an unfinished zoom', async ({ page }) => {
  const time = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time });
  await open(page);
  await page.clock.pauseAt(new Date(time.getTime() + 60_000));
  await page.clock.runFor(32);
  const initial = await camera(page);
  await doubleTap(page, 90, 125);
  await page.clock.runFor(96);
  const partial = await camera(page);
  expect(partial.scale).toBeGreaterThan(initial.scale);
  expect(partial.scale).toBeLessThan(initial.scale * 1.5);
  await doubleTap(page, 90, 125);
  await page.clock.runFor(600);
  const end = await camera(page);
  expect(end.scale).toBeCloseTo(initial.scale, 4);
  expect(end.x).toBeCloseTo(initial.x, 2);
  expect(end.y).toBeCloseTo(initial.y, 2);
});

test('holding the second tap zooms in both directions without panning or coasting', async ({ page }) => {
  await open(page);
  const initial = await camera(page);
  const x = 115, y = 240;
  await page.touchscreen.tap(x - 5, y + 3);
  await finger(page, 'down', x, y);
  // Deliberately hold beyond both the tap duration and the double-tap interval.
  await page.waitForTimeout(400);
  for (const dy of [3, 60, 120, 0, -120, -60]) {
    await finger(page, 'move', x + dy / 10, y + dy);
    const current = await nextFrame(page);
    const factor = dy === 3 ? 1 : 2 ** (dy / 120);
    expect(current.scale).toBeCloseTo(initial.scale * factor, 4);
    expect(current.x + (x - initial.x) * factor).toBeCloseTo(x, 1);
    expect(current.y + (y - initial.y) * factor).toBeCloseTo(y, 1);
  }
  const released = await camera(page);
  await finger(page, 'up', x - 6, y - 60);
  await expect(page.locator('.surface')).not.toHaveClass(/is-moving/);
  expect(await camera(page)).toEqual(released);
});

test('a two-finger tap halves the scale around the midpoint and a small pinch stays a pinch', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const initial = await camera(page);
  await finger(page, 'down', 70, 200);
  await finger(page, 'down', 210, 320, 2);
  await finger(page, 'up', 70, 200);
  expect(await nextFrame(page)).toEqual(initial);
  await finger(page, 'up', 210, 320, 2);
  const out = await nextFrame(page);
  expect(out.scale).toBeCloseTo(initial.scale / 2, 4);
  expect(out.x).toBeCloseTo((initial.x + 140) / 2, 2);
  expect(out.y).toBeCloseTo((initial.y + 260) / 2, 2);

  await open(page);
  await finger(page, 'down', 100, 220);
  await finger(page, 'down', 200, 220, 2);
  await finger(page, 'move', 208, 220, 2);
  await finger(page, 'up', 208, 220, 2);
  await finger(page, 'up', 100, 220);
  expect((await nextFrame(page)).scale).toBeCloseTo(initial.scale * 1.08, 4);
  await doubleTap(page, 90, 125);
  expect((await nextFrame(page)).scale).toBeCloseTo(initial.scale, 4);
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
