import { uid, debounce, plainText, escapeHtml } from './util.js';
import { t, getLang } from './i18n.js';
import { webApi } from './webapi.js';
import { seedPage } from './seed.js';
import { tableText } from './table.js';

export const api = window.api || webApi;

export let index = null;
export const settings = {
  theme: 'system', accent: 'blue', zoom: 1, lang: 'system', weekStart: 'auto',
  sidebarWidth: 260, sidebarCollapsed: false, closeToTray: true, autostart: false, sound: true, autoBackup: true,
  defaultFont: 'sans', defaultFullWidth: false, hideDone: true, lastRoute: null, checkUpdates: true, wordHints: true,
};
export let info = {};

const pages = new Map();   // id -> { blocks, cover, fullWidth, small, font } — кэш страниц
const dirty = new Set();
let indexDirty = false;   // дерево, названия, напоминания — сохраняем сразу
let metaDirty = false;    // только время правки страниц — дописываем не чаще раза в 5 секунд
let lastIndexSave = 0;
const META_EVERY = 5000;
let light = null;          // id -> [{ id, type, text, checked, remind }] для поиска и задач
let currentId = null;
let saving = 0;
let frozen = false;

/* ───────────── События ───────────── */

const listeners = {};
export function on(ev, fn) {
  (listeners[ev] ||= []).push(fn);
  return () => { listeners[ev] = listeners[ev].filter((f) => f !== fn); };
}
function emit(ev, ...args) { (listeners[ev] || []).forEach((fn) => fn(...args)); }

/* ───────────── Загрузка и сохранение ───────────── */

let preloaded = null; // последняя открытая страница, пришедшая вместе с данными запуска

export function init(data) {
  preloaded = data.lastPage || null;
  delete data.lastPage;
  info = data;
  Object.assign(settings, data.settings || {});
  index = data.index;
  if (!index || !index.pages || !Array.isArray(index.root)) {
    index = { version: 1, pages: {}, root: [], trash: [], reminders: [] };
    const seed = seedPage(getLang());
    createPage(null, seed.meta, seed.page);
    info.fresh = true; // самый первый запуск — покажем приветствие
  }
  index.trash ||= [];
  index.reminders ||= [];
  // Чиним возможные «висячие» ссылки в дереве
  index.root = index.root.filter((id) => index.pages[id]);
  for (const m of Object.values(index.pages)) m.children = (m.children || []).filter((id) => index.pages[id]);
}

const saveSoon = debounce(() => flush(), 450);
const saveMetaLater = debounce(() => flush(), META_EVERY);

// force: дописать и время правки сразу (окно прячется или теряет фокус)
export async function flush(force) {
  saveSoon.cancel();
  if (frozen) return;
  const jobs = [];
  for (const id of dirty) {
    const page = pages.get(id);
    if (!page) continue;
    syncDerived(id, page);
    jobs.push(api.savePage(id, page));
  }
  dirty.clear();
  // Индекс (дерево всех страниц) переписываем, только если изменилась структура — или раз в 5 секунд ради времени правки
  if (indexDirty || (metaDirty && (force || Date.now() - lastIndexSave >= META_EVERY))) {
    indexDirty = metaDirty = false;
    lastIndexSave = Date.now();
    saveMetaLater.cancel();
    jobs.push(api.saveIndex(index));
  } else if (metaDirty) saveMetaLater();
  if (!jobs.length) return;
  saving++;
  emit('status', 'saving');
  try { await Promise.all(jobs); } catch (err) { console.error(err); saving--; emit('status', 'error'); return; }
  saving--;
  if (!saving && !dirty.size && !indexDirty) emit('status', 'saved');
}

// Синхронный сброс перед закрытием окна
export function flushSync() {
  saveSoon.cancel();
  if (frozen || (!dirty.size && !indexDirty && !metaDirty)) return;
  const list = [];
  for (const id of dirty) {
    const page = pages.get(id);
    if (page) { syncDerived(id, page); list.push({ id, data: page }); }
  }
  dirty.clear();
  indexDirty = metaDirty = false;
  saveMetaLater.cancel();
  api.saveSync({ index, pages: list });
}

// Перед восстановлением из копии: больше ничего не записываем
export function freeze() { saveSoon.cancel(); saveMetaLater.cancel(); frozen = true; }
export function unfreeze() { frozen = false; if (dirty.size || indexDirty || metaDirty) saveSoon(); }

export function touch(id, page) {
  if (page) pages.set(id, page);
  dirty.add(id);
  const m = index.pages[id];
  if (m) m.updated = Date.now();
  metaDirty = true;
  emit('status', 'dirty');
  saveSoon();
}

export function touchIndex() {
  indexDirty = true;
  saveSoon();
}

export function setSettings(patch) {
  Object.assign(settings, patch);
  api.setSettings(patch);
  emit('settings', patch);
}

export function weekStart() {
  if (settings.weekStart === 1 || settings.weekStart === 0) return settings.weekStart;
  return getLang() === 'ru' ? 1 : 0;
}

export async function loadPage(id) {
  if (pages.has(id)) return pages.get(id);
  let raw;
  if (preloaded?.id === id) { raw = preloaded.text; preloaded = null; } else raw = await api.loadPage(id);
  let data = {};
  try { data = (typeof raw === 'string' ? JSON.parse(raw) : raw) || {}; } catch { data = {}; }
  if (!Array.isArray(data.blocks)) data.blocks = [];
  if (pages.has(id)) return pages.get(id); // могла загрузиться параллельно
  pages.set(id, data);
  if (pages.size > 40) {
    for (const key of pages.keys()) {
      if (pages.size <= 30) break;
      if (key !== id && key !== currentId && !dirty.has(key)) pages.delete(key);
    }
  }
  return data;
}

export function setCurrent(id) { currentId = id; }

/* ───────────── Производные данные: напоминания и поисковый кэш ───────────── */

const LINK_RE = /data-page="([^"]+)"/g;
export function linksIn(b) {
  const out = [];
  if (b.type === 'page' && b.page) out.push(b.page);
  if (b.html && b.html.includes('data-page')) for (const mm of b.html.matchAll(LINK_RE)) out.push(mm[1]);
  return out;
}

/* Кэш по блокам: при наборе меняется один блок из тысяч — пересчитываем только его.
   Ключ — страница и блок; блок считается тем же, пока не поменялись его поля (таблицы и напоминания при правке
   заменяются новым объектом, поэтому достаточно сравнить ссылки). */
const blockMemo = new Map();      // «страница:блок» → { поля…, lt — лёгкая запись, words — слова блока }
const pageMemo = new Map();       // id страницы → Map(id блока → запись из blockMemo)

function memoBlock(pageId, b) {
  const key = pageId + ':' + b.id;
  const m = blockMemo.get(key);
  if (m && m.html === b.html && m.type === b.type && m.checked === !!b.checked && m.remind === b.remind
    && m.rows === b.rows && m.caption === b.caption && m.page === b.page) return m;
  const links = linksIn(b);
  const next = {
    html: b.html, type: b.type, checked: !!b.checked, remind: b.remind, rows: b.rows, caption: b.caption, page: b.page,
    lt: {
      id: b.id, type: b.type, checked: !!b.checked, remind: b.remind,
      text: b.type === 'table' ? tableText(b) : plainText(b.html) || b.caption || '',
      ...(links.length && { links }),
    },
    words: null,
  };
  blockMemo.set(key, next);
  return next;
}

// Пересчёт страницы: лёгкий индекс целиком из кэша, словарь — только разницей по изменившимся блокам
function derivePage(id, blocks) {
  const prev = pageMemo.get(id) || new Map();
  const now = new Map();
  const lts = new Array(blocks.length);
  for (let i = 0; i < blocks.length; i++) {
    const m = memoBlock(id, blocks[i]);
    lts[i] = m.lt;
    now.set(blocks[i].id, m);
  }
  if (vocab && vocabCounted(id)) {
    for (const [bid, m] of prev) if (now.get(bid) !== m) applyWords(wordsOf(m), -1);
    for (const [bid, m] of now) if (prev.get(bid) !== m) applyWords(wordsOf(m), 1);
  }
  for (const bid of prev.keys()) if (!now.has(bid)) blockMemo.delete(id + ':' + bid);
  if (blocks.length) pageMemo.set(id, now); else pageMemo.delete(id);
  return lts;
}

// Поисковый индекс и словарь подсказок обновляются не в момент сохранения (оно идёт каждые полсекунды набора),
// а когда браузер свободен; кто читает их раньше — сначала досчитывает накопившееся (settleDerived)
// Очередь хранит сам объект страницы: к моменту пересчёта её уже могли вытеснить из кэша страниц
const derivedQueue = new Map();
let derivedIdle = 0;
function settleDerived() {
  if (derivedIdle) { (window.cancelIdleCallback || clearTimeout)(derivedIdle); derivedIdle = 0; }
  for (const [id, page] of derivedQueue) {
    if (!index.pages[id]) { derivePage(id, []); light?.delete(id); continue; }
    const lt = derivePage(id, page.blocks);
    if (light) light.set(id, lt);
  }
  derivedQueue.clear();
}
function queueDerived(id, page) {
  if (!light && !vocab) return;
  derivedQueue.set(id, page);
  if (!derivedIdle) {
    derivedIdle = window.requestIdleCallback
      ? requestIdleCallback(() => { derivedIdle = 0; settleDerived(); }, { timeout: 3000 })
      : setTimeout(() => { derivedIdle = 0; settleDerived(); }, 800);
  }
}

function syncDerived(id, page) {
  queueDerived(id, page);
  const old = new Map();
  const rest = [];
  for (const r of index.reminders) (r.pageId === id ? old.set(r.id, r) : rest.push(r));
  const mine = [];
  for (const b of page.blocks) {
    if (!b.remind?.at) continue;
    const prev = old.get(b.id);
    mine.push({
      id: b.id, pageId: id, at: b.remind.at,
      ...(b.remind.repeat && { repeat: b.remind.repeat }),
      text: (plainText(b.html) || '').slice(0, 140),
      fired: !!(prev && prev.at === b.remind.at && prev.fired),
      done: b.type === 'todo' && !!b.checked && !b.remind.repeat,
    });
  }
  if (JSON.stringify(mine) !== JSON.stringify([...old.values()])) {
    index.reminders = rest.concat(mine);
    indexDirty = true;
    emit('reminders');
  }
}

let lightLoading = null;
async function ensureLight() {
  if (!light) {
    // Один общий запрос, даже если поиск, задачи и словарь попросили индекс одновременно
    lightLoading ||= api.allPages().then((all) => {
      if (!light) {
        light = new Map();
        for (const p of all) light.set(p.id, derivePage(p.id, (pages.get(p.id) || p).blocks || []));
        for (const [id, page] of pages) if (!light.has(id)) light.set(id, derivePage(id, page.blocks));
      }
    }).finally(() => { lightLoading = null; });
    await lightLoading;
  }
  settleDerived();
}

export function markFired(ids) {
  const set = new Set(ids);
  const hit = index.reminders.filter((r) => set.has(r.id) && !r.fired);
  hit.forEach((r) => { r.fired = true; });
  if (hit.length) { touchIndex(); emit('reminders'); }
  return hit;
}

export const activeReminders = () => index.reminders.filter((r) => index.pages[r.pageId] && !isTrashed(r.pageId));

/* ───────────── Дерево страниц ───────────── */

export const meta = (id) => index.pages[id];
export const childrenOf = (id) => (id ? index.pages[id]?.children || [] : index.root);
export const titleOf = (id) => index.pages[id]?.title || t('untitled');

export function isTrashed(id) {
  for (let m = index.pages[id], guard = 0; m && guard < 100; m = index.pages[m.parent], guard++) {
    if (m.trashed) return true;
  }
  return !index.pages[id];
}

export function pathOf(id) {
  const out = [];
  for (let m = index.pages[id], guard = 0; m && guard < 100; m = index.pages[m.parent], guard++) out.unshift(m);
  return out;
}

export function walk(fn, ids = index.root, depth = 0) {
  for (const id of ids) {
    const m = index.pages[id];
    if (!m) continue;
    fn(m, depth);
    if (m.children?.length) walk(fn, m.children, depth + 1);
  }
}

export function firstPageId() {
  return index.root.find((id) => index.pages[id]) || null;
}

function detach(id) {
  const m = index.pages[id];
  const list = childrenOf(m.parent && index.pages[m.parent] ? m.parent : null);
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1);
}

export function createPage(parentId = null, props = {}, data = null) {
  const id = uid();
  const now = Date.now();
  const m = { id, title: '', icon: '', parent: parentId, children: [], created: now, updated: now, ...props };
  index.pages[id] = m;
  if (parentId && index.pages[parentId]) {
    index.pages[parentId].children.push(id);
    index.pages[parentId].open = true;
  } else {
    m.parent = null;
    index.root.push(id);
  }
  const page = data || { blocks: [{ id: uid(), type: 'p', html: '' }] };
  if (!data) {
    if (settings.defaultFont && settings.defaultFont !== 'sans') page.font = settings.defaultFont;
    if (settings.defaultFullWidth) page.fullWidth = true;
  }
  pages.set(id, page);
  dirty.add(id);
  touchIndex();
  emit('tree');
  return id;
}

export function setTitle(id, title) {
  const m = index.pages[id];
  if (!m || m.title === title) return;
  m.title = title;
  m.updated = Date.now();
  touchIndex();
  emit('title', id);
}

export function setMeta(id, patch) {
  const m = index.pages[id];
  if (!m) return;
  Object.assign(m, patch);
  touchIndex();
  emit('tree');
}

export function trashPage(id) {
  const m = index.pages[id];
  if (!m || m.trashed) return;
  vocabSubtree(id, -1);
  detach(id);
  m.trashed = Date.now();
  index.trash.unshift(id);
  touchIndex();
  emit('tree');
  emit('reminders');
}

export function restorePage(id) {
  const m = index.pages[id];
  if (!m || !m.trashed) return;
  delete m.trashed;
  index.trash = index.trash.filter((x) => x !== id);
  if (m.parent && index.pages[m.parent] && !isTrashed(m.parent)) index.pages[m.parent].children.push(id);
  else { m.parent = null; index.root.push(id); }
  vocabSubtree(id, 1);
  touchIndex();
  emit('tree');
  emit('reminders');
}

export function purgePage(id) {
  const m = index.pages[id];
  if (!m) return;
  const drop = [];
  const collect = (pid) => { drop.push(pid); (index.pages[pid]?.children || []).forEach(collect); };
  collect(id);
  if (!isTrashed(id)) vocabSubtree(id, -1);
  if (!m.trashed) detach(id);
  const gone = new Set(drop);
  for (const pid of drop) {
    delete index.pages[pid];
    pages.delete(pid);
    dirty.delete(pid);
    light?.delete(pid);
    derivedQueue.delete(pid);
    derivePage(pid, []); // кэш блоков и словарь: страницы больше нет (isTrashed → словарь не трогается повторно)
    api.deletePage(pid);
  }
  index.trash = index.trash.filter((x) => !gone.has(x));
  index.reminders = index.reminders.filter((r) => !gone.has(r.pageId));
  touchIndex();
  emit('tree');
  emit('reminders');
}

export function emptyTrash() {
  for (const id of [...index.trash]) purgePage(id);
}

export function movePage(id, targetId, pos) {
  const m = index.pages[id];
  const target = index.pages[targetId];
  if (!m || !target || id === targetId) return false;
  if (pathOf(targetId).some((p) => p.id === id)) return false; // нельзя вложить страницу в саму себя
  detach(id);
  if (pos === 'in') {
    m.parent = targetId;
    target.children.push(id);
    target.open = true;
  } else {
    m.parent = target.parent || null;
    const list = childrenOf(m.parent);
    const i = list.indexOf(targetId);
    list.splice(pos === 'before' ? i : i + 1, 0, id);
  }
  touchIndex();
  emit('tree');
  return true;
}

export async function duplicatePage(id) {
  const m = index.pages[id];
  if (!m) return null;
  const src = await loadPage(id);
  const copy = JSON.parse(JSON.stringify(src));
  copy.blocks.forEach((b) => { b.id = uid(); delete b.remind; });
  const newId = createPage(m.parent, { title: (m.title || t('untitled')) + t('pm.copySuffix'), icon: m.icon }, copy);
  movePage(newId, id, 'after');
  return newId;
}

/* ───────────── Точечные правки блоков (из списков задач и напоминаний) ───────────── */

// Невыполненные задачи для виджета: из лёгкого индекса, без чтения страниц с диска при каждом изменении
export async function widgetTodos(pageId, limit = 120) {
  await ensureLight();
  const out = [];
  const take = (m) => {
    for (const b of light.get(m.id) || []) {
      if (b.type !== 'todo' || b.checked || !b.text.trim()) continue;
      out.push({ p: m.id, b: b.id, t: b.text.trim().slice(0, 240), pt: m.title || t('untitled'), r: b.remind?.at || 0 });
      if (out.length >= limit) return;
    }
  };
  if (pageId && index.pages[pageId] && !isTrashed(pageId)) take(index.pages[pageId]);
  else walk((m) => { if (out.length < limit) take(m); });
  return out;
}

// Новая задача в конец страницы (перед пустыми строками внизу)
export async function addTodo(pageId, text) {
  const page = await loadPage(pageId);
  if (!page) return null;
  const b = { id: uid(), type: 'todo', html: escapeHtml(text) };
  let i = page.blocks.length;
  while (i > 0 && page.blocks[i - 1].type === 'p' && !plainText(page.blocks[i - 1].html).trim()) i--;
  page.blocks.splice(i, 0, b);
  touch(pageId, page);
  return b.id;
}

/* ───────────── Словарь для подсказок при наборе ───────────── */

// Слова из всех заметок: сколько раз встречается каждое и на каких страницах.
// Обновляется по одной странице при сохранении, поэтому подсказка не пересчитывает все заметки.
let vocab = null;                 // слово в нижнем регистре → { w: как писать, n: всего }
const buckets = new Map();        // первые две буквы → Set слов: подсказка смотрит только свою корзину, а не весь словарь
const WORD_RE = /\p{L}[\p{L}\p{M}'’-]*\p{L}/gu;
const MIN_WORD = 4;

// Слова одного блока (считаются один раз и хранятся в кэше блока): слово в нижнем регистре → [сколько, как писать]
const NO_WORDS = new Map();
function wordsOf(m) {
  if (m.words) return m.words;
  const lt = m.lt;
  if (lt.type === 'code' || lt.type === 'draw' || !lt.text) return (m.words = NO_WORDS);
  const out = new Map();
  for (const x of lt.text.matchAll(WORD_RE)) {
    const w = x[0];
    if (w.length < MIN_WORD || w.length > 40) continue;
    const k = w.toLowerCase();
    const e = out.get(k);
    if (e) { e[0]++; if (w === k) e[1] = w; } else out.set(k, [1, w]);
  }
  return (m.words = out.size ? out : NO_WORDS);
}

function applyWords(words, sign) {
  if (!words.size) return;
  for (const [k, [c, w]] of words) {
    let e = vocab.get(k);
    if (!e) {
      if (sign < 0) continue;
      vocab.set(k, (e = { w, n: 0 }));
      const key = k.slice(0, 2);
      let set = buckets.get(key);
      if (!set) buckets.set(key, (set = new Set()));
      set.add(k);
    } else if (sign > 0 && e.w !== w && w === k) e.w = w; // строчная форма важнее заглавной из начала предложения
    e.n += sign * c;
    if (e.n <= 0) { vocab.delete(k); buckets.get(k.slice(0, 2))?.delete(k); }
  }
}

// Словарь строится порциями по ~8 мс с паузами — без длинных задач, которые чувствовались бы при наборе.
// Пока он строится, подсказки уже работают по тому, что успело войти; правки ещё не учтённых страниц
// не применяются разницей — эти страницы просто будут посчитаны целиком в своё время.
let vocabBuild = null;
const vocabDone = new Set();      // страницы, уже вошедшие в словарь, пока он строится
const vocabCounted = (id) => (!vocabBuild || vocabDone.has(id)) && !isTrashed(id);

// Страница (с вложенными) уходит в корзину или возвращается: её слова убираются из словаря или возвращаются
function vocabSubtree(id, sign) {
  if (!vocab) return;
  const visit = (pid) => {
    const memo = pageMemo.get(pid);
    if (memo && (!vocabBuild || vocabDone.has(pid))) for (const m of memo.values()) applyWords(wordsOf(m), sign);
    for (const c of index.pages[pid]?.children || []) visit(c);
  };
  visit(id);
}

export function ensureVocab() {
  if (vocab && !vocabBuild) return Promise.resolve();
  vocabBuild ||= (async () => {
    await ensureLight();
    vocab = new Map();
    vocabDone.clear();
    const pause = () => new Promise((r) => setTimeout(r, 0));
    let todo;
    // Слова — из кэша блоков, который уже собран для поиска: заметки второй раз не читаются
    while ((todo = [...pageMemo.keys()].filter((id) => !vocabDone.has(id))).length) {
      let until = performance.now() + 8;
      for (const id of todo) {
        const snap = pageMemo.get(id);
        if (snap && !isTrashed(id)) {
          // Длинную страницу тоже делим на порции; если её успели поправить, досчитываем разницу
          for (const m of snap.values()) {
            applyWords(wordsOf(m), 1);
            if (performance.now() > until) { await pause(); until = performance.now() + 8; }
          }
          const cur = pageMemo.get(id);
          if (cur !== snap) {
            for (const [bid, m] of snap) if (cur?.get(bid) !== m) applyWords(wordsOf(m), -1);
            if (cur) for (const [bid, m] of cur) if (snap.get(bid) !== m) applyWords(wordsOf(m), 1);
          }
        }
        vocabDone.add(id);
        if (performance.now() > until) { await pause(); until = performance.now() + 8; }
      }
    }
    vocabDone.clear();
    vocabBuild = null;
  })();
  return vocabBuild;
}

// Слова самой открытой страницы — чтобы не подсказывать то, что встречается только на ней.
// Считаются по запросу и запоминаются, пока страница не изменилась.
let mineCache = { id: null, memo: null, map: null };
function pageWords(pageId) {
  const memo = pageMemo.get(pageId);
  if (!memo) return null;
  if (mineCache.id === pageId && mineCache.memo === memo) return mineCache.map;
  const map = new Map();
  for (const m of memo.values()) for (const [k, [c]] of wordsOf(m)) map.set(k, (map.get(k) || 0) + c);
  mineCache = { id: pageId, memo, map };
  return map;
}

// До limit слов, которые начинаются с prefix и встречаются в ДРУГИХ заметках (не только на этой странице)
export function suggestWords(prefix, pageId, limit = 5) {
  if (!vocab || prefix.length < 2) return [];
  settleDerived();
  const k = prefix.toLowerCase();
  const mine = pageId ? pageWords(pageId) : null;
  const hits = [];
  for (const key of buckets.get(k.slice(0, 2)) || []) {
    const e = vocab.get(key);
    if (!e || key.length <= k.length || !key.startsWith(k)) continue;
    const other = e.n - (mine?.get(key) || 0);
    if (other > 0) hits.push([e.w, other]);
  }
  hits.sort((a, b) => b[1] - a[1] || a[0].length - b[0].length);
  // Регистр как у набранного: «Прив» → «Привет», «прив» → «привет»
  const up = prefix[0] !== prefix[0].toLowerCase();
  return hits.slice(0, limit).map(([w]) => (up ? w[0].toUpperCase() + w.slice(1) : w));
}

export async function updateBlock(pageId, blockId, patch) {
  const page = await loadPage(pageId);
  const b = page.blocks.find((x) => x.id === blockId);
  if (!b) return false;
  for (const k in patch) (patch[k] === undefined ? delete b[k] : (b[k] = patch[k]));
  touch(pageId, page);
  emit('block', pageId, blockId);
  return true;
}

/* ───────────── Поиск и задачи ───────────── */

function snippet(text, i, len) {
  const from = Math.max(0, i - 30);
  return (from > 0 ? '…' : '') + text.slice(from, i + len + 60).replace(/\s+/g, ' ');
}

export async function search(query) {
  await flush();
  await ensureLight();
  const q = query.trim().toLowerCase();
  const out = [];
  walk((m) => {
    const title = (m.title || '').toLowerCase();
    const inTitle = title.includes(q);
    let blockId = null, snip = '';
    for (const b of light.get(m.id) || []) {
      const i = b.text.toLowerCase().indexOf(q);
      if (i >= 0) { blockId = b.id; snip = snippet(b.text, i, q.length); break; }
    }
    if (inTitle || blockId) {
      out.push({ id: m.id, blockId: inTitle ? null : blockId, snippet: snip, score: inTitle ? (title.startsWith(q) ? 3 : 2) : 1, updated: m.updated });
    }
  });
  return out.sort((a, b) => b.score - a.score || b.updated - a.updated).slice(0, 40);
}

export function recentPages(limit = 8) {
  const out = [];
  walk((m) => out.push(m));
  return out.sort((a, b) => b.updated - a.updated).slice(0, limit);
}

/* ───────────── Связи между страницами ───────────── */

const alive = (id) => !!index.pages[id] && !isTrashed(id);

// Страницы для выбора ссылки: сначала точное совпадение, потом начало названия, потом вхождение
export function findPages(query, limit = 8, exclude = null) {
  const q = query.trim().toLowerCase();
  const out = [];
  walk((m) => {
    if (m.id === exclude) return;
    const title = (m.title || '').toLowerCase();
    if (!q) out.push({ m, s: 0 });
    else if (title === q) out.push({ m, s: 3 });
    else if (title.startsWith(q)) out.push({ m, s: 2 });
    else if (title.includes(q)) out.push({ m, s: 1 });
  });
  return out.sort((a, b) => b.s - a.s || b.m.updated - a.m.updated).slice(0, limit).map((x) => x.m);
}

export function pageByTitle(title) {
  const q = title.trim().toLowerCase();
  let hit = null;
  if (q) walk((m) => { if (!hit && (m.title || '').trim().toLowerCase() === q) hit = m; });
  return hit;
}

// Все связи: ссылки из текста и блоки-страницы, плюс вложенность
export async function linkGraph() {
  await flush();
  await ensureLight();
  const nodes = [];
  const links = [];
  const seen = new Set();
  walk((m) => {
    nodes.push(m);
    if (m.parent && alive(m.parent)) links.push({ a: m.parent, b: m.id, tree: true });
    for (const b of light.get(m.id) || []) {
      for (const to of b.links || []) {
        if (to === m.id || !alive(to)) continue;
        const key = m.id < to ? m.id + '|' + to : to + '|' + m.id;
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ a: m.id, b: to });
      }
    }
  });
  return { nodes, links };
}

// Кто ссылается на страницу и где ещё встречается её название без ссылки
export async function backlinks(id) {
  await flush();
  await ensureLight();
  const title = (index.pages[id]?.title || '').trim().toLowerCase();
  const linked = [];
  const unlinked = [];
  walk((m) => {
    if (m.id === id) return;
    const hits = [];
    const mentions = [];
    for (const b of light.get(m.id) || []) {
      if (b.links?.includes(id)) hits.push({ blockId: b.id, text: b.text, type: b.type });
      // В коде и таблицах ссылку одним кликом не поставить — их не предлагаем
      else if (title.length >= 3 && b.type !== 'code' && b.type !== 'table') {
        const i = b.text.toLowerCase().indexOf(title);
        if (i >= 0) mentions.push({ blockId: b.id, text: snippet(b.text, i, title.length) });
      }
    }
    if (hits.length) linked.push({ page: m, hits });
    if (mentions.length) unlinked.push({ page: m, hits: mentions });
  });
  return { linked, unlinked };
}

// Превратить первое упоминание названия в блоке другой страницы в ссылку
export async function linkMention(pageId, blockId, targetId) {
  const page = await loadPage(pageId);
  const b = page.blocks.find((x) => x.id === blockId);
  const title = (index.pages[targetId]?.title || '').trim();
  if (!b || !b.html || !title) return false;
  const tpl = document.createElement('template');
  tpl.innerHTML = b.html;
  const w = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  const q = title.toLowerCase();
  let n;
  while ((n = w.nextNode())) {
    if (n.parentElement?.closest('a, code')) continue;
    const i = n.nodeValue.toLowerCase().indexOf(q);
    if (i < 0) continue;
    const mid = n.splitText(i);
    mid.splitText(title.length);
    const a = document.createElement('a');
    a.dataset.page = targetId;
    a.textContent = mid.nodeValue;
    mid.replaceWith(a);
    b.html = tpl.innerHTML;
    touch(pageId, page);
    emit('block', pageId, blockId);
    return true;
  }
  return false;
}

export async function allTodos() {
  await flush();
  await ensureLight();
  const out = [];
  walk((m) => {
    const items = (light.get(m.id) || []).filter((b) => b.type === 'todo' && b.text.trim());
    if (items.length) out.push({ page: m, items });
  });
  return out;
}
