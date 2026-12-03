import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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
    outRel: 'src/data/mushaf_lines_15.json',
  },
  scheherazade: {
    family: 'Scheherazade New',
    googleCss: 'https://fonts.googleapis.com/css2?family=Scheherazade+New:wght@400;700&display=swap',
    outPath: path.join(ROOT, 'src', 'data', 'mushaf_lines_15_scheherazade.json'),
    outRel: 'src/data/mushaf_lines_15_scheherazade.json',
  },
  hafs: {
    family: 'Hafs',
    fontPath: path.join(ROOT, 'Fonts', 'Hafs.ttf'),
    format: 'truetype',
    mime: 'font/ttf',
    outPath: path.join(ROOT, 'src', 'data', 'mushaf_lines_15_hafs.json'),
    outRel: 'src/data/mushaf_lines_15_hafs.json',
  },
};

const fontArgIdx = process.argv.indexOf('--font');
const fontKey = fontArgIdx !== -1 && process.argv[fontArgIdx + 1] ? process.argv[fontArgIdx + 1].toLowerCase() : 'amiri';
const ACTIVE_FONT = FONT_CONFIGS[fontKey] || FONT_CONFIGS.amiri;
const OUT_PATH = ACTIVE_FONT.outPath;

const STANDARD_LINES = 15;
const CONTAINER_PX = 740; // Fixed virtual Mushaf page width (0 overflows on dense pages, scales via cqw)
const REF_FONT_PX = fontKey === 'hafs' ? 24.2 : 29.0; // Hafs glyphs are wider, so 24.2px yields >=15px gaps
const HAFS_SCALE_MULT = fontKey === 'hafs' ? (24.2 / 29.0) : 1.0;
const MAX_KASHIDA_LEVEL = 8;

function startLiveDashboard() {
  const clients = new Set();
  let latestState = {
    phase: 'جاري القياس في Headless Edge...',
    gen: 0,
    totalGens: 50,
    checks: 0,
    avgMaxGapPx: 0,
    worstPage: null,
    worstGapPx: 0,
    outliers: 0,
    overflows: 0,
    done: false,
    logs: [],
  };

  const dashboardHtml = `<!doctype html>
<html dir="rtl" lang="ar">
<head>
<meta charset="utf-8" />
<title>مراقب تحسين صفحات المصحف (50 جيل)</title>
<style>
  body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#0b0f17; color:#f3f4f6; padding:24px; }
  .wrap { max-width:920px; margin:0 auto; }
  h1 { color:#f7d97e; font-size:1.35rem; margin:0 0 16px; }
  .phase { padding:10px 14px; border-radius:10px; background:#141b29; border:1px solid rgba(212,175,55,0.35); margin-bottom:16px; font-weight:700; color:#93c5fd; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:12px; margin-bottom:16px; }
  .card { background:#141b29; border:1px solid rgba(255,255,255,0.1); border-radius:12px; padding:14px; }
  .label { font-size:0.78rem; color:#9ca3af; margin-bottom:4px; }
  .val { font-size:1.45rem; font-weight:800; color:#f7d97e; }
  .val.ok { color:#34d399; }
  .val.warn { color:#fbbf24; }
  .log { background:#090d14; border:1px solid rgba(255,255,255,0.1); border-radius:10px; padding:12px; height:260px; overflow-y:auto; font-family:monospace; font-size:0.82rem; line-height:1.6; }
  .bar-wrap { height:10px; background:#1f2937; border-radius:999px; overflow:hidden; margin-bottom:16px; }
  .bar { height:100%; background:linear-gradient(90deg,#f59e0b,#10b981); width:0%; transition:width 0.2s; }
</style>
</head>
<body>
<div class="wrap">
  <h1>مراقب التحسين التطوري المباشر لصفحات المصحف</h1>
  <div id="phase" class="phase">جاري التهيئة...</div>
  <div class="bar-wrap"><div id="bar" class="bar"></div></div>
  <div class="grid">
    <div class="card"><div class="label">الجيل / التقدم</div><div id="gen" class="val">0 / 50</div></div>
    <div class="card"><div class="label">إجمالي الفحوصات</div><div id="checks" class="val">0</div></div>
    <div class="card"><div class="label">متوسط أقصى فجوة</div><div id="avg" class="val">—</div></div>
    <div class="card"><div class="label">أقصى صفحة (أسوأ فجوة)</div><div id="worst" class="val warn">—</div></div>
    <div class="card"><div class="label">صفحات فوق 25px</div><div id="outliers" class="val">—</div></div>
    <div class="card"><div class="label">حالات الالتفاف (Overflow)</div><div id="overflows" class="val ok">0</div></div>
  </div>
  <div id="log" class="log"></div>
</div>
<script>
  const es = new EventSource('/events');
  es.onmessage = (e) => {
    const s = JSON.parse(e.data);
    document.getElementById('phase').textContent = s.done ? 'اكتمل التحسين وحُفظ الملف بنجاح!' : s.phase;
    document.getElementById('gen').textContent = s.gen + ' / ' + s.totalGens;
    document.getElementById('checks').textContent = s.checks.toLocaleString();
    const avgEl = document.getElementById('avg');
    avgEl.textContent = s.avgMaxGapPx ? s.avgMaxGapPx + ' px' : '—';
    avgEl.className = 'val ' + (s.avgMaxGapPx && s.avgMaxGapPx <= 25 ? 'ok' : 'warn');
    document.getElementById('worst').textContent = s.worstPage ? ('ص ' + s.worstPage + ' (' + s.worstGapPx + 'px)') : '—';
    document.getElementById('outliers').textContent = s.outliers;
    document.getElementById('overflows').textContent = s.overflows;
    const pct = s.totalGens ? Math.min(100, Math.round((s.gen / s.totalGens) * 100)) : 0;
    document.getElementById('bar').style.width = pct + '%';
    const logEl = document.getElementById('log');
    logEl.innerHTML = s.logs.slice(-40).map(l => '<div>' + l + '</div>').join('');
    logEl.scrollTop = logEl.scrollHeight;
  };
</script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify(latestState)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(dashboardHtml);
  });

  const broadcast = (patch, logLine = null) => {
    latestState = {
      ...latestState,
      ...patch,
      logs: logLine ? [...latestState.logs.slice(-60), logLine] : latestState.logs,
    };
    const payload = `data: ${JSON.stringify(latestState)}\n\n`;
    for (const c of clients) {
      try { c.write(payload); } catch { }
    }
  };

  return new Promise((resolve) => {
    server.listen(9240, '127.0.0.1', () => {
      try {
        execFile('cmd', ['/c', 'start', '', 'http://127.0.0.1:9240/'], () => { });
      } catch { }
      resolve({ server, broadcast });
    });
  });
}

function isStandardPage(p, pageSurahCounts) {
  if (!p || !Number.isInteger(p.pageNumber) || p.pageNumber <= 2) return false;
  if ((pageSurahCounts.get(p.pageNumber) || 0) > 1) return false;
  return true;
}

function toArabicIndic(num) {
  const digits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  return String(num).replace(/\d/g, (d) => digits[Number(d)]);
}

function startStaticServer() {
  const fontBytes = ACTIVE_FONT.fontPath ? readFileSync(ACTIVE_FONT.fontPath) : null;
  const linkTag = ACTIVE_FONT.googleCss ? `<link href="${ACTIVE_FONT.googleCss}" rel="stylesheet">` : '';
  const fontFace = ACTIVE_FONT.fontPath
    ? `@font-face { font-family: '${ACTIVE_FONT.family}'; src: url('/active-font.bin') format('${ACTIVE_FONT.format}'); font-weight: 400; font-style: normal; }`
    : '';
  const html = `<!doctype html>
<html dir="rtl" lang="ar">
<head>
<meta charset="utf-8" />
${linkTag}
<style>
  ${fontFace}
  body { font-family: '${ACTIVE_FONT.family}', serif; font-size: ${REF_FONT_PX}px; }
</style>
</head>
<body><span id="probe" style="font-family:'${ACTIVE_FONT.family}';font-size:${REF_FONT_PX}px;">بِسْمِ اللَّهِ</span></body>
</html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/active-font.bin' && fontBytes) {
      res.writeHead(200, { 'Content-Type': ACTIVE_FONT.mime });
      res.end(fontBytes);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function measureWidthsInEdge(uniqueStrings, pageUrl) {
  const debugPort = 9229;
  const edgeProc = spawn(EDGE_PATH, [
    '--headless',
    '--disable-gpu',
    `--remote-debugging-port=${debugPort}`,
    '--no-first-run',
    '--no-default-browser-check',
    pageUrl,
  ], { stdio: 'ignore' });

  const waitForCdp = async () => {
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        if (res.ok) {
          const targets = await res.json();
          const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
          if (pageTarget) return pageTarget.webSocketDebuggerUrl;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Edge CDP did not become ready');
  };

  try {
    const wsUrl = await waitForCdp();
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });

    let msgId = 0;
    const callCdp = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      const onMsg = (ev) => {
        const data = JSON.parse(ev.data);
        if (data.id === id) {
          ws.removeEventListener('message', onMsg);
          if (data.error) reject(new Error(data.error.message));
          else resolve(data.result);
        }
      };
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });

    await callCdp('Runtime.enable');
    const expr = `(async () => {
      await document.fonts.ready;
      if (!document.fonts.check("${REF_FONT_PX}px '${ACTIVE_FONT.family}'")) {
        throw new Error("Font failed to load: ${ACTIVE_FONT.family}");
      }
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.font = "${REF_FONT_PX}px '${ACTIVE_FONT.family}', serif";
      const items = ${JSON.stringify(uniqueStrings)};
      const out = {};
      for (const s of items) {
        out[s] = Number(ctx.measureText(s).width.toFixed(2));
      }
      out['__SPACE__'] = Number(ctx.measureText(' ').width.toFixed(2));
      return out;
    })()`;

    const evalRes = await callCdp('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    ws.close();
    return evalRes.result.value;
  } finally {
    try {
      execFile('taskkill', ['/PID', String(edgeProc.pid), '/T', '/F'], () => { });
    } catch {
      edgeProc.kill('SIGKILL');
    }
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
      const sepW = isEnd ? ((widths[`﴿${toArabicIndic(ayah.number)}﴾`] || 26) + 16) : 0;
      const slotsLen = findKashidaSlots(w).length;
      const maxK = Math.min(MAX_KASHIDA_LEVEL, slotsLen * 3);
      const wByK = [];
      for (let k = 0; k <= MAX_KASHIDA_LEVEL; k += 1) {
        if (k === 0 || k > maxK) {
          wByK.push(k === 0 ? ((widths[w] || 40) + 6 + sepW) : wByK[k - 1]);
        } else {
          const stretched = applyKashidaToWord(w, k);
          wByK.push((widths[stretched] || (widths[w] || 40)) + 6 + sepW);
        }
      }
      items.push({
        text: w,
        maxK,
        isEnd,
        wByK,
      });
    }
  }
  return items;
}

function fillLineKashida(items, start, end, kashidaArr, spacePx, containerPx, targetFillRatio, maxPerWord) {
  for (let i = start; i < end; i += 1) kashidaArr[i] = 0;
  const count = end - start;
  let curPx = Math.max(0, count - 1) * spacePx;
  for (let i = start; i < end; i += 1) curPx += items[i].wByK[0];

  // Target ~15px inter-word gap across ALL lines including line 15
  const targetByGap = containerPx - Math.max(0, count - 1) * 15.0;
  const targetPx = Math.min(containerPx - 4, Math.max(containerPx * targetFillRatio, targetByGap));
  let deficit = targetPx - curPx;
  for (let level = 1; level <= maxPerWord && deficit > 3; level += 1) {
    for (let i = end - 1; i >= start && deficit > 3; i -= 1) {
      if (level > items[i].maxK || kashidaArr[i] >= level) continue;
      const gain = items[i].wByK[level] - items[i].wByK[level - 1];
      if (gain > 0 && curPx + gain <= containerPx - 4) {
        kashidaArr[i] = level;
        curPx += gain;
        deficit -= gain;
      }
    }
  }
}

function evaluateLineSplit(items, boundaries, kashidaCounts, spacePx, containerPx, scale = 1) {
  let overflowCount = 0;
  let totalPenalty = 0;
  let maxGapPx = 0;

  for (let l = 0; l < boundaries.length - 1; l += 1) {
    const start = boundaries[l];
    const end = boundaries[l + 1];
    const count = end - start;
    let textSum = 0;
    for (let i = start; i < end; i += 1) {
      textSum += items[i].wByK[kashidaCounts[i] || 0] * scale;
    }
    const minSpaces = Math.max(0, count - 1) * spacePx * scale;
    const rawLinePx = textSum + minSpaces;

    const isLast = l === boundaries.length - 2;
    if (rawLinePx > containerPx - 4) {
      const over = rawLinePx - (containerPx - 4);
      overflowCount += 1;
      totalPenalty += 8000 + over * over * 15;
    } else {
      const gap = count > 1 ? (containerPx - textSum) / (count - 1) : 0;
      if (gap > maxGapPx) maxGapPx = gap;
      if (gap > 24) {
        totalPenalty += (gap - 24) * (gap - 24) * 8;
      }
      totalPenalty += Math.abs(gap - spacePx * scale) * 1.2;
    }
    if (isLast && count < 6) totalPenalty += (6 - count) * 4000;

    if (count < 6) totalPenalty += (6 - count) * 45;
    if (count > 12) totalPenalty += (count - 12) * 45;
  }

  return { totalPenalty, overflowCount, maxGapPx };
}

function dpPartitionWithGenome(items, genome, spacePx, containerPx) {
  const n = items.length;
  const k = STANDARD_LINES;
  const targetPx = genome.targetRatio * containerPx;

  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    prefix[i + 1] = prefix[i] + items[i].wByK[0] + spacePx;
  }

  const INF = 1e18;
  const dp = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(INF));
  const parent = Array.from({ length: k + 1 }, () => new Int32Array(n + 1).fill(-1));
  dp[0][0] = 0;

  for (let line = 1; line <= k; line += 1) {
    const minEnd = line;
    const maxEnd = n - (k - line);
    for (let end = minEnd; end <= maxEnd; end += 1) {
      for (let start = line - 1; start < end; start += 1) {
        if (dp[line - 1][start] >= INF) continue;
        const wCount = end - start;
        const linePx = prefix[end] - prefix[start] - spacePx;
        let cost = dp[line - 1][start];
        if (linePx > containerPx) {
          cost += genome.overflowWeight * (linePx - containerPx + 5);
        } else {
          const diff = linePx - targetPx;
          cost += diff * diff * genome.balanceWeight;
        }
        cost += Math.abs(wCount - genome.idealWords) * genome.countWeight;
        if (cost < dp[line][end]) {
          dp[line][end] = cost;
          parent[line][end] = start;
        }
      }
    }
  }

  const boundaries = new Array(k + 1);
  boundaries[k] = n;
  let cur = n;
  for (let line = k; line >= 1; line -= 1) {
    const prev = parent[line][cur];
    boundaries[line - 1] = prev >= 0 ? prev : line - 1;
    cur = boundaries[line - 1];
  }

  const kashida = new Int8Array(n);
  for (let l = 0; l < k; l += 1) {
    fillLineKashida(items, boundaries[l], boundaries[l + 1], kashida, spacePx, containerPx, genome.kashidaFillRatio, genome.maxPerWord);
  }

  return { boundaries, kashida };
}

function solveExactLinesDP(items, spacePx, containerPx, maxPerWord) {
  const n = items.length;
  const k = STANDARD_LINES;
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
      const minStart = Math.max((line - 1) * 3, end - 15);
      const maxStart = Math.min(end - 4, (line - 1) * 15);
      for (let start = minStart; start <= maxStart; start += 1) {
        if (dp[line - 1][start] >= INF) continue;
        const count = end - start;
        fillLineKashida(items, start, end, tempK, spacePx, containerPx, 0.90, maxPerWord);
        let textSum = 0;
        for (let i = start; i < end; i += 1) textSum += items[i].wByK[tempK[i]];
        const minSpaces = Math.max(0, count - 1) * spacePx;
        const rawLinePx = textSum + minSpaces;

        let lineCost = 0;
        const isLast = line === k;
        if (rawLinePx > containerPx - 4) {
          const over = rawLinePx - (containerPx - 4);
          lineCost += 50000 + over * over * 50;
        } else if (!isLast || count >= 6) {
          const gap = count > 1 ? (containerPx - textSum) / (count - 1) : 0;
          lineCost += (gap - 15) * (gap - 15) * 2.5;
          if (gap > 24) lineCost += (gap - 24) * (gap - 24) * 12;
        }
        lineCost += Math.abs(count - idealWords) * 12;

        const total = dp[line - 1][start] + lineCost;
        if (total < dp[line][end]) {
          dp[line][end] = total;
          parent[line][end] = start;
        }
      }
    }
  }

  if (dp[k][n] >= INF) return null;
  const boundaries = new Array(k + 1);
  boundaries[k] = n;
  let cur = n;
  for (let line = k; line >= 1; line -= 1) {
    boundaries[line - 1] = parent[line][cur];
    cur = boundaries[line - 1];
  }
  const kashida = new Int8Array(n);
  for (let l = 0; l < k; l += 1) {
    fillLineKashida(items, boundaries[l], boundaries[l + 1], kashida, spacePx, containerPx, 0.90, maxPerWord);
  }
  return { boundaries, kashida };
}

function optimizePageEvolutionary(items, initialBoundaries, initialKashida, spacePx, containerPx, genome) {
  let bestScale = 1.0;
  let bestB = [...initialBoundaries];
  let bestK = Int8Array.from(initialKashida);
  let bestEval = evaluateLineSplit(items, bestB, bestK, spacePx, containerPx, bestScale);

  // Exact global 15-line DP whenever there is any overflow or wide gap
  if (bestEval.overflowCount > 0 || bestEval.maxGapPx > 22) {
    const exact = solveExactLinesDP(items, spacePx, containerPx, MAX_KASHIDA_LEVEL);
    if (exact) {
      const ev = evaluateLineSplit(items, exact.boundaries, exact.kashida, spacePx, containerPx, 1.0);
      if (ev.totalPenalty < bestEval.totalPenalty) {
        bestB = exact.boundaries;
        bestK = exact.kashida;
        bestEval = ev;
      }
    }
  }

  if (bestEval.overflowCount === 0 && bestEval.maxGapPx <= 18) {
    return { boundaries: bestB, kashida: bestK, scale: bestScale, eval: bestEval };
  }

  const scaledContainer = containerPx / bestScale;
  for (let gen = 0; gen < 60; gen += 1) {
    let improved = false;
    for (let bIdx = 1; bIdx < bestB.length - 1; bIdx += 1) {
      for (const delta of [-2, -1, 1, 2]) {
        const candB = [...bestB];
        candB[bIdx] += delta;
        if (candB[bIdx] <= candB[bIdx - 1] || candB[bIdx] >= candB[bIdx + 1]) continue;

        const candK = Int8Array.from(bestK);
        for (const l of [bIdx - 1, bIdx]) {
          fillLineKashida(items, candB[l], candB[l + 1], candK, spacePx, scaledContainer, 0.985, genome.maxPerWord);
        }

        const candEval = evaluateLineSplit(items, candB, candK, spacePx, containerPx, bestScale);
        if (candEval.totalPenalty < bestEval.totalPenalty) {
          bestB = candB;
          bestK = candK;
          bestEval = candEval;
          improved = true;
        }
      }
    }
    if (!improved || (bestEval.overflowCount === 0 && bestEval.maxGapPx <= 20)) break;
  }

  return { boundaries: bestB, kashida: bestK, scale: bestScale, eval: bestEval };
}

async function main() {
  if (!existsSync(EDGE_PATH)) {
    throw new Error(`Edge binary not found at ${EDGE_PATH}`);
  }
  const { server: dashServer, broadcast } = await startLiveDashboard();
  const quranData = JSON.parse(readFileSync(QURAN_PAGES_PATH, 'utf8'));
  const pages = quranData.pages || [];

  const pageSurahCounts = new Map();
  for (const p of pages) {
    pageSurahCounts.set(p.pageNumber, (pageSurahCounts.get(p.pageNumber) || 0) + 1);
  }

  const standardPages = pages.filter((p) => isStandardPage(p, pageSurahCounts));
  const uniqueSet = new Set();
  for (const p of standardPages) {
    for (const a of (p.ayahs || [])) {
      uniqueSet.add(`﴿${toArabicIndic(a.number)}﴾`);
      for (const w of String(a.text || '').split(/\s+/).filter(Boolean)) {
        uniqueSet.add(w);
        const slotsLen = findKashidaSlots(w).length;
        const maxK = Math.min(MAX_KASHIDA_LEVEL, slotsLen * 3);
        for (let k = 1; k <= maxK; k += 1) {
          uniqueSet.add(applyKashidaToWord(w, k));
        }
      }
    }
  }

  console.log(`Measuring ${uniqueSet.size} unique tokens (including multi-slot Kashida k=1..${MAX_KASHIDA_LEVEL}) in Headless Edge...`);
  broadcast({ phase: `قياس ${uniqueSet.size.toLocaleString()} كلمة وتمديد في المتصفح...` }, `Measuring ${uniqueSet.size} tokens in Edge...`);
  const { server, url } = await startStaticServer();
  let widths;
  try {
    widths = await measureWidthsInEdge(Array.from(uniqueSet), url);
  } finally {
    server.close();
  }

  const spacePx = widths.__SPACE__ || 5.5;
  const pageItemsList = standardPages
    .map((p) => ({ pageNumber: p.pageNumber, items: buildPageWordItems(p, widths) }))
    .filter((entry) => entry.items.length >= 60);

  console.log(`Phase 1: Full-corpus global evolutionary generations across ALL ${pageItemsList.length} standard pages...`);
  broadcast({
    phase: `المرحلة 1: 50 جيل من التغيرات العامة على ${pageItemsList.length} صفحة`,
    gen: 0,
    totalGens: 50,
  }, `Phase 1 started across ${pageItemsList.length} pages`);

  let bestGlobalGenome = {
    targetRatio: 0.86,
    kashidaFillRatio: 0.985,
    overflowWeight: 1200,
    balanceWeight: 1.0,
    countWeight: 14,
    idealWords: 8.5,
    maxPerWord: 7,
  };
  let bestGlobalScore = Infinity;
  let totalChecks = 0;
  const rand = (min, max) => min + Math.random() * (max - min);

  for (let gen = 0; gen < 50; gen += 1) {
    const population = [bestGlobalGenome];
    for (let i = 1; i < 4; i += 1) {
      population.push({
        targetRatio: Math.max(0.74, Math.min(0.95, bestGlobalGenome.targetRatio + rand(-0.04, 0.04))),
        kashidaFillRatio: Math.max(0.94, Math.min(0.995, bestGlobalGenome.kashidaFillRatio + rand(-0.015, 0.015))),
        overflowWeight: Math.max(400, bestGlobalGenome.overflowWeight + rand(-150, 250)),
        balanceWeight: Math.max(0.4, bestGlobalGenome.balanceWeight + rand(-0.3, 0.3)),
        countWeight: Math.max(4, bestGlobalGenome.countWeight + rand(-4, 4)),
        idealWords: 8.5,
        maxPerWord: gen % 2 === 0 ? 7 : 6,
      });
    }

    let genWorstPage = null;
    let genWorstGap = 0;
    let genOutliers = 0;
    let genOverflows = 0;
    let genGapSum = 0;

    for (const genome of population) {
      await new Promise((r) => setImmediate(r));
      let score = 0;
      let gOut = 0;
      let gOver = 0;
      let gGapSum = 0;
      let gWorstP = null;
      let gWorstG = 0;

      for (const entry of pageItemsList) {
        totalChecks += 1;
        const { boundaries, kashida } = dpPartitionWithGenome(entry.items, genome, spacePx, CONTAINER_PX);
        const ev = evaluateLineSplit(entry.items, boundaries, kashida, spacePx, CONTAINER_PX);
        score += ev.totalPenalty;
        gGapSum += ev.maxGapPx;
        if (ev.overflowCount > 0) gOver += 1;
        if (ev.maxGapPx > 25) gOut += 1;
        if (ev.maxGapPx > gWorstG) {
          gWorstG = ev.maxGapPx;
          gWorstP = entry.pageNumber;
        }
      }
      if (score < bestGlobalScore) {
        bestGlobalScore = score;
        bestGlobalGenome = genome;
        genOutliers = gOut;
        genOverflows = gOver;
        genGapSum = gGapSum;
        genWorstPage = gWorstP;
        genWorstGap = gWorstG;
      } else if (genome === population[0] && genGapSum === 0) {
        genOutliers = gOut;
        genOverflows = gOver;
        genGapSum = gGapSum;
        genWorstPage = gWorstP;
        genWorstGap = gWorstG;
      }
    }

    broadcast({
      gen: gen + 1,
      totalGens: 50,
      checks: totalChecks,
      avgMaxGapPx: Number((genGapSum / pageItemsList.length).toFixed(2)),
      worstPage: genWorstPage,
      worstGapPx: Number(genWorstGap.toFixed(1)),
      outliers: genOutliers,
      overflows: genOverflows,
    }, `Gen ${gen + 1}/50 | avgMaxGap=${(genGapSum / pageItemsList.length).toFixed(2)}px | worst=p${genWorstPage}(${genWorstGap.toFixed(1)}px) | >25px=${genOutliers}`);
  }

  console.log('Phase 1 Best Genome:', JSON.stringify(bestGlobalGenome));
  broadcast({
    phase: 'المرحلة 2: معالجة فردية للصفحات المستعصية...',
    gen: 0,
    totalGens: pageItemsList.length,
  }, 'Phase 2: Per-page evolutionary fine-tuning started...');

  let phase1Outliers = 0;
  let phase1GapSum = 0;
  let finalOutliers = 0;
  let finalOverflows = 0;
  let finalGapSum = 0;
  let finalWorstPage = null;
  let finalWorstGap = 0;
  const result = {};

  for (let idx = 0; idx < pageItemsList.length; idx += 1) {
    const entry = pageItemsList[idx];
    const p1 = dpPartitionWithGenome(entry.items, bestGlobalGenome, spacePx, CONTAINER_PX);
    const p1Eval = evaluateLineSplit(entry.items, p1.boundaries, p1.kashida, spacePx, CONTAINER_PX);
    phase1GapSum += p1Eval.maxGapPx;
    if (p1Eval.overflowCount > 0 || p1Eval.maxGapPx > 25) {
      phase1Outliers += 1;
    }

    const tuned = optimizePageEvolutionary(entry.items, p1.boundaries, p1.kashida, spacePx, CONTAINER_PX, bestGlobalGenome);
    totalChecks += 1;
    if (tuned.eval.overflowCount > 0) finalOverflows += 1;
    if (tuned.eval.maxGapPx > 25) finalOutliers += 1;
    finalGapSum += tuned.eval.maxGapPx;
    if (tuned.eval.maxGapPx > finalWorstGap) {
      finalWorstGap = tuned.eval.maxGapPx;
      finalWorstPage = entry.pageNumber;
    }

    if (idx % 10 === 0 || idx === pageItemsList.length - 1) {
      broadcast({
        gen: idx + 1,
        totalGens: pageItemsList.length,
        checks: totalChecks,
        avgMaxGapPx: Number((finalGapSum / (idx + 1)).toFixed(2)),
        worstPage: finalWorstPage,
        worstGapPx: Number(finalWorstGap.toFixed(1)),
        outliers: finalOutliers,
        overflows: finalOverflows,
      }, idx % 50 === 0 ? `Page ${entry.pageNumber}: maxGap=${tuned.eval.maxGapPx.toFixed(1)}px` : null);
      await new Promise((r) => setImmediate(r));
    }

    const counts = [];
    for (let l = 0; l < tuned.boundaries.length - 1; l += 1) {
      counts.push(tuned.boundaries[l + 1] - tuned.boundaries[l]);
    }
    const kashidaMap = {};
    for (let i = 0; i < tuned.kashida.length; i += 1) {
      if (tuned.kashida[i] > 0) kashidaMap[String(i)] = tuned.kashida[i];
    }

    result[String(entry.pageNumber)] = {
      s: Number((tuned.scale * HAFS_SCALE_MULT).toFixed(2)),
      c: counts,
      k: kashidaMap,
    };
  }

  writeFileSync(OUT_PATH, JSON.stringify(result), 'utf8');
  const summary = {
    verdict: 'DONE',
    containerPx: CONTAINER_PX,
    refFontPx: REF_FONT_PX,
    totalStandardPages: pageItemsList.length,
    phase1Outliers,
    phase1AvgMaxGapPx: Number((phase1GapSum / pageItemsList.length).toFixed(2)),
    finalOutliers,
    finalOverflows,
    finalAvgMaxGapPx: Number((finalGapSum / pageItemsList.length).toFixed(2)),
    worstPage: finalWorstPage,
    worstGapPx: Number(finalWorstGap.toFixed(1)),
    font: ACTIVE_FONT.family,
    outputFile: ACTIVE_FONT.outRel,
  };
  broadcast({ done: true }, `DONE: avgMaxGap=${summary.finalAvgMaxGapPx}px, outliers(>25px)=${finalOutliers}, overflows=${finalOverflows}`);
  console.log(JSON.stringify(summary, null, 2));
  await new Promise((r) => setTimeout(r, 1500));
  dashServer.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
