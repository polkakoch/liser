// Распознавание текста на картинках: раскладывает движок Tesseract и языковые данные в src/renderer/vendor/ocr.
// Запускается сам после npm install; повторный запуск ничего не качает, если файлы уже на месте.
// Всё офлайн и одинаково на Windows, Linux и macOS — системные компоненты не нужны.
const fs = require('fs');
const path = require('path');
const https = require('https');

const root = path.join(__dirname, '..');
const out = path.join(root, 'src', 'renderer', 'vendor', 'ocr');
const nm = (...p) => path.join(root, 'node_modules', ...p);
const LANGS = ['eng', 'rus'];
const LANG_URL = (l) => `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/${l}.traineddata`;

const COPY = [
  [nm('tesseract.js', 'dist', 'tesseract.esm.min.js'), 'tesseract.esm.min.js'],
  [nm('tesseract.js', 'dist', 'worker.min.js'), 'worker.min.js'],
  [nm('tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'), 'tesseract-core-simd-lstm.wasm.js'],
  [nm('tesseract.js', 'LICENSE.md'), 'LICENSE-tesseract.js.md'],
];

function download(url, file, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': 'liser-build' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(download(res.headers.location, file, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`${url}: HTTP ${res.statusCode}`)); }
      const tmp = file + '.part';
      const ws = fs.createWriteStream(tmp);
      res.pipe(ws);
      ws.on('finish', () => ws.close(() => { fs.renameSync(tmp, file); resolve(); }));
      ws.on('error', reject);
    }).on('error', reject);
  });
}

(async () => {
  if (!fs.existsSync(nm('tesseract.js'))) { console.log('fetch-ocr: tesseract.js is not installed, skipping'); return; }
  fs.mkdirSync(path.join(out, 'lang'), { recursive: true });
  for (const [from, to] of COPY) if (fs.existsSync(from)) fs.copyFileSync(from, path.join(out, to));
  for (const l of LANGS) {
    const file = path.join(out, 'lang', `${l}.traineddata`);
    if (fs.existsSync(file) && fs.statSync(file).size > 100000) continue;
    process.stdout.write(`fetch-ocr: ${l}.traineddata… `);
    await download(LANG_URL(l), file);
    console.log(Math.round(fs.statSync(file).size / 1024) + ' KB');
  }
  console.log('fetch-ocr: ready in src/renderer/vendor/ocr');
})().catch((err) => { console.error('fetch-ocr failed:', err.message); process.exit(1); });
