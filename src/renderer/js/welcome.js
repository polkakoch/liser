// Приветствие при первом запуске: знакомство, оформление с живым превью, короткое обучение и «с чего начать».
// Всё, что выбрано здесь, сразу применяется к приложению за полупрозрачной карточкой.
import { h } from './util.js';
import { icon } from './icons.js';
import { t, LANGS, getLang } from './i18n.js';
import * as store from './store.js';
import { seedPage } from './seed.js';
import { importItems } from './importer.js';

const STEPS = ['hello', 'look', 'learn', 'start'];
const ACCENTS = ['blue', 'purple', 'green', 'orange', 'pink', 'red'];
const STYLES = ['classic', 'soft', 'crisp', 'paper'];
const WALLS = [null, 'aurora', 'sunset', 'ocean', 'forest'];

export function openWelcome(app, { fresh = false } = {}) {
  if (document.querySelector('.welcome')) return;
  let step = 0, dir = 1;
  const s = store.settings;

  const card = h('div', { class: 'wl-card', role: 'dialog', 'aria-modal': 'true' });
  const root = h('div', { class: 'welcome' },
    h('div', { class: 'wl-blobs' }, h('i'), h('i'), h('i')),
    card);
  document.body.append(root);

  // Порядок появления элементов внутри шага: каждый следующий — чуть позже
  const st = (el, i) => { el.style.setProperty('--i', i); el.classList.add('wl-in'); return el; };

  function finish(then) {
    store.setSettings({ onboarded: true });
    root.classList.add('leaving');
    setTimeout(() => { root.remove(); then?.(); }, 420);
    removeEventListener('keydown', onKey, true);
  }

  /* ── Шаги ── */

  const views = {
    hello() {
      return [
        st(h('div', { class: 'wl-logo' }, h('span', null, 'L'), h('i', { class: 'wl-spark' })), 0),
        st(h('h1', { class: 'wl-h1' }, t('wl.hello')), 1),
        st(h('p', { class: 'wl-lead' }, t('wl.lead')), 2),
        st(h('div', { class: 'wl-points' },
          h('span', { html: icon('check', 14) + `<b>${t('wl.p1')}</b>` }),
          h('span', { html: icon('check', 14) + `<b>${t('wl.p2')}</b>` }),
          h('span', { html: icon('check', 14) + `<b>${t('wl.p3')}</b>` })), 3),
        st(h('div', { class: 'wl-langs' }, LANGS.map(([code, name]) => h('button', {
          class: 'wl-chip' + (getLang() === code ? ' on' : ''),
          onclick: async () => {
            if (getLang() === code) return;
            // На самом первом запуске и стартовая страница — на выбранном языке
            if (fresh) {
              const id = store.firstPageId();
              const seed = seedPage(code);
              if (id) { store.setMeta(id, { icon: seed.meta.icon }); store.setTitle(id, seed.meta.title); store.touch(id, seed.page); }
            }
            await app.setLang(code);
            draw(false);
          },
        }, name))), 4),
      ];
    },

    look() {
      const themes = [['light', 'theme.light'], ['dark', 'theme.dark'], ['system', 'theme.system']];
      return [
        st(h('h2', { class: 'wl-h2' }, t('wl.lookTitle')), 0),
        st(h('p', { class: 'wl-sub' }, t('wl.lookSub')), 1),
        st(h('div', { class: 'wl-themes' }, themes.map(([v, key]) => h('button', {
          class: 'wl-theme' + ((s.theme || 'system') === v ? ' on' : ''),
          onclick: () => { app.setTheme(v); draw(false); },
        }, h('span', { class: 'wl-mock', 'data-mode': v }, h('i'), h('b'), h('b'), h('b')), h('span', null, t(key))))), 2),
        st(h('div', { class: 'wl-row' },
          h('span', { class: 'wl-label' }, t('set.accent')),
          h('div', { class: 'wl-dots' }, ACCENTS.map((a) => h('button', {
            class: 'accent-dot' + ((s.accent || 'blue') === a ? ' on' : ''), 'data-accent': a, title: t('color.' + a),
            onclick: () => { app.setAccent(a); draw(false); },
          })))), 3),
        st(h('div', { class: 'wl-row' },
          h('span', { class: 'wl-label' }, t('look.style')),
          h('div', { class: 'wl-pills' }, STYLES.map((v) => h('button', {
            class: 'wl-chip' + ((s.style || 'classic') === v ? ' on' : ''),
            onclick: () => { app.setLook({ style: v }); draw(false); },
          }, t('look.' + v))))), 4),
        st(h('div', { class: 'wl-row' },
          h('span', { class: 'wl-label' }, t('wall.title')),
          h('div', { class: 'wl-walls' }, WALLS.map((w) => h('button', {
            class: 'wall-sw' + ((s.wallpaper?.value ?? null) === w && (w || !s.wallpaper) ? ' on' : ''),
            title: w ? t('wall.' + w) : t('wall.none'),
            onclick: () => { app.setLook({ wallpaper: w ? { kind: 'preset', value: w } : null, ...(w && !s.wallEffect && { wallEffect: 'glass' }) }); draw(false); },
          }, w ? h('div', { class: 'wall-img', 'data-wp': w }) : h('span', null, t('wall.none')))))), 5),
      ];
    },

    learn() {
      const tip = (i, demo, title, text) => st(h('div', { class: 'wl-tip' }, h('div', { class: 'wl-demo' }, demo), h('b', null, title), h('span', null, text)), i + 2);
      return [
        st(h('h2', { class: 'wl-h2' }, t('wl.learnTitle')), 0),
        st(h('p', { class: 'wl-sub' }, t('wl.learnSub')), 1),
        h('div', { class: 'wl-tips' },
          tip(0, h('div', { class: 'd-slash' }, h('span', { class: 'd-line' }, h('kbd', null, '/'), h('i', { class: 'd-caret' })), h('div', { class: 'd-menu' }, h('i'), h('i'), h('i'))), t('wl.t1'), t('wl.t1d')),
          tip(1, h('div', { class: 'd-link' }, h('span', { class: 'd-word' }, '[['), h('span', { class: 'd-chip' }, t('wl.t2page'))), t('wl.t2'), t('wl.t2d')),
          tip(2, h('div', { class: 'd-todo' }, h('i', { class: 'd-box' }), h('i', { class: 'd-bar' }), h('i', { class: 'd-box d-late' }), h('i', { class: 'd-bar d-short' })),
            store.api.isDesktop ? t('wl.t3') : t('wl.t3web'), store.api.isDesktop ? t('wl.t3d') : t('wl.t3webd')),
          tip(3, h('div', { class: 'd-ocr' }, h('i', { class: 'd-scan' }), h('b'), h('b'), h('b')), t('wl.t4'), t('wl.t4d'))),
      ];
    },

    start() {
      const opt = (i, ic, title, text, fn) => st(h('button', { class: 'wl-opt', onclick: fn },
        h('span', { class: 'wl-opt-ico', html: icon(ic, 20) }),
        h('span', { class: 'wl-opt-text' }, h('b', null, title), h('span', null, text)),
        h('span', { class: 'wl-opt-go flip', html: icon('chev', 16) })), i + 2);
      return [
        st(h('h2', { class: 'wl-h2' }, t('wl.startTitle')), 0),
        st(h('p', { class: 'wl-sub' }, t('wl.startSub')), 1),
        h('div', { class: 'wl-opts' },
          opt(0, 'page', t('wl.o1'), t('wl.o1d'), () => finish(() => app.navigate({ type: 'page', id: store.firstPageId() }))),
          opt(1, 'plus', t('wl.o2'), t('wl.o2d'), () => finish(() => app.newPage())),
          opt(2, 'download', t('wl.o3'), t('wl.o3d'), () => finish(() => importItems(app)[0].onClick()))),
      ];
    },
  };

  /* ── Каркас: шаги, точки прогресса, кнопки ── */

  function draw(animate = true) {
    const name = STEPS[step];
    const body = h('div', { class: 'wl-body' + (animate ? (dir > 0 ? ' from-next' : ' from-prev') : ' still') }, views[name]());
    const dots = h('div', { class: 'wl-dots-nav' }, STEPS.map((_, i) => h('button', {
      class: 'wl-dot' + (i === step ? ' on' : i < step ? ' done' : ''), 'aria-label': String(i + 1),
      onclick: () => go(i),
    })));
    const back = step > 0 && h('button', { class: 'btn btn-ghost', onclick: () => go(step - 1) }, t('wl.back'));
    const next = step < STEPS.length - 1 && h('button', { class: 'btn btn-primary wl-next', html: `<span>${step === 0 ? t('wl.go') : t('wl.next')}</span>` + icon('chev', 15), onclick: () => go(step + 1) });
    card.replaceChildren(
      h('button', { class: 'wl-skip', onclick: () => finish() }, t('wl.skip')),
      body,
      h('div', { class: 'wl-foot' }, h('div', { class: 'wl-foot-side' }, back), dots, h('div', { class: 'wl-foot-side end' }, next)));
    card.dataset.step = name;
    (card.querySelector('.wl-next') || card.querySelector('.wl-opt'))?.focus({ preventScroll: true });
  }

  function go(i) {
    if (i === step || i < 0 || i >= STEPS.length) return;
    dir = i > step ? 1 : -1;
    step = i;
    draw();
  }

  function onKey(e) {
    if (!root.isConnected) return;
    const rtl = document.documentElement.dir === 'rtl';
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); }
    else if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) { e.preventDefault(); go(step + 1); }
    else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) { e.preventDefault(); go(step - 1); }
  }
  addEventListener('keydown', onKey, true);
  draw();
}
