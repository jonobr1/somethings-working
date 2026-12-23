import { expect, test, type Page } from '@playwright/test';
import { pages, layouts, units } from '../content/graph.json';

async function open(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  await expect(page.locator('.viewport[data-ready]')).toBeVisible();
}

async function focused(page: Page, id: string) {
  await expect(page.locator('.is-focused.is-open')).toHaveAttribute('data-page-node', id);
  const canonical = page.locator('link[rel=canonical]');
  await expect(canonical).toHaveCount(1);
  await expect.poll(() => canonical.evaluate((link: HTMLLinkElement) => new URL(link.href).pathname))
    .toBe(id === 'home' ? '/' : '/' + id);
}

async function columnEdges(page: Page) {
  return page.locator('.is-focused').evaluate(node =>
    ['.prose', '.gutter'].flatMap(selector => {
      const { left, right } = node.querySelector(selector)!.getBoundingClientRect();
      return [Math.round(left), Math.round(right)];
    }),
  );
}

test.describe('951px landscape windows', () => {
  test.use({ viewport: { width: 951, height: 537 }, deviceScaleFactor: 3, reducedMotion: 'reduce' });

  test('a single-screen tablet or desktop keeps the original layout', async ({ page }) => {
    await open(page, '/');
    await expect.poll(() => columnEdges(page)).toEqual([57, 586, 630, 894]);
  });

  test('the flat Duo keeps columns separated through navigation and folding', async ({ page, isMobile }) => {
    // Safari can continue reporting the cover display after unfolding.
    await page.addInitScript(() => {
      Object.defineProperties(screen, { width: { value: 466 }, height: { value: 678 } });
    });
    await open(page, '/');
    if (!isMobile) {
      await expect.poll(() => columnEdges(page)).toEqual([57, 586, 630, 894]);
      return;
    }
    const spread = [29, 447, 504, 922];
    await expect.poll(() => columnEdges(page)).toEqual(spread);
    await page.locator('.is-focused .note a[data-page="about"]').first().tap();
    await focused(page, 'about');
    await expect.poll(() => columnEdges(page)).toEqual(spread);

    await page.setViewportSize({ width: 382, height: 580 });
    await expect.poll(() => columnEdges(page)).toEqual([15, 367, 415, 606]);
    await page.setViewportSize({ width: 951, height: 620 });
    await expect.poll(() => columnEdges(page)).toEqual(spread);
    await page.goBack();
    await focused(page, 'home');
    await expect.poll(() => columnEdges(page)).toEqual(spread);

    // A vertical pan must pick the article even though the viewport center is in the gap.
    await page.mouse.move(200, 400);
    await page.mouse.down();
    await page.mouse.move(200, 300, { steps: 5 });
    await expect(page.locator('.surface')).not.toHaveClass(/is-moving/);
    await page.mouse.up();
    await expect(page).toHaveURL('/#closing-the-gap');
    await focused(page, 'home');
  });
});

test('reported segments take precedence and respond to posture changes without resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 650 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'devicePosture', { value: new EventTarget() });
    Object.defineProperty(window, 'viewport', { value: {
      segments: [new DOMRect(0, 0, 450, 650), new DOMRect(480, 0, 520, 650)],
    } });
  });
  await open(page, '/about');
  // 27px margins on each side of a 30px hinge, with unequal screen widths.
  await expect.poll(() => columnEdges(page)).toEqual([27, 423, 507, 973]);
  await page.evaluate(() => {
    const viewport = (window as Window & { viewport?: { segments: DOMRect[] } }).viewport!;
    viewport.segments = [new DOMRect(0, 0, 1000, 320), new DOMRect(0, 330, 1000, 320)];
    (navigator as Navigator & { devicePosture: EventTarget }).devicePosture.dispatchEvent(new Event('change'));
  });
  await expect.poll(() => columnEdges(page)).toEqual([60, 616, 662, 940]);
});

test('each direct route frames its full page on the same map', async ({ page }) => {
  for (const { id } of pages) {
    await open(page, '/' + id);
    await focused(page, id);
    await expect(page.locator('.page-node')).toHaveCount(pages.length);
    await expect(page.locator('.is-focused .prose:not(.is-preview)')).toBeInViewport();
    await expect(page.locator('.play, .karaoke')).toHaveCount(0);
    if (id === 'home') await expect(page.locator('.is-focused .page-name')).toHaveText('Home');
    const top = await page.locator('.is-focused').evaluate(node => node.getBoundingClientRect().top);
    expect(Math.abs(top)).toBeLessThan(1);
  }
  expect((await page.goto('/no-such-page'))?.status()).toBe(404);
  await expect(page.locator('.viewport')).toHaveCount(0);
});

test('About keeps names together while the surrounding copy wraps', async ({ page }) => {
  await open(page, '/about');
  await page.evaluate(() => document.fonts.ready);
  const body = page.locator('.is-focused .prose');
  const cities = body.locator('h1 .no-wrap, p .no-wrap').filter({ hasText: 'Los Angeles' });
  await expect(cities).toHaveText(['Los Angeles', 'Los Angeles']);
  for (const name of await cities.all()) {
    expect(await name.evaluate(el => el.getClientRects().length)).toBe(1);
    expect(await name.evaluate(el => {
      const block = el.closest('h1, p')!;
      return block.scrollWidth <= block.clientWidth;
    })).toBe(true);
  }
  const founder = body.getByRole('link', { name: 'Jonathan (Jono) Brandel' });
  await expect(founder.locator('.no-wrap')).toHaveText('Jonathan (Jono) Brandel');
  await expect(founder).toHaveAttribute('href', 'https://www.jono.fyi/');
});

test('only outbound buttons, cards and links beside media controls carry an external icon', async ({ page }) => {
  for (const { id } of pages) {
    await open(page, '/' + id);
    const mismatches = await page.locator('.is-focused a[href]').evaluateAll(links =>
      links.flatMap(link => {
        const url = new URL(link.getAttribute('href')!, location.href);
        const external = /^https?:$/.test(url.protocol) && url.origin !== location.origin;
        const action = link.matches('.interactive-hover-button, .link-card, .hosted-controls > a');
        const icons = link.querySelectorAll('.external-icon[aria-hidden="true"] svg');
        return icons.length === Number(external && action) ? [] : [{ href: url.href, icons: icons.length }];
      })
    );
    expect(mismatches, id).toEqual([]);
  }
});

test('cards occupy one row with a preview only in mobile carousels', async ({ page, isMobile }) => {
  const layout = isMobile ? layouts.phone : layouts.desktop;
  for (const [id, counts] of [['home', [3, 2]], ['about', [2]], ['projects', [2]], ['offerings', [1, 2]], ['contact', [3]]] as const) {
    await open(page, '/' + id);
    const body = page.locator('.is-focused .prose');
    const groups = body.locator('.link-cards');
    await expect(groups).toHaveCount(counts.length);
    await page.evaluate(() => document.fonts.ready);
    for (const [index, count] of counts.entries()) {
      const group = groups.nth(index);
      const shown = Math.min(count, isMobile ? 1 : 2);
      const peeking = isMobile && count > 1;
      await expect(group.getByRole('link')).toHaveCount(shown);
      await expect(group.locator('.card-dot')).toHaveCount(count > shown ? count : 0);
      await expect(group.locator('.card-peek')).toHaveCount(peeking ? 1 : 0);
      await expect(group).not.toContainText(/[·•]/);
      const cards = await group.locator('.link-card').evaluateAll(links => links.map(link => {
        const { page, edgeId } = (link as HTMLElement).dataset;
        const title = link.querySelector('.card-title')!;
        const description = link.querySelector('.card-description .card-label')!;
        const icon = link.querySelector('svg')!;
        const iconBox = icon.parentElement!.getBoundingClientRect();
        const titleBox = title.getBoundingClientRect();
        const summaryBox = description.getBoundingClientRect();
        const box = link.getBoundingClientRect();
        const parent = link.closest('.link-cards')!.getBoundingClientRect();
        const paper = getComputedStyle(link.closest('.viewport')!).backgroundColor;
        const bodySize = getComputedStyle(link.closest('.page-node')!).fontSize;
        const labels = [...link.querySelectorAll('.card-label')];
        return {
          page, edgeId, top: box.top, left: box.left - parent.left, right: parent.right - box.right,
          width: parseFloat(getComputedStyle(link).width), height: parseFloat(getComputedStyle(link).height),
          stacked: iconBox.bottom < titleBox.top && Math.abs(iconBox.left - titleBox.left) < 1,
          singleRow: iconBox.right < titleBox.left &&
            Math.abs(iconBox.top + iconBox.bottom - titleBox.top - titleBox.bottom) < 1 &&
            title.clientHeight === parseFloat(getComputedStyle(title).lineHeight),
          hasDescription: description.getClientRects().length > 0,
          copyAligned: titleBox.bottom < summaryBox.top && Math.abs(titleBox.left - summaryBox.left) < 1,
          flat: getComputedStyle(link).backgroundColor === paper && getComputedStyle(link).backgroundImage === 'none',
          titleMatchesBody: [...title.children].every(el => getComputedStyle(el).fontSize === bodySize),
          descriptionSizes: [...link.querySelectorAll('.card-description > span')].map(el => getComputedStyle(el).fontSize),
          filled: icon.getAttribute('fill') === 'currentColor' && !icon.querySelector('[opacity]'),
          color: getComputedStyle(icon).color,
          chip: page && getComputedStyle(document.querySelector(`.page-label[data-page="${page}"]`)!).backgroundColor,
          fits: title.clientHeight <= 2 * parseFloat(getComputedStyle(title).lineHeight) &&
            labels.every(label => label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight),
          description: description.textContent,
        };
      }));
      expect(cards).toHaveLength(count);
      expect(new Set(cards.map(card => card.top)).size).toBe(1);
      if (peeking) {
        expect(cards[0].left).toBeCloseTo(0, 0);
        expect(cards[1].left).toBeGreaterThan(0);
        expect(cards[1].right).toBeLessThan(0);
        expect(await group.evaluate(el => {
          const peek = el.querySelector('.card-peek')!.getBoundingClientRect();
          const next = el.querySelectorAll('.link-card')[1].getBoundingClientRect();
          return Math.abs(peek.left - next.left) < 1 && Math.abs(peek.right - el.getBoundingClientRect().right) < 1;
        })).toBe(true);
      } else {
        expect(cards[0].left).toBeCloseTo(cards[shown - 1].right, 0);
      }
      for (const card of cards) {
        expect(card).toMatchObject({ fits: true, flat: true, filled: true, titleMatchesBody: true,
          descriptionSizes: ['16px', '16px'],
          stacked: !isMobile, singleRow: isMobile, hasDescription: !isMobile, copyAligned: !isMobile,
          width: 330, height: isMobile ? 54 : 132 });
        expect(card.description).toMatch(/^[^.!?]+\.$/);
        if (card.page) {
          expect(card.color).toBe(card.chip);
          expect(layout.edges.find(edge => edge.id === card.edgeId)?.to.pageId).toBe(card.page);
        }
      }
    }
    expect(await body.evaluate(el => el.clientHeight + el.clientTop)).toBe(layout.pages[id].contentHeight - 120);
  }
});

test('the carousel advances one card, pauses for interaction and loops without moving the page', async ({ page, isMobile }) => {
  await page.clock.install();
  await open(page, '/home');
  const group = page.locator('.is-focused .card-carousel').first();
  const buttons = group.locator('.card-dot');
  const nextBlock = page.locator('.is-focused .trusted-by');
  const top = await nextBlock.evaluate(el => el.getBoundingClientRect().top);
  const check = async (index: number) => {
    const titles = ['Let’s Work Together', 'Our Projects', 'Our Offerings'];
    await expect(group.locator('[aria-current]')).toHaveCount(1);
    await expect(buttons.nth(index)).toHaveAttribute('aria-current', 'true');
    await expect(group.getByRole('link').first()).toHaveAccessibleName(titles[index]);
    if (!isMobile) await expect(group.getByRole('link').last()).toHaveAccessibleName(titles[(index + 1) % 3]);
    expect(await nextBlock.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(top, 0);
  };
  await check(0);
  await page.clock.fastForward(4100);
  await check(1);
  if (!isMobile) {
    await group.hover();
    await page.clock.fastForward(6000);
    await check(1);
  }
  if (isMobile) await buttons.nth(2).tap();
  else await buttons.nth(2).click();
  await check(2);
  if (!isMobile) await page.mouse.move(0, 0);
  // Resume the normal four-second rotation after a second of quiet.
  await page.clock.fastForward(1100);
  await page.clock.fastForward(3100);
  await check(2);
  await page.clock.fastForward(1100);
  await check(0);
  await expect(group.locator('.card-dot')).toHaveCount(3);
  // Switch to keyboard input without tabbing beyond the last dot, which
  // would intentionally pan the canvas to the next link on the page.
  await page.keyboard.press('ArrowLeft');
  await buttons.nth(1).focus();
  await page.keyboard.press('Enter');
  await page.clock.fastForward(1200);
  await page.clock.fastForward(6000);
  await check(1);
});

test('a mobile preview advances the row and only the full card opens a page', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 1280, height: 960 });
  await open(page, '/home');
  const group = page.locator('.is-focused .card-carousel').first();
  const active = group.getByRole('link');
  const peek = group.locator('.card-peek');
  // Completing a slide on desktop must not leave the phone link disabled.
  await group.locator('.card-dot').nth(1).click();
  await expect(active.first()).toHaveAccessibleName('Our Projects');
  await expect.poll(() => group.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(peek).toBeVisible();
  await expect(active).toHaveCSS('pointer-events', 'auto');
  for (const title of ['Our Offerings', 'Let’s Work Together', 'Our Projects']) {
    await expect(peek).toHaveAccessibleName('Show next card, ' + title);
    if (isMobile) await peek.tap();
    else await peek.click();
    await expect(active).toHaveAccessibleName(title);
    await expect(active).toBeInViewport({ ratio: 0.99 });
    await expect(active).toHaveCSS('pointer-events', 'auto');
    await expect(page).toHaveURL('/home');
  }
  if (isMobile) await active.tap();
  else await active.click();
  await expect(page).toHaveURL('/projects');
  await focused(page, 'projects');
});

test('two mobile cards keep a preview in both directions, including with reduced motion', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/offerings#lets-find-the-right-starting-point');
  const group = page.locator('.is-focused .card-carousel');
  for (const motion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion: motion });
    for (const destination of ['/projects', '/contact']) {
      const peek = group.locator('.card-peek');
      if (isMobile) await peek.tap();
      else await peek.click();
      const active = group.getByRole('link');
      await expect(active).toHaveAttribute('href', destination);
      await expect(active).toBeInViewport({ ratio: 0.99 });
      await expect(group.locator('.card-slot')).toHaveCount(2);
      await expect(group.locator('.card-slot[inert] .card-icon')).toBeInViewport({ ratio: 0.99 });
      await expect(page).toHaveURL('/offerings#lets-find-the-right-starting-point');
    }
  }
});

test('cards recover their full height when switching between phone and desktop', async ({ page }) => {
  await open(page, '/offerings#lets-find-the-right-starting-point');
  const card = page.locator('.is-focused .link-cards .link-card').last();
  for (const width of [1024, 390, 1024]) {
    await page.setViewportSize({ width, height: 844 });
    const detailed = width === 1024;
    await expect(card).toHaveCSS('height', detailed ? '132px' : '54px');
    await expect(card.locator('.card-description')).toBeVisible({ visible: detailed });
  }
});

test('the approach card goes to About, which has one contact card after the approach', async ({ page }) => {
  await open(page, '/offerings#a-shared-way-of-working');
  const approach = page.locator('.is-focused .link-card').filter({ hasText: 'About Our Approach' });
  await expect(approach).toHaveAttribute('href', '/about#where-do-you-start');
  await approach.click();
  await expect(page).toHaveURL('/about#where-do-you-start');
  await focused(page, 'about');
  await expect(page.locator('#where-do-you-start')).toBeInViewport();
  const contact = page.locator('.is-focused .prose a[href="/contact"]');
  await expect(contact).toHaveCount(1);
  await expect(contact).toHaveAccessibleName('Let’s Work Together');
  await expect(contact).toHaveClass('link-card');
  expect(await contact.evaluate(link =>
    Boolean(document.querySelector('#where-do-you-start')!.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)
  )).toBe(true);
});

test('About shows a local, round Instagram portrait beside Our founder', async ({ page }) => {
  await open(page, '/about#our-founder');
  const heading = page.getByRole('heading', { name: 'Our founder', exact: true });
  const profile = page.getByRole('link', { name: 'Jono Brandel on Instagram' });
  await expect(heading).toBeInViewport();
  await expect(profile).toHaveAttribute('href', 'https://www.instagram.com/jonofyi/');
  const portrait = profile.getByRole('img');
  await expect(portrait).toHaveAttribute('src', '/media/about/jono-brandel.jpg');
  await portrait.evaluate((img: HTMLImageElement) => img.decode());
  await expect(portrait).toHaveCSS('border-radius', '50%');
  await page.evaluate(() => document.fonts.ready);
  const title = (await heading.boundingBox())!;
  const photo = (await portrait.boundingBox())!;
  expect(photo.width).toBeCloseTo(photo.height, 0);
  expect(photo.x).toBeGreaterThan(title.x + title.width);
  expect(photo.y + photo.height / 2).toBeCloseTo(title.y + title.height / 2, 0);
});

test('a card fills from the icon, reverses on exit and follows the section link', async ({ page, isMobile }) => {
  await open(page, '/contact#where-to-begin');
  await page.getByRole('button', { name: /Show About the Studio/ }).click();
  const card = page.getByRole('link', { name: 'About the Studio', exact: true });
  await expect(card).toHaveAttribute('href', '/about#about-the-studio');
  await expect(card).toHaveAccessibleDescription(/Jono Brandel/);
  const chip = await card.locator('svg').evaluate(el => getComputedStyle(el).color);
  const paper = await page.locator('.viewport').evaluate(el => getComputedStyle(el).backgroundColor);
  const title = card.locator('.card-title');
  const white = 'rgb(255, 255, 255)';
  const active = async () => {
    await expect(card).toHaveCSS('background-color', chip);
    await expect(card).toHaveCSS('border-top-color', white);
    await expect(card.locator('.card-icon')).toHaveCSS('border-top-color', white);
    await expect(card.locator('svg')).toHaveCSS('fill', white);
    await expect(title).toHaveCSS('color', white);
    await expect(card.locator('.card-description')).toHaveCSS('color', white);
    await expect(card.locator('.card-hover').first()).toHaveCSS('opacity', '1');
    await expect(card.locator('.card-label').first()).toHaveCSS('opacity', '0');
  };
  await expect(title).toHaveCSS('color', 'rgb(2, 2, 2)');
  if (!isMobile) {
    const circle = () => card.locator('.card-icon').evaluate(el => {
      const style = getComputedStyle(el, '::before');
      return { color: style.backgroundColor, scale: new DOMMatrix(style.transform).a, duration: style.transitionDuration };
    });
    expect(await circle()).toMatchObject({ color: chip, scale: 0, duration: '0.3s, 0.3s' });
    await card.hover();
    await active();
    expect((await circle()).scale).toBeGreaterThan(1);
    await page.mouse.move(0, 0);
    await expect.poll(async () => (await circle()).scale).toBe(0);
    await expect(card).toHaveCSS('background-color', paper);
    await expect(card.locator('svg')).toHaveCSS('fill', chip);
    await expect(title).toHaveCSS('color', 'rgb(2, 2, 2)');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.keyboard.press('Tab');
    await card.focus();
    await active();
    expect(await card.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.keyboard.press('Enter');
  } else {
    expect(await card.evaluate(el => ({
      tap: getComputedStyle(el).getPropertyValue('-webkit-tap-highlight-color'),
      circle: getComputedStyle(el.querySelector('.card-icon')!, '::before').content,
    }))).toEqual({ tap: 'rgba(0, 0, 0, 0)', circle: 'none' });
    await card.locator('.card-icon').tap();
  }
  await expect(page).toHaveURL('/about#about-the-studio');
  await focused(page, 'about');
  await expect(page.locator('#about-the-studio')).toBeInViewport();
});

test('the accordion changes one panel at a time without moving the following heading', async ({ page, isMobile }) => {
  await open(page, '/offerings#explore-a-possibility');
  const studies = [
    '/miami-city-ballet',
    '/dataland#build-the-proof',
    '/dataland#connect-the-visit-afterward',
    '/write-with-open-access',
    '/dataland#emerging-technology-survey',
  ];
  const rows = page.locator('.offering');
  const buttons = rows.locator('button');
  await expect(buttons).toHaveCount(5);
  const next = page.locator('#a-shared-way-of-working');
  const start = await next.evaluate(el => el.getBoundingClientRect().y);
  for (const index of [0, 1, 2, 3, 4, 0]) {
    const button = buttons.nth(index);
    if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
    // An expanding panel can slide the case card directly under the pointer.
    // Check the resting icon color with the pointer clear of the accordion.
    await page.mouse.move(0, 0);
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(rows.locator('button[aria-expanded=true]')).toHaveCount(1);
    await expect.poll(() => rows.evaluateAll(nodes => nodes.map(n => n.clientHeight)))
      .toEqual([0, 1, 2, 3, 4].map(i => i === index ? (isMobile ? 570 : 420) : 90));
    await expect.poll(() => next.evaluate(el => el.getBoundingClientRect().y)).toBeCloseTo(start, 0);
    await expect(rows.nth(index).locator('dt')).toHaveText(['The situation', 'The work', 'What you get']);
    const situation = rows.nth(index).locator('dd').first();
    expect(await situation.evaluate(el => {
      const start = el.querySelector('[data-hang-start="double"]');
      const end = el.querySelector('[data-hang-end="double"]');
      return start && end && start.getBoundingClientRect().left < el.getBoundingClientRect().left &&
        parseFloat(getComputedStyle(end).marginInlineEnd) < 0 && /\S+”$/.test(end.textContent!);
    })).toBe(true);
    const card = rows.nth(index).locator('.offering-case .link-card');
    const id = studies[index].slice(1).split('#')[0];
    const study = pages.find(page => page.id === id)!;
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute('href', studies[index]);
    await expect(card).toHaveAccessibleName(study.title);
    await expect(card).toHaveAccessibleDescription('');
    await expect(card.locator('.card-description')).toHaveCount(0);
    const overflows = await card.locator('.marquee-track').evaluate((track: HTMLElement) =>
      track.offsetWidth > track.parentElement!.clientWidth + 1);
    await expect(card.locator('.marquee-repeat')).toHaveCount(overflows ? 1 : 0);
    await expect(card).toHaveCSS('width', isMobile ? '270px' : '450px');
    await expect(card).toHaveCSS('height', '54px');
    expect(await card.evaluate(el => {
      const icon = el.querySelector('.card-icon')!.getBoundingClientRect();
      const title = el.querySelector('.card-title')!.getBoundingClientRect();
      return icon.right < title.left && Math.abs(icon.top + icon.height / 2 - title.top - title.height / 2) < 1;
    })).toBe(true);
    const bodySize = await card.evaluate(el => getComputedStyle(el.closest('.page-node')!).fontSize);
    await expect(card.locator('.card-title')).toHaveCSS('font-size', bodySize);
    await expect(card.locator('.card-title')).toHaveCSS('height', '21px');
    const chip = page.locator(`.page-label[data-page="${id}"]`);
    const color = await chip.evaluate(el => getComputedStyle(el).backgroundColor);
    await expect(card.locator('svg')).toHaveCSS('color', color);
    if (!isMobile && index === 1) {
      await card.hover();
      await expect(card).toHaveCSS('background-color', color);
      await expect(card.locator('svg')).toHaveCSS('fill', 'rgb(255, 255, 255)');
    }
    const spacing = await rows.nth(index).evaluate(row => {
      const box = row.getBoundingClientRect();
      const title = row.querySelector('button span:last-child')!.getBoundingClientRect();
      const fields = row.querySelector('dl')!.getBoundingClientRect();
      const footer = row.querySelector('.offering-case')!.getBoundingClientRect();
      return {
        indent: title.left - box.left, left: fields.left - box.left, right: box.right - fields.right,
        gap: footer.top - fields.bottom, bottom: box.bottom - footer.bottom,
      };
    });
    expect(spacing.indent).toBeGreaterThan(0);
    expect(spacing.left).toBeCloseTo(spacing.indent, 0);
    expect(spacing.right).toBeCloseTo(spacing.indent, 0);
    expect(spacing.gap).toBeGreaterThan(0);
    expect(spacing.bottom).toBeGreaterThan(0);
    await expect(page).toHaveURL('/offerings#' + await rows.nth(index).getAttribute('id'));
  }
});

test('overflowing case titles loop at a steady speed and fit again on resize', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/offerings#explore-a-possibility');
  const card = page.locator('#explore-a-possibility .link-card');
  const track = card.locator('.marquee-track');
  await page.evaluate(() => document.fonts.ready);
  await expect(track.locator('.marquee-repeat')).toHaveAttribute('aria-hidden', 'true');
  await expect(card).toHaveAccessibleName('Imagining Swan Lake Beyond the Stage');
  await expect.poll(() => track.evaluate(el => el.getAnimations().length)).toBe(1);
  const loop = await track.evaluate(el => {
    const animation = el.getAnimations()[0];
    const { delay = 0, duration } = animation.effect!.getComputedTiming();
    const repeat = el.querySelector('.marquee-repeat')!;
    animation.pause();
    animation.currentTime = delay;
    const start = el.getBoundingClientRect().left;
    const distance = repeat.getBoundingClientRect().left - start;
    animation.currentTime = delay + Number(duration) / 2;
    const halfway = start - el.getBoundingClientRect().left;
    animation.currentTime = delay + Number(duration) - 1;
    const seam = Math.abs(repeat.getBoundingClientRect().left - start);
    return { width: (el as HTMLElement).offsetWidth, duration, halfway, distance, seam };
  });
  expect(loop.duration).toBeCloseTo((loop.width + 32) / 50 * 1000, 1);
  expect(loop.halfway).toBeCloseTo(loop.distance / 2, 1);
  expect(loop.seam).toBeLessThan(0.1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(track.locator('.marquee-repeat')).toHaveCount(0);
  await expect(track).toHaveCSS('height', '42px');
  await expect(card).toHaveCSS('height', '54px');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(track.locator('.marquee-repeat')).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 960 });
  await expect(track.locator('.marquee-repeat')).toHaveCount(0);
  await expect(track).toHaveCSS('height', '21px');
  await expect(card.locator('.card-description')).toHaveCount(0);
  expect(await track.evaluate(el => el.getAnimations().length)).toBe(0);
});

test('a case link, Back and Forward keep the canvas and restore the chosen panel', async ({ page }) => {
  await open(page, '/offerings#bring-it-to-life');
  const original = await page.locator('.surface').elementHandle();
  await expect(page.locator('#bring-it-to-life .offering-case a')).toHaveAttribute('href', '/dataland#connect-the-visit-afterward');
  await page.locator('#build-the-proof button').press('Enter');
  await expect(page).toHaveURL('/offerings#build-the-proof');
  await page.locator('#build-the-proof .offering-case a').click();
  await expect(page).toHaveURL('/dataland#build-the-proof');
  await focused(page, 'dataland');
  await expect(page.locator('#build-the-proof')).toHaveCount(1);
  await expect(page.locator('#build-the-proof')).toBeInViewport();
  await page.goBack();
  await focused(page, 'offerings');
  await expect(page.locator('#build-the-proof button')).toHaveAttribute('aria-expanded', 'true');
  await page.goBack();
  await expect(page.locator('#bring-it-to-life button')).toHaveAttribute('aria-expanded', 'true');
  await page.goForward();
  await expect(page.locator('#build-the-proof button')).toHaveAttribute('aria-expanded', 'true');
  expect(await original?.evaluate(el => el === document.querySelector('.surface'))).toBe(true);
});

test('keyboard focus stays on the visible page and follows accordion headings', async ({ page, browserName }) => {
  await open(page, '/offerings');
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(page.locator('.is-focused :focus')).toBeInViewport();
  const buttons = page.locator('.offering button');
  await buttons.first().focus();
  for (const [key, index] of [['End', 4], ['ArrowDown', 0], ['ArrowUp', 4], ['Home', 0]] as const) {
    await page.keyboard.press(key);
    await expect(buttons.nth(index)).toBeFocused();
    await expect(buttons.nth(index)).toBeInViewport();
  }
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(page).toHaveURL('/offerings#build-the-proof');
});

test('a preview opens from its title without a separate Open page button', async ({ page }) => {
  // Frame About between the map chip and automatic expansion at reading size.
  await open(page, '/?c=-2500,-2000,0.4');
  const about = page.locator('[data-page-node="about"]');
  await expect(about.locator('.is-preview')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Open page', includeHidden: true })).toHaveCount(0);
  await about.getByRole('link', { name: 'About', exact: true }).click();
  await expect(page).toHaveURL('/about');
  await focused(page, 'about');
  await expect(about.locator('#where-do-you-start')).toBeAttached();
});

test('bookmarks keep their targets and new map links have clean paths', async ({ page }) => {
  await open(page, '/?p=about&a=where-do-you-start');
  await expect(page).toHaveURL('/about#where-do-you-start');
  await focused(page, 'about');
  await expect(page.locator('#where-do-you-start')).toBeInViewport();
  await open(page, '/?c=500,0,0.044');
  await expect(page).toHaveURL('/');
  const logo = page.locator('.wordmark-frame');
  const gaps = await logo.evaluate(el => {
    const frame = (id: string) => document.querySelector('[data-page-node="' + id + '"]')!.getBoundingClientRect();
    const name = el.getBoundingClientRect();
    return [name.left - frame('about').right, frame('dataland').left - name.right, frame('home').top - name.bottom];
  });
  for (const gap of gaps) expect(gap).toBeCloseTo(720 * 0.044, 1);
  await page.locator('.page-label[data-page=about]').click();
  await expect(page).toHaveURL('/about');
  await focused(page, 'about');
  await expect(page.locator('#about-the-studio')).toBeInViewport();
});

test('dragging and double-clicking the canvas leave the text unselected', async ({ page }) => {
  await open(page, '/#closing-the-gap');
  const body = page.locator('.is-focused .lede');
  const rect = (await body.boundingBox())!;
  const x = rect.x + 36, y = rect.y + 12;
  await page.mouse.dblclick(x, y);
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 135, y + 48, { steps: 8 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
  await expect.poll(async () => (await body.boundingBox())?.x ?? 0).toBeGreaterThan(rect.x + 10);
});

test('dragging a card pans the canvas and the next click or tap still follows it', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/');
  const card = page.locator('.is-focused .card-carousel a[data-page="contact"]').first();
  await expect(card).toBeInViewport();
  const box = (await card.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 32, y - 48, { steps: 8 });
  // Release over the same link once the camera has caught up and the throw has expired.
  await expect.poll(async () => (await card.boundingBox())?.y).toBeCloseTo(box.y - 48, 0);
  await expect(page.locator('.surface')).not.toHaveClass(/is-moving/);
  await page.mouse.up();
  await focused(page, 'home');
  expect(new URL(page.url()).pathname).toBe('/');
  await (isMobile ? card.tap() : card.click());
  await expect(page).toHaveURL('/contact');
});

test('touch drags and pinches cancel the release click before it reaches an external link', async ({ page }) => {
  await open(page, '/#tools-worth-building-on');
  const link = page.locator('.is-focused .prose a[href="https://two.js.org/"]').first();
  await expect(link).toBeInViewport();
  const result = await link.evaluate(el => {
    // Simulate browsers that send a compatibility click after the touch ends.
    const { x, y } = el.getBoundingClientRect();
    const pointer = (type: string, dx = 0, id = 1) => el.dispatchEvent(new PointerEvent('pointer' + type, {
      bubbles: true, pointerType: 'touch', pointerId: id, isPrimary: id === 1, clientX: x + dx, clientY: y,
    }));
    let activations = 0;
    el.addEventListener('click', event => { activations++; event.preventDefault(); });
    const release = (dx = 0) => {
      pointer('up', dx);
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
      el.dispatchEvent(click);
      return click.defaultPrevented;
    };
    pointer('down');
    pointer('move', 48);
    pointer('move');
    const roundTrip = release();
    pointer('down');
    const fastDrag = release(30);
    pointer('down');
    pointer('down', 80, 2);
    pointer('up', 80, 2);
    const pinch = release();
    const blocked = activations === 0;
    // Firefox can give an Enter activation a nonzero click count.
    el.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerId: -1 }));
    const keyboard = activations === 1;
    pointer('down');
    release(3);
    return { roundTrip, fastDrag, pinch, blocked, keyboard, slightMovement: activations === 2 };
  });
  expect(result).toEqual({
    roundTrip: true, fastDrag: true, pinch: true, blocked: true, keyboard: true, slightMovement: true,
  });
});

test('Trusted by loops in a single row, pauses on hover and exposes each client once', async ({ page, isMobile }) => {
  for (const id of ['home', 'about']) {
    await open(page, (id === 'home' ? '/' : '/about') + '#trusted-by');
    await focused(page, id);
    const strip = page.locator('.is-focused .trusted-by');
    await expect(strip.locator('.client-skeleton')).toBeHidden();
    const images = strip.getByRole('img');
    await expect(strip).toBeInViewport();
    await expect(strip.getByRole('link')).toHaveCount(id === 'home' ? 12 : 11);
    await expect(strip.getByRole('link', { name: 'The Rivalry' })).toHaveAttribute('href', 'https://therivalry.co/');
    await expect(strip.getByRole('link', { name: 'Cartwheel' })).toHaveAttribute('href', 'https://getcartwheel.com/');
    await expect(strip.getByRole('link', { name: 'Dataland' })).toHaveAttribute('href', 'https://www.dataland.art/');
    await expect(images).toHaveCount(id === 'home' ? 12 : 11);
    await expect(strip.getByRole('img', { name: id === 'home' ? 'WITHIN' : 'Miami City Ballet' })).toBeVisible();
    await expect.poll(() => images.evaluateAll(nodes =>
      nodes.every(node => (node as HTMLImageElement).naturalWidth > 0))).toBe(true);
    const state = () => strip.evaluate(el => el.getAnimations({ subtree: true }).map(a => a.playState));
    await expect(strip.locator('.client-track')).toHaveCount(1);
    await expect.poll(state).toEqual(['running']);
    await expect(strip.getByRole('button')).toHaveCount(0);
    if (!isMobile) {
      await strip.hover();
      await expect.poll(state).toEqual(['paused']);
      await page.mouse.move(0, 0);
      await expect.poll(state).toEqual(['running']);
    }
    // The two copies must meet without a change of spacing, even on a phone.
    const row = await strip.locator('.client-track').evaluate(track => {
      const [a] = track.getAnimations();
      const x = () => track.getBoundingClientRect().left;
      const start = x();
      a.currentTime = Number(a.currentTime) + 250;
      const first = track.children[0], second = track.children[1];
      return {
        delta: x() - start,
        lines: new Set([...track.querySelectorAll('li')].map(el => el.offsetTop)).size,
        length: second.getBoundingClientRect().left - first.getBoundingClientRect().left,
        width: track.getBoundingClientRect().width,
        gap: second.firstElementChild!.getBoundingClientRect().left - first.lastElementChild!.getBoundingClientRect().right,
        internal: first.children[1].getBoundingClientRect().left - first.children[0].getBoundingClientRect().right,
      };
    });
    expect(row.delta).toBeLessThan(0);
    expect(row.lines).toBe(1);
    expect(row.length).toBeCloseTo(row.width / 2, 1);
    expect(row.gap).toBeCloseTo(row.internal, 1);
    if (!isMobile) {
      // Crossing the card animation threshold must leave the real logos in place.
      const { width, height } = page.viewportSize()!;
      await page.mouse.move(width / 2, height / 2);
      await page.mouse.wheel(0, 1200);
      await expect(page.locator('.surface')).toHaveClass(/is-zoomed-out/);
      await expect(strip.locator('.client-skeleton')).toBeHidden();
      await expect(images.first()).toBeVisible();
      await expect(page.locator('.surface')).not.toHaveClass(/is-moving/);
      await page.mouse.wheel(0, -1200);
      await expect(page.locator('.surface')).not.toHaveClass(/is-zoomed-out/);
      await page.mouse.move(0, 0);
    }
    await expect.poll(state).toEqual(['running']);
  }
});

test('unfocused client logos stay visible as long as the page text does', async ({ page, isMobile }) => {
  const home = page.locator('[data-page-node="home"]');
  const strip = home.locator('.trusted-by');
  // Above and below the card threshold, then partway through the prose fade.
  for (const scale of [0.79, 0.393, 0.26]) {
    await open(page, (isMobile ? '/?c=220,750,' : '/?c=360,720,') + scale);
    await expect(home).not.toHaveClass(/is-focused/);
    await expect(strip).toBeInViewport();
    await expect(strip.locator('.client-skeleton')).toBeHidden();
    await expect(strip.locator('.client-track')).toHaveCSS('animation-play-state', 'paused');
    await expect(strip.locator('img').first()).toBeVisible();
    const opacity = await home.evaluate(node => Number(getComputedStyle(node).opacity));
    expect(opacity).toBeGreaterThan(0);
    if (scale === 0.26) expect(opacity).toBeLessThan(1);
  }
});

test('the distant map draws one row of client blocks with the text bands', async ({ page, isMobile }) => {
  await open(page, isMobile ? '/?c=220,750,0.15' : '/?c=360,720,0.15');
  const strip = page.locator('[data-page-node="home"] .trusted-by');
  await expect(page.locator('.surface')).toHaveClass(/is-distant/);
  await expect(strip.locator('.client-track')).toBeHidden();
  // The DOM only supplies geometry. Check the actual ink in the canvas.
  await expect.poll(() => strip.evaluate(el => {
    const canvas = document.querySelector<HTMLCanvasElement>('.overlay-layer')!;
    const ctx = canvas.getContext('2d')!;
    const box = canvas.getBoundingClientRect();
    const marks = [...el.querySelectorAll('.client-skeleton span')]
      .map(mark => mark.getBoundingClientRect()).filter(r => r.width > 0);
    if (new Set(marks.map(r => r.top)).size !== 1) return 0;
    return marks.filter(r => {
      const x = (r.left + r.width / 2 - box.left) * canvas.width / box.width;
      const y = (r.top + r.height / 2 - box.top) * canvas.height / box.height;
      return ctx.getImageData(x, y, 1, 1).data[3] > 80;
    }).length;
  })).toBe(isMobile ? 3 : 5);
});

test('reduced motion fits every client inside the same four lines', async ({ page }) => {
  await open(page, '/#trusted-by');
  const strip = page.locator('.is-focused .trusted-by');
  const next = page.locator('#hard-to-categorize');
  const y = await next.evaluate(el => el.getBoundingClientRect().top);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(strip.getByRole('button')).toHaveCount(0);
  await expect(strip.locator('img:visible')).toHaveCount(12);
  expect(await strip.evaluate(el => {
    const box = el.getBoundingClientRect();
    return !el.getAnimations({ subtree: true }).length && el.clientHeight === 120 &&
      [...el.querySelectorAll('ul:not([aria-hidden]) img')].every(img => {
        const r = img.getBoundingClientRect();
        return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom;
      });
  })).toBe(true);
  expect(await next.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(y, 1);
});

test('How we work follows each arrow with one description, then returns to Define', async ({ page, isMobile }) => {
  await open(page, '/#how-we-work');
  const cycle = page.locator('.work-cycle');
  await expect(cycle).toBeInViewport();
  const svg = cycle.locator('svg');
  await expect(svg).toHaveAttribute('width', isMobile ? '440' : '720');
  const paths = svg.locator('#Ring path');
  await expect(paths).toHaveCount(6);
  const lengths = () => paths.evaluateAll(nodes =>
    nodes.filter((_, i) => i % 2 === 0).map(el => (el as SVGPathElement).getTotalLength()));
  const full = isMobile ? 159 : 199;
  const selected = cycle.getByRole('radio', { checked: true });
  const copy = cycle.locator('.work-copy:visible');
  const colors = new Set<string>();
  const heights = new Set<number>();
  const luminance = (rgb: string) => {
    const [r, g, b] = rgb.match(/\d+/g)!.map(channel => Number(channel) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const paper = await page.locator('.viewport').evaluate(el => getComputedStyle(el).backgroundColor);
  const descriptions = [
    ['Define', 'Get specific about the problem'],
    ['Iterate', 'Turn the idea into a form'],
    ['Deliver', 'You might leave with a set of concepts to choose from, a prototype to test, or a working experience ready for your audience.'],
  ];
  for (const [i, [title, text]] of descriptions.entries()) {
    await expect(selected).toHaveAccessibleName(new RegExp(title));
    await expect(copy).toContainText(text);
    const color = await cycle.locator('input:checked + span').evaluate(el => getComputedStyle(el).color);
    colors.add(color);
    expect((luminance(paper) + 0.05) / (luminance(color) + 0.05)).toBeGreaterThanOrEqual(7);
    await expect(copy).toHaveCSS('background-color', color);
    await expect(copy).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(copy).toHaveCSS('border-left-width', '0px');
    await expect(copy).toHaveCSS('text-align', 'center');
    const panel = await copy.evaluate(el => {
      const box = el.getBoundingClientRect();
      const top = el.firstElementChild!.getBoundingClientRect().top - box.top;
      const bottom = box.bottom - el.lastElementChild!.getBoundingClientRect().bottom;
      return { height: el.clientHeight, top, bottom };
    });
    heights.add(panel.height);
    expect(panel.top).toBeGreaterThan(0);
    expect(Math.abs(panel.top - panel.bottom)).toBeLessThan(1);
    await expect.poll(async () => {
      const arcs = await lengths();
      return arcs[i] > 0 && arcs[i] < full &&
        arcs.slice(0, i).every(n => Math.round(n) === full) && arcs.slice(i + 1).every(n => n === 0);
    }, { intervals: [80] }).toBe(true);
  }
  expect(heights.size).toBe(1);
  expect(colors.size).toBe(3);
  await expect.poll(async () => (await lengths()).map(Math.round)).toEqual([full, full, full]);
  await expect(selected).toHaveAccessibleName(/Define/);
  await expect(copy).toContainText(descriptions[0][1]);
  expect(await cycle.evaluate(root => [root, ...root.querySelectorAll('.work-ring, svg, ol, li, span')]
    .every(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'))).toBe(true);
});

test('the work ring lets the reader take over until the next camera entry', async ({ page, isMobile }) => {
  await open(page, '/#how-we-work');
  const cycle = page.locator('.work-cycle');
  const ring = cycle.locator('.work-ring');
  const copy = cycle.locator('.work-copy:visible');
  const steps = cycle.getByRole('radio');
  const links = page.locator('[data-block="cycle"] + [data-block="link-cards"] .link-cards');
  await expect(links.locator('.link-card')).toHaveCount(2);
  await expect(links.getByRole('link', { name: 'Let’s Talk' })).toHaveAttribute('href', '/contact');
  const substack = links.getByRole('link', { name: 'Follow us on Substack' });
  if (isMobile) {
    await expect(substack).toHaveCount(0);
    await links.locator('.card-peek').tap();
    await expect(substack).toBeInViewport({ ratio: 0.99 });
    expect(page.context().pages()).toHaveLength(1);
    const color = await substack.locator('.card-icon svg').evaluate(el => getComputedStyle(el).color);
    await expect(links.locator('.card-dot[aria-current]')).toHaveCSS('color', color);
  }
  await expect(substack).toHaveAttribute('href', 'https://jonofyi.substack.com/');
  await expect(substack).toHaveAttribute('target', '_blank');
  await expect(substack).toHaveAttribute('rel', /noopener/);
  await expect(substack).not.toHaveAttribute('data-page');
  await expect(ring.locator('svg')).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  const y = await links.evaluate(el => el.getBoundingClientRect().top);
  if (isMobile) await steps.nth(1).tap();
  else await steps.nth(1).click();
  await expect(copy.locator('p')).toHaveCount(2);
  await expect(copy).toContainText('videos, and 3D models.');
  const words = await copy.locator('span').evaluateAll(spans => spans.map(span => {
    const { animationName, animationDelay, animationDuration } = getComputedStyle(span);
    return { animationName, delay: parseFloat(animationDelay), duration: parseFloat(animationDuration) };
  }));
  expect(words.length).toBeGreaterThan(20);
  expect(words[0].delay).toBe(0);
  expect(words.every((word, i) => word.animationName === 'work-word-in' &&
    (i === 0 || word.delay > words[i - 1].delay))).toBe(true);
  expect(words.at(-1)!.delay + words.at(-1)!.duration).toBeLessThanOrEqual(0.85);
  await steps.nth(1).press('ArrowRight');
  await expect(steps.last()).toBeChecked();
  await expect(copy).toHaveText('You might leave with a set of concepts to choose from, a prototype to test, or a working experience ready for your audience.');
  await expect(page).toHaveURL('/#how-we-work');
  expect(await links.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(y, 1);
  const layout = isMobile ? layouts.phone : layouts.desktop;
  expect(await cycle.evaluate(el => el.closest('article')!.offsetHeight)).toBe(layout.pages.home.contentHeight - 120);

  // Pan the actual canvas, first partway and then completely out and back.
  const { height } = page.viewportSize()!;
  await page.mouse.move(12, 24);
  await page.mouse.down();
  await page.mouse.move(12, height / 2, { steps: 5 });
  await expect(ring).toBeInViewport();
  await expect(steps.last()).toBeChecked();
  await page.mouse.move(12, height - 24, { steps: 5 });
  await expect(ring).not.toBeInViewport();
  await page.mouse.move(12, 24, { steps: 5 });
  await expect(ring).toBeInViewport();
  await expect(steps.first()).toBeChecked();
  await expect(copy).toContainText('Get specific about the problem');
  await expect(steps.nth(1)).toBeChecked();
  await page.mouse.up();
});

test('the process ring adapts to a narrower measure and reduced motion', async ({ page }) => {
  await open(page, '/#how-we-work');
  await expect(page.locator('.work-ring svg')).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(page.locator('.work-ring svg')).toHaveAttribute('width', '440');
  await expect.poll(() => page.locator('.work-ring #Ring path[stroke]').evaluateAll(elements =>
    elements.map(el => Math.round((el as SVGPathElement).getTotalLength())).filter(length => length > 36)
  )).toEqual([159, 159, 159]);
  await expect(page.locator('.work-cycle')).toBeInViewport();
  await page.getByRole('radio', { name: /Deliver/ }).click();
  await expect(page.locator('.work-copy:visible')).toHaveText('You might leave with a set of concepts to choose from, a prototype to test, or a working experience ready for your audience.');
  await expect(page.locator('.work-copy:visible span').first()).toHaveCSS('animation-name', 'none');
});

test('Projects shows the published studies and keeps its closing links', async ({ page }) => {
  await open(page, '/projects');
  const body = page.locator('.is-focused .prose');
  await expect(body.locator('.entry-project')).toHaveCount(3);
  await expect(body).not.toContainText('Future projects to showcase');
  await expect(body.locator('.cta a')).toHaveCount(2);
  await expect(body.locator('.interactive-hover-button')).toHaveCount(0);
});

for (const [name, path] of [['Home', '/#tools-worth-building-on'], ['About', '/about#making-tools-for-everyone']]) {
  test(`${name} centers the Two.js button above its source link`, async ({ page }) => {
    await open(page, path);
    const group = page.locator('.is-focused [data-block="project-cta"] .cta');
    await expect(group).toBeInViewport();
    await expect(group.getByRole('link')).toHaveCount(2);
    await expect(group).not.toContainText(/[·•]/);
    const button = group.locator('.interactive-hover-button');
    const source = group.locator('.link-external');
    await expect(button).toHaveAccessibleName('Explore Two.js');
    await expect(button).toHaveAttribute('href', 'https://two.js.org/');
    await expect(source).toHaveAccessibleName('View the source code');
    await expect(source).toHaveAttribute('href', 'https://github.com/jonobr1/two.js');
    await expect(group.locator('a[target="_blank"][rel~="noopener"]')).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready);
    const [column, primary, secondary] = await group.evaluate(el =>
      [el.closest('article')!, ...el.querySelectorAll('a')].map(link => {
        const box = link.getBoundingClientRect();
        return { center: box.left + box.width / 2, top: box.top, bottom: box.bottom };
      }));
    expect(primary.center).toBeCloseTo(column.center, 0);
    expect(secondary.center).toBeCloseTo(column.center, 0);
    expect(secondary.top).toBeGreaterThan(primary.bottom);
    expect(await group.evaluate(el => el.clientHeight)).toBe(4 * units.baseline);
  });
}

test('only main links get interactive buttons within case studies', async ({ page, isMobile }) => {
  for (const [id, count] of [['dataland', 3], ['miami-city-ballet', 2], ['write-with-open-access', 2]] as const) {
    await open(page, '/' + id + (id === 'dataland' ? '#build-the-proof' : '#credits'));
    const body = page.locator('.is-focused .prose');
    const buttons = body.locator('.interactive-hover-button');
    await expect(buttons).toHaveCount(count);
    await expect(body.locator('.cta a.interactive-hover-button[href^="https://"][target="_blank"]')).toHaveCount(count);
    await expect(body.locator('.cta a.link-internal[href="/contact"]')).toHaveCount(1);
    await page.evaluate(() => document.fonts.ready);
    expect(await buttons.evaluateAll(links => links.every(el => {
      const { backgroundColor, color, fontFamily, fontWeight, fontSize } = getComputedStyle(el);
      const paper = getComputedStyle(el.closest('.viewport')!).backgroundColor;
      const body = getComputedStyle(el.closest('.page-node')!);
      const fill = getComputedStyle(el, '::before');
      const label = el.querySelector('.button-label')!;
      const text = document.createRange();
      text.selectNodeContents(label);
      const icon = el.querySelector('.external-icon')!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const column = el.closest('article')!.getBoundingClientRect();
      return backgroundColor === 'rgb(0, 0, 0)' && color === paper &&
        fill.backgroundColor === paper && new DOMMatrix(fill.transform).a === 0 &&
        Math.abs((text.getBoundingClientRect().left - box.left) - (box.right - icon.right)) < 1 &&
        fontFamily === body.fontFamily && fontWeight === body.fontWeight && fontSize === body.fontSize &&
        box.left >= column.left && box.right <= column.right && el.clientHeight >= 58 &&
        label.clientHeight === 24 && label.clientWidth >= label.scrollWidth;
    }))).toBe(true);
    if (id === 'dataland') {
      const first = buttons.first();
      await expect(first).toHaveAccessibleName('View the delivered ticketing recommendation');
      if (!isMobile) {
        await first.hover();
        await expect(first.locator('.button-hover')).toHaveCSS('opacity', '1');
        await expect(first.locator('.button-label')).toHaveCSS('opacity', '0');
        await page.mouse.move(0, 0);
        await expect(first.locator('.button-label')).toHaveCSS('opacity', '1');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.keyboard.press('Tab');
        await first.focus();
        await expect(first.locator('.button-hover')).toHaveCSS('opacity', '1');
        expect(await first.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
      }
    }
  }
});

test('project credits follow the canvas baseline grid on both measures', async ({ page, isMobile }) => {
  const layout = isMobile ? layouts.phone : layouts.desktop;
  for (const [id, count] of [['dataland', 7], ['miami-city-ballet', 3], ['write-with-open-access', 4]] as const) {
    await open(page, '/' + id + '#credits');
    await expect(page.locator('#credits')).toBeInViewport();
    const body = page.locator('.is-focused .prose');
    const list = body.locator('.sources');
    await expect(list).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const rows = list.locator('li');
    await expect(rows).toHaveCount(count);
    await expect(rows.locator('a[href^="https://"] cite')).toHaveCount(count);
    await expect(rows.locator('p')).toHaveCount(count);
    await page.evaluate(() => document.fonts.ready);
    expect(await rows.evaluateAll((nodes, line) => nodes.every(el =>
      el.clientWidth >= el.scrollWidth && (el as HTMLElement).offsetHeight % line === 0), units.baseline)).toBe(true);
    // Probe the actual text baselines in world units. Whole-line row heights
    // alone don't catch text sitting several pixels below the grid.
    const maxError = await list.evaluate((el, line) => {
      const origin = el.closest('.surface')!.getBoundingClientRect().top;
      const scale = el.getBoundingClientRect().width / (el as HTMLElement).offsetWidth;
      const marker = document.createElement('span');
      marker.style.cssText = 'display:inline-block; width:0; height:0; vertical-align:baseline';
      const errors = [...el.querySelectorAll('li > span, a > *, p')].map(run => {
        run.append(marker);
        const y = (marker.getBoundingClientRect().top - origin) / scale;
        marker.remove();
        return Math.abs(y - Math.round(y / line) * line);
      });
      return Math.max(...errors);
    }, units.baseline);
    expect(maxError).toBeLessThan(0.5);
    expect(await body.evaluate(el => el.clientHeight + el.clientTop)).toBe(layout.pages[id].contentHeight - 120);
  }
});

test('reduced motion skips the intro and opens Home immediately', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/');
  await focused(page, 'home');
  await expect(page.locator('#closing-the-gap')).toBeInViewport();
  await expect(page.locator('.wordmark .o2')).toHaveCSS('font-style', 'italic');
  const group = page.locator('.is-focused .card-carousel').first();
  await expect(group.locator('.card-dot')).toHaveCount(3);
  await group.getByRole('button', { name: /Show Our Offerings/ }).click();
  expect(await group.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await group.getByRole('link', { name: 'Our Offerings' }).click();
  await expect(page).toHaveURL('/offerings');
  await focused(page, 'offerings');
});

test('skipping and returning to Home never replay the opening', async ({ page, isMobile }) => {
  await open(page, '/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#closing-the-gap')).toBeInViewport();
  const group = page.locator('.is-focused .card-carousel').first();
  await group.getByRole('button', { name: /Show Our Offerings/ }).click();
  const link = group.getByRole('link', { name: 'Our Offerings' });
  if (isMobile) await link.tap();
  else await link.click();
  await focused(page, 'offerings');
  await expect(page.locator('#what-does-your-idea-need-next')).toBeInViewport();
  await page.goBack();
  await expect(page.locator('#closing-the-gap')).toBeInViewport({ timeout: 2000 });
  await expect(page.locator('.surface')).not.toHaveClass(/is-moving/);
  if (!isMobile) {
    await page.mouse.move(120, 400);
    await page.mouse.wheel(0, 4500);
    await expect(page.locator('.surface')).toHaveClass(/is-distant/);
    await expect(page.locator('.surface')).not.toHaveClass(/is-moving/);
  }
  await expect(page).toHaveURL('/');
});

test('the pan keeps pace with the display, the reveal eases out and Home has one zoom origin', async ({ page }) => {
  await open(page, '/');
  const frames = await page.locator('.wordmark-frame').evaluate(async el => {
    const samples = [];
    const surface = el.closest('.surface')!;
    const home = surface.querySelector('[data-page-node="home"]')!;
    const track = home.querySelector('.client-track')!;
    const start = performance.now();
    do {
      const rect = el.getBoundingClientRect();
      const page = home.getBoundingClientRect();
      samples.push({
        time: Number(document.timeline.currentTime), left: rect.left, right: rect.right, height: rect.height,
        homeLeft: page.left, homeTop: page.top,
        clientAnimations: track.getAnimations().length,
        letters: [...el.querySelectorAll('.wordmark span')].map(o => getComputedStyle(o).fontStyle).join(' '),
      });
      if (Math.abs(page.top) < 0.05 && !surface.classList.contains('is-moving')) break;
      await new Promise(requestAnimationFrame);
    } while (performance.now() - start < 7000);
    return samples;
  });
  const { height, width } = page.viewportSize()!;
  const pan = frames.slice(0, frames.findIndex(f => f.height < height - 1));
  expect(pan[0].height).toBeCloseTo(height, 0);
  expect([...new Set(pan.map(f => f.letters))]).toEqual(['normal normal', 'italic normal', 'italic italic']);
  expect(pan.at(-1)!.left).toBeLessThan(-width);
  expect(pan.every(f => !f.clientAnimations)).toBe(true);
  expect(frames.at(-1)!.clientAnimations).toBe(1);

  // Score position against the display timestamp, independent of how many
  // frames this machine actually delivers. Exclude the two resting edges.
  const moving = pan.filter(f => f.left < -1 && f.right > width + 1);
  expect(moving.length).toBeGreaterThan(4);
  const speed = (pan[0].right - pan[0].left - width) / 2200;
  const first = moving[0];
  const drift = moving.map(f => Math.abs(f.left - first.left + speed * (f.time - first.time)));
  expect(Math.max(...drift)).toBeLessThan(0.1);

  // The right edge used to stick to the viewport until the last few frames.
  const min = Math.min(...frames.map(f => f.height));
  const fit = frames.findIndex(f => f.height <= min + 0.01);
  expect(frames[fit].left).toBeCloseTo(width * 0.06, 0);
  expect(frames[fit].right).toBeCloseTo(width * 0.94, 0);
  // Allow for the frames on either side of each 350 ms move.
  const at = (a: number, b: number, t: number) => {
    const time = frames[a].time + (frames[b].time - frames[a].time) * t;
    return frames.slice(a, b + 1).reduce((nearest, f) =>
      Math.abs(f.time - time) < Math.abs(nearest.time - time) ? f : nearest);
  };
  expect(Math.abs(frames[fit].time - pan.at(-1)!.time - 350)).toBeLessThan(65);
  const middle = at(pan.length - 1, fit, 0.5);
  expect(Math.abs((height - middle.height) / (height - min) - Math.SQRT1_2)).toBeLessThan(0.09);
  // The turn can fall between frames. The pan ends with the wordmark's
  // right edge flush with the viewport, a little past the last pan sample.
  let previousLeft = width - (pan[0].right - pan[0].left);
  for (let i = pan.length; i <= fit; i++) {
    const f = frames[i];
    const progress = (height - f.height) / (height - min);
    expect(f.left).toBeGreaterThanOrEqual(previousLeft - 0.1);
    previousLeft = f.left;
    expect(f.right).toBeCloseTo(width * (1 - 0.06 * progress), 0);
  }

  // A fixed zoom origin requires identical progress on both axes and scale.
  const start = frames.findLastIndex(f => f.height <= min + 0.01);
  const end = frames.findIndex((f, i) => i > start && Math.abs(f.height - frames.at(-1)!.height) < 0.05);
  const from = frames[start], to = frames[end];
  const landing = frames.slice(start, end + 1);
  expect(landing.length).toBeGreaterThan(4);
  for (const f of landing) {
    const zoom = (f.height - min) / (to.height - min);
    expect(f.homeLeft).toBeCloseTo(from.homeLeft + (to.homeLeft - from.homeLeft) * zoom, 1);
    expect(f.homeTop).toBeCloseTo(from.homeTop + (to.homeTop - from.homeTop) * zoom, 1);
  }
  expect(Math.abs(to.time - from.time - 350)).toBeLessThan(65);
  for (const t of [0.25, 0.75]) {
    const remaining = (1 + Math.cos(Math.PI * t)) / 2;
    expect(Math.abs(at(start, end, t).homeTop / from.homeTop - remaining)).toBeLessThan(0.09);
  }
  await expect(page.locator('#closing-the-gap')).toBeInViewport();
  await expect(page).toHaveURL('/');
});

test('the visible wordmark alternates one o per second outside the intro', async ({ page }) => {
  await open(page, '/?c=1200,-1190,0.06');
  const word = page.locator('.wordmark');
  const running = () => word.evaluate(el => el.getAnimations({ subtree: true }).length);
  await expect.poll(running).toBe(2);
  const phases = await word.evaluate(el => {
    const animations = el.getAnimations({ subtree: true });
    for (const a of animations) a.pause();
    return [500, 1500, 2500, 3500, 4500].map(time => {
      for (const a of animations) a.currentTime = time;
      return [...el.children].map(o => getComputedStyle(o).fontStyle).join(' ');
    });
  });
  expect(phases).toEqual(['normal normal', 'italic normal', 'italic italic', 'normal italic', 'normal normal']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(running).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(running).toBe(2);
  await page.locator('.page-label[data-page=home]').click();
  await focused(page, 'home');
  await expect.poll(running).toBe(0);
});

test.describe('without scripting', () => {
  test.use({ javaScriptEnabled: false });

  test('the narrow document keeps the whole process diagram and all three labels', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto('/#how-we-work');
    const cycle = page.locator('.work-cycle');
    await expect(cycle.getByRole('listitem')).toHaveCount(3);
    await expect(cycle.locator('.work-ring')).toHaveCSS('background-image', /how-we-work-phone\.svg/);
    expect(await cycle.evaluate(root => [...root.querySelectorAll('label')].every(label => {
      const r = label.getBoundingClientRect();
      return r.left >= 0 && r.right <= window.innerWidth;
    }))).toBe(true);
    await cycle.getByRole('radio', { name: /Iterate/ }).click();
    await expect(cycle.locator('.work-copy:visible')).toContainText('Keep what holds up.');
  });

  test('the full page and section links remain readable', async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 760 });
    await page.goto('/offerings');
    await expect(page.locator('.offering-detail:visible')).toHaveCount(5);
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('.is-focused .card-description:visible')).toHaveCount(isMobile ? 0 : 3);
    const title = page.locator('.offering-case [data-page="miami-city-ballet"] .card-title');
    await expect(title).toHaveCSS('height', isMobile ? '42px' : '21px');
    expect(await title.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const links = page.locator('.labels');
    expect(await links.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThan(1000);
    await links.locator('a[href="/about"]').click();
    await focused(page, 'about');
    await expect(page.locator('#our-founder')).toBeVisible();
    await expect(page.locator('.trusted-by img:visible')).toHaveCount(11);
    await expect(page.locator('.trusted-by button')).toBeHidden();
  });
});
