// Виджет задач. Работает без модулей и без таймеров: перерисовывается только когда Liser прислал новый список,
// и то точечно — существующие строки переиспользуются, а не создаются заново.
(() => {
  'use strict';
  const api = window.widget;
  const $ = (id) => document.getElementById(id);
  const card = $('card'), list = $('list'), empty = $('empty'), count = $('count'), input = $('addInput');

  const TEXT = {
    ru: { fold: 'Свернуть', unfold: 'Развернуть', key: 'показать или спрятать', add: 'Новая задача', empty: 'Все задачи сделаны', pin: 'Поверх окон', close: 'Скрыть виджет', open: 'Открыть в Liser', today: 'Сегодня', tomorrow: 'Завтра' },
    en: { fold: 'Collapse', unfold: 'Expand', key: 'show or hide', add: 'New task', empty: 'All tasks are done', pin: 'Keep on top', close: 'Hide widget', open: 'Open in Liser', today: 'Today', tomorrow: 'Tomorrow' },
    he: { fold: 'כיווץ', unfold: 'הרחבה', key: 'הצגה או הסתרה', add: 'משימה חדשה', empty: 'כל המשימות בוצעו', pin: 'תמיד למעלה', close: 'הסתרת הווידג׳ט', open: 'פתיחה ב-Liser', today: 'היום', tomorrow: 'מחר' },
  };
  let tx = TEXT.ru;
  let locale = 'ru-RU';

  const CHECK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5.5 12.5 4 4 9-9"/></svg>';
  const rows = new Map();      // "страница:блок" → элемент строки
  const groups = new Map();    // id страницы → заголовок группы
  const leaving = new Set();   // отмеченные: строка доигрывает анимацию, прежде чем исчезнуть

  /* ── Внешний вид ── */
  api.on('look', (l) => {
    const root = document.documentElement;
    root.dataset.theme = l.dark ? 'dark' : 'light';
    root.dataset.accent = l.accent;
    root.dataset.style = l.style;
    tx = TEXT[l.lang] || TEXT.en;
    locale = { ru: 'ru-RU', en: 'en-US', he: 'he-IL' }[l.lang] || 'en-US';
    root.lang = l.lang;
    root.dir = l.lang === 'he' ? 'rtl' : 'ltr';
    $('title').textContent = l.title;
    $('emptyText').textContent = tx.empty;
    input.placeholder = tx.add;
    $('pin').title = tx.pin;
    $('pin').classList.toggle('on', !!l.onTop);
    $('close').title = tx.close;
    $('keyhint').textContent = l.hotkey ? `${l.hotkey} — ${tx.key}` : '';
    $('keyhint').hidden = !l.hotkey;
    setFolded(!!l.collapsed, false);
  });

  /* ── Свернуть до шапки со счётчиком ── */
  let folded = false;
  function setFolded(on, save) {
    folded = on;
    card.classList.toggle('collapsed', on);
    $('fold').title = on ? tx.unfold : tx.fold;
    if (save) api.collapse(on);
    fit();
  }
  $('fold').addEventListener('click', () => setFolded(!folded, true));

  // Вызов горячей клавишей: развернуть и сразу дать писать новую задачу
  api.on('focus', () => {
    if (folded) setFolded(false, true);
    input.focus();
  });

  /* ── Список ── */
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  function dueText(at) {
    const diff = Math.round((dayStart(at) - dayStart(Date.now())) / 864e5);
    const time = new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    const day = diff === 0 ? tx.today : diff === 1 ? tx.tomorrow : new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    return `${day}, ${time}`;
  }

  function makeRow(it, key) {
    const el = document.createElement('div');
    el.className = 'item enter';
    el.addEventListener('animationend', () => el.classList.remove('enter'), { once: true });
    const box = document.createElement('button');
    box.className = 'check';
    box.type = 'button';
    box.innerHTML = CHECK;
    const body = document.createElement('div');
    body.className = 'body';
    body.title = tx.open;
    const text = document.createElement('div');
    text.className = 'text';
    text.dir = 'auto';
    const due = document.createElement('span');
    due.className = 'due';
    body.append(text, due);
    el.append(box, body);
    box.addEventListener('click', () => {
      const done = !el.classList.contains('done');
      el.classList.toggle('done', done);
      api.check(el._p, el._b, done);
      // Отмеченная задача гаснет и уходит из списка; повторный щелчок в эти полсекунды её возвращает
      clearTimeout(el._t);
      if (done) {
        leaving.add(key);
        el._t = setTimeout(() => el.classList.add('leaving'), 650);
      } else {
        leaving.delete(key);
        el.classList.remove('leaving');
      }
    });
    body.addEventListener('click', () => api.open(el._p, el._b));
    el.addEventListener('transitionend', (e) => {
      if (e.propertyName === 'max-height' && el.classList.contains('leaving')) { el.remove(); rows.delete(key); leaving.delete(key); fit(); }
    });
    return el;
  }

  function fill(el, it) {
    el._p = it.p;
    el._b = it.b;
    const text = el.querySelector('.text'), due = el.querySelector('.due');
    if (text.textContent !== it.t) text.textContent = it.t;
    const d = it.r ? dueText(it.r) : '';
    if (due.textContent !== d) due.textContent = d;
    due.hidden = !d;
    due.classList.toggle('late', !!it.r && it.r < Date.now());
  }

  function render(data) {
    const items = data.items || [];
    const multi = new Set(items.map((it) => it.p)).size > 1;
    const seen = new Set(), seenGroups = new Set();
    let prev = null;           // последний вставленный узел — строим порядок без полной перестройки
    const place = (node) => {
      const next = prev ? prev.nextSibling : list.firstChild;
      if (next !== node) list.insertBefore(node, next);
      prev = node;
    };
    let lastPage = null;
    for (const it of items) {
      if (multi && it.p !== lastPage) {
        let g = groups.get(it.p);
        if (!g) { g = document.createElement('div'); g.className = 'group'; groups.set(it.p, g); }
        if (g.textContent !== it.pt) g.textContent = it.pt;
        seenGroups.add(it.p);
        place(g);
      }
      lastPage = it.p;
      const key = it.p + ':' + it.b;
      seen.add(key);
      let el = rows.get(key);
      if (!el) { el = makeRow(it, key); rows.set(key, el); }
      else if (!leaving.has(key)) el.classList.remove('done', 'leaving');
      fill(el, it);
      place(el);
    }
    // Исчезнувшие строки: отмеченные доигрывают анимацию сами, остальные убираем сразу
    for (const [key, el] of rows) if (!seen.has(key) && !leaving.has(key)) { el.remove(); rows.delete(key); }
    for (const [id, g] of groups) if (!seenGroups.has(id)) { g.remove(); groups.delete(id); }
    const n = items.length;
    count.textContent = n > 99 ? '99+' : String(n);
    count.hidden = !n;
    empty.hidden = n > 0 || leaving.size > 0;
    fit();
  }

  /* ── Высота окна по содержимому (окно прозрачное, тянуть его мышкой Windows не даёт) ── */
  let fitFrame = 0;
  function fit() {
    if (fitFrame) return;
    fitFrame = requestAnimationFrame(() => {
      fitFrame = 0;
      const head = card.querySelector('.head').offsetHeight;
      const kh = $('keyhint');
      const h = folded ? head : head + list.scrollHeight + (empty.hidden ? 0 : empty.offsetHeight) + $('add').offsetHeight + 12 + (kh.hidden ? 0 : kh.offsetHeight);
      api.height(Math.min(h, 624) + 16);
    });
  }

  api.on('items', render);

  $('add').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    api.add(v);
    input.value = '';
  });
  $('pin').addEventListener('click', () => api.pin());
  $('close').addEventListener('click', () => api.close());
  // Esc: сначала стирает начатую задачу, потом прячет виджет (вернуть — той же горячей клавишей)
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (input.value) { input.value = ''; return; }
    input.blur();
    api.hide();
  });

  api.ready();
})();
