import { execFile, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyKashidaToWord, findKashidaSlots } from '../src/core/mushafLayout.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const QURAN_PAGES_PATH = path.join(ROOT, 'src', 'data', 'quran_full_pages.json');

const FONT_CONFIGS = {
  amiri: {
    family: 'Amiri Quran',
    fontPath: path.join(ROOT, 'node_modules', '@fontsource', 'amiri-quran', 'files', 'amiri-quran-arabic-400-normal.woff2'),
    format: 'woff2',
    mime: 'font/woff2',
    outPath: path.join(ROOT, 'src', 'data', 'mushaf_lines_15.json'),
  },
  scheherazade: {
    family: 'Scheherazade New',
    googleCss: 'https://fonts.googleapis.com/css2?family=Scheherazade+New:wght@400;700&display=swap',
    outPath: path.join(ROOT, 'src', 'data', 'mushaf_lines_15_scheherazade.json'),
  },
  hafs: {
    family: 'Hafs',
    fontPath: path.join(ROOT, 'Fonts', 'Hafs.ttf'),
    format: 'truetype',
    mime: 'font/ttf',
    outPath: path.join(ROOT, 'src', 'data', 'mushaf_lines_15_hafs.json'),
  },
};

const fontArgIdx = process.argv.indexOf('--font');
const fontKey = fontArgIdx !== -1 && process.argv[fontArgIdx + 1] ? process.argv[fontArgIdx + 1].toLowerCase() : 'amiri';
const ACTIVE_FONT = FONT_CONFIGS[fontKey] || FONT_CONFIGS.amiri;
const OUT_PATH = ACTIVE_FONT.outPath;

const STANDARD_LINES = 15;
const CONTAINER_PX = 740;
const REF_FONT_PX = fontKey === 'hafs' ? 24.2 : 29.0;
const HAFS_SCALE_MULT = fontKey === 'hafs' ? (24.2 / 29.0) : 1.0;
const MAX_KASHIDA = 10;

function toArabicIndic(num) {
  return String(num).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
}

function startStaticServer() {
  const fontBuf = ACTIVE_FONT.fontPath ? readFileSync(ACTIVE_FONT.fontPath) : null;
  const linkTag = ACTIVE_FONT.googleCss ? `<link href="${ACTIVE_FONT.googleCss}" rel="stylesheet">` : '';
  const fontFace = ACTIVE_FONT.fontPath
    ? `@font-face { font-family: '${ACTIVE_FONT.family}'; src: url('/active-font.bin') format('${ACTIVE_FONT.format}'); font-weight: 400; font-style: normal; }`
    : '';
  const server = http.createServer((req, res) => {
    if (req.url === '/active-font.bin' && fontBuf) {
      res.writeHead(200, { 'Content-Type': ACTIVE_FONT.mime });
      res.end(fontBuf);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html dir="rtl"><head>${linkTag}<style>
      ${fontFace}
      body { font-family: '${ACTIVE_FONT.family}', serif; }
    </style></head><body><span style="font-family:'${ACTIVE_FONT.family}';font-size:${REF_FONT_PX}px;">بِسْمِ اللَّهِ</span></body></html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

async function measureWidthsInEdge(uniqueStrings, pageUrl) {
  const port = 9355 + Math.floor(Math.random() * 100);
  const edgeProc = spawn(EDGE_PATH, [
    '--headless', '--disable-gpu', `--remote-debugging-port=${port}`,
    `--user-data-dir=${process.env.TEMP}\\edge-fix-${Date.now()}`,
    pageUrl,
  ], { stdio: 'ignore' });
  try {
    let targets = null;
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        const json = await res.json();
        if (Array.isArray(json) && json.length > 0) { targets = json; break; }
      } catch { /* wait */ }
    }
    const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    let id = 1;
    const callCdp = (method, params = {}) => new Promise((res, rej) => {
      const cur = id++;
      const onMsg = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id === cur) {
          ws.removeEventListener('message', onMsg);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        }
      };
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id: cur, method, params }));
    });
    const evalRes = await callCdp('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        await document.fonts.ready;
        if (!document.fonts.check("${REF_FONT_PX}px '${ACTIVE_FONT.family}'")) {
          throw new Error("Font failed to load: ${ACTIVE_FONT.family}");
        }
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d');
        ctx.font = '${REF_FONT_PX}px "${ACTIVE_FONT.family}", serif';
        const out = {};
        for (const s of ${JSON.stringify(uniqueStrings)}) out[s] = Number(ctx.measureText(s).width.toFixed(2));
        out.__SPACE__ = Number(ctx.measureText(' ').width.toFixed(2));
        return out;
      })()`,
    });
    ws.close();
    return evalRes.result.value;
  } finally {
    try { execFile('taskkill', ['/PID', String(edgeProc.pid), '/T', '/F'], () => {}); } catch { edgeProc.kill('SIGKILL'); }
  }
}

function buildPageWordItems(page, widths) {
  const items = [];
  const sortedAyahs = [...(page.ayahs || [])].sort((a, b) => a.number - b.number);
  for (const ayah of sortedAyahs) {
    const words = String(ayah.text || '').split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      const isEnd = i === words.length - 1;
      const sepW = isEnd ? ((widths[`﴿${toArabicIndic(ayah.number)}﴾`] || 26) + 14) : 0;
      const slotsLen = findKashidaSlots(w).length;
      const maxK = Math.min(MAX_KASHIDA, slotsLen * 3);
      const wByK = [];
      for (let k = 0; k <= MAX_KASHIDA; k += 1) {
        if (k === 0 || k > maxK) {
          wByK.push(k === 0 ? ((widths[w] || 40) + 5 + sepW) : wByK[k - 1]);
        } else {
          const stretched = applyKashidaToWord(w, k);
          wByK.push((widths[stretched] || (widths[w] || 40)) + 5 + sepW);
        }
      }
      items.push({ text: w, maxK, isEnd, wByK });
    }
  }
  return items;
}

function evaluateCurrent(items, entry, spacePx) {
  const scale = (entry.s || 1) / HAFS_SCALE_MULT;
  let cursor = 0;
  let overflowCount = 0;
  let maxGapPx = 0;
  for (let l = 0; l < entry.c.length; l += 1) {
    const count = entry.c[l];
    const end = cursor + count;
    let textSum = 0;
    for (let i = cursor; i < end; i += 1) {
      const kc = (entry.k && entry.k[String(i)]) || 0;
      textSum += items[i].wByK[Math.min(kc, MAX_KASHIDA)] * scale;
    }
    const rawLinePx = textSum + Math.max(0, count - 1) * spacePx * scale;
    if (rawLinePx > CONTAINER_PX - 4) overflowCount += 1;
    else {
      const gap = count > 1 ? (CONTAINER_PX - textSum) / (count - 1) : 0;
      if (gap > maxGapPx) maxGapPx = gap;
    }
    if (l === entry.c.length - 1 && count < 6) {
      maxGapPx = Math.max(maxGapPx, 45);
    }
    cursor = end;
  }
  return { overflowCount, maxGapPx };
}

function fillLineKashida(items, start, end, kashidaArr, spacePx, scaledContainer) {
  for (let i = start; i < end; i += 1) kashidaArr[i] = 0;
  const count = end - start;
  let curPx = Math.max(0, count - 1) * spacePx;
  for (let i = start; i < end; i += 1) curPx += items[i].wByK[0];

  const targetByGap = scaledContainer - Math.max(0, count - 1) * 15.0;
  const targetPx = Math.min(scaledContainer - 4, Math.max(scaledContainer * 0.90, targetByGap));
  let deficit = targetPx - curPx;
  for (let level = 1; level <= MAX_KASHIDA && deficit > 2; level += 1) {
    for (let i = end - 1; i >= start && deficit > 2; i -= 1) {
      if (level > items[i].maxK || kashidaArr[i] >= level) continue;
      const gain = items[i].wByK[level] - items[i].wByK[level - 1];
      if (gain > 0 && curPx + gain <= scaledContainer - 4) {
        kashidaArr[i] = level;
        curPx += gain;
        deficit -= gain;
      }
    }
  }
}

function solvePageAtScale(items, spacePx, scale) {
  const n = items.length;
  const k = STANDARD_LINES;
  const scaledContainer = CONTAINER_PX / scale;
  const INF = 1e18;
  const dp = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(INF));
  const parent = Array.from({ length: k + 1 }, () => new Int32Array(n + 1).fill(-1));
  dp[0][0] = 0;
  const tempK = new Int8Array(n);
  const idealWords = n / k;

  for (let line = 1; line <= k; line += 1) {
    const minEnd = line * 3;
    const maxEnd = n - (k - line) * 3;
    for (let end = minEnd; end <= maxEnd; end += 1) {
      const minStart = Math.max((line - 1) * 3, end - 16);
      const maxStart = Math.min(end - 3, (line - 1) * 16);
      for (let start = minStart; start <= maxStart; start += 1) {
        if (dp[line - 1][start] >= INF) continue;
        const count = end - start;
        fillLineKashida(items, start, end, tempK, spacePx, scaledContainer);
        let textSum = 0;
        for (let i = start; i < end; i += 1) textSum += items[i].wByK[tempK[i]];
        const rawLinePx = textSum + Math.max(0, count - 1) * spacePx;

        let cost = 0;
        const isLast = line === k;
        if (rawLinePx > scaledContainer - 4) {
          const over = (rawLinePx - (scaledContainer - 4)) * scale;
          cost += 100000 + over * over * 100;
        } else {
          const gap = count > 1 ? ((scaledContainer - textSum) * scale) / (count - 1) : 0;
          cost += (gap - 15) * (gap - 15) * 2.5;
          if (gap > 24) cost += (gap - 24) * (gap - 24) * 20;
        }
        if (isLast && count < 6) cost += (6 - count) * 4000;
        cost += Math.abs(count - idealWords) * 10;
        const tot = dp[line - 1][start] + cost;
        if (tot < dp[line][end]) {
          dp[line][end] = tot;
          parent[line][end] = start;
        }
      }
    }
  }
  const counts = new Array(k);
  const kashida = new Int8Array(n);
  let cur = n;
  for (let line = k; line >= 1; line -= 1) {
    const prev = parent[line][cur];
    counts[line - 1] = cur - prev;
    fillLineKashida(items, prev, cur, kashida, spacePx, scaledContainer);
    cur = prev;
  }
  const kMap = {};
  for (let i = 0; i < n; i += 1) if (kashida[i] > 0) kMap[String(i)] = kashida[i];
  const candidate = { s: Number((scale * HAFS_SCALE_MULT).toFixed(2)), c: counts, k: kMap };
  const ev = evaluateCurrent(items, candidate, spacePx);
  return { candidate, ev };
}

async function main() {
  const quranData = JSON.parse(readFileSync(QURAN_PAGES_PATH, 'utf8'));
  const layout = JSON.parse(readFileSync(OUT_PATH, 'utf8'));
  const pagesByNum = new Map((quranData.pages || []).map((p) => [p.pageNumber, p]));

  const uniqueSet = new Set();
  for (const pNumStr of Object.keys(layout)) {
    const p = pagesByNum.get(Number(pNumStr));
    if (!p) continue;
    for (const a of (p.ayahs || [])) {
      uniqueSet.add(`﴿${toArabicIndic(a.number)}﴾`);
      for (const w of String(a.text || '').split(/\s+/).filter(Boolean)) {
        uniqueSet.add(w);
        const maxK = Math.min(MAX_KASHIDA, findKashidaSlots(w).length * 3);
        for (let k = 1; k <= maxK; k += 1) uniqueSet.add(applyKashidaToWord(w, k));
      }
    }
  }

  const { server, url } = await startStaticServer();
  let widths;
  try { widths = await measureWidthsInEdge(Array.from(uniqueSet), url); } finally { server.close(); }
  const spacePx = widths.__SPACE__ || 5.5;

  let fixedOverflow = 0;
  let fixedOutlier = 0;
  for (const [pNumStr, entry] of Object.entries(layout)) {
    const p = pagesByNum.get(Number(pNumStr));
    if (!p) continue;
    const items = buildPageWordItems(p, widths);
    const curEv = evaluateCurrent(items, entry, spacePx);
    if (curEv.overflowCount === 0 && curEv.maxGapPx <= 24) continue;

    const baseSc = curEv.overflowCount > 0 ? [1.0, 0.96, 0.94, 0.92, 0.90] : [1.0, 1.04, 1.08, 1.12];
    const scales = baseSc.map((s) => s * HAFS_SCALE_MULT);
    let best = { candidate: entry, ev: curEv };
    for (const sc of scales) {
      const res = solvePageAtScale(items, spacePx, sc / HAFS_SCALE_MULT);
      if (res.ev.overflowCount === 0 && res.ev.maxGapPx <= 24) {
        best = res;
        break;
      }
      if (res.ev.overflowCount < best.ev.overflowCount ||
          (res.ev.overflowCount === best.ev.overflowCount && res.ev.maxGapPx < best.ev.maxGapPx)) {
        best = res;
      }
    }
    layout[pNumStr] = best.candidate;
    if (curEv.overflowCount > 0) fixedOverflow += 1;
    else fixedOutlier += 1;
  }

  let finalOverflows = 0;
  let finalOutliers = 0;
  let worstGap = 0;
  let worstPage = null;
  for (const [pNumStr, entry] of Object.entries(layout)) {
    const items = buildPageWordItems(pagesByNum.get(Number(pNumStr)), widths);
    const ev = evaluateCurrent(items, entry, spacePx);
    if (ev.overflowCount > 0) finalOverflows += 1;
    if (ev.maxGapPx > 24) finalOutliers += 1;
    if (ev.maxGapPx > worstGap) { worstGap = ev.maxGapPx; worstPage = Number(pNumStr); }
  }

  writeFileSync(OUT_PATH, JSON.stringify(layout), 'utf8');
  console.log(JSON.stringify({ fixedOverflow, fixedOutlier, finalOverflows, finalOutliers, worstPage, worstGap: Number(worstGap.toFixed(1)) }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
