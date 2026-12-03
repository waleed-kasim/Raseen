import { execFile, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyKashidaToWord, getPrecomputedMushafLayout, measureArabicVisualWidth } from '../src/core/mushafLayout.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const quran = JSON.parse(readFileSync(path.join(ROOT, 'src', 'data', 'quran_full_pages.json'), 'utf8'));

function toArabicIndic(num) {
  return String(num).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
}

const pageSurahCounts = new Map();
for (const p of quran.pages) pageSurahCounts.set(p.pageNumber, (pageSurahCounts.get(p.pageNumber) || 0) + 1);
const standardPages = quran.pages.filter((p) => p.pageNumber > 2 && !p.isComposite && (pageSurahCounts.get(p.pageNumber) || 0) === 1);

const FIX_OVERFLOWS = process.argv.includes('--fix-overflows');
const LAYOUT_PATHS = {
  'Amiri Quran': path.join(ROOT, 'src', 'data', 'mushaf_lines_15.json'),
  'Scheherazade New': path.join(ROOT, 'src', 'data', 'mushaf_lines_15_scheherazade.json'),
  'Hafs': path.join(ROOT, 'src', 'data', 'mushaf_lines_15_hafs.json'),
};

const FONTS = [
  {
    name: 'Amiri Quran',
    fontPath: path.join(ROOT, 'node_modules', '@fontsource', 'amiri-quran', 'files', 'amiri-quran-arabic-400-normal.woff2'),
    format: 'woff2',
    mime: 'font/woff2',
  },
  {
    name: 'Scheherazade New',
    googleCss: 'https://fonts.googleapis.com/css2?family=Scheherazade+New:wght@400;700&display=swap',
  },
  {
    name: 'Hafs',
    fontPath: path.join(ROOT, 'public', 'fonts', 'Hafs.ttf'),
    format: 'truetype',
    mime: 'font/ttf',
  },
];

async function verifyFont(fontCfg) {
  const fontBuf = fontCfg.fontPath ? readFileSync(fontCfg.fontPath) : null;
  const linkTag = fontCfg.googleCss ? `<link href="${fontCfg.googleCss}" rel="stylesheet">` : '';
  const fontDecl = fontCfg.fontPath
    ? `@font-face { font-family: '${fontCfg.name}'; src: url('/font.bin') format('${fontCfg.format}'); }`
    : '';

  const server = http.createServer((req, res) => {
    if (req.url === '/font.bin' && fontBuf) {
      res.writeHead(200, { 'Content-Type': fontCfg.mime });
      res.end(fontBuf);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html dir="rtl"><head>${linkTag}<style>
      ${fontDecl}
      body { margin: 0; font-family: '${fontCfg.name}', serif; }
      .mushaf-page-lines { display: flex; flex-direction: column; gap: 0.12rem; width: 740px; direction: rtl; }
      .mushaf-line { display: flex; flex-wrap: nowrap; justify-content: space-between; align-items: baseline; width: 100%; line-height: 2.25; }
      .mushaf-line--last { justify-content: center; gap: 0.35em; }
      .mushaf-line > span, .mushaf-word-unit { white-space: nowrap; flex-shrink: 0; }
      .visible-word { display: inline-block; padding: 0 0.07em; border: 1px solid transparent; vertical-align: middle; }
      .ayah-separator { display: inline-flex; align-items: center; justify-content: center; margin-inline: 0.25em; font-size: 0.93em; }
    </style></head><body><span style="font-family:'${fontCfg.name}';font-size:29px;">بِسْمِ اللَّهِ</span><div id="stage"></div></body></html>`);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const port = 9410 + Math.floor(Math.random() * 80);
  const edge = spawn(EDGE_PATH, [
    '--headless', '--disable-gpu', `--remote-debugging-port=${port}`,
    `--user-data-dir=${process.env.TEMP}\\edge-ver-${Date.now()}`, url,
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        const json = await res.json();
        const pageTarget = Array.isArray(json) && json.find((t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1'));
        if (pageTarget) { targets = [pageTarget]; break; }
      } catch { /* wait */ }
    }
    const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    await new Promise((r) => setTimeout(r, 1200));
    let id = 1;
    const cdp = (m, p = {}) => new Promise((res, rej) => {
      const c = id++;
      const h = (e) => {
        const d = JSON.parse(e.data);
        if (d.id === c) {
          ws.removeEventListener('message', h);
          if (d.error) rej(new Error(d.error.message));
          else res(d.result);
        }
      };
      ws.addEventListener('message', h);
      ws.send(JSON.stringify({ id: c, method: m, params: p }));
    });

    await cdp('Runtime.evaluate', {
      awaitPromise: true,
      expression: `(async () => { await document.fonts.ready; if (!document.fonts.check("29px '${fontCfg.name}'")) throw new Error("Font not loaded"); })()`,
    });

    const pagesHtml = [];
    for (const p of standardPages) {
      const items = [];
      for (const ay of [...(p.ayahs || [])].sort((a, b) => a.number - b.number)) {
        const wsList = String(ay.text || '').split(/\s+/).filter(Boolean);
        wsList.forEach((w, idx) => {
          const isEnd = idx === wsList.length - 1;
          items.push({ text: w, isEnd, ayahNumber: ay.number, weight: measureArabicVisualWidth(w, isEnd) });
        });
      }
      if (items.length < 60) continue;
      const indexed = items.map((u, i) => ({ ...u, globalIdx: i }));
      const layout = getPrecomputedMushafLayout(indexed, p.pageNumber, (u) => u.weight, fontCfg.name);
      const fontPx = (29 * layout.fontScale).toFixed(2);
      const html = `<div class="mushaf-page-lines" data-page="${p.pageNumber}">
        ${layout.lines.map((lineItems, lIdx) => {
          const isLastShort = lIdx === layout.lines.length - 1 && lineItems.length < 6;
          return `<div class="mushaf-line ${isLastShort ? 'mushaf-line--last' : ''}" style="font-size:${fontPx}px;">
            ${lineItems.map((u) => {
              const kc = layout.kashidaByItemIndex[u.globalIdx] || 0;
              return `<span class="word-unit"><span class="visible-word">${applyKashidaToWord(u.text, kc)}</span>${u.isEnd ? `<span class="ayah-separator">﴿${toArabicIndic(u.ayahNumber)}﴾</span>` : ''}</span>`;
            }).join('')}
          </div>`;
        }).join('')}
      </div>`;
      pagesHtml.push(html);
    }

    const overflowPages = [];
    const wideGapPages = [];
    let totalLines = 0;
    let totalOverflows = 0;

    // Batch 40 pages at a time in DOM for fast, exact getBoundingClientRect + scrollWidth measurement
    for (let i = 0; i < pagesHtml.length; i += 40) {
      const batch = pagesHtml.slice(i, i + 40).join('');
      const evalRes = await cdp('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const stage = document.getElementById('stage');
          stage.innerHTML = ${JSON.stringify(batch)};
          const out = [];
          for (const pageEl of stage.querySelectorAll('.mushaf-page-lines')) {
            const pNum = Number(pageEl.dataset.page);
            let pOver = 0;
            let pMaxGap = 0;
            const lines = pageEl.querySelectorAll('.mushaf-line');
            lines.forEach((line, lIdx) => {
              const lineH = line.getBoundingClientRect().height;
              const fontPx = parseFloat(getComputedStyle(line).fontSize) || 29;
              if (line.scrollWidth > 741 || lineH > fontPx * 2.9) pOver += 1;
              if (!line.classList.contains('mushaf-line--last')) {
                const units = line.querySelectorAll('.word-unit');
                if (units.length > 1) {
                  const wordsW = [...units].reduce((s, u) => s + u.getBoundingClientRect().width, 0);
                  const gap = (740 - wordsW) / (units.length - 1);
                  if (gap > pMaxGap) pMaxGap = gap;
                }
              }
            });
            out.push({ pNum, lines: lines.length, pOver, pMaxGap: Number(pMaxGap.toFixed(1)) });
          }
          return out;
        })()`,
      });
      if (!Array.isArray(evalRes.result?.value)) {
        throw new Error(`Eval failed: ${JSON.stringify(evalRes)}`);
      }
      for (const row of evalRes.result.value) {
        totalLines += row.lines;
        if (row.pOver > 0) {
          totalOverflows += row.pOver;
          overflowPages.push({ page: row.pNum, lines: row.pOver });
        }
        if (row.pMaxGap > 28) {
          wideGapPages.push({ page: row.pNum, maxGap: row.pMaxGap });
        }
      }
    }

    if (FIX_OVERFLOWS && overflowPages.length > 0) {
      const jsonPath = LAYOUT_PATHS[fontCfg.name];
      const layoutJson = JSON.parse(readFileSync(jsonPath, 'utf8'));
      const renderPageHtml = (pObj, entry) => {
        const items = [];
        for (const ay of [...(pObj.ayahs || [])].sort((a, b) => a.number - b.number)) {
          const wsList = String(ay.text || '').split(/\s+/).filter(Boolean);
          wsList.forEach((w, idx) => {
            items.push({ text: w, isEnd: idx === wsList.length - 1, ayahNumber: ay.number });
          });
        }
        const fontPx = (29 * (entry.s || 1)).toFixed(2);
        let cur = 0;
        const linesHtml = entry.c.map((cnt, lIdx) => {
          const slice = items.slice(cur, cur + cnt);
          const startIdx = cur;
          cur += cnt;
          const isLastShort = lIdx === entry.c.length - 1 && slice.length < 6;
          return `<div class="mushaf-line ${isLastShort ? 'mushaf-line--last' : ''}" style="font-size:${fontPx}px;">
            ${slice.map((u, j) => {
              const kc = (entry.k && entry.k[String(startIdx + j)]) || 0;
              return `<span class="word-unit"><span class="visible-word">${applyKashidaToWord(u.text, kc)}</span>${u.isEnd ? `<span class="ayah-separator">﴿${toArabicIndic(u.ayahNumber)}﴾</span>` : ''}</span>`;
            }).join('')}
          </div>`;
        }).join('');
        return `<div class="mushaf-page-lines">${linesHtml}</div>`;
      };

      for (const op of overflowPages) {
        const pObj = standardPages.find((p) => p.pageNumber === op.page);
        const entry = layoutJson[String(op.page)];
        if (!pObj || !entry) continue;

        for (let step = 0; step < 12; step += 1) {
          const testHtml = renderPageHtml(pObj, entry);
          const check = await cdp('Runtime.evaluate', {
            returnByValue: true,
            expression: `(() => {
              const stage = document.getElementById('stage');
              stage.innerHTML = ${JSON.stringify(testHtml)};
              const bad = [];
              stage.querySelectorAll('.mushaf-line').forEach((line, idx) => {
                const lineH = line.getBoundingClientRect().height;
                const fontPx = parseFloat(getComputedStyle(line).fontSize) || 29;
                if (line.scrollWidth > 740 || lineH > fontPx * 2.9) bad.push(idx);
              });
              return bad;
            })()`,
          });
          const badLines = check.result.value;
          if (!badLines || badLines.length === 0) break;

          // First trim kashida on overflowing lines; if none left, reduce scale by 0.02
          let trimmedK = false;
          let cursor = 0;
          for (let l = 0; l < entry.c.length; l += 1) {
            const cnt = entry.c[l];
            if (badLines.includes(l) && entry.k) {
              for (let idx = cursor; idx < cursor + cnt; idx += 1) {
                if (entry.k[String(idx)] > 0) {
                  entry.k[String(idx)] = 0;
                  trimmedK = true;
                }
              }
            }
            cursor += cnt;
          }
          if (!trimmedK) {
            entry.s = Number(Math.max(0.80, (entry.s || 1) - 0.02).toFixed(2));
          }
        }
        layoutJson[String(op.page)] = entry;
      }
      const { writeFileSync } = await import('node:fs');
      writeFileSync(jsonPath, JSON.stringify(layoutJson), 'utf8');
    }

    ws.close();
    return {
      font: fontCfg.name,
      pagesChecked: pagesHtml.length,
      totalLines,
      overflowPageCount: overflowPages.length,
      totalOverflowLines: totalOverflows,
      overflowPages: overflowPages.slice(0, 15),
      wideGapCountGt28: wideGapPages.length,
      wideGapSample: wideGapPages.slice(0, 10),
    };
  } finally {
    server.close();
    try { execFile('taskkill', ['/PID', String(edge.pid), '/T', '/F'], () => {}); } catch { edge.kill('SIGKILL'); }
  }
}

for (const f of FONTS) {
  console.log(JSON.stringify(await verifyFont(f)));
}
