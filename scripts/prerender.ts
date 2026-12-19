// scripts/prerender.ts — SSG。各ページの dist/<page>/index.html に
// クローラー向けの静的フォールバックHTML・per-page meta・JSON-LD を焼き込み、sitemap.xml を生成する。
// 実行: npx tsx scripts/prerender.ts（npm run predeploy 内）
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { modules } from '../src/data/modules';
import { glossary } from '../src/data/glossary';
import { chapterNames } from '../src/data/chapters';
import { EXAM_CONFIG } from '../src/data/examConfig';
import HueCircle from '../src/components/HueCircle';
import ToneMap from '../src/components/ToneMap';
import Swatch from '../src/components/Swatch';
import ConceptDiagram from '../src/components/ConceptDiagram';

// 図（[[huecircle]] / [[tonemap]] / [[swatches:KEY]] / [[diagram:KEY]]）を静的HTMLにも出す
// （O-2-19・2026-08-15）。React コンポーネントを Node 側で react-dom/server により
// そのまま SSR する＝手で SVG 文字列を書き写さない。App.tsx が描画する見た目と
// 構造的にずれない（コンポーネントを直すだけで静的HTML側も追従する）。
// 実行には --tsconfig tsconfig.app.json（automatic JSX runtime）が必須。
function renderFigureTag(tag: string): string | null {
  if (tag === '[[huecircle]]') return renderToStaticMarkup(React.createElement(HueCircle));
  if (tag === '[[tonemap]]') return renderToStaticMarkup(React.createElement(ToneMap));
  const sw = tag.match(/^\[\[swatches:([a-z0-9-]+)\]\]$/);
  if (sw) return renderToStaticMarkup(React.createElement(Swatch, { setKey: sw[1] }));
  const dg = tag.match(/^\[\[diagram:([a-z0-9-]+)\]\]$/);
  if (dg) return renderToStaticMarkup(React.createElement(ConceptDiagram, { dkey: dg[1] }));
  return null;
}

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const INDEX_HTML_PATH = path.join(DIST_DIR, 'index.html');
const BASE = '/color-g3';
const BASE_URL = 'https://study-apps.com/color-g3';
const SITE_NAME = '色彩検定3級 学習ノート';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const inlineHtml = (s: string) => esc(
  s.replace(/\[\[term:([^\]]+)\]\]/g, '$1').replace(/\[\[[^\]]*\]\]/g, '').replace(/`([^`]+)`/g, '$1')
).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

const CALLOUTS: Record<string, { label: string; cls: string }> = {
  '💡': { label: 'ヒント', cls: 'callout-tip' },
  '🎯': { label: '試験ポイント', cls: 'callout-exam' },
  '⚠️': { label: '注意', cls: 'callout-warn' },
  '📖': { label: '発展', cls: 'callout-read' },
};

// 表・見出し・リスト・コールアウトを静的HTMLへ変換（旧stripMarkdownは表を丸ごと削除していたため新設。
// コールアウトはApp.css の .callout/.callout-label と同じクラスを使い、ハイドレーション後と見た目を揃える）
function mdToHtml(content: string): string {
  const lines = content.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (t === '') { i++; continue; }
    if (/^\[\[.*?\]\]$/.test(t)) {
      const fig = renderFigureTag(t);
      if (fig) out.push(fig);
      i++; continue;
    }
    if (/^---+$/.test(t)) { out.push('<hr>'); i++; continue; }
    if (t.startsWith('#### ')) { out.push(`<h4>${inlineHtml(t.slice(5))}</h4>`); i++; continue; }
    if (t.startsWith('### ')) { out.push(`<h3>${inlineHtml(t.slice(4))}</h3>`); i++; continue; }
    if (t.startsWith('## ')) { out.push(`<h2>${inlineHtml(t.slice(3))}</h2>`); i++; continue; }
    const ck = Object.keys(CALLOUTS).find((mk) => t.startsWith(mk));
    if (ck) {
      const { label, cls } = CALLOUTS[ck];
      out.push(`<div class="callout ${cls}"><span class="callout-label">${label}</span><p>${inlineHtml(t.slice(ck.length).trim())}</p></div>`);
      i++; continue;
    }
    if (t.startsWith('|')) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(lines[i].trim()); i++; }
      const parsed = rows.map((r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
        .filter((cells) => !cells.every((c) => /^:?-+:?$/.test(c) || c === ''));
      if (parsed.length) {
        const [head, ...body] = parsed;
        const th = head.map((c) => `<th>${inlineHtml(c)}</th>`).join('');
        const trs = body.map((cells) => '<tr>' + cells.map((c) => `<td>${inlineHtml(c)}</td>`).join('') + '</tr>').join('');
        out.push(`<div class="table-wrap"><table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`);
      }
      continue;
    }
    if (/^\d+\.\s/.test(t)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^\d+\.\s/, '')); i++; }
      out.push('<ol>' + items.map((it) => `<li>${inlineHtml(it)}</li>`).join('') + '</ol>');
      continue;
    }
    if (/^[-*]\s/.test(t)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^[-*]\s/, '')); i++; }
      out.push('<ul>' + items.map((it) => `<li>${inlineHtml(it)}</li>`).join('') + '</ul>');
      continue;
    }
    out.push(`<p>${inlineHtml(t)}</p>`); i++;
  }
  return out.join('\n');
}

const banner = `<div style="background:#f3e7e7;border-bottom:1px solid #e3cccc;padding:10px 16px;font-size:0.88rem;text-align:center;margin-bottom:16px;border-radius:6px;max-width:820px;margin-left:auto;margin-right:auto"><a href="https://study-apps.com/" style="color:#6f242d;text-decoration:none;font-weight:600">← study-apps.com 学習サイト集トップへ</a></div>`;
const disclaimer = `<p style="font-size:0.8rem;color:#888;margin-top:20px;border-top:1px solid #eee;padding-top:12px">※本サイトは個人による学習支援サイトであり、色彩検定協会の公式サイトではありません。試験の最新情報は必ず公式サイトでご確認ください。</p>`;
const articleOpen = `<article id="static-fallback" style="font-family:sans-serif;line-height:1.8;max-width:820px;margin:0 auto;padding:24px 16px;color:#2a2622">`;

console.log('--- color-g3 SSG prerender ---');
if (!fs.existsSync(INDEX_HTML_PATH)) {
  console.error('dist/index.html が見つかりません。先に npm run build を実行してください。');
  process.exit(1);
}
const templateHtml = fs.readFileSync(INDEX_HTML_PATH, 'utf-8');

// ── ホーム ──────────────────────────────────────
const chapterListHtml = (() => {
  const byCh: Record<number, typeof modules> = {};
  for (const m of modules) (byCh[m.chapter] ||= [] as unknown as typeof modules).push(m);
  return Object.keys(byCh).map(Number).sort((a, b) => a - b).map((n) => {
    const items = byCh[n].map((m) =>
      `<li style="margin:8px 0"><a href="${BASE}/${m.id}/" style="color:#8c2f39;font-weight:600;text-decoration:none">${esc(m.title)}</a><br><span style="color:#5b554d;font-size:0.9rem">${esc(m.description)}</span></li>`
    ).join('\n');
    return `<h2 style="font-size:1.2rem;margin:22px 0 8px;border-bottom:1px solid #e4ded4;padding-bottom:4px">第${n}章 ${esc(chapterNames[n])}</h2><ul style="list-style:none;padding:0;margin:0">${items}</ul>`;
  }).join('\n');
})();

const homeDesc = '色彩検定3級の独学者向け学習ノート。光と色のしくみ、PCCSの色相環とトーン、配色技法、慣用色名までを図と確認問題でやさしく解説します。';
const homeFallback = `${banner}${articleOpen}
  <h1 style="font-size:1.8rem;font-weight:700;border-bottom:2px solid #8c2f39;padding-bottom:8px;margin-bottom:14px">${SITE_NAME}</h1>
  <p style="color:#5b554d;margin-bottom:20px">${homeDesc}光と色の物理・心理から、PCCSの色相環・トーン、配色技法、慣用色名まで、初学者がつまずきやすいところを図と各10問の確認問題でていねいに解説します。</p>
  ${chapterListHtml}
  <nav style="margin-top:28px;border-top:1px solid #e4ded4;padding-top:16px;display:flex;gap:16px;flex-wrap:wrap">
    <a href="${BASE}/glossary/" style="color:#8c2f39">用語集</a>
    <a href="${BASE}/guide/" style="color:#8c2f39">試験ガイド</a>
    <a href="${BASE}/about/" style="color:#8c2f39">このサイトについて</a>
    <a href="${BASE}/privacy/" style="color:#8c2f39;font-size:0.85rem">プライバシーポリシー</a>
  </nav>
  ${disclaimer}
</article>`;

let rootHtml = templateHtml.replace('<div id="root"></div>', `<div id="root">${homeFallback}</div>`);
const homeJsonLd = JSON.stringify({
  '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, url: `${BASE_URL}/`,
  description: homeDesc, inLanguage: 'ja',
});
rootHtml = rootHtml.replace('</head>', `<script type="application/ld+json">${homeJsonLd}</script>\n  </head>`);
fs.writeFileSync(INDEX_HTML_PATH, rootHtml);

// base './' のため、サブディレクトリ用に相対パスを ../ に変換
const subTemplate = templateHtml
  .replace(/href="\.\/assets\//g, 'href="../assets/')
  .replace(/src="\.\/assets\//g, 'src="../assets/')
  .replace(/href="\.\/favicon\.svg"/g, 'href="../favicon.svg"');

function writePage(subpath: string, title: string, description: string, bodyHtml: string, jsonLd: object) {
  const dir = path.join(DIST_DIR, subpath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const pageTitle = `${title} | ${SITE_NAME}`;
  const url = `${BASE_URL}/${subpath}/`;
  let html = subTemplate
    .replace(`<title>${SITE_NAME}</title>`, `<title>${esc(pageTitle)}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${esc(description)}" />`)
    .replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${esc(pageTitle)}" />`)
    .replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${esc(description)}" />`)
    .replace('<meta property="og:type" content="website" />', `<meta property="og:type" content="article" />`)
    .replace('<meta property="og:url" content="https://study-apps.com/color-g3/" />', `<meta property="og:url" content="${url}" />`)
    .replace('<link rel="canonical" href="https://study-apps.com/color-g3/" />', `<link rel="canonical" href="${url}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${esc(pageTitle)}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${esc(description)}" />`);
  html = html.replace('<div id="root"></div>', `<div id="root">${bodyHtml}</div>`);
  html = html.replace('</head>', `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>\n  </head>`);
  fs.writeFileSync(path.join(dir, 'index.html'), html);
}

// ── モジュールページ ───────────────────────────
let count = 0;
for (const mod of modules) {
  const seoText = mdToHtml(mod.content);
  // クイズスニペット（最初の3問・静的HTMLにも本文として出す）
  const quizSnippet = mod.quiz.slice(0, 3).map((q, qi) => {
    const correctAnswer = q.options[q.correctAnswer];
    return `<div style="margin-bottom:12px;padding:12px;background:#faf7f2;border-radius:6px;border-left:3px solid #8c2f39">
  <p style="margin:0 0 6px;font-weight:600;color:#6f242d">Q${qi + 1}. ${esc(q.question)}</p>
  <p style="margin:0;color:#444;font-size:0.92rem">A. ${esc(correctAnswer)}</p>
</div>`;
  }).join('\n');
  const quizSnippetHtml = `<section style="margin-top:24px">
  <h2 style="font-size:1.1rem;font-weight:700;margin-bottom:12px;color:#6f242d">確認クイズ（抜粋）</h2>
  ${quizSnippet}
  <p style="margin-top:12px;font-size:0.9rem;color:#555">全${mod.quiz.length}問のクイズはサイトのインタラクティブ版でお試しください。</p>
</section>`;
  const body = `${banner}${articleOpen}
  <nav style="margin-bottom:14px;font-size:0.85rem"><a href="${BASE}/" style="color:#8c2f39;text-decoration:none">ホーム</a> / 第${mod.chapter}章 ${esc(chapterNames[mod.chapter])}</nav>
  <h1 style="font-size:1.55rem;font-weight:700;border-bottom:2px solid #8c2f39;padding-bottom:8px;margin-bottom:12px">${esc(mod.title)}</h1>
  <p style="color:#5b554d;margin-bottom:18px;font-size:1.02rem">${esc(mod.description)}</p>
  <div style="color:#2a2622">${seoText}</div>
  ${mod.keyPoints ? `<h2 style="font-size:1.1rem;margin:24px 0 8px">このモジュールのまとめ</h2><ul style="color:#2a2622">${mod.keyPoints.map((k) => `<li>${esc(k)}</li>`).join('')}</ul>` : ''}
  ${quizSnippetHtml}
  <nav style="margin-top:28px;border-top:1px solid #e4ded4;padding-top:16px"><a href="${BASE}/" style="color:#8c2f39;text-decoration:none">← ホームへ戻る</a></nav>
  ${disclaimer}
</article>`;
  // O-2-10（2026-08-05）：下層ページにBreadcrumbListが欠落していた（LearningResourceのみ）。
  writePage(mod.id, mod.title, mod.description, body, [
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'ホーム', item: `${BASE_URL}/` },
        { '@type': 'ListItem', position: 2, name: chapterNames[mod.chapter] ?? `第${mod.chapter}章`, item: `${BASE_URL}/` },
        { '@type': 'ListItem', position: 3, name: mod.title, item: `${BASE_URL}/${mod.id}/` },
      ],
    },
    {
      '@context': 'https://schema.org', '@type': 'LearningResource',
      name: mod.title, description: mod.description, url: `${BASE_URL}/${mod.id}/`,
      inLanguage: 'ja', learningResourceType: '学習モジュール',
      provider: { '@type': 'Organization', name: 'study-apps.com', url: 'https://study-apps.com' },
    },
  ]);
  count++;
}

// ── 用語集 ──────────────────────────────────────
const glossaryItemsHtml = Object.values(glossary).map((t) =>
  `<div style="margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid #eee"><strong style="font-size:1rem;color:#6f242d">${esc(t.term)}</strong><p style="margin:6px 0 0;color:#444">${esc(t.explanation)}</p></div>`
).join('\n');
writePage('glossary', '用語集', '色彩検定3級の範囲の用語をやさしいことばで解説。色相・明度・彩度、PCCS、トーン、対比と同化、配色技法、慣用色名など試験に出る色彩用語を網羅。',
  `${banner}${articleOpen}
  <nav style="margin-bottom:14px"><a href="${BASE}/" style="color:#8c2f39;text-decoration:none">← ホームへ戻る</a></nav>
  <h1 style="font-size:1.6rem;font-weight:700;border-bottom:2px solid #8c2f39;padding-bottom:8px;margin-bottom:18px">用語集</h1>
  <p style="color:#5b554d;margin-bottom:20px">色彩検定3級でよく問われる用語を、初学者向けにやさしく解説します。</p>
  ${glossaryItemsHtml}
  ${disclaimer}
</article>`,
  { '@context': 'https://schema.org', '@type': 'DefinedTermSet', name: '色彩検定3級 用語集', url: `${BASE_URL}/glossary/`, inLanguage: 'ja' });

// ── 試験ガイド ──────────────────────────────────
const s = EXAM_CONFIG.schedule;
writePage('guide', '試験ガイド', '色彩検定3級の試験概要・出題形式・試験時間・合格基準・受験資格・年間スケジュールと学習の進め方を、公式情報をもとに整理。',
  `${banner}${articleOpen}
  <nav style="margin-bottom:14px"><a href="${BASE}/" style="color:#8c2f39;text-decoration:none">← ホームへ戻る</a></nav>
  <h1 style="font-size:1.6rem;font-weight:700;border-bottom:2px solid #8c2f39;padding-bottom:8px;margin-bottom:18px">色彩検定3級 試験ガイド</h1>
  <p style="color:#5b554d;margin-bottom:18px">${EXAM_CONFIG.organizer}が実施する、${EXAM_CONFIG.patronage}の検定です。日程・検定料・合格基準は年度・回ごとに変わるため、申込前に必ず<a href="https://www.aft.or.jp/exam-orders" style="color:#8c2f39">色彩検定協会の受検案内</a>でご確認ください。</p>
  <ul style="color:#2a2622;line-height:2">
    <li>実施団体：${EXAM_CONFIG.organizer}（${EXAM_CONFIG.patronage}）</li>
    <li>出題形式：${EXAM_CONFIG.format}（3級は記述・2次試験なし）</li>
    <li>試験時間：${EXAM_CONFIG.duration}分</li>
    <li>満点・合格基準：${EXAM_CONFIG.fullScore}点満点。${EXAM_CONFIG.passingScoreLabel}</li>
    <li>検定料：${EXAM_CONFIG.feeLabel}</li>
    <li>受験資格：${EXAM_CONFIG.eligibility}</li>
    <li>実施時期：${EXAM_CONFIG.frequency}（夏期＝${EXAM_CONFIG.summerMonth}月・冬期＝${EXAM_CONFIG.winterMonth}月）</li>
  </ul>
  <h2 style="font-size:1.15rem;margin:22px 0 8px">${EXAM_CONFIG.scheduleYear}の日程</h2>
  <ul style="color:#2a2622;line-height:2">
    <li>夏期：${s.summerExamDate}（申込 ${s.summerApplication}）</li>
    <li>冬期：${s.winterExamDate}（申込 ${s.winterApplication}）</li>
  </ul>
  <h2 style="font-size:1.15rem;margin:22px 0 8px">学習の進め方</h2>
  <p style="color:#2a2622">本サイトは公式テキストの分野構成に沿って6章に分け、各モジュールに10問の確認問題を用意しています。特に合否を分けやすいのは、PCCSの色相環とトーンを自分で描けるようにすることと、対比/同化や配色技法など混同しやすい用語の区別です。</p>
  ${disclaimer}
</article>`,
  { '@context': 'https://schema.org', '@type': 'Article', headline: '色彩検定3級 試験ガイド', url: `${BASE_URL}/guide/`, inLanguage: 'ja' });

// ── About ───────────────────────────────────────
writePage('about', 'このサイトについて', '色彩検定3級 学習ノートの目的・コンテンツ構成・編集制作方針・運営者・お問い合わせ・免責事項について。',
  `${banner}${articleOpen}
  <nav style="margin-bottom:14px"><a href="${BASE}/" style="color:#8c2f39;text-decoration:none">← ホームへ戻る</a></nav>
  <h1 style="font-size:1.6rem;font-weight:700;border-bottom:2px solid #8c2f39;padding-bottom:8px;margin-bottom:18px">このサイトについて</h1>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">サイトの目的と対象</h2>
  <p style="color:#444">「${SITE_NAME}」は、色彩検定3級の合格を目指す独学者のための学習支援サイトです。色の物理・心理から、PCCSの色相環・トーン、配色技法、慣用色名まで、初学者がつまずきやすいところを図と確認問題でていねいに解説します。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">コンテンツ構成</h2>
  <p style="color:#444">公式テキストの分野構成に沿って全6章・各モジュールに分け、本文・図・10問の理解度チェックで構成しています。あわせて用語集と試験ガイドを用意しています。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">編集・制作方針</h2>
  <p style="color:#444">本サイトの解説は、公式が示す出題範囲や一般的な色彩理論を参照しつつ、運営者が内容を理解したうえですべて自分のことばで一から書き起こしています。出典は事実確認のために用い、辞書・公式テキスト・規格の文章をそのまま転載することはしていません。色相環・トーンマップの図は学習用に自作した模式図で、正確な色味は公式テキストの色見本で確認するようご案内しています。誤りに気づいた場合は随時修正します。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">運営者について</h2>
  <p style="color:#444">個人が運営しています。広告収入（Google AdSense）はサーバー・ドメインなどの維持費に充てています。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">お問い合わせ</h2>
  <p style="color:#444">内容の誤りのご指摘やご意見は、<a href="https://forms.gle/ccMv7oKwz6ysDHBe6" target="_blank" rel="noopener noreferrer" style="color:#8c2f39">お問い合わせフォーム</a>よりお寄せください。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">免責事項</h2>
  <p style="color:#444">本サイトは内容の正確性に努めていますが、その完全性・正確性・有用性を保証するものではありません。本サイトは個人による学習支援サイトであり、色彩検定協会の公式サイトではありません。試験の最新情報・正確な情報は必ず公式サイトでご確認ください。本サイトの利用によって生じたいかなる損害についても責任を負いかねます。</p>
</article>`,
  { '@context': 'https://schema.org', '@type': 'AboutPage', name: 'このサイトについて', url: `${BASE_URL}/about/`, inLanguage: 'ja' });

// ── Privacy ─────────────────────────────────────
writePage('privacy', 'プライバシーポリシー', '色彩検定3級 学習ノートのプライバシーポリシー。Google Analytics・Google AdSense・Cookie の利用と無効化方法、免責、お問い合わせについて。',
  `${banner}${articleOpen}
  <nav style="margin-bottom:14px"><a href="${BASE}/" style="color:#8c2f39;text-decoration:none">← ホームへ戻る</a></nav>
  <h1 style="font-size:1.6rem;font-weight:700;border-bottom:2px solid #8c2f39;padding-bottom:8px;margin-bottom:18px">プライバシーポリシー</h1>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">アクセス解析（Google Analytics）</h2>
  <p style="color:#444">本サイトは利用状況の把握のためGoogle Analytics（GA4）を利用しています。Cookieを用いて匿名のトラフィックデータを収集するもので、個人を特定する情報は含みません。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">広告配信（Google AdSense）</h2>
  <p style="color:#444">本サイトは第三者配信の広告サービスGoogle AdSenseを利用しています。第三者配信事業者はCookieを使用して、ユーザーの興味に応じた広告を表示することがあります。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">Cookieの送信と無効化</h2>
  <p style="color:#444">これらのCookieによりGoogleや広告事業者にデータが送信されます。ユーザーは<a href="https://adssettings.google.com/" target="_blank" rel="noopener noreferrer" style="color:#8c2f39">Googleの広告設定</a>でパーソナライズ広告を無効にでき、ブラウザの設定でCookieを無効にすることもできます。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">免責事項</h2>
  <p style="color:#444">本サイトの情報の利用により生じた損害について、運営者は責任を負いません。</p>
  <h2 style="font-size:1.15rem;margin:18px 0 6px">お問い合わせ</h2>
  <p style="color:#444">本ポリシーに関するお問い合わせは<a href="https://forms.gle/ccMv7oKwz6ysDHBe6" target="_blank" rel="noopener noreferrer" style="color:#8c2f39">お問い合わせフォーム</a>よりお願いします。</p>
  <p style="font-size:0.84rem;color:#888;margin-top:20px;border-top:1px solid #eee;padding-top:12px">最終更新日：2026年6月11日</p>
</article>`,
  { '@context': 'https://schema.org', '@type': 'WebPage', name: 'プライバシーポリシー', url: `${BASE_URL}/privacy/`, inLanguage: 'ja' });

// ── sitemap.xml ─────────────────────────────────
// lastmod はページごとの最終更新日（2026-11-07 監督）。全 URL をビルドした日にすると、どのページが変わったかが Google に伝わらない。
// データの1件ごとのページは、データファイルのその id の行を git blame して いちばん新しいコミットの日。git が使えなければ今日に戻す
const today = new Date().toISOString().split('T')[0];
const lastCommitDay = (files: string[]): string => {
  try { return execSync(`git log -1 --format=%cs -- ${files.join(' ')}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || today; } catch { return today; }
};
const blameIdDays = (file: string, ids: string[]): Map<string, string> => {
  const out = new Map<string, string>();
  try {
    const src = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8').split('\n');
    const lines = execSync(`git blame --line-porcelain ${file}`, { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n');
    const times: number[] = []; let cur = 0;
    for (const l of lines) { if (l.startsWith('committer-time ')) cur = Number(l.slice(15)); else if (l.startsWith('\t')) times.push(cur); }
    const starts = ids.map((id) => src.findIndex((l) => l.startsWith(`    id: '${id}',`)));
    ids.forEach((id, k) => {
      const a = starts[k]; if (a < 0) return;
      const b = starts.filter((x) => x > a).sort((x, y) => x - y)[0] ?? src.length;
      const t = Math.max(...times.slice(a, b));
      if (t > 0) out.set(id, new Date(t * 1000).toISOString().split('T')[0]);
    });
  } catch { /* git が無ければ今日 */ }
  return out;
};
const modDay = blameIdDays('src/data/modules.ts', modules.map((m) => m.id));
const newest = [...modDay.values()].sort().pop() ?? today;
const urls = [
  { loc: `${BASE_URL}/`, priority: '1.0', changefreq: 'weekly', lastmod: newest },
  ...modules.map((m) => ({ loc: `${BASE_URL}/${m.id}/`, priority: '0.8', changefreq: 'monthly', lastmod: modDay.get(m.id) ?? today })),
  { loc: `${BASE_URL}/glossary/`, priority: '0.7', changefreq: 'monthly', lastmod: lastCommitDay(['src/data/glossary.ts']) },
  { loc: `${BASE_URL}/guide/`, priority: '0.7', changefreq: 'monthly', lastmod: lastCommitDay(['scripts/prerender.ts', 'src/data/examConfig.ts']) },
  { loc: `${BASE_URL}/about/`, priority: '0.4', changefreq: 'yearly', lastmod: lastCommitDay(['scripts/prerender.ts']) },
  { loc: `${BASE_URL}/privacy/`, priority: '0.3', changefreq: 'yearly', lastmod: lastCommitDay(['scripts/prerender.ts']) },
];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`).join('\n')}
</urlset>`;
fs.writeFileSync(path.join(DIST_DIR, 'sitemap.xml'), sitemap);

console.log(`✓ モジュール ${count} ページ + 静的4ページ + sitemap.xml（全${urls.length}URL）を生成`);
