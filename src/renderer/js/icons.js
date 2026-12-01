// Собственный набор иконок: простые контурные SVG на сетке 24×24.
const dot = (x, y, r = 1.5) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const label = (t) => `<text x="12" y="16.5" text-anchor="middle" font-size="11.5" font-weight="700" font-family="Segoe UI, sans-serif" fill="currentColor" stroke="none">${t}</text>`;

const P = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  bell: '<path d="M6 10a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 15 6 10"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
  todo: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  chev: '<path d="m9.5 6.5 5.5 5.5-5.5 5.5"/>',
  tri: '<path d="M9 6.5v11l8-5.5z" fill="currentColor" stroke="none"/>',
  dots: dot(5.5, 12) + dot(12, 12) + dot(18.5, 12),
  grip: dot(9, 6) + dot(15, 6) + dot(9, 12) + dot(15, 12) + dot(9, 18) + dot(15, 18),
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2l.9-12.5M10 11v5M14 11v5"/>',
  star: '<path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
  sliders: '<path d="M4 7.5h9M18.5 7.5H20M4 16.5h1.5M11 16.5h9"/><circle cx="15.7" cy="7.5" r="2.3"/><circle cx="8.3" cy="16.5" r="2.3"/>',
  sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/>',
  page: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/>',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="8.5" cy="10" r="1.5"/><path d="m4.5 17 4.5-4 3 2.5 3.5-3.5 4 4"/>',
  pen: '<path d="m4.5 19.5 1-4L16 5l3 3L8.5 18.5z"/><path d="m14 7 3 3"/>',
  marker: '<path d="m9.5 13.5 6.5-8.5 3.5 2.7-6.5 8.5z"/><path d="m9.5 13.5-2 3.5 3.5 1 2-1.8"/><path d="M4 20.5h9"/>',
  eraser: '<path d="m8 19.5-4-4a1.8 1.8 0 0 1 0-2.5l8.5-8.5a1.8 1.8 0 0 1 2.5 0l4.5 4.5a1.8 1.8 0 0 1 0 2.5l-8 8z"/><path d="M8 19.5h12M8.5 8.5l7 7"/>',
  undo: '<path d="M8 5.5 4.5 9 8 12.5"/><path d="M4.5 9H14a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="M16 5.5 19.5 9 16 12.5"/><path d="M19.5 9H10a5 5 0 0 0 0 10h3"/>',
  x: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  text: '<path d="M5.5 7V5h13v2M12 5v14M9.5 19h5"/>',
  h1: label('H1'),
  h2: label('H2'),
  h3: label('H3'),
  bullet: '<path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10"/>' + dot(5, 6.5, 1.3) + dot(5, 12, 1.3) + dot(5, 17.5, 1.3),
  num: '<path d="M10.5 6.5h9M10.5 12h9M10.5 17.5h9M4.5 5.5 6 5v4M4.3 15h2.4l-2.4 3.5h2.5"/>',
  toggle: '<path d="M4.5 6.5v5l4-2.5z" fill="currentColor" stroke="none"/><path d="M11 9h9M8 15h12M8 19h12"/>',
  quote: '<path d="M5.5 5v14M10 8h9M10 12h9M10 16h5"/>',
  divider: '<path d="M4 12h16"/>',
  code: '<path d="m8.5 7.5-4.5 4.5 4.5 4.5M15.5 7.5 20 12l-4.5 4.5"/>',
  bulb: '<path d="M9.5 18h5M10.5 20.8h3M12 3.5a5.8 5.8 0 0 0-3.8 10.2c.7.7 1 1.4 1 2.3h5.6c0-.9.3-1.6 1-2.3A5.8 5.8 0 0 0 12 3.5z"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  monitor: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M9 20h6M12 16v4"/>',
  download: '<path d="M12 4.5V15M7.5 11 12 15.5 16.5 11M5 19.5h14"/>',
  upload: '<path d="M12 15.5V5M7.5 9 12 4.5 16.5 9M5 19.5h14"/>',
  external: '<path d="M13.5 4.5h6v6M19.5 4.5 11 13M17 14v4a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 5 18V9a1.5 1.5 0 0 1 1.5-1.5h4"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2H9l2 2h7.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  link: '<path d="M10.5 13.5a3.8 3.8 0 0 0 5.4 0l2.6-2.6a3.8 3.8 0 0 0-5.4-5.4l-1 1"/><path d="M13.5 10.5a3.8 3.8 0 0 0-5.4 0l-2.6 2.6a3.8 3.8 0 0 0 5.4 5.4l1-1"/>',
  back: '<path d="M19 12H5.5M11 6.5 5.5 12l5.5 5.5"/>',
  width: '<path d="M4 12h16M7.5 8.5 4 12l3.5 3.5M16.5 8.5 20 12l-3.5 3.5"/>',
  check: '<path d="m5.5 12.5 4.2 4.2 8.8-9.4"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  repeat: '<path d="M17 3.5 20 6.5l-3 3"/><path d="M4 11.5v-1a4 4 0 0 1 4-4h12M7 20.5l-3-3 3-3"/><path d="M20 12.5v1a4 4 0 0 1-4 4H4"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.1-.9-1.5-.9-2.5 0-1 .8-1.8 1.8-1.8h2.1a3.7 3.7 0 0 0 3.7-3.7C20.5 6.900 16.700 3.5 12 3.5z"/>' + dot(7.5, 11, 1.2) + dot(10, 7.3, 1.2) + dot(14.5, 7.3, 1.2),
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.300 2.300 3.500 5.200 3.500 8.500s-1.200 6.200-3.500 8.500c-2.300-2.300-3.500-5.200-3.500-8.500S9.700 5.800 12 3.500z"/>',
  file: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4M9 13h6M9 16.5h6"/>',
  archive: '<rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5"/><path d="M5 9v9.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/>' + dot(12, 7.8, 1.1),
  keyboard: '<rect x="3" y="6.5" width="18" height="11" rx="2"/><path d="M7 10.5h.01M10.3 10.5h.01M13.7 10.5h.01M17 10.5h.01M8 14h8"/>',
  graph: '<circle cx="6" cy="7" r="2.4"/><circle cx="18" cy="6" r="2.4"/><circle cx="12.5" cy="18" r="2.4"/><circle cx="19" cy="15.5" r="1.6"/><path d="m7.1 9.2 4.300 6.600M16.6 8l-3 7.700M8.4 6.800l7.200-.6M14.800 17.300l2.800-1.200"/>',
  pagelink: '<path d="M11 20.5H6.5v-17h7l4 4V12"/><path d="M13.5 3.5v4h4"/><path d="M13.5 18h7M17.5 15l3 3-3 3"/>',
  fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/><circle cx="12" cy="12" r="2.5"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M3.5 14.5h17M10 9.5v10"/>',
  vocab: '<path d="M4.5 5.5h7.5v13H6a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M12 5.5h6a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-6"/><path d="M6.8 14.5 8.3 9l1.5 5.5M7.3 12.8h2M14.3 9.5h3.2M15.9 9.5c0 2.2-1 3.800-2 4.500M15 12.300c.6.900 1.500 1.500 2.500 1.800"/>',
  toc: '<path d="M4.5 6h1M8.5 6h11M6.5 12h1M10.5 12h9M6.5 18h1M10.5 18h9"/>',
  arrowRight: '<path d="M5 12h13.5M13 6.5l5.5 5.5-5.5 5.5"/>',
  arrowUp:'<path d="M12 19V5.5M6.5 11 12 5.5l5.5 5.5"/>',
  arrowDown: '<path d="M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5"/>',
  shuffle:'<path d="M4 7h3.500c4 0 5 10 9 10H20M4 17h3.500c1.500 0 2.500-1.400 3.300-3M17.500 4.500 20 7l-2.500 2.500M17.500 14.500 20 17l-2.500 2.500M13.200 10c.800-1.600 1.800-3 3.300-3H20"/>',
};

export function icon(name, size = 16) {
  return `<svg class="ic ic-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}

// Готовый узел иконки: разбираем SVG один раз и дальше только копируем — в длинных списках это заметно быстрее
const nodes = new Map();
export function iconNode(name, size = 16) {
  const key = name + ':' + size;
  let tpl = nodes.get(key);
  if (!tpl) {
    tpl = document.createElement('template');
    tpl.innerHTML = icon(name, size);
    nodes.set(key, tpl);
  }
  return tpl.content.firstChild.cloneNode(true);
}
