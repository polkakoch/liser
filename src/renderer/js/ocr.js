// Текст с картинки: офлайн-распознавание (движок Tesseract внутри приложения, одинаково на Windows и Linux),
// своя подготовка изображения, поиск таблиц по расположению слов и боковая панель с результатом.
import { h, uid, escapeHtml } from './util.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { toast } from './ui.js';
import { normRows } from './table.js';
import * as store from './store.js';

const BASE = new URL('../vendor/ocr/', import.meta.url).href;
// Пока русский и английский (латиница); иврит у быстрой модели распознаётся ненадёжно — добавим позже
const LANGS = [['rus', 'Русский'], ['eng', 'English']];
const IDLE_MS = 90000; // движок занимает память — отпускаем его, если давно не нужен

/* ───────────── Движок ───────────── */

let engine = null;        // Promise<worker>
let engineLangs = '';
let idleTimer = 0;
let progressFn = null;

async function getEngine(langs) {
  const key = langs.join('+');
  clearTimeout(idleTimer);
  if (engine && engineLangs === key) return engine;
  if (engine) { const old = engine; engine = null; old.then((w) => w.terminate()).catch(() => {}); }
  engineLangs = key;
  engine = (async () => {
    const mod = await import('../vendor/ocr/tesseract.esm.min.js');
    const { createWorker } = mod.default || mod;
    return createWorker(langs, 1, {
      workerPath: BASE + 'worker.min.js',
      corePath: BASE + 'tesseract-core-simd-lstm.wasm.js', // один вариант ядра: SIMD есть у всех современных процессоров
      langPath: BASE + 'lang',
      gzip: false,
      cacheMethod: 'none',
      workerBlobURL: false,
      logger: (m) => progressFn?.(m),
    });
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

function releaseLater() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!engine) return;
    const old = engine;
    engine = null;
    old.then((w) => w.terminate()).catch(() => {});
  }, IDLE_MS);
}

/* ───────────── Подготовка картинки ───────────── */

// Мелкий текст скриншотов увеличиваем, цвет убираем, тёмную тему переворачиваем в «чёрное на белом» —
// так движок ошибается заметно реже
async function prepare(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous'; // картинки заметок отдаются с liser://asset — иначе холст нельзя прочитать
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  const w0 = img.naturalWidth, h0 = img.naturalHeight;
  const scale = Math.max(w0, h0) < 1400 ? Math.min(2.5, 2600 / Math.max(w0, h0)) : 1;
  const w = Math.round(w0 * scale), hh = Math.round(h0 * scale);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hh;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, hh);
  g.drawImage(img, 0, 0, w, hh);
  const data = g.getImageData(0, 0, w, hh);
  const px = data.data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) {
    const y = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
    px[i] = px[i + 1] = px[i + 2] = y;
    sum += y;
  }
  const invert = sum / (px.length / 4) < 115;
  if (invert) for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = 255 - px[i];
  g.putImageData(data, 0, 0);
  return { canvas: c, scale };
}

/* ───────────── Слова → текст и таблица ───────────── */

const BIDI = /[‎‏‪-‮⁦-⁩]/g;

function collect(page) {
  const words = [], paras = [];
  for (const block of page.blocks || []) {
    for (const p of block.paragraphs || []) {
      const lines = [];
      for (const line of p.lines || []) {
        const ws = (line.words || []).filter((w) => w.text.trim() && w.confidence > 15);
        if (!ws.length) continue;
        // Движок вставляет невидимые метки направления текста — в заметке они только мешают
        lines.push(line.text.replace(BIDI, '').replace(/\s+$/, ''));
        for (const w of ws) words.push({ t: w.text.replace(BIDI, ''), x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 });
      }
      if (lines.length) paras.push(lines.join('\n'));
    }
  }
  return { words, text: paras.join('\n\n') };
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

// Таблица ищется по геометрии: строки — слова на одной высоте, ячейки — разрывы шире обычного пробела,
// столбцы — полосы по горизонтали, в которые попадают ячейки разных строк
export function findTable(words, rtl) {
  if (words.length < 4) return null;
  const H = median(words.map((w) => w.h)) || 10;
  const sorted = [...words].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
  const rows = [];
  for (const w of sorted) {
    const cy = w.y + w.h / 2;
    const row = rows.find((r) => Math.abs(r.cy - cy) < H * 0.6);
    if (row) { row.words.push(w); row.cy = (row.cy * (row.words.length - 1) + cy) / row.words.length; } else rows.push({ cy, words: [w] });
  }
  rows.sort((a, b) => a.cy - b.cy);
  for (const r of rows) {
    r.words.sort((a, b) => a.x - b.x);
    r.cells = [];
    for (const w of r.words) {
      const last = r.cells[r.cells.length - 1];
      if (last && w.x - (last.x + last.w) < H * 1.1) { last.t += ' ' + w.t; last.w = w.x + w.w - last.x; }
      else r.cells.push({ t: w.t, x: w.x, w: w.w });
    }
  }
  const multi = rows.filter((r) => r.cells.length >= 2);
  if (multi.length < 2 || multi.length < rows.length * 0.5) return null;
  // Полосы столбцов: объединяем перекрывающиеся по горизонтали ячейки
  const spans = multi.flatMap((r) => r.cells.map((c) => [c.x - H * 0.3, c.x + c.w + H * 0.3])).sort((a, b) => a[0] - b[0]);
  const cols = [];
  for (const s of spans) {
    const last = cols[cols.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else cols.push([...s]);
  }
  if (cols.length < 2 || cols.length > 12) return null;
  const first = rows.indexOf(multi[0]), lastRow = rows.indexOf(multi[multi.length - 1]);
  const out = [];
  for (const r of rows.slice(first, lastRow + 1)) {
    const cells = cols.map(() => []);
    for (const c of r.cells) {
      let best = 0, bestOv = -Infinity;
      cols.forEach(([a, b], i) => { const ov = Math.min(b, c.x + c.w) - Math.max(a, c.x); if (ov > bestOv) { bestOv = ov; best = i; } });
      cells[best].push(c.t);
    }
    const row = cells.map((x) => x.join(' '));
    out.push(rtl ? row.reverse() : row);
  }
  const filled = out.flat().filter(Boolean).length;
  if (filled < out.length * cols.length * 0.5) return null;
  return normRows(out);
}

const RTL_RE = /[֐-׿؀-ۿ]/;

/* ── Латиница вместо кириллицы: «OKHO» вместо «окно» — частая ошибка на смешанных текстах ── */

const LOOK = { A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х', Y: 'У', a: 'а', c: 'с', e: 'е', o: 'о', p: 'р', x: 'х', y: 'у' };
const CYR = /[Ѐ-ӿ]/;
const LAT = /[A-Za-z]/;
const ONLY_LOOK = /^[ABCEHKMOPTXYacepoxy]+$/;
const isCyrWord = (w) => CYR.test(w) && !LAT.test(w);
const toCyr = (w) => w.replace(/[A-Za-z]/g, (ch) => LOOK[ch] || ch);

// context — соседние слова (строка текста или столбец таблицы)
function fixWord(w, context) {
  const letters = w.replace(/[^\p{L}]/gu, '');
  if (!letters) return w;
  // Слово из смеси алфавитов: латинские двойники внутри русского слова
  if (CYR.test(letters) && LAT.test(letters)) {
    const cyr = (letters.match(/[Ѐ-ӿ]/g) || []).length;
    return cyr * 2 >= letters.length && [...letters].every((ch) => CYR.test(ch) || LOOK[ch]) ? toCyr(w) : w;
  }
  // Целиком из двойников, а вокруг — русские слова
  if (letters.length >= 2 && ONLY_LOOK.test(letters)) {
    const others = context.filter((x) => x !== w && /\p{L}/u.test(x));
    const cyr = others.filter(isCyrWord).length;
    if (!others.length || cyr * 2 < others.length) return w;
    let out = toCyr(w);
    // Строчные «о к н» распознаются как заглавные — если соседи строчные, возвращаем строчные
    const lowerNear = others.filter((x) => isCyrWord(x) && x === x.toLowerCase()).length;
    if (w === w.toUpperCase() && lowerNear * 2 >= others.length) out = out.toLowerCase();
    return out;
  }
  return w;
}

function fixText(text) {
  return text.split('\n').map((line) => {
    const words = line.split(/\s+/).filter(Boolean);
    return line.replace(/\S+/g, (w) => fixWord(w, words));
  }).join('\n');
}

function fixTable(rows) {
  const cols = rows[0].map((_, j) => rows.map((r) => r[j]).flatMap((c) => c.split(/\s+/)).filter(Boolean));
  return rows.map((r) => r.map((c, j) => c.replace(/\S+/g, (w) => fixWord(w, cols[j]))));
}

/* ───────────── Боковая панель ───────────── */

let panel = null;

export function closeOcr() {
  if (!panel) return;
  const el = panel.el;
  panel.off();
  panel = null;
  el.classList.add('leaving');
  setTimeout(() => el.remove(), 180);
}

// info: { url — картинка, insert(blocks) — вставить блоки под картинкой }
export function openOcr(info) {
  closeOcr();
  // Русский и английский нужны почти всегда (смешанные тексты); выбор запоминается
  const saved = (store.settings.ocrLangs || []).filter((x) => LANGS.some(([c]) => c === x));
  const langsDefault = saved.length ? saved : ['rus', 'eng'];
  const state = { langs: langsDefault, text: '', table: null, tab: 'text', token: 0 };

  const status = h('div', { class: 'ocr-status' }, h('div', { class: 'ocr-bar' }, h('span')), h('span', { class: 'ocr-status-text' }));
  const area = h('textarea', { class: 'ocr-text', spellcheck: 'false', dir: 'auto' });
  const tableBox = h('div', { class: 'ocr-table', hidden: true });
  const tabs = h('div', { class: 'seg ocr-tabs', hidden: true });
  const langRow = h('div', { class: 'ocr-langs' });
  const actions = h('div', { class: 'ocr-actions' });
  const el = h('aside', { class: 'ocr-panel', role: 'complementary' },
    h('div', { class: 'ocr-head' },
      h('span', { class: 'ocr-head-ico', html: icon('text', 16) }),
      h('span', { class: 'ocr-title' }, t('ocr.title')),
      h('button', { class: 'icon-btn', title: t('ocr.close'), html: icon('x', 16), onclick: closeOcr })),
    h('img', { class: 'ocr-thumb', src: info.url, alt: '' }),
    langRow, status, tabs, area, tableBox, actions);
  document.body.append(el);

  const setProgress = (p, text) => {
    status.hidden = false;
    status.querySelector('.ocr-bar span').style.width = Math.round(p * 100) + '%';
    status.querySelector('.ocr-status-text').textContent = text;
  };

  function drawLangs() {
    langRow.replaceChildren(...LANGS.map(([code, name]) => h('button', {
      class: 'chip-btn' + (state.langs.includes(code) ? ' on' : ''),
      onclick: () => {
        const next = state.langs.includes(code) ? state.langs.filter((x) => x !== code) : [...state.langs, code];
        if (!next.length) return;
        state.langs = next;
        store.setSettings({ ocrLangs: next });
        drawLangs();
        run();
      },
    }, name)));
  }

  function drawTabs() {
    tabs.hidden = !state.table;
    if (!state.table) { state.tab = 'text'; }
    const n = state.table ? `${state.table.length} × ${state.table[0].length}` : '';
    tabs.replaceChildren(...[
      h('button', { class: 'seg-btn' + (state.tab === 'text' ? ' on' : ''), onclick: () => { state.tab = 'text'; drawTabs(); } }, t('ocr.text')),
      state.table && h('button', { class: 'seg-btn' + (state.tab === 'table' ? ' on' : ''), onclick: () => { state.tab = 'table'; drawTabs(); } }, `${t('ocr.table')} · ${n}`),
    ].filter(Boolean));
    area.hidden = state.tab !== 'text';
    tableBox.hidden = state.tab !== 'table';
    drawActions();
  }

  function drawTable() {
    if (!state.table) { tableBox.replaceChildren(); return; }
    tableBox.replaceChildren(h('table', null, ...state.table.map((r, i) => h('tr', null, ...r.map((c) => h(i ? 'td' : 'th', { dir: 'auto' }, c))))));
  }

  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); toast(t('ocr.copied'), { icon: 'check' }); } catch { toast(t('ocr.copyFailed')); }
  };

  function drawActions() {
    const busy = !state.text && !state.table;
    if (state.tab === 'table' && state.table) {
      actions.replaceChildren(
        h('button', { class: 'btn', html: icon('copy', 15) + `<span>${escapeHtml(t('ocr.copyTable'))}</span>`, onclick: () => copy(state.table.map((r) => r.join('\t')).join('\n')) }),
        h('button', { class: 'btn btn-primary', html: icon('table', 15) + `<span>${escapeHtml(t('ocr.insertTable'))}</span>`, onclick: () => {
          info.insert([{ id: uid(), type: 'table', rows: state.table.map((r) => [...r]) }]);
          toast(t('ocr.inserted'), { icon: 'check' });
        } }));
    } else {
      actions.replaceChildren(
        h('button', { class: 'btn', disabled: busy, html: icon('copy', 15) + `<span>${escapeHtml(t('ocr.copy'))}</span>`, onclick: () => copy(area.value) }),
        h('button', { class: 'btn btn-primary', disabled: busy, html: icon('plus', 15) + `<span>${escapeHtml(t('ocr.insert'))}</span>`, onclick: () => {
          // Абзацы — отдельными блоками, строки внутри абзаца — переносами
          const list = area.value.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
            .map((p) => ({ id: uid(), type: 'p', html: p.split('\n').map(escapeHtml).join('<br>') }));
          if (!list.length) return;
          info.insert(list);
          toast(t('ocr.inserted'), { icon: 'check' });
        } }));
    }
  }

  async function run() {
    const my = ++state.token;
    state.text = '';
    state.table = null;
    area.value = '';
    area.placeholder = '';
    el.classList.add('busy');
    drawTabs();
    drawTable();
    setProgress(0.03, t('ocr.loading'));
    progressFn = (m) => {
      if (my !== state.token) return;
      if (m.status === 'recognizing text') setProgress(0.25 + m.progress * 0.75, t('ocr.reading', { p: Math.round(m.progress * 100) }));
      else setProgress(0.05 + (m.progress || 0) * 0.2, t('ocr.loading'));
    };
    try {
      const [{ canvas }, worker] = await Promise.all([prepare(info.url), getEngine(state.langs)]);
      if (my !== state.token) return;
      const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
      if (my !== state.token) return;
      const { words, text } = collect(data);
      const table = findTable(words, RTL_RE.test(text));
      state.table = table && fixTable(table);
      // Слова из таблицы, исправленные по столбцу, подсказывают исправления и в тексте
      const fixedCells = new Map();
      if (table) table.forEach((r, i) => r.forEach((c, j) => { if (c !== state.table[i][j]) fixedCells.set(c, state.table[i][j]); }));
      state.text = fixText(text.trim()).replace(/\S+/g, (w) => fixedCells.get(w) || w);
      area.value = state.text;
      area.placeholder = t('ocr.nothing');
      if (state.table) state.tab = 'table';
      status.hidden = true;
    } catch (err) {
      console.error(err);
      if (my === state.token) { status.hidden = true; area.placeholder = t('ocr.failed'); }
    } finally {
      if (my === state.token) { el.classList.remove('busy'); drawTabs(); drawTable(); releaseLater(); }
    }
  }

  const onKey = (e) => { if (e.key === 'Escape' && el.contains(document.activeElement)) { e.preventDefault(); closeOcr(); } };
  document.addEventListener('keydown', onKey);
  panel = { el, off: () => { document.removeEventListener('keydown', onKey); state.token++; progressFn = null; } };
  drawLangs();
  run();
}
