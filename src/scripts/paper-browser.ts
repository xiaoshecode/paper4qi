// 文献浏览器核心（vanilla TS，无框架）
// 挂载约定：<div id="browser" data-source="qce|tqe"> + 一组静态工具条节点（见 PaperBrowser.astro）
// 职责：载入数据、筛选、分批高亮渲染、分享筛选及管理本机收藏与引文。
// 双语：当前语言取 <html data-lang>，切换时由 SiteHeader 派发 window 事件 'p4q:langchange'（detail = 'zh' | 'en'）
import { CATEGORIES, CAT_ZH } from '../data/meta';
import { esc, hasHit, hl, parseTerms } from './highlight';
import type { BrowserState, DataFile, Paper } from './types';

const BATCH = 60; // 每批渲染条数
const DEBOUNCE = 100; // 搜索输入防抖（ms）
const BOOKMARKS_KEY = 'p4q-bookmarks';
const DENSITY_KEY = 'p4q-density';
const STAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9L12 3Z" /></svg>';
const COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>';

/** qce26 条目中文说明的固定前缀；en 模式下展示时替换为 T.en.qce26Prefix */
const QCE26_ZH_PREFIX = 'QCE26 官方日程';

type Lang = 'zh' | 'en';

interface Dict {
  /** 搜索框 placeholder / aria-label（属性无法用 span 承载，由 JS 设置） */
  searchPh: string;
  searchAria: string;
  csvTitle: string;
  bibTitle: string;
  bookmarkFilterTitle: string;
  /** chips */
  all: string;
  allCats: string;
  /** 统计行（模板：{n} / {m}） */
  showCount: string;
  hiddenFM: string;
  keyword: string;
  yearLabel: string;
  catLabel: string;
  catJoin: string;
  includeFM: string;
  bookmarked: string;
  /** 卡片 */
  fmBadge: string;
  award: string;
  session: string;
  pages: string;
  bookmarkAria: string;
  bookmarkAdd: string;
  bookmarkRemove: string;
  copyBib: string;
  copyBibAria: string;
  copied: string;
  cited: string;
  absEn: string;
  summaryZh: string;
  qce26Prefix: string;
  /** 状态提示 */
  empty: string;
  noBookmarks: string;
  noBookmarkMatches: string;
  storageUnavailable: string;
  loading: string;
  loadingMeta: string;
  loadFail: string;
  metaUnavailable: string;
  /** CSV 表头（列顺序与数据行严格一致，仅列名本地化） */
  csvHead: string[];
}

/** 双语字符串字典：所有界面文案集中在此，新增语言只需补一份 */
const T: Record<Lang, Dict> = {
  zh: {
    searchPh: '搜索标题、作者、摘要、DOI…',
    searchAria: '搜索文献（标题、作者、中文说明、摘要、DOI、arXiv、标签或会议；多个关键词用空格分隔）',
    csvTitle: '导出当前筛选结果为 CSV',
    bibTitle: '导出当前筛选结果为 BibTeX',
    bookmarkFilterTitle: '只显示当前文献库中收藏的条目；收藏保存在此浏览器',
    all: '全部',
    allCats: '全部类别',
    showCount: '显示 <b>{n}</b> 条（论文 <b>{m}</b> 篇）',
    hiddenFM: '已隐藏前置页 <b>{n}</b> 条',
    keyword: '关键词：{v}',
    yearLabel: '年份 {v}',
    catLabel: '方向 {v}',
    catJoin: '、',
    includeFM: '包含前置页',
    bookmarked: '仅收藏条目',
    fmBadge: '前置页',
    award: '获奖 #{n}',
    session: '分会：',
    pages: '{v} 页',
    bookmarkAria: '收藏：{title}',
    bookmarkAdd: '添加到收藏',
    bookmarkRemove: '取消收藏',
    copyBib: '复制 BibTeX',
    copyBibAria: '复制 BibTeX：{title}',
    copied: '已复制 ✓',
    cited: '被引 {n}',
    absEn: '英文摘要',
    summaryZh: '中文说明',
    qce26Prefix: QCE26_ZH_PREFIX,
    empty: '没有匹配的文献。试试减少关键词或清除部分筛选条件。',
    noBookmarks: '当前文献库还没有收藏。退出收藏视图，点击文献卡片上的星标即可收藏。',
    noBookmarkMatches: '没有收藏符合当前条件，试试减少筛选。',
    storageUnavailable: '此浏览器未能保存设置，变更仅在当前页面有效。',
    loading: '正在加载文献数据…',
    loadingMeta: '正在加载…',
    loadFail: '数据加载失败：{msg} · 请稍后刷新重试',
    metaUnavailable: '数据不可用',
    csvHead: [
      '序号', '来源', '来源编号', '年份', '标题', '作者', 'DOI', 'arXiv',
      '类别', '类别中文名', '标签', '会议期刊', '页码', '被引',
      '前置页', 'Track', 'Session', '日期', '时间', '获奖', '中文说明', '摘要',
    ],
  },
  en: {
    searchPh: 'Search title, authors, abstract, DOI…',
    searchAria: 'Search papers (title, authors, summary, abstract, DOI, arXiv, tags or venue; separate terms with spaces)',
    csvTitle: 'Export current results as CSV',
    bibTitle: 'Export current results as BibTeX',
    bookmarkFilterTitle: 'Show only papers saved in this collection; bookmarks are stored in this browser',
    all: 'All',
    allCats: 'All categories',
    showCount: 'Showing <b>{n}</b> records (<b>{m}</b> papers)',
    hiddenFM: '<b>{n}</b> front-matter records hidden',
    keyword: 'Search: {v}',
    yearLabel: 'Year {v}',
    catLabel: 'Category {v}',
    catJoin: ', ',
    includeFM: 'Include front matter',
    bookmarked: 'Saved only',
    fmBadge: 'Front matter',
    award: 'Award #{n}',
    session: 'Session: ',
    pages: 'pp. {v}',
    bookmarkAria: 'Bookmark: {title}',
    bookmarkAdd: 'Add bookmark',
    bookmarkRemove: 'Remove bookmark',
    copyBib: 'Copy BibTeX',
    copyBibAria: 'Copy BibTeX: {title}',
    copied: 'Copied ✓',
    cited: 'Cited {n}',
    absEn: 'English abstract',
    summaryZh: 'Chinese summary',
    qce26Prefix: 'QCE26 schedule',
    empty: 'No matching papers. Try fewer keywords or clear some filters.',
    noBookmarks: 'No saved papers in this collection yet. Leave the saved view and select a star on any paper to save it.',
    noBookmarkMatches: 'No saved papers match these filters. Try removing some filters.',
    storageUnavailable: 'This browser could not save the setting. The change only applies to this page.',
    loading: 'Loading papers…',
    loadingMeta: 'Loading…',
    loadFail: 'Failed to load data: {msg} · please refresh and retry',
    metaUnavailable: 'Data unavailable',
    csvHead: [
      'Index', 'Source', 'Source ID', 'Year', 'Title', 'Authors', 'DOI', 'arXiv',
      'Category', 'Category (zh)', 'Tags', 'Venue', 'Pages', 'Cited',
      'Front matter', 'Track', 'Session', 'Day', 'Time', 'Award',
      'Chinese summary', 'Abstract',
    ],
  },
};

/** 当前语言：以 <html data-lang> 为准，默认 zh */
let lang: Lang = document.documentElement.dataset.lang === 'en' ? 'en' : 'zh';

/** 简单模板填充：{key} → vars[key] */
function fmt(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}

/** Paper → 检索用小写 haystack 的懒构建缓存（不污染数据对象本身） */
const HAY = new WeakMap<Paper, string>();
/** 类别色板合法 key，非法 category 回落到 OTHER */
const CAT_KEYS = new Set(CATEGORIES.map((c) => c.key));
/** 类别英文名（复用已 import 的 CATEGORIES，不额外增加 bundle） */
const CAT_EN: Record<string, string> = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.en]));

/** 类别名按当前语言取（zh 用 CAT_ZH，en 用 CATEGORIES 的 en 字段） */
function catName(key: string): string {
  return lang === 'en' ? (CAT_EN[key] ?? key) : (CAT_ZH[key] ?? key);
}

/** 中文说明是否为占位（空或「【待补充】」）：这类文本不作为折叠内容渲染 */
function isPlaceholderZh(z: string): boolean {
  return !z.trim() || z.includes('待补充');
}

/** 展示用中文说明：en 模式下把 qce26 的固定前缀本地化为 QCE26 schedule */
function zhText(p: Paper): string {
  const z = p.zh ?? '';
  if (lang === 'en' && z.startsWith(QCE26_ZH_PREFIX)) {
    return T.en.qce26Prefix + z.slice(QCE26_ZH_PREFIX.length);
  }
  return z;
}

function must<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`[paper-browser] 缺少 DOM 节点 #${id}`);
  return el as T;
}

/** 标题链接：DOI 优先，其次 arXiv abs，都没有则纯文本 */
function arxivId(value: string | null): string | undefined {
  return value?.trim().replace(/^(?:arxiv:\s*|https?:\/\/(?:www\.)?arxiv\.org\/abs\/)/i, '') || undefined;
}

function paperUrl(p: Paper): string | null {
  if (p.doi?.trim()) return `https://doi.org/${p.doi.trim().split('/').map(encodeURIComponent).join('/')}`;
  const ax = arxivId(p.arxiv);
  return ax ? `https://arxiv.org/abs/${ax.split('/').map(encodeURIComponent).join('/')}` : null;
}

/** 检索用文本：title+authors+zh+abstract+doi+arxiv+tags+venue+session，小写拼接后缓存
 *  注意：检索与语言无关（两种语言的全部字段都参与），保证切换语言不改变命中集合 */
function haystack(p: Paper): string {
  const cached = HAY.get(p);
  if (cached !== undefined) return cached;
  const text = [
    p.title,
    p.authors.join(' '),
    p.zh,
    p.abstract ?? '',
    p.doi ?? '',
    p.arxiv ?? '',
    p.tags.join(' '),
    p.venue,
    p.session ?? '',
  ]
    .join(' ')
    .toLowerCase();
  HAY.set(p, text);
  return text;
}

function readPreference(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writePreference(key: string, value: string): boolean {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

function decodeBookmarks(raw: string | null): Set<string> {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(value)) return new Set(value.filter((id): id is string => typeof id === 'string'));
  } catch { /* Ignore a preference with an invalid format. */ }
  return new Set();
}

const TEX_ESCAPE: Record<string, string> = {
  '\\': '\\textbackslash{}', '{': '\\textbraceleft{}', '}': '\\textbraceright{}', '#': '\\#', '$': '\\$', '%': '\\%',
  '&': '\\&', '_': '\\_', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}',
};

function bibText(value: string): string {
  return value.replace(/[\\{}#$%&_^~]/g, (c) => TEX_ESCAPE[c] ?? c).replace(/\s+/g, ' ');
}

/** Only pass through balanced, recognized inline notation in the source headings. */
function isMath(value: string): boolean {
  if (!/^(?:[\w\s.,:;(){}\[\]+*/=<>|^-]|\\(?:!|(?:boldsymbol|cdot|geq|infty|mathbb|varepsilon)\b))+$/.test(value)) return false;
  let depth = 0;
  for (const c of value) {
    if (c === '{') depth++;
    else if (c === '}' && --depth < 0) return false;
  }
  return depth === 0;
}

function bibTitle(value: string): string {
  return value.trim().replace(/\s+/g, ' ').split(/(\$[^$]+\$)/g)
    .map((part, i) => i % 2 && isMath(part.slice(1, -1)) ? part : bibText(part))
    .join('');
}

function citation(p: Paper): string {
  const doi = p.doi?.trim();
  const arxiv = arxivId(p.arxiv);
  const schedule = p.source === 'qce26' && !doi;
  const journal = p.source === 'tqe' ? /^IEEE TQE(?: Vol\.(\d+))?$/.exec(p.venue) : null;
  const lastName = p.authors[0]?.trim().split(/\s+/).pop()?.normalize('NFKD').replace(/[^a-zA-Z0-9]/g, '') || 'paper';
  // Derive the suffix from the stable record ID, so similar titles do not collide.
  const id = p.id.replace(/[^a-zA-Z0-9.-]/gu, (char) => `_${char.codePointAt(0)?.toString(16)}_`);
  const fields: (readonly [string, string | null | undefined])[] = [
    ['title', `{${bibTitle(p.title)}}`],
    ['author', p.authors.map((name) => {
      const escaped = bibText(name.trim());
      return /\sand\s/i.test(name) ? `{${escaped}}` : escaped;
    }).filter(Boolean).join(' and ')],
    ['year', String(p.year)],
    ...(p.source === 'tqe' && !p.front_matter ? [
      ['journal', journal ? 'IEEE Transactions on Quantum Engineering' : bibText(p.venue)],
      ['volume', journal?.[1]],
    ] as const : schedule || p.front_matter ? [
      ['howpublished', bibText(p.venue)],
      ['note', schedule ? 'Conference program listing; publication not confirmed' : undefined],
    ] as const : [['booktitle', bibText(p.venue)]] as const),
    ['pages', p.pages ? bibText(p.pages.replace(/(\w)\s*[-–—]+\s*(?=\w)/g, '$1--')) : undefined],
    ['doi', doi ? bibText(doi) : undefined],
    ['eprint', arxiv ? bibText(arxiv) : undefined],
    ['archivePrefix', arxiv ? 'arXiv' : undefined],
    ['url', paperUrl(p)],
  ];
  const type = p.front_matter || schedule ? 'misc' : p.source === 'tqe' ? 'article' : 'inproceedings';
  const content = fields.filter(([, v]) => v).map(([key, value]) => `  ${key} = {${value}}`).join(',\n');
  return `@${type}{${lastName}${p.year}_${id},\n${content}\n}`;
}

function download(contents: string, mime: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function main(): void {
  const root = document.getElementById('browser');
  if (!root) return; // 非浏览器页面
  const mount: HTMLElement = root;

  const source = mount.dataset.source === 'tqe' ? 'tqe' : 'qce';
  const el = {
    q: must<HTMLInputElement>('b-q'),
    fm: must<HTMLInputElement>('b-fm'),
    csv: must<HTMLButtonElement>('b-csv'),
    bib: must<HTMLButtonElement>('b-bib'),
    bookmarked: must<HTMLButtonElement>('b-bookmarked'),
    filters: must<HTMLDetailsElement>('b-filters'),
    bookmarkCount: must<HTMLElement>('b-bookmark-count'),
    density: must<HTMLButtonElement>('b-density'),
    active: must<HTMLElement>('b-active'),
    activeList: must<HTMLElement>('b-active-list'),
    reset: must<HTMLButtonElement>('b-reset'),
    toast: must<HTMLElement>('b-toast'),
    citationDialog: must<HTMLDialogElement>('b-citation-dialog'),
    citationText: must<HTMLTextAreaElement>('b-citation-text'),
    bar: mount.querySelector<HTMLElement>('.browser-bar')!,
    years: must<HTMLElement>('b-years'),
    cats: must<HTMLElement>('b-cats'),
    list: must<HTMLElement>('b-list'),
    loading: must<HTMLElement>('b-loading'),
    sentinel: must<HTMLElement>('b-sentinel'),
    metaCount: must<HTMLElement>('b-meta-count'),
  };

  // ---------- 状态 ----------
  const state: BrowserState = { q: '', years: new Set(), cats: new Set(), hideFM: true, bookmarkedOnly: false };
  let bookmarks = decodeBookmarks(readPreference(BOOKMARKS_KEY));
  let savedCount = 0;
  let compact = readPreference(DENSITY_KEY) === 'compact';
  let byId = new Map<string, Paper>();
  let all: Paper[] = [];
  let results: Paper[] = [];
  let terms: string[] = [];
  let cursor = 0;
  let timer: number | undefined;
  let composing = false;
  let toastTimer: number | undefined;
  let toastKind: 'copied' | 'storageUnavailable' | undefined;
  let loadState: 'loading' | 'ok' | 'err' = 'loading';
  let loadErr = '';

  // ---------- URL hash 同步 ----------
  // 形式：#q=ldpc&y=2024,2025&c=QEC,ALG&fm=0（仅写入非默认项，便于分享）
  // 注意：hash 格式与语言无关，切语言不重写 hash
  function readHash(): boolean {
    const fragment = location.hash.slice(1);
    const sp = new URLSearchParams(fragment);
    // Site-local anchors do not describe browser state.
    if (fragment && !['q', 'y', 'c', 'fm'].some((key) => sp.has(key))) return false;
    state.q = sp.get('q') ?? '';
    state.years = new Set((sp.get('y') ?? '').split(',').map((value) => value.trim())
      .filter(Boolean).map(Number).filter(Number.isFinite));
    state.cats = new Set((sp.get('c') ?? '').split(',').map((value) => value.trim()).filter(Boolean));
    state.hideFM = sp.get('fm') !== '0';
    return true;
  }

  function syncFields(): void {
    el.q.value = state.q;
    el.fm.checked = state.hideFM;
  }

  function syncHash(): void {
    const sp = new URLSearchParams();
    if (state.q) sp.set('q', state.q);
    if (state.years.size) sp.set('y', [...state.years].sort((a, b) => a - b).join(','));
    if (state.cats.size) {
      // 按 CATEGORIES 顺序输出，链接可读且稳定
      const ordered = CATEGORIES.filter((c) => state.cats.has(c.key)).map((c) => c.key);
      sp.set('c', [...ordered, ...[...state.cats].filter((key) => !CAT_KEYS.has(key))].join(','));
    }
    if (!state.hideFM) sp.set('fm', '0');
    const qs = sp.toString().replaceAll('%2C', ','); // 逗号保持字面量，避免 %2C 噪声
    const hash = qs ? `#${qs}` : '';
    if (location.hash !== hash) history.replaceState(history.state, '', `${location.pathname}${location.search}${hash}`);
  }

  // ---------- 筛选 ----------
  /** ignoreFM=true 时跳过「只看论文」（用于统计被折叠的前置页条数） */
  function matches(p: Paper, ignoreFM = false): boolean {
    if (!ignoreFM && state.hideFM && p.front_matter) return false;
    if (state.bookmarkedOnly && !bookmarks.has(p.id)) return false;
    if (state.years.size && !state.years.has(p.year)) return false;
    if (state.cats.size && !state.cats.has(p.category)) return false;
    if (terms.length) {
      const hay = haystack(p);
      for (const t of terms) if (!hay.includes(t)) return false;
    }
    return true;
  }

  // ---------- 卡片模板 ----------
  function bookmarkAttributes(p: Paper): { name: string; title: string; pressed: string } {
    const L = T[lang];
    const saved = bookmarks.has(p.id);
    return {
      name: fmt(L.bookmarkAria, { title: p.title }),
      title: saved ? L.bookmarkRemove : L.bookmarkAdd,
      pressed: String(saved),
    };
  }

  function card(p: Paper, idx: number): string {
    const L = T[lang];
    const catKey = CAT_KEYS.has(p.category) ? p.category : 'OTHER';
    const url = paperUrl(p);
    const titleHtml = hl(p.title, terms);
    const title = url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${titleHtml}</a>` : titleHtml;
    const bookmark = bookmarkAttributes(p);
    const badges = [
      p.source === 'qce26' && p.best ? `<span class="paper-badge">${esc(fmt(L.award, { n: p.best }))}</span>` : '',
      p.front_matter ? `<span class="paper-badge gray">${esc(L.fmBadge)}</span>` : '',
    ].join('');

    const authors = p.authors.length ? `<div class="paper-authors">${hl(p.authors.join(', '), terms)}</div>` : '';

    // 中文优先展示创新点，英文优先展示摘要；紧凑视图中搜索命中的内容仍自动展开。
    const zh = zhText(p);
    const summary = isPlaceholderZh(zh) ? null : { label: L.summaryZh, value: zh, language: 'zh-CN' };
    const abstract = p.abstract ? { label: L.absEn, value: p.abstract, language: 'en' } : null;
    const preferred = lang === 'en' ? abstract : summary;
    const alternate = lang === 'en' ? summary : abstract;
    const primary = preferred ?? alternate;
    const secondary = preferred ? alternate : null;
    const primaryHit = primary && hasHit(primary.value, terms);
    const desc = primary ?
      `<details class="paper-desc"${primaryHit ? ' data-hit' : ''}${!compact || primaryHit ? ' open' : ''}>` +
      `<summary>${esc(primary.label)}</summary><p class="paper-zh" lang="${primary.language}">${hl(primary.value, terms)}</p></details>` : '';
    const extra = secondary ?
      `<details class="paper-abs"${hasHit(secondary.value, terms) ? ' open' : ''}>` +
      `<summary>${esc(secondary.label)}</summary><p lang="${secondary.language}">${hl(secondary.value, terms)}</p></details>` : '';

    const meta: string[] = [];
    if (p.venue) meta.push(hl(p.venue, terms));
    if (p.pages) meta.push(esc(fmt(L.pages, { v: p.pages })));
    if (p.cited_by != null) meta.push(esc(fmt(L.cited, { n: p.cited_by })));
    for (const t of p.tags.slice(0, 5)) meta.push(`#${hl(t, terms)}`);
    if (p.source === 'qce26') {
      if (p.session) meta.push(`${esc(L.session)}${hl(p.session, terms)}`);
      if (p.track) meta.push(esc(p.track));
      const when = [p.day, p.time].filter(Boolean).join(' · ');
      if (when) meta.push(esc(when));
    }
    const metaHtml = meta.length ? `<div class="paper-meta">${meta.map((m) => `<span>${m}</span>`).join('')}</div>` : '';

    return `<article class="paper-item${p.front_matter ? ' fm' : ''}" data-paper-id="${esc(p.id)}">` +
      `<div class="paper-top"><div class="paper-kickers">` +
      `<span class="paper-idx" aria-hidden="true">#${idx}</span>` +
      `<span class="paper-yr">${p.year}</span>` +
      `<span class="paper-cat" style="--paper-color:var(--c-${catKey})"><span class="dot"></span>${esc(catName(catKey))}</span>${badges}</div>` +
      `<div class="paper-actions"><button class="paper-action paper-copy" type="button" data-action="copy"` +
      ` aria-label="${esc(fmt(L.copyBibAria, { title: p.title }))}" title="${esc(L.copyBib)}">${COPY}<span>BibTeX</span></button>` +
      `<button class="paper-action paper-star" type="button" data-action="bookmark" aria-pressed="${bookmark.pressed}"` +
      ` aria-label="${esc(bookmark.name)}" title="${esc(bookmark.title)}">${STAR}</button></div></div>` +
      `<h2 class="paper-title" lang="en">${title}</h2>${authors}${desc}${extra}${metaHtml}</article>`;
  }

  // ---------- 渲染（分批 + 触底追加） ----------
  function renderMore(amount = BATCH): void {
    if (cursor >= results.length) return;
    const start = cursor;
    const next = results.slice(start, start + amount);
    cursor += next.length;
    let html = '';
    for (let i = 0; i < next.length; i++) {
      const p = next[i];
      if (p) html += card(p, start + i + 1);
    }
    el.list.insertAdjacentHTML('beforeend', html);
  }

  function render(amount = BATCH): void {
    el.list.replaceChildren();
    cursor = 0;
    if (results.length) {
      renderMore(amount);
    } else {
      const L = T[lang];
      const message = state.bookmarkedOnly ? (savedCount ? L.noBookmarkMatches : L.noBookmarks) : L.empty;
      el.list.innerHTML = `<div class="empty-state">${esc(message)}</div>`;
    }
  }

  // ---------- 统计与筛选摘要 ----------
  function updateMeta(): void {
    const L = T[lang];
    const total = results.length;
    let paperCount = 0;
    for (const p of results) if (!p.front_matter) paperCount++;
    let html = fmt(L.showCount, { n: total, m: paperCount });
    if (state.hideFM) {
      let hidden = 0;
      for (const p of all) if (p.front_matter && matches(p, true)) hidden++;
      if (hidden) html += ` · ${fmt(L.hiddenFM, { n: hidden })}`;
    }
    el.metaCount.innerHTML = html;
    el.csv.disabled = el.bib.disabled = !total;
  }

  function updateSummary(): void {
    const L = T[lang];
    const parts: string[] = [];
    if (state.q.trim()) parts.push(fmt(L.keyword, { v: state.q.trim() }));
    if (state.years.size) parts.push(fmt(L.yearLabel, { v: [...state.years].sort((a, b) => a - b).join(' / ') }));
    if (state.cats.size) parts.push(fmt(L.catLabel, { v: [...state.cats].map(catName).join(L.catJoin) }));
    if (!state.hideFM) parts.push(L.includeFM);
    if (state.bookmarkedOnly) parts.push(L.bookmarked);
    mount.toggleAttribute('data-has-filters', parts.length > 0);
    el.active.hidden = parts.length === 0;
    el.activeList.replaceChildren(...parts.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
  }

  function updateBookmarkCount(): void {
    savedCount = all.reduce((n, p) => n + Number(bookmarks.has(p.id)), 0);
    el.bookmarkCount.textContent = String(savedCount);
  }

  function syncBookmarkButton(button: HTMLButtonElement, p: Paper): void {
    const attr = bookmarkAttributes(p);
    button.title = attr.title;
    button.setAttribute('aria-pressed', attr.pressed);
  }

  // ---------- 筛选 chips（数据加载后 / 切语言时构建，选中态由 syncChipUI 恢复） ----------
  function buildChips(): void {
    const L = T[lang];
    const yearCount = new Map<number, number>();
    const catCount = new Map<string, number>();
    let total = 0;
    for (const p of all) {
      if (p.front_matter) continue;
      total++;
      yearCount.set(p.year, (yearCount.get(p.year) ?? 0) + 1);
      catCount.set(p.category, (catCount.get(p.category) ?? 0) + 1);
    }

    const yButtons = [...yearCount.keys()]
      .sort((a, b) => a - b)
      .map(
        (y) =>
          `<button class="chip" type="button" data-year="${y}">${y} <span class="cnt">${yearCount.get(y)}</span></button>`,
      );
    el.years.innerHTML =
      `<button class="chip on" type="button" data-all="y">${esc(L.all)} <span class="cnt">${total}</span></button>` +
      yButtons.join('');

    // 13 类固定顺序全量展示（含计数 0 的类别，保持色板与 meta.ts 一致）
    const cButtons = CATEGORIES.map(
      (c) =>
        `<button class="chip" type="button" data-cat="${esc(c.key)}">` +
        `<span class="dot" style="background:var(--c-${esc(c.key)})"></span>${esc(catName(c.key))} ` +
        `<span class="cnt">${catCount.get(c.key) ?? 0}</span></button>`,
    );
    el.cats.innerHTML =
      `<button class="chip on" type="button" data-all="c">${esc(L.allCats)} <span class="cnt">${total}</span></button>` +
      cButtons.join('');
  }

  function syncChipUI(): void {
    for (const btn of el.years.querySelectorAll<HTMLButtonElement>('.chip')) {
      const y = btn.dataset.year;
      const on = y ? state.years.has(Number(y)) : state.years.size === 0;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    for (const btn of el.cats.querySelectorAll<HTMLButtonElement>('.chip')) {
      const c = btn.dataset.cat;
      const on = c ? state.cats.has(c) : state.cats.size === 0;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }

  // ---------- 静态工具条文案（属性类无法用 .i18n-zh/.i18n-en span 承载） ----------
  function setStaticTexts(): void {
    const L = T[lang];
    el.q.placeholder = L.searchPh;
    el.q.setAttribute('aria-label', L.searchAria);
    el.csv.title = L.csvTitle;
    el.bib.title = L.bibTitle;
    el.bookmarked.title = L.bookmarkFilterTitle;
    if (toastKind) el.toast.textContent = L[toastKind];
    if (loadState === 'loading') {
      el.loading.textContent = L.loading;
      el.metaCount.textContent = L.loadingMeta;
    } else if (loadState === 'err') {
      el.loading.textContent = fmt(L.loadFail, { msg: loadErr });
      el.metaCount.textContent = L.metaUnavailable;
    }
  }

  // ---------- 主流程 ----------
  function apply({ writeHash = true, keepRendered = false }: { writeHash?: boolean; keepRendered?: boolean } = {}): void {
    terms = parseTerms(state.q);
    syncChipUI();
    updateSummary();
    el.bookmarked.setAttribute('aria-pressed', String(state.bookmarkedOnly));
    if (loadState === 'ok') {
      results = all.filter((p) => matches(p));
      render(keepRendered ? Math.max(cursor, BATCH) : BATCH);
      updateMeta();
    }
    if (writeHash) syncHash();
  }

  function readSearch(): boolean {
    window.clearTimeout(timer);
    if (composing || el.q.value === state.q) return false;
    state.q = el.q.value;
    return true;
  }

  function schedule(): void {
    window.clearTimeout(timer);
    if (composing) return;
    timer = window.setTimeout(() => { if (readSearch()) apply(); }, DEBOUNCE);
  }

  function notify(kind: NonNullable<typeof toastKind>): void {
    window.clearTimeout(toastTimer);
    toastKind = kind;
    el.toast.textContent = T[lang][kind];
    toastTimer = window.setTimeout(() => {
      toastKind = undefined;
      el.toast.textContent = '';
    }, 2800);
  }

  function syncDensity(updateCards = false): void {
    mount.dataset.density = compact ? 'compact' : 'comfortable';
    el.density.setAttribute('aria-pressed', String(compact));
    if (updateCards) {
      for (const details of el.list.querySelectorAll<HTMLDetailsElement>('.paper-desc')) {
        details.open = !compact || details.hasAttribute('data-hit');
      }
    }
  }

  /** 切换语言不改动筛选，不丢失已显示的条目数。 */
  function relang(): void {
    if (loadState === 'ok') {
      buildChips();
      syncChipUI();
      render(Math.max(cursor, BATCH));
      updateMeta();
    }
    setStaticTexts();
    updateSummary();
  }

  async function load(): Promise<void> {
    const url = `${import.meta.env.BASE_URL}data/${source}.json`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as DataFile;
      all = Array.isArray(data.papers) ? data.papers : [];
      byId = new Map(all.map((p) => [p.id, p]));
      loadState = 'ok';
      buildChips();
      updateBookmarkCount();
      const queryChanged = readSearch();
      apply({ writeHash: queryChanged });
      el.loading.remove();
      el.bookmarked.disabled = false;
    } catch (err) {
      loadState = 'err';
      loadErr = err instanceof Error ? err.message : String(err);
      el.loading.className = 'empty-state';
      setStaticTexts();
    }
  }

  // ---------- 事件 ----------
  el.q.addEventListener('input', schedule);
  el.q.addEventListener('compositionstart', () => { composing = true; window.clearTimeout(timer); });
  el.q.addEventListener('compositionend', () => { composing = false; schedule(); });
  el.fm.addEventListener('change', () => {
    readSearch();
    state.hideFM = el.fm.checked;
    apply();
  });

  el.reset.addEventListener('click', () => {
    window.clearTimeout(timer);
    state.q = '';
    state.years.clear();
    state.cats.clear();
    state.hideFM = true;
    state.bookmarkedOnly = false;
    syncFields();
    apply();
    el.q.focus();
  });

  el.years.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.chip');
    if (!btn) return;
    if (btn.dataset.all === 'y') state.years.clear();
    else {
      const y = Number(btn.dataset.year);
      if (Number.isFinite(y)) {
        if (state.years.has(y)) state.years.delete(y);
        else state.years.add(y);
      }
    }
    readSearch();
    apply();
  });

  el.cats.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.chip');
    if (!btn) return;
    if (btn.dataset.all === 'c') state.cats.clear();
    else {
      const c = btn.dataset.cat;
      if (c) {
        if (state.cats.has(c)) state.cats.delete(c);
        else state.cats.add(c);
      }
    }
    readSearch();
    apply();
  });

  el.bookmarked.addEventListener('click', () => {
    state.bookmarkedOnly = !state.bookmarkedOnly;
    apply({ writeHash: readSearch() });
    // When the button is pinned we may be far below the new first result.
    if (el.bar.getBoundingClientRect().top > mount.getBoundingClientRect().top + 1) {
      mount.scrollIntoView({ behavior: 'instant' });
    }
  });

  el.density.addEventListener('click', () => {
    compact = !compact;
    syncDensity(true);
    if (!writePreference(DENSITY_KEY, compact ? 'compact' : 'comfortable')) notify('storageUnavailable');
  });

  // Per-card actions use one listener even when more papers are rendered.
  el.list.addEventListener('click', async (ev) => {
    const button = (ev.target as Element).closest<HTMLButtonElement>('button[data-action]');
    const id = button?.closest<HTMLElement>('[data-paper-id]')?.dataset.paperId;
    const paper = id ? byId.get(id) : undefined;
    if (!button || !paper) return;
    if (button.dataset.action === 'copy') {
      const text = citation(paper);
      try {
        await navigator.clipboard.writeText(text);
        notify('copied');
      } catch {
        el.citationText.value = text;
        if (!el.citationDialog.open) el.citationDialog.showModal();
        el.citationText.select();
      }
    } else {
      const previouslySaved = bookmarks.has(paper.id);
      if (previouslySaved) bookmarks.delete(paper.id);
      else bookmarks.add(paper.id);
      if (!writePreference(BOOKMARKS_KEY, JSON.stringify([...bookmarks]))) notify('storageUnavailable');
      updateBookmarkCount();
      if (state.bookmarkedOnly) {
        const oldIndex = results.indexOf(paper);
        const needsFocus = document.activeElement === button;
        apply({ writeHash: readSearch(), keepRendered: true });
        if (needsFocus) {
          const nextIndex = Math.min(oldIndex, cursor - 1);
          const next = el.list.children[nextIndex]?.querySelector<HTMLButtonElement>('.paper-star');
          (next ?? el.bookmarked).focus();
        }
      } else {
        syncBookmarkButton(button, paper);
      }
    }
  });

  window.addEventListener('storage', (event) => {
    if (event.storageArea !== localStorage) return;
    if (event.key === DENSITY_KEY || event.key === null) {
      compact = readPreference(DENSITY_KEY) === 'compact';
      syncDensity(true);
    }
    if (event.key === BOOKMARKS_KEY || event.key === null) {
      const next = decodeBookmarks(readPreference(BOOKMARKS_KEY));
      const changed = all.some((p) => next.has(p.id) !== bookmarks.has(p.id));
      bookmarks = next;
      if (!changed) return;
      updateBookmarkCount();
      if (state.bookmarkedOnly) {
        const focused = document.activeElement?.closest<HTMLElement>('.paper-item');
        const saved = focused?.dataset.paperId;
        const action = (document.activeElement as HTMLElement | null)?.dataset.action;
        apply({ writeHash: false, keepRendered: true });
        if (saved) {
          const card = Array.from(el.list.children).find((node) => (node as HTMLElement).dataset.paperId === saved);
          const control = card?.querySelector<HTMLElement>(action === 'copy' ? '.paper-copy' : '.paper-star');
          (control ?? el.bookmarked).focus();
        }
      } else {
        for (const button of el.list.querySelectorAll<HTMLButtonElement>('.paper-star')) {
          const id = button.closest<HTMLElement>('[data-paper-id]')?.dataset.paperId;
          const p = id ? byId.get(id) : undefined;
          if (p) syncBookmarkButton(button, p);
        }
      }
    }
  });

  // 触底追加：观察哨兵节点，提前 600px 预加载下一批。
  const io = new IntersectionObserver(
    (entries) => { if (entries.some((e) => e.isIntersecting)) renderMore(); },
    { rootMargin: '600px 0px' },
  );
  io.observe(el.sentinel);

  // 键盘：保留浏览器快捷键、输入法和其他编辑区；Esc 仅在搜索中生效。
  document.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || composing || ev.isComposing || ev.keyCode === 229 || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const target = ev.target instanceof HTMLElement ? ev.target : null;
    const typing = target?.matches('input, textarea, select') || target?.isContentEditable;
    if (ev.key === '/' && !typing && !el.citationDialog.open) {
      ev.preventDefault();
      el.q.focus();
      el.q.select();
    } else if (ev.key === 'Escape' && document.activeElement === el.q) {
      ev.preventDefault();
      const hadQuery = Boolean(el.q.value || state.q);
      el.q.value = '';
      if (readSearch() || hadQuery) apply();
      el.q.blur();
    }
  });

  window.addEventListener('hashchange', () => {
    if (!readHash()) return;
    window.clearTimeout(timer);
    state.bookmarkedOnly = false;
    syncFields();
    apply({ writeHash: false });
  });

  // 语言切换不重写分享链接。
  window.addEventListener('p4q:langchange', () => {
    const next = document.documentElement.dataset.lang === 'en' ? 'en' : 'zh';
    if (next === lang) return;
    lang = next;
    relang();
  });

  function exportCurrent(format: 'csv' | 'bib'): void {
    if (readSearch()) apply();
    if (!results.length) return;
    const scope = state.bookmarkedOnly ? 'bookmarked' : 'filtered';
    const file = `${source}_papers_${scope}.${format}`;
    if (format === 'bib') {
      download(results.map(citation).join('\n\n') + '\n', 'application/x-bibtex;charset=utf-8', file);
      return;
    }
    const cell = (v: unknown): string => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const lines = results.map((p) => [
      p.id, p.source, p.source_id, p.year, p.title, p.authors.join('; '), p.doi, p.arxiv,
      p.category, CAT_ZH[p.category] ?? p.category, p.tags.join('; '), p.venue, p.pages, p.cited_by,
      p.front_matter, p.track, p.session, p.day, p.time, p.best, p.zh, p.abstract,
    ].map(cell).join(','));
    // BOM 保持 Excel 对现有 UTF-8 CSV 的兼容性。
    const csv = '\uFEFF' + [T[lang].csvHead.map(cell).join(','), ...lines].join('\r\n');
    download(csv, 'text/csv;charset=utf-8', file);
  }
  el.csv.addEventListener('click', () => exportCurrent('csv'));
  el.bib.addEventListener('click', () => exportCurrent('bib'));

  // 先读取分享状态，避免网络加载期间覆盖已经输入的查询。
  readHash();
  if (matchMedia('(max-width: 620px)').matches) el.filters.open = false;
  syncFields();
  syncDensity();
  setStaticTexts();
  updateSummary();
  void load();
}

main();
