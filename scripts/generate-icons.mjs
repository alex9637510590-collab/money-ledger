// Генерация иконок PWA из одного SVG. Запуск: npm run icons
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const iconsDir = path.join(publicDir, 'icons');

const background = `
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#191d22"/>
      <stop offset="0.55" stop-color="#0c0e11"/>
      <stop offset="1" stop-color="#070809"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="46%" r="52%">
      <stop offset="0" stop-color="#c9f45b" stop-opacity="0.20"/>
      <stop offset="0.55" stop-color="#c9f45b" stop-opacity="0.05"/>
      <stop offset="1" stop-color="#c9f45b" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="lime" gradientUnits="userSpaceOnUse" x1="0" y1="100" x2="0" y2="410">
      <stop offset="0" stop-color="#d8ff74"/>
      <stop offset="1" stop-color="#b5e443"/>
    </linearGradient>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#000000" flood-opacity="0.45"/>
    </filter>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#glow)"/>
`;

// Знак рубля: вертикальная штанга, верхняя чаша и перекладина.
const ruble = `
  <g filter="url(#shadow)" fill="none" stroke="url(#lime)" stroke-width="46" stroke-linecap="round" stroke-linejoin="round">
    <path d="M198 388 V124 H272 C328 124 362 156 362 202 C362 250 328 280 272 280 H198"/>
    <path d="M148 338 H330"/>
  </g>
`;

const fullIcon = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  ${background}
  ${ruble}
</svg>`;

// Отдельная favicon-версия со скруглённым квадратом (для вкладки браузера).
const favicon = `
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#191d22"/>
      <stop offset="1" stop-color="#08090b"/>
    </linearGradient>
    <linearGradient id="lime" gradientUnits="userSpaceOnUse" x1="0" y1="100" x2="0" y2="410">
      <stop offset="0" stop-color="#d8ff74"/>
      <stop offset="1" stop-color="#b5e443"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="120" fill="url(#bg)"/>
  <g fill="none" stroke="url(#lime)" stroke-width="56" stroke-linecap="round" stroke-linejoin="round">
    <path d="M198 388 V124 H272 C328 124 362 156 362 202 C362 250 328 280 272 280 H198"/>
    <path d="M144 338 H334"/>
  </g>
</svg>`;

await mkdir(iconsDir, { recursive: true });
const { writeFile } = await import('node:fs/promises');
await writeFile(path.join(publicDir, 'favicon.svg'), favicon.trim() + '\n', 'utf8');

const outputs = [
  ['icons/icon-192.png', 192],
  ['icons/icon-512.png', 512],
  ['icons/icon-maskable-512.png', 512],
  ['apple-touch-icon.png', 180],
];

for (const [relativePath, size] of outputs) {
  await sharp(Buffer.from(fullIcon))
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, relativePath));
  console.log(`✓ public/${relativePath} (${size}×${size})`);
}

console.log('Иконки готовы.');
