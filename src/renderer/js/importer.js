// Импорт заметок: Markdown (Obsidian, экспорт Liser), Notion (zip с Markdown и CSV), CSV/TSV, Excel, HTML и обычный текст.
// Всё читается в окне без сети: файлы, папки и zip-архивы (в том числе вложенные, как у Notion).
import { uid, escapeHtml, h } from './util.js';
import { t, tn, getLang } from './i18n.js';
import * as store from './store.js';
import { linkHtml } from './links.js';
import { normRows, parseMdTable } from './table.js';
import { normLang } from './codehl.js';
import { toast, menu, modal } from './ui.js';
import { icon } from './icons.js';

const DOC_EXT = new Set(['md', 'markdown', 'txt', 'html', 'htm', 'csv', 'tsv', 'xlsx']);
const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg']);
export const ACCEPT = '.md,.markdown,.txt,.html,.htm,.csv,.tsv,.xlsx,.zip';
const MAX_INDENT = 8;
const MAX_ROWS = 5000;
const NOTION_ID = /\s+[0-9a-f]{32}$/i;
const EMOJI_HEAD = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*)\s+(.+)$/u;

const extOf = (p) => { const m = /\.([^./]+)$/.exec(p); return m ? m[1].toLowerCase() : ''; };
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const stemOf = (p) => baseOf(p).replace(/\.[^.]+$/, '');
const cleanTitle = (s) => s.replace(NOTION_ID, '').trim();
const skipPath = (p) => p.split('/').some((s) => s.startsWith('.') || s === '__MACOSX' || s === 'Thumbs.db' || s === 'desktop.ini');

/* ───────────── Текст и zip ───────────── */

function decodeText(b) {
  if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return new TextDecoder().decode(b.subarray(3));
  if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch {
    // Старые файлы Windows: кириллица или иврит в однобайтовой кодировке
    return new TextDecoder(getLang() === 'he' ? 'windows-1255' : 'windows-1251').decode(b);
  }
}

async function inflate(raw) {
  const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

function zipName(bytes, flags) {
  if (flags & 0x800) return new TextDecoder().decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('ibm866').decode(bytes); }
}

// Список файлов архива по центральному каталогу; распаковка — только когда файл понадобится
export function unzip(bytes, prefix = '') {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip');
  let count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true);
  if ((off === 0xffffffff || count === 0xffff) && eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) {
    const z = Number(dv.getBigUint64(eocd - 12, true));
    count = Number(dv.getBigUint64(z + 32, true));
    off = Number(dv.getBigUint64(z + 48, true));
  }
  const out = [];
  for (let n = 0; n < count && off + 46 <= bytes.length; n++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const flags = dv.getUint16(off + 8, true), method = dv.getUint16(off + 10, true);
    let csize = dv.getUint32(off + 20, true), usize = dv.getUint32(off + 24, true), lho = dv.getUint32(off + 42, true);
    const nlen = dv.getUint16(off + 28, true), xlen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true);
    const name = zipName(bytes.subarray(off + 46, off + 46 + nlen), flags);
    if (csize === 0xffffffff || usize === 0xffffffff || lho === 0xffffffff) {
      for (let p = off + 46 + nlen, end = p + xlen; p + 4 <= end;) {
        const id = dv.getUint16(p, true), sz = dv.getUint16(p + 2, true);
        if (id === 1) {
          let q = p + 4;
          if (usize === 0xffffffff) { usize = Number(dv.getBigUint64(q, true)); q += 8; }
          if (csize === 0xffffffff) { csize = Number(dv.getBigUint64(q, true)); q += 8; }
          if (lho === 0xffffffff) lho = Number(dv.getBigUint64(q, true));
        }
        p += 4 + sz;
      }
    }
    off += 46 + nlen + xlen + clen;
    if (flags & 1) { out.encrypted = true; continue; }
    if (name.endsWith('/') || (method !== 0 && method !== 8)) continue;
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const raw = bytes.subarray(start, start + csize);
    out.push({ path: prefix + name.replace(/\\/g, '/').replace(/^\/+/, ''), read: method === 0 ? async () => raw : () => inflate(raw) });
  }
  return out;
}

// Архивы внутри архивов (Notion кладёт части экспорта в отдельные zip) раскрываем в ту же папку
async function expandZips(entries, stats, depth = 0) {
  const out = [];
  for (const e of entries) {
    if (extOf(e.path) !== 'zip') { out.push(e); continue; }
    if (depth > 3) continue;
    try {
      const inner = unzip(await e.read(), e.top ? stemOf(e.path) + '/' : (dirOf(e.path) ? dirOf(e.path) + '/' : ''));
      if (inner.encrypted) stats.bad++;
      out.push(...await expandZips(inner, stats, depth + 1));
    } catch { stats.bad++; /* повреждённый архив — скажем об этом в итоге */ }
  }
  return out;
}

/* ───────────── CSV и Excel ───────────── */

export function parseCsv(text, delim) {
  if (!delim) {
    const head = text.slice(0, 4000).split('\n').slice(0, 5).join('\n').replace(/"[^"]*"/g, '');
    const score = (c) => head.split(c).length;
    delim = ['\t', ';', ','].reduce((a, c) => (score(c) > score(a) ? c : a), ',');
  }
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"' && field === '') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}

const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

async function readXlsx(bytes) {
  const files = new Map(unzip(bytes).map((e) => [e.path.toLowerCase(), e]));
  const xml = async (p) => { const e = files.get(p); return e ? new DOMParser().parseFromString(decodeText(await e.read()), 'application/xml') : null; };
  const textOf = (el) => [...el.getElementsByTagName('t')].map((x) => x.textContent).join('');
  const shared = [...((await xml('xl/sharedstrings.xml'))?.getElementsByTagName('si') || [])].map(textOf);
  // Листы — в порядке вкладок; файл листа ищем через связи книги (номер в имени файла — порядок создания, не вкладок)
  const rels = new Map([...((await xml('xl/_rels/workbook.xml.rels'))?.getElementsByTagName('Relationship') || [])]
    .map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const sheets = [...((await xml('xl/workbook.xml'))?.getElementsByTagName('sheet') || [])].map((s, k) => {
    const target = rels.get(s.getAttribute('r:id'));
    const p = !target ? `xl/worksheets/sheet${k + 1}.xml` : target.startsWith('/') ? target.slice(1).toLowerCase() : resolvePath('xl', target);
    return { name: s.getAttribute('name') || 'Sheet ' + (k + 1), p };
  });
  const out = [];
  for (const { name, p } of sheets) {
    const doc = await xml(p);
    if (!doc) continue;
    const rows = [];
    for (const r of doc.getElementsByTagName('row')) {
      const row = [];
      for (const c of r.getElementsByTagName('c')) {
        const ref = c.getAttribute('r'), type = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
        const val = type === 's' ? shared[+v] ?? '' : type === 'inlineStr' ? textOf(c) : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v;
        row[ref ? colIndex(ref) : row.length] = val.trim();
      }
      if (row.some(Boolean)) rows.push(Array.from(row, (x) => x ?? ''));
    }
    if (rows.length) out.push({ name, rows });
  }
  return out;
}

function tableBlocks(rows, head) {
  const out = [];
  for (let i = 0; i < Math.max(1, rows.length); i += MAX_ROWS) {
    out.push({ id: uid(), type: 'table', rows: normRows(rows.slice(i, i + MAX_ROWS)), ...(!head && { head: false }) });
  }
  return out;
}

/* ───────────── Дерево страниц из путей ───────────── */

function buildTree(entries) {
  const docs = [], assets = new Map(), assetsByName = new Map();
  for (const e of entries) {
    if (skipPath(e.path)) continue;
    const ext = extOf(e.path);
    if (IMG_EXT.has(ext)) {
      assets.set(e.path.toLowerCase(), e);
      if (!assetsByName.has(baseOf(e.path).toLowerCase())) assetsByName.set(baseOf(e.path).toLowerCase(), e);
    } else if (DOC_EXT.has(ext)) docs.push(e);
  }
  // Notion кладёт рядом «База.csv» и полную «База_all.csv» — берём полную под обычным именем
  const byPath = new Map(docs.map((e) => [e.path.toLowerCase(), e]));
  for (const e of [...docs]) {
    const m = /^(.*)_all\.csv$/i.exec(e.path);
    if (!m) continue;
    const plain = byPath.get((m[1] + '.csv').toLowerCase());
    if (plain) { plain.read = e.read; docs.splice(docs.indexOf(e), 1); }
    else e.path = m[1] + '.csv'; // только полная версия — всё равно без «_all» в названии
  }
  const dirs = new Map();
  const dirEntry = (d) => { if (!dirs.has(d)) dirs.set(d, { docs: [], subs: new Set() }); return dirs.get(d); };
  for (const e of docs) {
    const d = dirOf(e.path);
    dirEntry(d).docs.push(e);
    for (let p = d; p; p = dirOf(p)) dirEntry(dirOf(p)).subs.add(p);
  }
  const nodes = [];
  const make = (d) => {
    const info = dirs.get(d);
    if (!info) return [];
    const list = [], claimed = new Set();
    for (const e of info.docs) {
      const stem = stemOf(e.path);
      const node = { path: e.path, ext: extOf(e.path), entry: e, title: cleanTitle(stem) || stem, children: [] };
      const sub = (d ? d + '/' : '') + stem;
      if (info.subs.has(sub)) { claimed.add(sub); node.children = make(sub); }
      nodes.push(node);
      list.push(node);
    }
    for (const sub of info.subs) {
      if (claimed.has(sub)) continue;
      const kids = make(sub);
      if (!kids.length) continue;
      const name = baseOf(sub);
      const node = { path: sub, folder: true, title: /export-[0-9a-f]{8}/i.test(name) ? 'Notion' : cleanTitle(name) || name, children: kids };
      nodes.push(node);
      list.push(node);
    }
    return list.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
  };
  let roots = make('');
  // Папка с одной-единственной страницей внутри — лишний уровень
  const collapse = (list) => list.map((n) => {
    n.children = collapse(n.children);
    return n.folder && n.children.length === 1 ? n.children[0] : n;
  });
  roots = collapse(roots);
  return { roots, nodes, assets, assetsByName };
}

/* ───────────── Ссылки между страницами ───────────── */

function resolvePath(fromDir, ref) {
  let p = String(ref).trim().replace(/^<|>$/g, '').replace(/\s+"[^"]*"$/, '').split('#')[0].split('?')[0];
  try { p = decodeURIComponent(p); } catch { /* оставляем как есть */ }
  p = p.replace(/\\/g, '/');
  const parts = p.startsWith('/') || !fromDir ? [] : fromDir.split('/');
  for (const s of p.split('/')) { if (s === '..') parts.pop(); else if (s && s !== '.') parts.push(s); }
  return parts.join('/').toLowerCase();
}

function makeContext(tree) {
  const byPath = new Map(), byName = new Map();
  for (const n of tree.nodes) {
    byPath.set(n.path.toLowerCase(), n);
    for (const k of [n.title, stemOf(n.path)]) if (k && !byName.has(k.toLowerCase())) byName.set(k.toLowerCase(), n);
  }
  const assetNames = new Map();
  return {
    tree, assetNames,
    asset(fromDir, ref) {
      if (/^(https?:|data:)/i.test(ref)) return null;
      const e = tree.assets.get(resolvePath(fromDir, ref)) || tree.assetsByName.get(baseOf(resolvePath('', ref)));
      return e ? assetNames.get(e) || null : null;
    },
    assetEntry(fromDir, ref) {
      if (/^(https?:|data:)/i.test(ref)) return null;
      return tree.assets.get(resolvePath(fromDir, ref)) || tree.assetsByName.get(baseOf(resolvePath('', ref))) || null;
    },
    doc(fromDir, ref) {
      if (!ref || ref.startsWith('#') || /^[a-z][\w+.-]*:/i.test(ref)) return null;
      const p = resolvePath(fromDir, ref);
      return byPath.get(p) || byPath.get(p + '.md') || null;
    },
    // Импортируемая страница по имени файла или названию
    node(name) {
      return byName.get(cleanTitle(baseOf(String(name).split('#')[0].trim().replace(/\.md$/i, ''))).toLowerCase()) || null;
    },
    wiki(name) {
      const key = cleanTitle(baseOf(String(name).split('#')[0].trim().replace(/\.md$/i, ''))).toLowerCase();
      const n = byName.get(key);
      if (n) return n.id;
      return store.pageByTitle(String(name).split('#')[0])?.id || null;
    },
  };
}

/* ───────────── Markdown → блоки ───────────── */

const INLINE_TAGS = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', del: 's', strike: 's', code: 'code' };
const INLINE_RE = new RegExp([
  String.raw`(?<esc>\\[\\\`*_{}\[\]()#+\-.!|~>])`,
  String.raw`(?<code>(\`+)([\s\S]*?[^\`])\3(?!\`))`,
  String.raw`(?<wimg>!\[\[[^\]]+\]\])`,
  String.raw`\[\[(?<wiki>[^\]]+)\]\]`,
  String.raw`(?<img>!\[[^\]]*\]\([^)]*\))`,
  String.raw`\[(?<ltext>(?:[^\[\]]|\[[^\]]*\])+)\]\((?<lurl>[^)\s]*(?:\s+"[^"]*")?|<[^>]+>)\)`,
  String.raw`<(?<auto>(?:https?|mailto):[^>\s]+)>`,
  String.raw`(?<url>https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*_~])`,
  String.raw`(?<bm>\*\*|__)(?=\S)(?<bold>[\s\S]*?\S)\k<bm>`,
  String.raw`~~(?=\S)(?<strike>[\s\S]*?\S)~~`,
  String.raw`==(?=\S)(?<mark>[\s\S]*?\S)==`,
  String.raw`(?<![\w*])\*(?=[^\s*])(?<em>[\s\S]*?[^\s*])\*(?![\w*])`,
  String.raw`(?<![\w])_(?=[^\s_])(?<em2>[\s\S]*?[^\s_])_(?![\w])`,
  String.raw`<(?<close>\/?)(?<tag>b|strong|i|em|u|s|del|strike|code|br|mark)\s*\/?>`,
  // Только настоящие HTML-теги: текст вроде List<String> или <Enter> остаётся как есть
  String.raw`(?<html><\/?(?:span|div|p|font|sup|sub|small|big|center|a|img|hr|aside|details|summary|figure|figcaption|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6]|blockquote|pre|section|article|header|footer|style|script|iframe|video|audio|source|kbd|ins)(?:\s[^<>]*)?\/?>)`,
].join('|'), 'gi');

function inline(src, dir, cx) {
  let out = '', last = 0;
  for (const m of src.matchAll(INLINE_RE)) {
    out += escapeHtml(src.slice(last, m.index));
    last = m.index + m[0].length;
    const g = m.groups;
    if (g.esc) out += escapeHtml(g.esc[1]);
    else if (g.code) out += '<code>' + escapeHtml(m[4]) + '</code>';
    else if (g.wimg || g.img || g.html) { /* картинки — отдельными блоками, прочие теги убираем */ }
    else if (g.wiki != null) {
      const [target, alias] = g.wiki.split('|');
      const id = cx.wiki(target);
      const label = (alias || target.split('#')[0]).trim();
      out += id ? linkHtml(id, label) : escapeHtml(label);
    } else if (g.ltext != null) {
      const url = g.lurl.replace(/^<|>$/g, '').replace(/\s+"[^"]*"$/, '');
      const node = cx.doc(dir, url);
      if (/^(https?:|mailto:)/i.test(url)) out += `<a href="${escapeHtml(url)}">${inline(g.ltext, dir, cx)}</a>`;
      else if (node?.id) out += linkHtml(node.id, g.ltext.replace(/[*_`~]/g, ''));
      else out += inline(g.ltext, dir, cx);
    } else if (g.auto || g.url) out += `<a href="${escapeHtml(g.auto || g.url)}">${escapeHtml(g.auto || g.url)}</a>`;
    else if (g.bold != null) out += '<b>' + inline(g.bold, dir, cx) + '</b>';
    else if (g.strike != null) out += '<s>' + inline(g.strike, dir, cx) + '</s>';
    else if (g.mark != null) out += '<b>' + inline(g.mark, dir, cx) + '</b>';
    else if (g.em != null || g.em2 != null) out += '<i>' + inline(g.em ?? g.em2, dir, cx) + '</i>';
    else if (g.tag) {
      const tag = g.tag.toLowerCase();
      out += tag === 'br' ? '<br>' : tag === 'mark' ? '' : `<${g.close}${INLINE_TAGS[tag]}>`;
    }
  }
  return out + escapeHtml(src.slice(last));
}

const IMG_ANY = /!\[\[([^\]|#]+)[^\]]*\]\]|!\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+(?:\s[^)]*?)?)\s*\)|<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;

function imagesIn(text, dir, cx) {
  const out = [];
  for (const m of text.matchAll(IMG_ANY)) {
    const ref = m[1] || m[3] || m[4];
    const src = cx.asset(dir, ref.replace(/\s+"[^"]*"$/, ''));
    if (src) out.push({ id: uid(), type: 'image', src, ...(m[2] && !/^(image|untitled|img)\b/i.test(m[2]) && { caption: m[2] }) });
  }
  return out;
}

const LIST_RE = /^(?:([-*+•])|(\d+)[.)])\s+(.*)$/;
const stripTags = (s) => s.replace(/<[^>]+>/g, '').trim();

function mdBlocks(text, node, cx) {
  const dir = dirOf(node.path);
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const out = [];
  const stack = [];
  let para = null;
  let i = 0;
  const inl = (s) => inline(s, dir, cx);
  const flush = () => { para = null; };
  const push = (b, indent) => { if (indent) b.indent = Math.min(indent, MAX_INDENT); out.push(b); return b; };
  const levelFor = (w) => { if (!w) { stack.length = 0; return 0; } return Math.min(stack.filter((x) => x < w).length, MAX_INDENT); };

  for (; i < lines.length; i++) {
    const raw = lines[i];
    const s = raw.trim();
    const w = raw.length - raw.trimStart().length;
    if (!s) { flush(); continue; }
    let m;

    // Блок кода
    if ((m = /^(`{3,}|~{3,})\s*([^`\s]*)/.exec(s))) {
      flush();
      const fence = m[1], body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) body.push(lines[i].slice(Math.min(w, lines[i].length - lines[i].trimStart().length)));
      const lang = normLang(m[2]);
      push({ id: uid(), type: 'code', html: escapeHtml(body.join('\n')), ...(lang && { lang }) }, levelFor(w));
      continue;
    }
    // Таблица
    if (s.startsWith('|') && lines[i + 1]?.trim().startsWith('|')) {
      flush();
      const buf = [];
      for (; i < lines.length && lines[i].trim().startsWith('|'); i++) buf.push(lines[i].trim().replace(/<br\s*\/?>/gi, ' '));
      i--;
      const { rows, head } = parseMdTable(buf);
      const plain = rows.map((r) => r.map((c) => stripTags(c).replace(/\*\*|__|~~|`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, a, b) => b || a)));
      push({ id: uid(), type: 'table', rows: normRows(plain), ...(!head && { head: false }) }, levelFor(w));
      continue;
    }
    // Выноска Notion
    if (/^<aside>/i.test(s)) {
      flush();
      const buf = [s.replace(/^<aside>/i, '')];
      if (!/<\/aside>/i.test(s)) for (i++; i < lines.length; i++) { buf.push(lines[i].trim()); if (/<\/aside>/i.test(lines[i])) break; }
      let body = buf.join('\n').replace(/<\/aside>/i, '').trim();
      let ic = '💡';
      const em = /^(\p{Extended_Pictographic}️?)\s*/u.exec(body);
      if (em) { ic = em[1]; body = body.slice(em[0].length); }
      const html = body.split('\n').map((l) => l.trim()).filter(Boolean).map(inl).join('<br>');
      push({ id: uid(), type: 'callout', icon: ic, html }, levelFor(w));
      continue;
    }
    if ((m = /^<details>\s*(?:<summary>(.*?)<\/summary>)?/i.exec(s))) {
      flush();
      if (m[1]) push({ id: uid(), type: 'toggle', html: inl(m[1]) }, levelFor(w));
      continue;
    }
    if (/^<\/?(details|summary)>/i.test(s)) { flush(); continue; }
    // Заголовок
    if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(s))) {
      flush(); stack.length = 0;
      push({ id: uid(), type: 'h' + Math.min(m[1].length, 3), html: inl(m[2]) });
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(s)) { flush(); stack.length = 0; out.push({ id: uid(), type: 'divider' }); continue; }
    // Цитата и выноски Obsidian «> [!note]»
    if (s.startsWith('>')) {
      flush();
      const buf = [];
      for (; i < lines.length && lines[i].trim().startsWith('>'); i++) buf.push(lines[i].trim().replace(/^>\s?/, ''));
      i--;
      let type = 'quote', ic;
      const co = /^\[!(\w+)\][-+]?\s*(.*)$/.exec(buf[0]);
      if (co) { type = 'callout'; ic = '💡'; buf[0] = co[2]; }
      else if ((m = /^(\p{Extended_Pictographic}️?)\s+(.*)$/u.exec(buf[0]))) { type = 'callout'; ic = m[1]; buf[0] = m[2]; }
      const html = buf.filter((l, k) => l || k).map(inl).join('<br>').replace(/^(<br>)+|(<br>)+$/g, '');
      push({ id: uid(), type, html, ...(ic && { icon: ic }) }, levelFor(w));
      continue;
    }
    // Строка из одних картинок
    const imgs = imagesIn(s, dir, cx);
    const rest = s.replace(IMG_ANY, '').trim();
    if (imgs.length && !rest) { flush(); imgs.forEach((b) => push(b, levelFor(w))); continue; }
    // Строка-ссылка на вложенную страницу
    if ((m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(s)) || (m = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(s))) {
      const target = m[2] ? cx.doc(dir, m[2]) : cx.node(m[1]);
      if (target?.id && node.children.includes(target)) {
        flush();
        push({ id: uid(), type: 'page', page: target.id }, levelFor(w));
        continue;
      }
    }
    // Списки и задачи
    if ((m = LIST_RE.exec(s))) {
      flush();
      while (stack.length && stack[stack.length - 1] >= w) stack.pop();
      const level = Math.min(stack.length, MAX_INDENT);
      stack.push(w);
      let body = m[3], type = m[2] ? 'num' : 'bullet', extra = null, mm;
      if ((mm = /^\[( |x|X)\]\s*(.*)$/.exec(body))) { type = 'todo'; body = mm[2]; if (/x/i.test(mm[1])) extra = { checked: true }; }
      else if ((mm = /^▸\s+(.*)$/.exec(body))) { type = 'toggle'; body = mm[1]; }
      const restImgs = imagesIn(body, dir, cx);
      push({ id: uid(), type, html: inl(body.replace(IMG_ANY, '').trim()), ...extra }, level);
      restImgs.forEach((b) => push(b, level + 1));
      continue;
    }
    // Обычный абзац: строки подряд — один блок с переносами
    const level = levelFor(w);
    const html = inl(rest);
    if (para && para.lvl === level && !imgs.length) para.b.html += '<br>' + html;
    else if (html || !imgs.length) { para = { lvl: level, b: push({ id: uid(), type: 'p', html }, level) }; }
    if (imgs.length) { imgs.forEach((b) => push(b, level)); flush(); }
  }
  return out.filter((b) => b.type !== 'p' || b.html.replace(/<br>/g, '').trim());
}

/* ───────────── HTML → блоки ───────────── */

// Обработчики вроде onclick всё равно не выполнятся (документ неактивный), но без них не будет шума CSP в консоли
const parseHtml = (text) => new DOMParser().parseFromString(String(text).replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''), 'text/html');

function htmlInline(el, dir, cx) {
  let out = '';
  for (const n of el.childNodes) {
    if (n.nodeType === 3) { out += escapeHtml(n.nodeValue.replace(/\s+/g, ' ')); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName.toLowerCase();
    if (tag === 'br') { out += '<br>'; continue; }
    if (['script', 'style', 'img', 'svg', 'ul', 'ol', 'table'].includes(tag)) continue;
    const inner = htmlInline(n, dir, cx);
    if (tag === 'a') {
      const href = n.getAttribute('href') || '';
      const node = cx.doc(dir, href);
      if (/^(https?:|mailto:)/i.test(href)) out += `<a href="${escapeHtml(href)}">${inner}</a>`;
      else if (node?.id) out += linkHtml(node.id, n.textContent.trim());
      else out += inner;
    } else if (INLINE_TAGS[tag] && inner) out += `<${INLINE_TAGS[tag]}>${inner}</${INLINE_TAGS[tag]}>`;
    else out += inner;
  }
  return out;
}

const HTML_BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'pre', 'blockquote', 'hr', 'table', 'figure', 'img', 'details', 'aside', 'section', 'article', 'main', 'header', 'footer', 'li']);

function htmlBlocks(text, node, cx) {
  const doc = parseHtml(text);
  const dir = dirOf(node.path);
  const out = [];
  const push = (b, indent) => { if (indent) b.indent = Math.min(indent, MAX_INDENT); out.push(b); };
  const para = (el, indent, type = 'p', extra) => {
    const html = htmlInline(el, dir, cx).replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');
    if (html) push({ id: uid(), type, html, ...extra }, indent);
  };
  const image = (img, indent, caption) => {
    const src = cx.asset(dir, img.getAttribute('src') || '');
    if (src) push({ id: uid(), type: 'image', src, ...(caption && { caption }) }, indent);
  };
  const walk = (el, indent) => {
    let loose = null;
    const flushLoose = () => { if (loose) { para(loose, indent); loose = null; } };
    for (const n of [...el.childNodes]) {
      const tag = n.nodeType === 1 ? n.tagName.toLowerCase() : '';
      if (n.nodeType === 3 || (tag && !HTML_BLOCK.has(tag) && !['script', 'style', 'title', 'head'].includes(tag))) {
        (loose ||= doc.createElement('span')).append(n.cloneNode(true));
        continue;
      }
      flushLoose();
      if (!tag || ['script', 'style', 'title', 'head'].includes(tag)) continue;
      if (/^h[1-6]$/.test(tag)) para(n, 0, 'h' + Math.min(+tag[1], 3));
      else if (tag === 'hr') out.push({ id: uid(), type: 'divider' });
      else if (tag === 'pre') {
        const lang = normLang((/language-([\w+#-]+)/.exec(n.querySelector('code')?.className || n.className || '') || [])[1] || '');
        push({ id: uid(), type: 'code', html: escapeHtml(n.textContent.replace(/\n$/, '')), ...(lang && { lang }) }, indent);
      } else if (tag === 'blockquote') para(n, indent, 'quote');
      else if (tag === 'aside' || n.classList?.contains('callout')) {
        const ic = n.querySelector('.icon')?.textContent.trim().slice(0, 8);
        n.querySelector('.icon')?.remove();
        para(n, indent, 'callout', { icon: ic || '💡' });
      } else if (tag === 'img') image(n, indent);
      else if (tag === 'figure') {
        const img = n.querySelector('img');
        const link = n.querySelector('a[href]');
        if (img) image(img, indent, n.querySelector('figcaption')?.textContent.trim());
        else if (link && cx.doc(dir, link.getAttribute('href'))?.id && node.children.includes(cx.doc(dir, link.getAttribute('href')))) push({ id: uid(), type: 'page', page: cx.doc(dir, link.getAttribute('href')).id }, indent);
        else walk(n, indent);
      } else if (tag === 'details') {
        const sum = n.querySelector('summary');
        if (sum) { para(sum, indent, 'toggle'); sum.remove(); }
        walk(n, indent + 1);
      } else if (tag === 'table') {
        const rows = [...n.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
        if (rows.length) out.push(...tableBlocks(rows, !!n.querySelector('thead, th')).map((b) => (indent ? { ...b, indent } : b)));
      } else if (tag === 'ul' || tag === 'ol') {
        for (const li of n.children) {
          if (li.tagName !== 'LI') continue;
          const box = li.querySelector(':scope > input[type=checkbox], :scope > .checkbox, :scope > label > input[type=checkbox]');
          const todo = box || n.classList.contains('to-do-list');
          const checked = box?.checked || box?.hasAttribute?.('checked') || !!li.querySelector(':scope > .checkbox-on') || li.classList.contains('checked');
          const sub = [...li.children].filter((c) => /^(UL|OL|DETAILS|PRE|TABLE|FIGURE)$/.test(c.tagName));
          sub.forEach((c) => c.remove());
          const type = todo ? 'todo' : tag === 'ol' ? 'num' : 'bullet';
          const html = htmlInline(li, dir, cx).replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');
          push({ id: uid(), type, html, ...(todo && checked && { checked: true }) }, indent);
          const holder = doc.createElement('div');
          holder.append(...sub);
          walk(holder, indent + 1);
        }
      } else if (n.querySelector(':scope > :is(' + [...HTML_BLOCK].join(',') + ')')) walk(n, indent);
      else para(n, indent);
    }
    flushLoose();
  };
  // Заголовок страницы Notion уже стал названием (см. prepare)
  const header = doc.querySelector('h1.page-title');
  if (header) { header.closest('header')?.remove(); header.remove(); }
  walk(doc.body, 0);
  return out;
}

/* ───────────── Сборка страниц ───────────── */

async function prepare(node, cx) {
  if (node.folder) return;
  if (node.ext === 'xlsx') { node.sheets = await readXlsx(await node.entry.read()); return; }
  node.text = decodeText(await node.entry.read());
  if (node.ext === 'md' || node.ext === 'markdown') {
    // Свойства Obsidian в начале убираем; первый заголовок — название страницы, «# 💡 Название» из экспорта Liser — ещё и иконка
    let txt = node.text.replace(/\r\n?/g, '\n');
    // Свойства — только если между --- действительно строки вида «ключ: значение» (иначе это разделители)
    const fm = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(txt);
    if (fm && fm[0].split('\n').length < 82 && fm[1].split('\n').every((l) => !l.trim() || /^[\w .-]+:(\s|$)|^\s+\S|^\s*-\s/.test(l))) txt = txt.slice(fm[0].length);
    const m = /^\s*#\s+(.+?)\s*#*[ \t]*(?:\n|$)/.exec(txt);
    if (m) {
      let title = m[1].trim();
      let icon;
      const em = EMOJI_HEAD.exec(title);
      if (em) { icon = em[1]; title = em[2]; }
      title = title.replace(/\*\*|__|`/g, '');
      // Заголовок — название страницы, если совпадает с именем файла (Liser, Obsidian) или это экспорт Notion;
      // иначе это просто первый раздел заметки, и название остаётся от файла
      const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      const stem = stemOf(node.path);
      if (title && (NOTION_ID.test(stem) || norm(title) === norm(cleanTitle(stem)))) {
        node.title = title;
        if (icon) node.icon = icon;
        txt = txt.slice(m[0].length);
      }
    }
    node.text = txt;
  } else if (node.ext === 'html' || node.ext === 'htm') {
    const doc = parseHtml(node.text);
    const title = doc.querySelector('h1.page-title')?.textContent.trim() || doc.title?.trim();
    if (title) node.title = cleanTitle(title);
  }
  const dir = dirOf(node.path);
  for (const m of node.text.matchAll(IMG_ANY)) {
    const e = cx.assetEntry(dir, (m[1] || m[3] || m[4]).replace(/\s+"[^"]*"$/, ''));
    if (e) cx.wanted.add(e);
  }
}

function contentOf(node, cx) {
  if (node.folder) return node.children.map((c) => ({ id: uid(), type: 'page', page: c.id }));
  switch (node.ext) {
    case 'md': case 'markdown': return mdBlocks(node.text, node, cx);
    case 'html': case 'htm': return htmlBlocks(node.text, node, cx);
    case 'csv': return tableBlocks(parseCsv(node.text), true);
    case 'tsv': return tableBlocks(parseCsv(node.text, '\t'), false);
    case 'xlsx':
      return node.sheets.flatMap((s) => [...(node.sheets.length > 1 ? [{ id: uid(), type: 'h2', html: escapeHtml(s.name) }] : []), ...tableBlocks(s.rows, true)]);
    default: // txt: каждая строка — абзац, ссылки кликабельны
      return node.text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim())
        .map((l) => ({ id: uid(), type: 'p', html: escapeHtml(l.trimEnd()).replace(/https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/g, (u) => `<a href="${u}">${u}</a>`) }));
  }
}

const today = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

// entries: [{ path, read() → Uint8Array, top? }] — пути с «/», относительно места импорта
export async function importEntries(entries, { parentId = null, name = '' } = {}) {
  const stats = { bad: 0 };
  const expanded = await expandZips(entries, stats);
  const tree = buildTree(expanded);
  if (!tree.nodes.length) return { count: 0, bad: stats.bad };
  const cx = makeContext(tree);
  cx.wanted = new Set();
  for (const n of tree.nodes) await prepare(n, cx);
  // Названия могли смениться на заголовки из файлов — сортируем заново
  const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  const resort = (list) => { list.sort(byTitle); list.forEach((n) => resort(n.children)); };
  resort(tree.roots);
  for (const e of cx.wanted) {
    try { cx.assetNames.set(e, await store.api.saveAsset(await e.read(), extOf(e.path).replace('jpeg', 'jpg'))); } catch { /* картинку пропускаем */ }
  }

  // Сначала создаём все страницы, чтобы ссылки между ними можно было превратить в настоящие
  let roots = tree.roots;
  if (roots.length > 1) roots = [{ folder: true, path: '', title: name || t('imp.title', { date: today() }), children: roots, container: true }];
  const made = [];
  const create = (n, parent) => {
    n.page = { blocks: [] };
    n.id = store.createPage(parent, { title: n.title, ...(n.icon && { icon: n.icon }), open: false }, n.page);
    made.push(n);
    n.children.forEach((c) => create(c, n.id));
  };
  roots.forEach((n) => create(n, parentId));

  for (const n of made) {
    const blocks = contentOf(n, cx);
    n.page.blocks = blocks.length ? blocks : [{ id: uid(), type: 'p', html: '' }];
    // Порядок вложенных страниц — как у ссылок на них в тексте (так их расставил Notion)
    const order = blocks.filter((b) => b.type === 'page').map((b) => b.page);
    const meta = store.meta(n.id);
    if (order.length && meta) meta.children = [...order.filter((id) => meta.children.includes(id)), ...meta.children.filter((id) => !order.includes(id))];
    store.touch(n.id, n.page);
  }
  if (roots[0]) store.setMeta(roots[0].id, { open: true });
  store.touchIndex();
  return { count: made.length - (roots[0]?.container ? 1 : 0), first: roots[0]?.id, bad: stats.bad };
}

/* ───────────── Откуда берём файлы ───────────── */

export function fileEntries(files) {
  return [...files].map((f) => ({
    path: (f.webkitRelativePath || f.name).replace(/\\/g, '/'),
    read: async () => new Uint8Array(await f.arrayBuffer()),
    top: !f.webkitRelativePath,
  }));
}

export function pickFiles(folder) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (folder) input.webkitdirectory = true; else input.accept = ACCEPT;
    input.onchange = () => resolve(fileEntries(input.files));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

// Перетаскивание: папки читаем рекурсивно (записи нужно взять сразу, пока событие живо)
export function droppedEntries(dt) {
  const roots = [...(dt.items || [])].filter((it) => it.kind === 'file').map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  const files = [...(dt.files || [])];
  return async () => {
    if (!roots.length) return fileEntries(files);
    const out = [];
    const readDir = (dirEntry) => new Promise((res) => {
      const reader = dirEntry.createReader(), all = [];
      const next = () => reader.readEntries((list) => { if (!list.length) res(all); else { all.push(...list); next(); } }, () => res(all));
      next();
    });
    const visit = async (en, top) => {
      if (en.isFile) {
        const file = await new Promise((res) => en.file(res, () => res(null)));
        if (file) out.push({ path: en.fullPath.replace(/^\/+/, ''), read: async () => new Uint8Array(await file.arrayBuffer()), top });
      } else if (en.isDirectory) for (const c of await readDir(en)) await visit(c, false);
    };
    for (const r of roots) await visit(r, true);
    return out;
  };
}

export const isImportable = (name) => DOC_EXT.has(extOf(name)) || extOf(name) === 'zip';

// Общая точка входа для интерфейса: прогресс, итог и переход на импортированное
export async function runImport(getEntries, app, opts = {}) {
  let close = () => {};
  try {
    const entries = await getEntries();
    if (!entries.length) return;
    close = toast(t('imp.busy'), { ms: 600000 });
    const name = entries.length === 1 && entries[0].top ? cleanTitle(stemOf(entries[0].path)) : opts.name;
    const res = await importEntries(entries, { parentId: opts.parentId || null, name });
    close();
    if (!res.count) { toast(t(res.bad ? 'imp.badZip' : 'imp.none')); return; }
    if (res.bad) toast(t('imp.badZip'));
    await store.flush();
    opts.onDone?.();
    toast(tn('imp.done', res.count), { icon: 'check' });
    if (res.first) app.navigate({ type: 'page', id: res.first });
  } catch (err) {
    close();
    console.error(err);
    toast(t('imp.failed'));
  }
}

// Импорт из Notion: короткая инструкция, как выгрузить zip, и кнопка выбора
function notionGuide(app, opts) {
  const steps = ['imp.n1', 'imp.n2', 'imp.n3', 'imp.n4'];
  const m = modal([
    h('div', { class: 'ng-head' }, h('span', { class: 'ng-logo' }, 'N'), h('span', { class: 'ng-arrow', html: icon('arrowRight', 16) }), h('span', { class: 'ng-logo ng-l' }, 'L')),
    h('h3', { class: 'ng-title' }, t('imp.notionTitle')),
    h('ol', { class: 'ng-steps' }, steps.map((k) => h('li', null, t(k)))),
    h('div', { class: 'ng-note' }, t('imp.notionNote')),
    h('div', { class: 'confirm-row' },
      h('button', { class: 'btn', onclick: () => m.close() }, t('cancel')),
      h('button', { class: 'btn btn-primary', onclick: () => { m.close(); runImport(() => pickFiles(false), app, opts); } }, t('imp.notionPick'))),
  ], { class: 'notion-guide' });
}

export const importItems = (app, opts = {}) => [
  { icon: 'download', label: t('imp.notion'), onClick: () => notionGuide(app, opts) },
  { icon: 'page', label: t('imp.files'), onClick: () => runImport(() => pickFiles(false), app, opts) },
  { icon: 'folder', label: t('imp.folder'), onClick: () => runImport(() => pickFiles(true), app, opts) },
];

// keep: меню открывается поверх окна настроек и не должно его закрывать
export const importMenu = (anchor, app, opts) => menu(anchor, importItems(app, opts), { keep: true, class: 'over-modal' });
