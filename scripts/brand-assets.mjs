// Generate the shipped PNGs and multi-resolution favicon from the brand SVGs.
// Run `node scripts/brand-assets.mjs --check` to compare outputs without writing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--check')) throw new Error('Usage: node scripts/brand-assets.mjs [--check]');
const check = args.includes('--check');
const file = path => new URL('../' + path, import.meta.url);
const read = path => readFileSync(file(path), 'utf8');
const brand = 'public/brand/worship-together';
const tile = read(brand + '.svg');
const glyph = read(brand + '-glyph.svg');
const wordmark = read(brand + '-lockup.svg');
const ios = 'ios/App/App/Assets.xcassets/';
const png = { compressionLevel: 9, adaptiveFiltering: true };

// These sources are intentionally self-contained for React, offline HTML and print.
const paths = tile.match(/<path fill="[^"]+" d="[^"]+"/g);
if (paths?.length !== 3 || !tile.includes('rx="14.5"') || !glyph.includes('viewBox="0 0 64 64"')) {
    throw new Error('Check the 64px master geometry before generating icons.');
}
for (const path of [brand + '-glyph.svg', brand + '-lockup.svg', brand + '-lockup-dark.svg', 'components/brand/LogoMark.tsx', 'public/offline.html']) {
    const source = read(path);
    if (!paths.every(shape => source.includes(shape))) throw new Error('Inconsistent logo geometry in ' + path);
}

const outputs = new Map();
function emit(path, bytes) {
    outputs.set(path, Buffer.from(bytes));
}

function render(svg, height, opaque = false) {
    const image = sharp(Buffer.from(svg), { density: 72 * height / 64 });
    return (opaque ? image.removeAlpha() : image).png(png).toBuffer();
}

function transformGlyph(svg, transform) {
    return svg.replace('<path', '<g transform="' + transform + '"><path').replace('</svg>', '</g></svg>');
}

// ICO directory header (6 bytes), one 16-byte entry per size and the original PNG data.
async function favicon() {
    const compact = transformGlyph(tile, 'translate(-1 -1) scale(1.03125)');
    const tiny = compact.replace(/<path(?=[^>]+\/>\s*<\/g>)/, '<path transform="translate(32 14.86) scale(1.21) translate(-32 -14.86)"');
    const sizes = [16, 32, 48];
    const entries = await Promise.all([tiny, compact, tile].map((svg, i) => render(svg, sizes[i])));
    let offset = 6 + entries.length * 16;
    const header = Buffer.alloc(offset);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(entries.length, 4);
    entries.forEach((bytes, i) => {
        const start = 6 + i * 16;
        header[start] = header[start + 1] = sizes[i];
        header.writeUInt16LE(1, start + 4);
        header.writeUInt16LE(32, start + 6);
        header.writeUInt32LE(bytes.length, start + 8);
        header.writeUInt32LE(offset, start + 12);
        offset += bytes.length;
    });
    return Buffer.concat([header, ...entries]);
}

const fullBleed = tile.replace('rx="14.5"', 'rx="0"');
const maskable = transformGlyph(fullBleed, 'translate(4 4) scale(0.875)');
emit(brand + '.png', await render(tile, 1024));
emit(brand + '-glyph.png', await render(glyph, 1024));
emit(brand + '-lockup.png', await render(wordmark, 256));
emit('app/favicon.ico', await favicon());
for (const size of [192, 512]) emit(`public/icons/icon-${size}.png`, await render(tile, size));
emit('public/icons/icon-maskable-512.png', await render(maskable, 512, true));
emit('public/icons/apple-touch-icon.png', await render(fullBleed, 180, true));
emit(ios + 'AppIcon.appiconset/AppIcon-512@2x.png', await render(fullBleed, 1024, true));

const launch = await sharp({ create: { width: 2732, height: 2732, channels: 3, background: '#fff' } })
    .composite([{ input: await render(tile, 360), gravity: 'center' }]).png(png).toBuffer();
const splash = await sharp(launch).removeAlpha().png(png).toBuffer();
for (const { filename } of JSON.parse(read(ios + 'Splash.imageset/Contents.json')).images) {
    emit(ios + 'Splash.imageset/' + filename, splash);
}

emit('mobile-www/worship-together.svg', tile);
const round = tile.replace('rx="14.5"', 'rx="32"');
const adaptive = glyph.replace('viewBox="0 0 64 64"', 'viewBox="-11.2 -11.2 86.4 86.4"');
const launcher = (svg, size) => sharp(Buffer.from(svg), { density: 576 }).resize(size, size).png().toBuffer();
for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    const folder = `android/app/src/main/res/mipmap-${density}/`;
    emit(folder + 'ic_launcher.png', await launcher(tile, 48 * scale));
    emit(folder + 'ic_launcher_round.png', await launcher(round, 48 * scale));
    emit(folder + 'ic_launcher_foreground.png', await launcher(adaptive, 108 * scale));
}

// PNG compression, metadata and edge antialiasing vary with libvips and librsvg.
async function matchesPng(expected, actual) {
    const decode = bytes => sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    const { data, info } = await decode(expected);
    const other = await decode(actual);
    const { width, height, channels } = info;
    if (other.info.width !== width || other.info.height !== height || other.info.channels !== channels) return false;
    let error = 0;
    let outliers = 0;
    for (let i = 0; i < data.length; i += channels) {
        let diff = 0;
        for (let c = 0; c < channels; c++) {
            const premultiply = channels === 4 && c < 3;
            const a = premultiply ? data[i + c] * data[i + 3] / 255 : data[i + c];
            const b = premultiply ? other.data[i + c] * other.data[i + 3] / 255 : other.data[i + c];
            diff = Math.max(diff, Math.abs(a - b));
        }
        error += diff;
        if (diff > 32) outliers++;
    }
    return error <= width * height && outliers <= width * height * 0.01;
}

async function matches(path, expected, actual) {
    if (path.endsWith('.svg')) {
        return expected.toString().replaceAll('\r\n', '\n') === actual.toString().replaceAll('\r\n', '\n');
    }
    if (!path.endsWith('.ico')) return matchesPng(expected, actual);
    if (!expected.subarray(0, 6).equals(actual.subarray(0, 6))) return false;
    for (let i = 0; i < expected.readUInt16LE(4); i++) {
        const entry = 6 + 16 * i;
        if (!expected.subarray(entry, entry + 8).equals(actual.subarray(entry, entry + 8))) return false;
        const payload = bytes => {
            const offset = bytes.readUInt32LE(entry + 12);
            return bytes.subarray(offset, offset + bytes.readUInt32LE(entry + 8));
        };
        if (!await matchesPng(payload(expected), payload(actual))) return false;
    }
    return true;
}

for (const [path, expected] of outputs) {
    const target = file(path);
    const actual = existsSync(target) ? readFileSync(target) : null;
    if (actual?.equals(expected)) continue;
    if (!check) {
        mkdirSync(new URL('.', target), { recursive: true });
        writeFileSync(target, expected);
        continue;
    }
    if (actual && await matches(path, expected, actual).catch(() => false)) continue;
    console.error('Missing or out of date:', path);
    process.exitCode = 1;
}
if (!process.exitCode) console.log(check ? 'Verified' : 'Generated', outputs.size, 'brand assets.');
