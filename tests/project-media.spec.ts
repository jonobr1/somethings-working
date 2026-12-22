import { expect, test, type Locator, type Page } from '@playwright/test';
import { layouts, units } from '../content/graph.json';

const studies = ['dataland', 'miami-city-ballet', 'write-with-open-access'] as const;
const demonstration = '/write-with-open-access#keep-the-words-connected';
const alphabet = '/miami-city-ballet#writing-a-message-through-ballet';
const films = [
  ['/write-with-open-access#juxtaposition-as-the-methodology', 'lkbrWTHyr3I'],
  ['/dataland#before-the-building-opens', 'hYeGPGChV9g'],
  ['/dataland#carry-the-design-into-everyday-use', 'fEGci2v27mo'],
] as const;

test.use({ reducedMotion: 'reduce' });

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('.viewport[data-ready]')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.surface')).not.toHaveClass(/is-moving/);
}

const camera = (page: Page) => page.locator('.surface').evaluate(el => {
  const m = new DOMMatrix(getComputedStyle(el).transform);
  return { x: m.e, y: m.f, scale: m.a };
});

async function drag(page: Page, el: Locator, dx: number, dy: number) {
  const box = (await el.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  // Release after the camera's 70ms inertia threshold.
  await page.waitForTimeout(100);
  await page.mouse.up();
}

test('all three project covers lead into the matching illustrated study', async ({ page, isMobile }) => {
  for (const id of studies) {
    await open(page, '/projects#' + id);
    const entry = page.locator('.entry-project#' + id);
    const cover = entry.locator('img');
    await expect(cover).toBeInViewport();
    await cover.evaluate((img: HTMLImageElement) => img.decode());
    const src = await cover.getAttribute('src');
    expect(src).toContain('/media/' + id + '/');
    const link = entry.locator('.media-plate a');
    await expect(link).toHaveAttribute('href', '/' + id);
    const title = entry.locator('h3 a');
    await expect(title).toHaveAttribute('href', '/' + id);
    await expect(link).toHaveAttribute('data-edge-id', (await title.getAttribute('data-edge-id'))!);
    await (isMobile ? cover.tap() : cover.click());
    await expect(page).toHaveURL('/' + id);
    const lead = page.locator('.is-focused figure img').first();
    await expect(lead).toHaveAttribute('src', src!);
    await expect(lead).toBeInViewport();
  }
});

test('media reserve their rows and keep every heading on the map before and after loading', async ({ page, isMobile }) => {
  const layout = isMobile ? layouts.phone : layouts.desktop;
  const movies: string[] = [];
  page.on('request', r => { if (r.url().endsWith('.mp4')) movies.push(r.url()); });
  for (const id of ['projects', ...studies] as const) {
    await open(page, '/' + id);
    const article = page.locator('.is-focused .prose');
    const place = layout.pages[id];
    const height = () => article.evaluate(el => (el as HTMLElement).offsetHeight);
    expect(await height()).toBe(place.contentHeight - 4 * units.baseline);
    const images = article.locator('img.media-art');
    await images.evaluateAll(nodes => Promise.all(nodes.map(async node => {
      const img = node as HTMLImageElement;
      img.loading = 'eager';
      await img.decode();
      if (!img.alt) throw new Error(img.src);
    })));
    expect(await height()).toBe(place.contentHeight - 4 * units.baseline);
    const missed = await article.evaluate((body, anchors: Record<string, { y: number }>) => {
      const rect = body.getBoundingClientRect();
      const scale = rect.width / body.clientWidth;
      return Object.keys(anchors).filter(key => {
        const el = document.getElementById(key)!;
        const drop = parseFloat(getComputedStyle(el.closest('.block')!).top);
        const y = (el.getBoundingClientRect().top - rect.top) / scale - drop;
        return Math.abs(y - anchors[key].y) > 0.5;
      });
    }, place.anchors);
    expect(missed).toEqual([]);
    for (const caption of await article.locator('figcaption').allTextContents()) {
      expect(caption, 'Include the creation year for every image, slide and film').toMatch(/\b(?:19|20)\d{2}\b/);
    }
    expect(await article.locator('.media-plate, figcaption').evaluateAll((nodes, line) => nodes.every(el =>
      el.clientHeight % line === 0 && el.scrollWidth <= el.clientWidth), units.baseline)).toBe(true);
    expect(await article.locator('figcaption').evaluateAll(nodes => nodes.every(node => {
      const style = getComputedStyle(node);
      return style.textAlign === 'center' && parseFloat(style.fontSize) < 15;
    }))).toBe(true);
  }
  expect(movies).toEqual([]);
});

test('a cover can be dragged and magnified without following its study link', async ({ page, isMobile }) => {
  await open(page, '/projects');
  const cover = page.locator('.entry-project img').first();
  const start = await camera(page);
  await drag(page, cover, 12, -60);
  await expect.poll(async () => (await camera(page)).y).toBeCloseTo(start.y - 60, 1);
  const rect = (await cover.boundingBox())!;
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  if (isMobile) {
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.wheel(0, -900);
    await expect.poll(async () => (await camera(page)).scale).toBeGreaterThan(start.scale * 1.4);
    await page.mouse.up();
  }
  await expect.poll(async () => (await camera(page)).scale).toBeGreaterThan(start.scale * 1.4);
  await expect.poll(async () => parseInt((await cover.getAttribute('sizes'))!)).toBeGreaterThan(isMobile ? 440 : 960);
  if (!isMobile) await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.currentSrc)).toMatch(/research-beta\.webp$/);
  // Let any delayed single tap finish before checking for accidental navigation.
  if (isMobile) await page.waitForTimeout(400);
  expect(new URL(page.url()).pathname).toBe('/projects');
});

test('a project cover is a keyboard link after a drag', async ({ page }) => {
  await open(page, '/projects#dataland');
  const link = page.locator('.is-focused .project-cover').first();
  await expect(link).toHaveAccessibleName(/Dataland/);
  await drag(page, link, 18, -12);
  expect(new URL(page.url()).pathname).toBe('/projects');
  await link.press('Enter');
  await expect(page).toHaveURL('/dataland');
});

test('the movement alphabet advances manually without shifting the next section', async ({ page, isMobile }) => {
  await open(page, alphabet);
  const gallery = page.locator('.media-sequence');
  const steps = gallery.getByRole('radio');
  await expect(steps).toHaveCount(4);
  const before = await camera(page);
  const next = page.locator('#connect-the-ideas-to-production');
  const y = (await next.boundingBox())!.y;
  for (let i = 0; i < 4; i++) {
    if (isMobile) await steps.nth(i).tap();
    else if (!i) await steps.first().focus();
    else await page.keyboard.press('ArrowRight');
    await expect(steps.nth(i)).toBeChecked();
    const active = gallery.getByRole('img');
    await expect(active).toHaveCount(1);
    await active.evaluate((img: HTMLImageElement) => img.decode());
    expect((await active.boundingBox())!.width).toBeCloseTo((await gallery.boundingBox())!.width, 1);
    expect((await next.boundingBox())!.y).toBeCloseTo(y, 1);
    expect(await camera(page)).toEqual(before);
  }
  await expect(gallery.getByRole('link', { name: /slide 23/i })).toBeVisible();
  await expect(gallery.locator('figcaption').last()).toContainText('Miami City Ballet');
});

test('only the timeline scrubs, a dragged play button pans, and offscreen video pauses', async ({ page, isMobile }) => {
  await open(page, demonstration);
  const video = page.locator('video').first();
  const button = page.locator('.clip-controls button').first();
  const seek = page.getByRole('slider', { name: /Word matching/i });
  const controls = page.locator('.clip-controls').first();
  const muted = controls.getByRole('img', { name: 'No audio' });
  await expect(muted).toBeVisible();
  await expect(controls).not.toHaveText(/silent video|no audio/i);
  const padding = await controls.evaluate(el => {
    const row = el.getBoundingClientRect();
    const play = el.querySelector('button svg')!.getBoundingClientRect();
    const speaker = el.querySelector(':scope > svg')!.getBoundingClientRect();
    return [play.left - row.left, play.top - row.top, row.right - speaker.right, row.bottom - speaker.bottom];
  });
  expect(Math.min(...padding)).toBeGreaterThan(10);
  expect(Math.max(...padding) - Math.min(...padding)).toBeLessThan(1);
  const before = await camera(page);
  await drag(page, button, 0, -65);
  await expect.poll(async () => (await camera(page)).y).toBeCloseTo(before.y - 65, 1);
  await expect(video).toHaveJSProperty('paused', true);
  await expect(video).toHaveJSProperty('readyState', 0);
  await (isMobile ? button.tap() : button.click());
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
  await expect(video).toHaveJSProperty('playsInline', true);
  await expect(video).toHaveJSProperty('controls', false);
  await expect(button).toHaveAccessibleName(/Pause/);
  await expect(muted).toBeVisible();
  const playing = await camera(page);
  await drag(page, seek, 48, 4);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(12);
  expect(await camera(page)).toEqual(playing);
  await drag(page, video, 10, -60);
  await expect.poll(async () => (await camera(page)).y).toBeCloseTo(playing.y - 60, 1);
  await expect(video).toHaveJSProperty('paused', false);
  const { height } = page.viewportSize()!;
  await page.mouse.move(120, height - 12);
  await page.mouse.down();
  await page.mouse.move(120, 12);
  await page.mouse.up();
  await expect(video).not.toBeInViewport();
  await expect(video).toHaveJSProperty('paused', true);
});

test.describe('hosted media', () => {
  // Exercise the actual frame lifecycle without relying on a third-party service.
  test.beforeEach(async ({ page }) => {
    await page.route(/^https:\/\/www\.(youtube-nocookie\.com|instagram\.com)\//, route =>
      route.fulfill({ contentType: 'text/html', body: '<button>Player</button>' }));
  });

  test('the three YouTube posters stay on the grid, load on demand and link to the original films', async ({ page, isMobile }) => {
    for (const [path, id] of films) {
      await open(page, path);
      const figure = page.locator(`figure:has(a[href*="${id}"])`);
      const poster = figure.locator('img');
      const player = page.locator('iframe');
      await expect(player).toHaveCount(0);
      await expect(figure.locator('.hosted-controls a')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=' + id);
      await expect(poster).toBeInViewport();
      await drag(page, poster, 0, -75);
      await expect(player).toHaveCount(0);
      const caption = figure.locator('figcaption');
      const y = (await caption.boundingBox())!.y;
      await (isMobile ? poster.tap() : poster.click());
      await expect(player).toHaveAttribute('src', new RegExp('^https://www.youtube-nocookie.com/embed/' + id + '[?]'));
      await expect(player).toHaveAttribute('title', /\S/);
      await expect(figure.locator('iframe')).toBeInViewport();
      expect((await caption.boundingBox())!.y).toBeCloseTo(y, 1);
      await figure.getByRole('button', { name: 'Close player' }).click();
      await expect(player).toHaveCount(0);
      await expect(poster).toBeVisible();
    }
  });

  test('the merch post opens over the kiosk image and dismissal restores the same view', async ({ page, isMobile }) => {
    await open(page, '/dataland#connect-the-visit-afterward');
    const poster = page.locator('.hosted-frame img[src$="kiosk.webp"]');
    const before = await camera(page);
    await (isMobile ? poster.tap() : poster.click());
    const dialog = page.getByRole('dialog', { name: 'DATA.SHIRT' });
    await expect(dialog.locator('iframe')).toHaveAttribute('src', 'https://www.instagram.com/p/Deu1OrFEtMc/embed/');
    await expect(dialog.getByRole('link')).toHaveAttribute('href', 'https://www.instagram.com/p/Deu1OrFEtMc/?img_index=1');
    await expect(dialog.getByRole('button')).toBeInViewport();
    if (isMobile) await dialog.getByRole('button').tap();
    else await page.keyboard.press('Escape');
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(await camera(page)).toEqual(before);
  });

  test('starting an inline clip or a hosted film stops the other player', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 2160 });
    await open(page, films[1][0]);
    const film = page.locator('.is-focused .hosted-controls button').first();
    const clip = page.locator('.is-focused video').first();
    await film.click();
    await expect(page.locator('iframe')).toBeVisible();
    await page.getByRole('button', { name: 'Play Dream Mode' }).click();
    await expect(clip).toHaveJSProperty('paused', false);
    await expect(page.locator('iframe')).toHaveCount(0);
    await film.click();
    await expect(page.locator('iframe')).toBeVisible();
    await expect(clip).toHaveJSProperty('paused', true);
  });

  test('rotation keeps an inline film reachable and panning away removes the player', async ({ page }) => {
    await open(page, films[0][0]);
    const controls = page.locator('.is-focused .hosted-controls');
    await controls.getByRole('button').click();
    const player = page.locator('.hosted-frame iframe');
    await expect(player).toBeVisible();
    for (const size of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      await expect(controls).toBeInViewport({ ratio: 0.99 });
      await expect(player).toBeInViewport({ ratio: 0.99 });
    }
    await page.mouse.move(6, 820);
    await page.mouse.down();
    await page.mouse.move(6, 20, { steps: 8 });
    await page.mouse.up();
    await expect(player).toHaveCount(0);
  });
});

test.describe('touch gestures', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

  test('double-tap on a film zooms and the next tap keeps Close reachable at high zoom', async ({ page }) => {
    await page.route('https://www.youtube-nocookie.com/**', route => route.fulfill({ body: 'Player' }));
    await open(page, films[0][0]);
    const poster = page.locator('.is-focused .hosted-frame img');
    const before = await camera(page);
    const box = (await poster.boundingBox())!;
    const tap = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await tap();
    await tap();
    await expect.poll(async () => (await camera(page)).scale).toBeCloseTo(before.scale * 2, 4);
    await page.waitForTimeout(400);
    await expect(page.locator('iframe')).toHaveCount(0);
    const zoomed = await camera(page);
    await tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('iframe')).toBeInViewport({ ratio: 0.99 });
    await dialog.getByRole('button', { name: 'Close' }).tap();
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(await camera(page)).toEqual(zoomed);
  });

  test('holding the second press on a cover cancels navigation before the zoom begins', async ({ page }) => {
    await open(page, '/projects#dataland');
    const cover = page.locator('#dataland .project-cover img');
    const box = (await cover.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const initial = await camera(page);
    const finger = (type: string, dy = 0) => cover.dispatchEvent('pointer' + type, {
      bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: x, clientY: y + dy,
    });
    await page.touchscreen.tap(x, y);
    await finger('down');
    await page.waitForTimeout(400);
    expect(new URL(page.url()).pathname).toBe('/projects');
    await finger('move', 60);
    await finger('up', 60);
    await cover.dispatchEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    await expect.poll(async () => (await camera(page)).scale).toBeCloseTo(initial.scale * Math.SQRT2, 4);
    expect(new URL(page.url()).pathname).toBe('/projects');
    await page.touchscreen.tap(x, y);
    await expect(page).toHaveURL('/dataland');
  });

  test('zooming and rotating during playback keep the clip inline and its controls reachable', async ({ page }) => {
    await open(page, demonstration);
    const video = page.locator('video').first();
    const controls = page.locator('.clip-controls').first();
    await controls.getByRole('button').tap();
    const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);
    await expect.poll(time).toBeGreaterThan(0);
    const start = await camera(page);
    const box = (await video.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    for (const factor of [2, 1]) {
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
      await expect.poll(async () => (await camera(page)).scale).toBeCloseTo(start.scale * factor, 4);
      await expect(video).toHaveJSProperty('paused', false);
    }
    for (const size of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
      const before = await time();
      await page.setViewportSize(size);
      await expect(controls).toBeInViewport({ ratio: 0.99 });
      await expect(video).toBeInViewport({ ratio: 0.99 });
      await expect.poll(time).toBeGreaterThan(before + 0.3);
    }
    await controls.getByRole('button', { name: /Pause/ }).tap();
    await expect(video).toHaveJSProperty('paused', true);
  });
});

test.describe('document fallback', () => {
  test.use({ javaScriptEnabled: false });
  test('covers navigate with ordinary links without a canvas', async ({ page }) => {
    await page.goto('/projects');
    await page.locator('#miami-city-ballet img').click();
    await expect(page).toHaveURL('/miami-city-ballet');
  });
  test('native video controls and the complete sequence work without a canvas', async ({ page }) => {
    await page.goto(demonstration);
    const video = page.locator('video').first();
    await expect(video).toHaveJSProperty('controls', true);
    await expect(page.locator('.clip-controls').first()).toBeHidden();
    await expect(page.locator('.hosted-frame a')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=lkbrWTHyr3I');
    await expect(page.locator('iframe')).toHaveCount(0);
    await page.goto(alphabet);
    const gallery = page.locator('.media-sequence');
    await gallery.getByRole('radio', { name: 'Message' }).check();
    await expect(gallery.getByRole('img')).toHaveAccessibleName(/sunlit studio/);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  });
});
