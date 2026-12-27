#!/usr/bin/env node
/*
 * Blog and Reading Room builder for dual-intel.com (no dependencies).
 *
 *   node build-blog.js
 *
 * Reads every posts/*.md (files starting with "_" are skipped) and writes:
 *   - insights/<slug>.html   one page per post
 *   - the card list in insights.html, between the POSTS:START / POSTS:END markers
 *
 * Post format: see posts/_template.md
 *
 * Reading Room (articles republished from other publishers):
 * reads every reading-posts/*.html (files starting with "_" are skipped) and writes:
 *   - reading/<slug>.html    one page per article (pages with no source are deleted)
 *   - reading-room.html      all articles, grouped by topic
 *   - three cards in index.html, between LATEST:START / LATEST:END:
 *     the newest Reading Room article of each topic, then Insights
 *
 * Article format: see reading-posts/_template.html
 *
 * Run this after editing style.css too: it updates the stylesheet link on every
 * page so visitors do not keep an old cached copy.
 */

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const POSTS_DIR = path.join(ROOT, 'posts');
const OUT_DIR = path.join(ROOT, 'insights');
const INDEX_FILE = path.join(ROOT, 'insights.html');
const START = '<!-- POSTS:START -->';
const END = '<!-- POSTS:END -->';
const READING_SRC = path.join(ROOT, 'reading-posts');
const READING_OUT = path.join(ROOT, 'reading');
const READING_INDEX = path.join(ROOT, 'reading-room.html');
const HOME_FILE = path.join(ROOT, 'index.html');

// Reading Room sections, in page order. An article with no topic goes in the first.
const TOPICS = [
  { id: 'philosophy', label: 'Philosophy', heading: 'Questions between humans and AI' },
  { id: 'neuroscience', label: 'Neuroscience', heading: 'Latest findings about the brain' },
];
const topicLabel = (p) => TOPICS.find((t) => t.id === p.topic).label;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- front matter ----------

const FIELDS = ['title', 'date', 'summary', 'category', 'author', 'linkedin', 'source', 'source_url', 'note', 'question', 'topic'];
// These may run over several lines, one paragraph (or numbered item) per line.
const LONG_FIELDS = ['summary', 'note', 'question'];

// Cards and search descriptions show only the first paragraph of a summary.
const firstLine = (s) => s.split('\n')[0];

function parseFile(dir, file, required) {
  const raw = fs.readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file}: missing front matter (--- block at top)`);
  const meta = {};
  let long = null; // the multi-line field that following lines belong to
  for (const line of m[1].split('\n')) {
    const field = /^([A-Za-z_]+)\s*:(.*)$/.exec(line);
    const key = field && field[1].toLowerCase().replace(/^questions$/, 'question');
    if (key && FIELDS.includes(key)) {
      meta[key] = field[2].trim().replace(/^(["'])(.*)\1$/, '$2');
      long = LONG_FIELDS.includes(key) ? key : null;
    } else if (long && line.trim()) {
      meta[long] = meta[long] ? `${meta[long]}\n${line.trim()}` : line.trim();
    }
  }
  for (const k of required) {
    if (!meta[k]) throw new Error(`${file}: front matter is missing "${k}"`);
  }
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(meta.date);
  if (!d) throw new Error(`${file}: date must be YYYY-MM-DD`);
  meta.year = +d[1];
  meta.month = +d[2] - 1;
  meta.slug = file.replace(/\.(md|html)$/, '');
  meta.body = m[2];
  return meta;
}

function parsePost(file) {
  const meta = parseFile(POSTS_DIR, file, ['title', 'date', 'summary']);
  meta.category = meta.category || 'Insights';
  meta.author = meta.author || 'Duo Xu';
  return meta;
}

function parseArticle(file) {
  const meta = parseFile(READING_SRC, file, ['title', 'date', 'summary', 'author', 'source', 'source_url']);
  if (!/^https?:\/\//.test(meta.source_url)) throw new Error(`${file}: source_url must start with http:// or https://`);
  meta.topic = (meta.topic || TOPICS[0].id).toLowerCase();
  if (!TOPICS.some((t) => t.id === meta.topic)) throw new Error(`${file}: topic must be ${TOPICS.map((t) => t.id).join(' or ')}`);
  // The page header already shows the title, so drop a headline that opens the pasted HTML.
  meta.body = meta.body.replace(/^(\s*<!--[\s\S]*?-->)*\s*<h1\b[\s\S]*?<\/h1>/i, '').trim();
  if (!meta.body) throw new Error(`${file}: no article HTML below the front matter`);
  return meta;
}

// ---------- minimal markdown ----------

function inline(text) {
  const stash = [];
  const hold = (html) => `\u0000${stash.push(html) - 1}\u0000`;
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${c}</code>`));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => hold(`<img src="${imgSrc(src)}" alt="${alt}" loading="lazy">`));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => hold(`<a href="${href}"${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ''}>${t}</a>`));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, raw) => {
    const url = raw.replace(/[.,;:!?]+$/, '');
    return pre + hold(`<a href="${url}" target="_blank" rel="noopener">${url}</a>`) + raw.slice(url.length);
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[+i]);
}

// Post pages live in insights/, so site-relative image paths need "../".
function imgSrc(src) {
  return /^(https?:|\/|\.\.\/)/.test(src) ? src : '../' + src;
}

function markdown(src) {
  const blocks = src.replace(/\r\n/g, '\n').trim().split(/\n{2,}/);
  const out = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    let h;
    if ((h = /^(#{2,3})\s+(.*)$/.exec(lines[0])) && lines.length === 1) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      out.push(`<ul>\n${lines.map((l) => `  <li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('\n')}\n</ul>`);
    } else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
      out.push(`<ol>\n${lines.map((l) => `  <li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('\n')}\n</ol>`);
    } else if (lines.every((l) => /^>\s?/.test(l))) {
      out.push(`<blockquote>${inline(lines.map((l) => l.replace(/^>\s?/, '')).join(' '))}</blockquote>`);
    } else if (/^---+$/.test(block.trim())) {
      out.push('<hr>');
    } else if (/^!\[[^\]]*\]\([^)\s]+\)$/.test(block.trim())) {
      out.push(`<p>${inline(block.trim())}</p>`);
    } else {
      out.push(`<p>${inline(lines.join(' '))}</p>`);
    }
  }
  return out.join('\n\n');
}

// ---------- templates ----------

const indent = (html, n) => html.split('\n').map((l) => (l ? ' '.repeat(n) + l : l)).join('\n');

// up: path back to the site root ('' or '../'). active: nav page file name.
function renderPage({ up, active, title, description, head = '', main }) {
  const nav = [
    ['index.html', 'Home'],
    ['vision.html', 'Vision'],
    ['applications.html', 'Applications'],
    ['about.html', 'About'],
    ['insights.html', 'Insights'],
    ['reading-room.html', 'Reading Room'],
    ['connect.html', 'Connect'],
  ]
    .map(([href, label]) => `        <a${href === active ? ' class="active"' : ''} href="${up}${href}">${label}</a>`)
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)} — Dual Intel</title>
  <meta name="description" content="${esc(description)}" />
  <meta name="theme-color" content="#0b1613">
  <link rel="icon" type="image/png" sizes="64x64" href="${up}images/favicon-64.png">
  <link rel="apple-touch-icon" href="${up}images/apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="${up}style.css">${head}
</head>
<body>
  <nav class="nav">
    <div class="container nav-inner">
      <a class="brand" href="${up}index.html">
        <img class="brand-logo" src="${up}images/d-logo-500.webp" alt="Dual Intel">
      </a>
      <div class="nav-links">
${nav}
      </div>
      <a class="btn btn-primary btn-sm nav-cta" href="${up}connect.html">Get in touch</a>
    </div>
  </nav>

  <main>
${main}
  </main>

  <footer class="footer">
    <div class="container footer-cta">
      <div class="footer-cta-card">
        <h2>Let's build intelligence that stays human</h2>
        <p>Interested in our work, our vision, or a collaboration? We'd love to hear from you.</p>
        <a class="btn btn-primary btn-arrow" href="mailto:admin@dual-intel.com">
          <svg class="icon" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/></svg>
          admin@dual-intel.com
        </a>
      </div>
    </div>
    <div class="container footer-inner">
      <a class="brand brand-sm" href="${up}index.html">
        <span class="brand-mark">D</span>
        &copy; 2026 Dual Intelligence LLC
      </a>
      <div class="footer-links">
        <a href="mailto:admin@dual-intel.com">admin@dual-intel.com</a>
        <a href="https://vibrantintel.com">Vibrant Intel</a>
      </div>
    </div>
  </footer>
</body>
</html>
`;
}

function renderPost(p) {
  const when = `${MONTHS[p.month]} ${p.year}`;
  const source = p.linkedin
    ? ` · <a href="${esc(p.linkedin)}" target="_blank" rel="noopener">Originally posted on LinkedIn</a>`
    : '';
  return renderPage({
    up: '../',
    active: 'insights.html',
    title: p.title,
    description: p.summary,
    main: `    <section class="page-header">
      <div class="container">
        <div class="eyebrow"><span class="dot"></span>${esc(p.category)}</div>
        <h1>${esc(p.title)}</h1>
        <p class="article-meta">By ${esc(p.author)} · ${when}${source}</p>
      </div>
    </section>

    <section class="section">
      <div class="container prose">
${indent(markdown(p.body), 8)}
      </div>
    </section>`,
  });
}

// The pasted article HTML is inserted untouched: no-derivatives licences forbid
// edits, and publishers' view counters live inside it.
function renderArticle(p) {
  const aside = (label, text) => {
    const lines = text.split('\n');
    const numbered = lines.length > 1 && lines.every((l) => /^\d+[.)]\s+/.test(l));
    const body = numbered
      ? `<ol>\n${lines.map((l) => `            <li>${inline(l.replace(/^\d+[.)]\s+/, ''))}</li>`).join('\n')}\n          </ol>`
      : lines.map((l) => `<p>${inline(l)}</p>`).join('\n          ');
    return `        <aside class="editor-note">
          <span class="section-label">${label}</span>
          ${body}
        </aside>`;
  };
  // A short note introduces the article; a longer one reads better after it.
  const longNote = p.note && p.note.includes('\n');
  const before = [
    p.summary.includes('\n') ? aside('In brief', p.summary) : '',
    p.note && !longNote ? aside('Why we picked this', p.note) : '',
  ].filter(Boolean);
  const after = [
    longNote ? aside('Our reflection', p.note) : '',
    p.question ? aside(p.question.includes('\n') ? 'Questions to consider' : 'A question to consider', p.question) : '',
  ].filter(Boolean);
  return renderPage({
    up: '../',
    active: 'reading-room.html',
    title: p.title,
    description: firstLine(p.summary),
    head: `\n  <link rel="canonical" href="${esc(p.source_url)}">`,
    main: `    <section class="page-header">
      <div class="container">
        <div class="eyebrow"><span class="dot"></span>Reading Room · ${topicLabel(p)}</div>
        <h1>${esc(p.title)}</h1>
        <p class="article-meta">By ${esc(p.author)} · Originally published by <a href="${esc(p.source_url)}" target="_blank" rel="noopener">${esc(p.source)}</a></p>
      </div>
    </section>

    <section class="section">
      <div class="container prose">
${before.map((a) => a + '\n\n').join('')}        <article class="republished">
${p.body}
        </article>${after.map((a) => '\n\n' + a).join('')}
      </div>
    </section>`,
  });
}

function renderArticleCard(p) {
  return `<a class="card article-card" href="reading/${p.slug}.html">
  <div class="article-meta">${esc(p.source)} · ${esc(p.author)}</div>
  <h3>${esc(p.title)}</h3>
  <p>${esc(firstLine(p.summary))}</p>
</a>`;
}

function renderReadingRoom(articles) {
  const section = (t) => {
    const found = articles.filter((p) => p.topic === t.id);
    const list = found.length
      ? found.map((p) => indent(renderArticleCard(p), 10)).join('\n\n')
      : '          <p class="disclaimer">Our first selections are coming soon.</p>';
    return `    <section class="section reading-topic" id="${t.id}">
      <div class="container">
        <div class="section-header">
          <span class="section-label">${t.label}</span>
          <h2>${t.heading}</h2>
        </div>

        <div class="card-list">
${list}
        </div>
      </div>
    </section>`;
  };
  const jumps = TOPICS.map((t) => `          <a class="btn btn-sm btn-secondary" href="#${t.id}">${t.label}</a>`).join('\n');
  return renderPage({
    up: '',
    active: 'reading-room.html',
    title: 'Reading Room',
    description: 'Selected writing from other publishers on philosophy, neuroscience and AI.',
    main: `    <section class="page-header">
      <div class="container">
        <img class="page-banner" src="images/reading-room-banner.jpg" width="1680" height="614" alt="A kitten reaching its paw toward a hand made of glowing threads">
        <div class="eyebrow"><span class="dot"></span>Reading Room</div>
        <h1>Minds, Brains and Machines</h1>
        <p>
          Selected writing from other publishers on philosophy and neuroscience, republished with credit
          to its authors. Our own writing lives in <a href="insights.html">Insights</a>.
        </p>
        <div class="topic-links">
${jumps}
        </div>
      </div>
    </section>

${TOPICS.map(section).join('\n\n')}`,
  });
}

// Insights cards are read from insights.html so hand-written ones are included.
function renderLatestBlock(articles) {
  // One card per topic; a topic with no articles leaves its place to the next newest.
  const newest = TOPICS.map((t) => articles.find((p) => p.topic === t.id)).filter(Boolean);
  const picked = newest
    .concat(articles.filter((p) => !newest.includes(p)))
    .slice(0, 2)
    .map((p) => renderArticleCard({ ...p, author: p.source, source: topicLabel(p) }));
  const cardPattern = /<a class="card article-card" href="[^"]+">\s*<div class="article-meta">[\s\S]*?<\/a>/g;
  const insights = (fs.readFileSync(INDEX_FILE, 'utf8').match(cardPattern) || []).map((card) =>
    card
      .split(/\r?\n/)
      .map((line) => line.trim())
      .map((line) => (/^<\/?a\b/.test(line) ? line : '  ' + line))
      .join('\n')
      .replace('<div class="article-meta">', '<div class="article-meta">Insights · ')
  );
  const cards = picked.concat(insights).slice(0, 3);
  if (!cards.length) return '';
  const layout = ['card-list', 'grid-2', 'grid-3'][cards.length - 1];
  return `<section class="section">
  <div class="container">
    <div class="section-header">
      <span class="section-label">Latest thinking</span>
      <h2>Minds, brains and AI</h2>
      <p>Our own writing in <a href="insights.html">Insights</a>, and selected pieces in the <a href="reading-room.html">Reading Room</a>.</p>
    </div>

    <div class="${layout}">
${cards.map((c) => indent(c, 6)).join('\n')}
    </div>
  </div>
</section>`;
}

function renderCard(p) {
  return `<a class="card article-card" href="insights/${p.slug}.html">
  <div class="article-meta">${esc(p.category)} · ${MONTHS[p.month].slice(0, 3)} ${p.year}</div>
  <h3>${esc(p.title)}</h3>
  <p>${esc(p.summary)}</p>
</a>`;
}

// ---------- main ----------

function sources(dir, ext) {
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith(ext) && !f.startsWith('_'))
    : [];
}

const newestFirst = (a, b) => (b.date < a.date ? -1 : b.date > a.date ? 1 : 0);

function fillMarkers(file, start, end, content, pad) {
  const html = fs.readFileSync(file, 'utf8');
  const a = html.indexOf(start);
  const b = html.indexOf(end);
  if (a < 0 || b < a) throw new Error(`${path.basename(file)} is missing the ${start} / ${end} markers`);
  const inner = content ? `\n${indent(content, pad)}\n\n` : '\n';
  fs.writeFileSync(file, html.slice(0, a + start.length) + inner + ' '.repeat(pad) + html.slice(b));
}

// Parse everything before writing anything, so one bad file leaves the site untouched.
const posts = sources(POSTS_DIR, '.md').map(parsePost).sort(newestFirst);
const articles = sources(READING_SRC, '.html').map(parseArticle).sort(newestFirst);

for (const p of posts) {
  fs.writeFileSync(path.join(OUT_DIR, `${p.slug}.html`), renderPost(p));
}
fillMarkers(INDEX_FILE, START, END, posts.map(renderCard).join('\n\n'), 8);

// reading/ is entirely generated, so removing a source also unpublishes its page.
fs.mkdirSync(READING_OUT, { recursive: true });
const keep = new Set(articles.map((p) => `${p.slug}.html`));
for (const f of fs.readdirSync(READING_OUT)) {
  if (f.endsWith('.html') && !keep.has(f)) fs.unlinkSync(path.join(READING_OUT, f));
}
for (const p of articles) {
  fs.writeFileSync(path.join(READING_OUT, `${p.slug}.html`), renderArticle(p));
}
fs.writeFileSync(READING_INDEX, renderReadingRoom(articles));
fillMarkers(HOME_FILE, '<!-- LATEST:START -->', '<!-- LATEST:END -->', renderLatestBlock(articles), 4);

// The host lets browsers keep style.css for a week, so every page links it with a
// fingerprint of its contents: a changed stylesheet gets a new address.
const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8').replace(/\r\n/g, '\n');
const version = require('crypto').createHash('sha1').update(css).digest('hex').slice(0, 8);
for (const dir of [ROOT, OUT_DIR, READING_OUT]) {
  for (const f of fs.readdirSync(dir).filter((name) => name.endsWith('.html'))) {
    const file = path.join(dir, f);
    const html = fs.readFileSync(file, 'utf8');
    const out = html.replace(/href="((?:\.\.\/)?style\.css)(?:\?v=[0-9a-f]+)?"/, `href="$1?v=${version}"`);
    if (out !== html) fs.writeFileSync(file, out);
  }
}

console.log(`Built ${posts.length} post(s):`);
for (const p of posts) console.log(`  ${p.date}  insights/${p.slug}.html`);
console.log(`Built ${articles.length} Reading Room article(s):`);
for (const p of articles) console.log(`  ${p.date}  reading/${p.slug}.html`);
