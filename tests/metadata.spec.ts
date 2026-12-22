import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { pages } from '../content/graph.json';
import { SITE_NAME, SITE_URL } from '../lib/site';

test.use({ javaScriptEnabled: false, userAgent: 'Twitterbot/1.0' });

test('every route serves its link preview in the HTML head', async ({ page, request }) => {
  const image = '/social-preview.png';
  const response = await request.get(image);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/png');
  const { width, height } = await sharp(await response.body()).metadata();
  expect([width, height]).toEqual([1200, 630]);

  const head = page.locator('head');
  const meta = (key: string) => head.locator(`meta[name="${key}"], meta[property="${key}"]`);
  const previews = new Map<string, { title: string; description: string }>();
  for (const { id, kind } of [{ id: '', kind: 'home' }, ...pages]) {
    await test.step('/' + id, async () => {
      expect((await page.goto('/' + id))?.status()).toBe(200);
      await expect(page.locator('main .is-focused.is-open')).toHaveAttribute('data-page-node', id || 'home');
      await expect(page.locator('main .is-focused .prose h1').first()).toBeVisible();
      const canonical = new URL(kind === 'home' ? '/' : '/' + id, SITE_URL).href;
      const href = await head.locator('link[rel=canonical]').getAttribute('href');
      expect(new URL(href!).href).toBe(canonical);
      expect(new URL((await meta('og:url').getAttribute('content'))!).href).toBe(canonical);

      const title = await page.title();
      const description = (await meta('description').getAttribute('content'))!;
      expect(title).toContain(SITE_NAME);
      expect(description).toMatch(/.+[.?!]$/);
      if (id === 'home') expect({ title, description }).toEqual(previews.get(canonical));
      else previews.set(canonical, { title, description });

      await expect(meta('robots')).toHaveAttribute('content', 'max-image-preview:large');
      await expect(meta('og:site_name')).toHaveAttribute('content', SITE_NAME);
      await expect(meta('og:type')).toHaveAttribute('content', kind === 'case-study' ? 'article' : 'website');
      await expect(meta('og:image:type')).toHaveAttribute('content', 'image/png');
      await expect(meta('og:image:width')).toHaveAttribute('content', String(width));
      await expect(meta('og:image:height')).toHaveAttribute('content', String(height));
      await expect(meta('twitter:card')).toHaveAttribute('content', 'summary_large_image');
      for (const key of ['og', 'twitter']) {
        await expect(meta(key + ':title')).toHaveAttribute('content', title);
        await expect(meta(key + ':description')).toHaveAttribute('content', description);
        await expect(meta(key + ':image')).toHaveAttribute('content', SITE_URL + image);
        await expect(meta(key + ':image:alt')).toHaveAttribute('content', /Something’s Working/);
      }
    });
  }
  expect(new Set([...previews.values()].map(p => p.title)).size).toBe(pages.length);
  expect(new Set([...previews.values()].map(p => p.description)).size).toBe(pages.length);

  expect((await page.goto('/no-such-page'))?.status()).toBe(404);
  await expect(meta('robots')).toHaveAttribute('content', 'noindex');
  await expect(meta('og:image')).toHaveCount(0);
});
