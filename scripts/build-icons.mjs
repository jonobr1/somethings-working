/**
 * The raster icon sizes, generated from app/icon.svg.
 *
 * Browsers still want three different things for one mark. Modern ones take
 * the SVG and scale it themselves; Safari and the Windows taskbar want an
 * .ico holding several fixed sizes; iOS wants a single 180 px PNG for the
 * home screen. All three are the same artwork, so only one of them is
 * written by hand — this script derives the other two, the same way the
 * plane's geometry is derived rather than measured.
 *
 * Run it when the submark changes:  npm run icons
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');

/** The sizes Windows and Safari pick between inside one .ico. */
const ICO_SIZES = [16, 32, 48];
/** iOS home screen. Apple rounds the corners itself, so the square is full-bleed. */
const APPLE_SIZE = 180;
/**
 * The ground under the home-screen icon, and the one place a ground is used.
 *
 * The mark is transparent everywhere else, because a browser tab has its own
 * background and the SVG switches ink to paper on a dark scheme. iOS does
 * neither: it flattens a transparent apple-touch-icon onto black, which with
 * near-black ink leaves a black square. So this one is flattened onto paper
 * here rather than drawn differently in the source.
 */
const APPLE_GROUND = '#f3f3f5';

/**
 * Render the SVG at one size. `density` is high so the curves are resolved
 * before downsampling. With no colour scheme set the dark rule in the source
 * does not match, so every raster takes the ink branch.
 */
const render = (svg, size, ground) => {
  const img = sharp(svg, { density: 900 }).resize(size, size);
  return (ground ? img.flatten({ background: ground }) : img)
    .png({ compressionLevel: 9 })
    .toBuffer();
};

/**
 * Pack PNGs into an .ico.
 *
 * An .ico is a 6-byte header, then one 16-byte directory entry per image,
 * then the images themselves. Entries may be PNG rather than BMP, which
 * every browser still in use understands and which keeps the file small.
 * A side of 256 is written as 0, since the field is one byte — none of the
 * sizes here reach it, but the encoding is the format's, not ours to skip.
 */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(images.length, 4);

  let offset = 6 + images.length * 16;
  const entries = images.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); // width
    e.writeUInt8(size >= 256 ? 0 : size, 1); // height
    e.writeUInt8(0, 2); // palette size; 0 = not paletted
    e.writeUInt8(0, 3); // reserved
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });

  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

const svg = await readFile(join(APP, 'icon.svg'));

const sizes = await Promise.all(
  ICO_SIZES.map(async (size) => ({ size, data: await render(svg, size) })),
);
await writeFile(join(APP, 'favicon.ico'), ico(sizes));
await writeFile(join(APP, 'apple-icon.png'), await render(svg, APPLE_SIZE, APPLE_GROUND));

console.log(`favicon.ico   ${ICO_SIZES.join(', ')} px`);
console.log(`apple-icon.png ${APPLE_SIZE} px on ${APPLE_GROUND}`);
