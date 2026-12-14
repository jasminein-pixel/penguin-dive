import sharp from "sharp";
import { mkdir } from "node:fs/promises";

const SRC = ".cloud-attachments/566b494b2c45534294ff379f301412dd71c1e41f1ae73d8d1ceb0343c23b4183.webp";

await mkdir("public", { recursive: true });

// Crop away the clipped "dle" letters on the left and the stray green stroke on the right.
const cropped = sharp(SRC).extract({ left: 68, top: 0, width: 414 - 68 - 44, height: 558 });
const { data, info } = await cropped.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { width, height, channels } = info;

const lumOf = (p) => {
  const i = p * channels;
  return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
};
const isGrey = (p) => {
  const i = p * channels;
  const r = data[i], g = data[i + 1], b = data[i + 2];
  return Math.max(r, g, b) - Math.min(r, g, b) < 26;
};

// Flood fill the near-black background from the border so interior darks stay intact.
const seen = new Uint8Array(width * height);
const queue = [];
const seed = (x, y) => {
  const p = y * width + x;
  if (seen[p] || lumOf(p) > 110) return;
  seen[p] = 1;
  queue.push(p);
};
for (let x = 0; x < width; x++) { seed(x, 0); seed(x, height - 1); }
for (let y = 0; y < height; y++) { seed(0, y); seed(width - 1, y); }

while (queue.length) {
  const p = queue.pop();
  const x = p % width;
  const y = (p / width) | 0;
  if (x > 0) seed(x - 1, y);
  if (x < width - 1) seed(x + 1, y);
  if (y > 0) seed(x, y - 1);
  if (y < height - 1) seed(x, y + 1);
}

for (let p = 0; p < width * height; p++) {
  if (!seen[p]) continue;
  const l = lumOf(p);
  // Feather the anti-aliased rim: dark rim pixels become a soft edge, pure black vanishes.
  data[p * channels + 3] = l < 34 ? 0 : Math.round(Math.min(255, ((l - 34) / 76) * 255));
}

// Drop the thin grey guide line that sits on the cut-out edge of the source art.
const alphaAt = (x, y) =>
  x < 0 || y < 0 || x >= width || y >= height ? 0 : data[(y * width + x) * channels + 3];
for (let y = 1; y < height - 1; y++) {
  for (let x = 1; x < width - 1; x++) {
    const p = y * width + x;
    const l = lumOf(p);
    if (l < 92 || l > 244 || !isGrey(p)) continue;
    let clear = 0;
    if (alphaAt(x - 1, y) < 24) clear++;
    if (alphaAt(x + 1, y) < 24) clear++;
    if (alphaAt(x, y - 1) < 24) clear++;
    if (alphaAt(x, y + 1) < 24) clear++;
    if (clear >= 2) data[p * channels + 3] = 0;
  }
}

// Keep only the mascot: drop tiny detached leftovers (stray letters from the source art).
const label = new Int32Array(width * height).fill(-1);
const sizes = [];
for (let start = 0; start < width * height; start++) {
  if (label[start] !== -1) continue;
  if (data[start * channels + 3] < 8) { label[start] = -2; continue; }
  const id = sizes.length;
  let size = 0;
  const stack = [start];
  label[start] = id;
  while (stack.length) {
    const p = stack.pop();
    size++;
    const x = p % width;
    const y = (p / width) | 0;
    const visit = (n) => {
      if (label[n] !== -1) return;
      if (data[n * channels + 3] < 8) { label[n] = -2; return; }
      label[n] = id;
      stack.push(n);
    };
    if (x > 0) visit(p - 1);
    if (x < width - 1) visit(p + 1);
    if (y > 0) visit(p - width);
    if (y < height - 1) visit(p + width);
  }
  sizes.push(size);
}
const biggest = Math.max(...sizes);
const minArea = Math.max(600, biggest * 0.004);
for (let p = 0; p < width * height; p++) {
  const id = label[p];
  if (id >= 0 && sizes[id] < minArea) data[p * channels + 3] = 0;
}

const trimmed = await sharp(data, { raw: { width, height, channels } })
  .trim({ threshold: 1 })
  .png()
  .toBuffer();

const { width: trimW } = await sharp(trimmed).metadata();
const base = sharp(trimmed).resize({ width: Math.round((trimW ?? 1) * 2.4), kernel: "lanczos3" });

const webp = await base.clone().webp({ quality: 90, alphaQuality: 100 }).toFile("public/penguin.webp");
await sharp(trimmed).resize({ width: 256, height: 256, fit: "contain" }).png().toFile("public/penguin.png");

console.log(
  "mascot", `${webp.width}x${webp.height}`, `${(webp.size / 1024).toFixed(1)} KB webp`,
);
