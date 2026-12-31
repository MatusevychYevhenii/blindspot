// Малює assets/icon.png та assets/icon.ico з SVG. Запуск: npm run icons
// Chromium всередині Electron рендерить SVG, тож інших інструментів не треба.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ASSETS = path.join(__dirname, '..', 'assets');
const SMALL_MAX = 24; // до цього розміру беремо спрощений малюнок
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]; // трей Windows на 100-250%

/** Повертає { png, rgba } потрібного розміру. */
async function render(win, size) {
  const svg = fs.readFileSync(path.join(ASSETS, size <= SMALL_MAX ? 'icon-small.svg' : 'icon.svg'));
  const { png, rgba } = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,${svg.toString('base64')}';
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, ${size}, ${size});
    return {
      png: canvas.toDataURL('image/png').split(',')[1],
      rgba: Array.from(ctx.getImageData(0, 0, ${size}, ${size}).data),
    };
  })()`);
  return { size, png: Buffer.from(png, 'base64'), rgba };
}

// 32-бітний BMP без заголовка файлу: малі розміри у PNG розуміють не всі програми.
function toBmp({ size, rgba }) {
  const maskRow = Math.ceil(size / 32) * 4;
  const buf = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  buf.writeUInt32LE(40, 0);
  buf.writeInt32LE(size, 4);
  buf.writeInt32LE(size * 2, 8); // висота разом із маскою
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  buf.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = 40 + ((size - 1 - y) * size + x) * 4; // рядки знизу вгору, BGRA
      buf[to] = rgba[from + 2];
      buf[to + 1] = rgba[from + 1];
      buf[to + 2] = rgba[from];
      buf[to + 3] = rgba[from + 3];
      if (rgba[from + 3] === 0) buf[40 + size * size * 4 + (size - 1 - y) * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return buf;
}

function toIco(images) {
  const blobs = images.map((i) => (i.size === 256 ? i.png : toBmp(i)));
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size }, i) => {
    const at = 6 + 16 * i;
    head[at] = head[at + 1] = size % 256; // 0 означає 256
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(blobs[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += blobs[i].length;
  });
  return Buffer.concat([head, ...blobs]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const images = [];
  for (const size of ICO_SIZES) images.push(await render(win, size));
  fs.writeFileSync(path.join(ASSETS, 'icon.ico'), toIco(images));
  fs.writeFileSync(path.join(ASSETS, 'icon.png'), (await render(win, 512)).png);
  console.log('icons ok:', ICO_SIZES.join(', '));
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
