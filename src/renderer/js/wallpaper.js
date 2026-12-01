// Обои «запекаются» один раз в маленькую картинку: размытие, цвет, блик жидкого стекла и тон плёнки.
// Раньше это делали фильтры CSS на полноэкранных слоях — видеокарта держала несколько размытых копий экрана
// (~+120 МБ видеопамяти) и пересчитывала их при отрисовке. Размытая картинка в низком разрешении на глаз не отличается.

// Те же градиенты, что в настройках (looks.css): [центр x %, центр y %, радиус x %, радиус y %, цвет, где гаснет]
const PRESETS = {
  aurora: ['#1b1f3a', [[15, 20, 60, 70, '#5b8cff', 0.6], [85, 30, 50, 60, '#b46cff', 0.6], [60, 95, 70, 70, '#2fd5c3', 0.6]]],
  sunset: ['#2a1b3d', [[20, 15, 70, 60, '#ffb36b', 0.6], [85, 25, 60, 70, '#ff6b8b', 0.62], [50, 100, 80, 70, '#6a4cff', 0.6]]],
  forest: ['#102a22', [[20, 25, 60, 70, '#3fa66b', 0.6], [80, 70, 60, 60, '#1f6f6b', 0.6], [70, 10, 50, 50, '#c8e08a', 0.55]]],
  ocean: ['#0b1a3a', [[80, 15, 70, 70, '#4fc3ff', 0.6], [15, 70, 60, 70, '#2353ff', 0.6], [60, 90, 50, 50, '#00d2b4', 0.55]]],
  peach: ['#f6e6e1', [[25, 25, 60, 60, '#ffd6c2', 0.6], [80, 40, 60, 70, '#ffc3e1', 0.62], [40, 95, 70, 60, '#fff0b8', 0.6]]],
  graphite: ['#1c1e22', [[20, 20, 60, 60, '#5a5f6b', 0.6], [80, 80, 60, 60, '#3a3f4a', 0.6]]],
};

const SCALE = 4;                       // во сколько раз картинка меньше окна
const MAX_BLUR = { clear: 0, glass: 24, liquid: 30, frost: 64, film: 16 };
const TONE = {                         // цветовая обработка эффекта (после размытия)
  clear: '', glass: 'saturate(1.2)', liquid: 'saturate(1.5)', frost: '',
  film: 'saturate(.85) sepia(.18) contrast(1.06) brightness(.96)',
};

function paintPreset(g, w, h, name) {
  const [base, spots] = PRESETS[name] || PRESETS.aurora;
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (const [cx, cy, rx, ry, color, fade] of spots) {
    g.save();
    g.translate(cx / 100 * w, cy / 100 * h);
    g.scale(rx / 100 * w, ry / 100 * h);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, color);
    grad.addColorStop(fade, color + '00');
    g.fillStyle = grad;
    g.fillRect(-2, -2, 4, 4);
    g.restore();
  }
}

// Картинка обоев загружается один раз: ползунки пересобирают обои много раз подряд
const images = new Map();
function loadImage(url) {
  if (images.has(url)) return images.get(url);
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
  images.clear();
  images.set(url, p);
  p.catch(() => images.delete(url));
  return p;
}

// Картинку — «как обложку»: заполнить без искажений, лишнее обрезать
function paintCover(g, w, h, img) {
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const iw = img.naturalWidth * k, ih = img.naturalHeight * k;
  g.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
}

let lastUrl = null;

// opts: { kind: 'preset'|'img', value|src, effect, blur (0–100), assetUrl }
export async function bakeWallpaper(opts) {
  const w = Math.max(160, Math.round(innerWidth / SCALE)), h = Math.max(100, Math.round(innerHeight / SCALE));
  // Рисуем с полями: края размытия не должны темнеть
  const pad = 24;
  const src = document.createElement('canvas');
  src.width = w + pad * 2;
  src.height = h + pad * 2;
  const sg = src.getContext('2d');
  if (opts.kind === 'img') paintCover(sg, src.width, src.height, await loadImage(opts.assetUrl(opts.src)));
  else paintPreset(sg, src.width, src.height, opts.value);

  const effect = MAX_BLUR[opts.effect] != null ? opts.effect : 'glass';
  const blur = Math.max(0, Math.min(100, opts.blur ?? 45)) / 100 * MAX_BLUR[effect] / SCALE;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const g = out.getContext('2d');
  g.filter = `${blur ? `blur(${blur.toFixed(2)}px)` : ''} ${TONE[effect]}`.trim() || 'none';
  g.drawImage(src, -pad, -pad);
  // Жидкое стекло: свет «растягивается» — вытянутая по вертикали, сильно размытая и осветлённая копия поверх
  if (effect === 'liquid') {
    g.globalCompositeOperation = 'screen';
    g.globalAlpha = 0.42;
    g.filter = `blur(${(46 / SCALE).toFixed(1)}px) brightness(1.35) saturate(1.6)`;
    const sw = w * 1.15, sh = h * 1.9;
    g.drawImage(src, (w - sw) / 2, (h - sh) / 2, sw, sh);
  }
  // Плёнка: виньетка тоже запекается — минус ещё один полноэкранный слой
  if (effect === 'film') {
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.filter = 'none';
    const v = g.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.3, w / 2, h * 0.45, Math.max(w, h) * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,.45)');
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
  }
  const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
  const url = URL.createObjectURL(blob);
  if (lastUrl) setTimeout((u) => URL.revokeObjectURL(u), 1000, lastUrl);
  lastUrl = url;
  return url;
}
