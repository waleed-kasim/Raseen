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

const CONTAINER_PX = 740;
const REF_FONT_PX = 29.0;
const MAX_KASHIDA = 10;

const FONT_TARGETS = [
  {
    id: 'Amiri Quran',
    googleCss: 'https://fonts.googleapis.com/css2?family=Amiri+Quran&display=swap',
    outPath: path.join(ROOT, 'src', 'data', 'mushaf_lines_15.json'),
  },
  {
    id: 'Hafs',
    fontPath: path.join(ROOT, 'public', 'fonts', 'Hafs.ttf'),
    mime: 'font/ttf',
    outPath: path.join(ROOT, 'src', 'data', 'mushaf_lines_15_hafs.json'),
  },
  {
    id: 'Scheherazade New',
    googleCss: 'https://fonts.googleapis.com/css2?family=Scheherazade+New:wght@400;700&display=swap',
    outPath: path.join(ROOT, 'src', 'data', 'mushaf_lines_15_scheherazade.json'),
  },
];

function toArabicIndic(num) {
  return String(num).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
}

function startFontServer(target) {
  const fontBuf = target.fontPath ? readFileSync(target.fontPath) : null;
  const server = http.createServer((req, res) => {
    if (req.url === '/font.bin' && fontBuf) {
      res.writeHead(200, { 'Content-Type': target.mime });
      res.end(fontBuf);
      return;
    }
    const fontDecl = target.fontPath
      ? `@font-face { font-family: '${target.id}'; src: url('/font.bin') format('truetype'); font-weight: 400; font-style: normal; }`
      : '';
    const linkTag = target.googleCss ? `<link href="${target.googleCss}" rel="stylesheet">` : '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html dir="rtl"><head>${linkTag}<style>
      ${fontDecl}
      body { font-family: '${target.id}', serif; }
    </style></head><body>OK</body></html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

async function measureWidthsInEdge(uniqueStrings, pageUrl, fontFamily) {
  const port = 9475 + Math.floor(Math.random() * 100);
  const edgeProc = spawn(EDGE_PATH, [
    '--headless', '--disable-gpu', `--remote-debugging-port=${port}`,
    `--user-data-dir=${process.env.TEMP}\\edge-nonstd-${Date.now()}`,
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
    await new Promise((r) => setTimeout(r, 700));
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
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d');
        ctx.font = '${REF_FONT_PX}px "${fontFamily}", serif';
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

async function fetchMadinahPageVerses(pageNumber) {
  const url = `https://api.quran.com/api/v4/verses/by_page/${pageNumber}?words=true&word_fields=text_uthmani,line_number&per_page=50`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === 2) throw err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  return null;
}

function buildMadinahLinePlan(chunks, apiData) {
  // Map each (surah:ayah) -> array of line_numbers per word (excluding end marker) from Quran.com Madinah Mushaf
  const apiWordsByAyah = new Map();
  for (const v of (apiData.verses || [])) {
    const wordsOnly = (v.words || []).filter((w) => w.char_type_name === 'word');
    const allTokens = (v.words || []);
    const endToken = allTokens.find((w) => w.char_type_name === 'end');
    apiWordsByAyah.set(v.verse_key, {
      words: wordsOnly,
      endLine: endToken ? endToken.line_number : (wordsOnly[wordsOnly.length - 1]?.line_number || 15),
    });
  }

  // Flatten chunks into ordered word items with exact Madinah line_number (1..15)
  const wordItems = [];
  const chunkMeta = [];
  for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
    const chunk = chunks[cIdx];
    const surahNum = chunk.surahNumber ?? chunk.surahId;
    const sortedAyahs = [...(chunk.ayahs || [])].sort((a, b) => a.number - b.number);
    const isSurahStart = sortedAyahs.some((a) => a.number === 1);
    chunkMeta.push({
      chunkIdx: cIdx,
      surahId: surahNum,
      surahName: chunk.surahName,
      isSurahStart,
      showBismillah: isSurahStart && surahNum !== 9 && surahNum !== 1,
      firstLine: null,
    });

    for (const ayah of sortedAyahs) {
      const localWords = String(ayah.text || '').trim().split(/\s+/).filter(Boolean);
      const vKey = `${surahNum}:${ayah.number}`;
      const apiAyah = apiWordsByAyah.get(vKey);
      if (!apiAyah || apiAyah.words.length === 0) {
        throw new Error(`Missing API ayah ${vKey}`);
      }
      for (let i = 0; i < localWords.length; i += 1) {
        // Proportionally map index if Uthmani stop-symbol splitting differs by 1 token
        const mappedIdx = localWords.length === apiAyah.words.length
          ? i
          : Math.min(apiAyah.words.length - 1, Math.round((i / Math.max(1, localWords.length - 1)) * (apiAyah.words.length - 1)));
        const lineNum = apiAyah.words[mappedIdx].line_number;
        if (chunkMeta[cIdx].firstLine === null || lineNum < chunkMeta[cIdx].firstLine) {
          chunkMeta[cIdx].firstLine = lineNum;
        }
        wordItems.push({
          text: localWords[i],
          ayahNumber: ayah.number,
          isEnd: i === localWords.length - 1,
          chunkIdx: cIdx,
          lineNum,
        });
      }
    }
  }

  // Build 15 explicit slots (surah header / bismillah / text) matching Madinah Mushaf
  const slots = [];
  const lineWords = Array.from({ length: 15 }, () => []);
  for (const w of wordItems) {
    const idx = Math.max(0, Math.min(14, w.lineNum - 1));
    lineWords[idx].push(w);
  }

  // Assign surah headers and bismillah lines to the empty lines directly preceding each new surah's firstLine
  const specialByLine = new Map();
  for (const meta of chunkMeta) {
    if (!meta.isSurahStart && meta.chunkIdx === 0) continue;
    const firstIdx = Math.max(0, (meta.firstLine || 1) - 1);
    if (meta.showBismillah && firstIdx >= 2 && lineWords[firstIdx - 1].length === 0 && lineWords[firstIdx - 2].length === 0) {
      specialByLine.set(firstIdx - 2, { kind: 'surah', surahId: meta.surahId, surahName: meta.surahName, chunkIdx: meta.chunkIdx });
      specialByLine.set(firstIdx - 1, { kind: 'bismillah', surahId: meta.surahId, chunkIdx: meta.chunkIdx });
    } else if (meta.isSurahStart && firstIdx >= 1 && lineWords[firstIdx - 1].length === 0) {
      specialByLine.set(firstIdx - 1, { kind: 'surah', surahId: meta.surahId, surahName: meta.surahName, chunkIdx: meta.chunkIdx });
      if (meta.showBismillah) {
        // Rare case (e.g., 1 empty line): attach bismillah right after surah divider in same slot
        specialByLine.get(firstIdx - 1).withBismillah = true;
      }
    }
  }

  const counts = [];
  for (let l = 0; l < 15; l += 1) {
    if (specialByLine.has(l)) {
      slots.push(specialByLine.get(l));
      counts.push(0);
    } else if (lineWords[l].length > 0) {
      slots.push({ kind: 'text', chunkIdx: lineWords[l][0].chunkIdx, count: lineWords[l].length });
      counts.push(lineWords[l].length);
    } else {
      slots.push({ kind: 'empty' });
      counts.push(0);
    }
  }

  return { wordItems, counts, slots };
}

function buildMeasuredItems(wordItems, widths) {
  return wordItems.map((w) => {
    const sepW = w.isEnd ? ((widths[`﴿${toArabicIndic(w.ayahNumber)}﴾`] || 26) + 14) : 0;
    const slotsLen = findKashidaSlots(w.text).length;
    const maxK = Math.min(MAX_KASHIDA, slotsLen * 3);
    const wByK = [];
    for (let k = 0; k <= MAX_KASHIDA; k += 1) {
      if (k === 0 || k > maxK) {
        wByK.push(k === 0 ? ((widths[w.text] || 40) + 5 + sepW) : wByK[k - 1]);
      } else {
        const stretched = applyKashidaToWord(w.text, k);
        wByK.push((widths[stretched] || (widths[w.text] || 40)) + 5 + sepW);
      }
    }
    return { ...w, maxK, wByK };
  });
}

function fillFixedLineKashida(items, start, end, kashidaArr, spacePx, scaledContainer, isLastOfChunk) {
  for (let i = start; i < end; i += 1) kashidaArr[i] = 0;
  const count = end - start;
  let curPx = Math.max(0, count - 1) * spacePx;
  for (let i = start; i < end; i += 1) curPx += items[i].wByK[0];
  if (isLastOfChunk && count < 6) return;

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

function optimizeFixedLinesForFont(wordItems, counts, slots, widths) {
  const items = buildMeasuredItems(wordItems, widths);
  const spacePx = widths.__SPACE__ || 8;

  // Find minimum fontScale (within 0.78..1.0) where ZERO fixed lines overflow 740px
  let chosenScale = 1.0;
  for (let s = 1.0; s >= 0.78; s -= 0.02) {
    const scaledContainer = CONTAINER_PX / s;
    let cursor = 0;
    let overflow = false;
    for (let l = 0; l < counts.length; l += 1) {
      const cnt = counts[l];
      if (cnt > 0) {
        let curPx = Math.max(0, cnt - 1) * spacePx;
        for (let i = cursor; i < cursor + cnt; i += 1) curPx += items[i].wByK[0];
        if (curPx > scaledContainer - 4) {
          overflow = true;
          break;
        }
        cursor += cnt;
      }
    }
    if (!overflow) {
      chosenScale = Number(s.toFixed(3));
      break;
    }
    chosenScale = Number(s.toFixed(3));
  }

  const scaledContainer = CONTAINER_PX / chosenScale;
  const kashida = new Array(items.length).fill(0);
  let cursor = 0;
  for (let l = 0; l < counts.length; l += 1) {
    const cnt = counts[l];
    if (cnt > 0) {
      const nextTextSlot = slots.slice(l + 1).find((sl) => sl.kind === 'text');
      const isLastOfChunk = !nextTextSlot || nextTextSlot.chunkIdx !== slots[l].chunkIdx;
      fillFixedLineKashida(items, cursor, cursor + cnt, kashida, spacePx, scaledContainer, isLastOfChunk);
      cursor += cnt;
    }
  }

  return { c: counts, k: kashida, s: chosenScale, slots };
}

async function main() {
  const allChunks = JSON.parse(readFileSync(QURAN_PAGES_PATH, 'utf8')).pages;
  const byPage = new Map();
  for (const ch of allChunks) {
    const n = Number(ch.pageNumber);
    if (!byPage.has(n)) byPage.set(n, []);
    byPage.get(n).push(ch);
  }
  for (const [, arr] of byPage) arr.sort((a, b) => (a.surahNumber ?? a.surahId) - (b.surahNumber ?? b.surahId));

  const baseJson = JSON.parse(readFileSync(FONT_TARGETS[0].outPath, 'utf8'));
  const targetPages = [];
  for (let n = 3; n <= 604; n += 1) {
    if (!baseJson[String(n)] || Array.isArray(baseJson[String(n)].slots)) targetPages.push(n);
  }
  console.log(`Building exact Madinah 15-line layouts for ${targetPages.length} non-standard pages...`);

  const plans = new Map();
  const uniqueStrings = new Set();

  for (const n of targetPages) {
    const chunks = byPage.get(n) || [];
    const apiData = await fetchMadinahPageVerses(n);
    const plan = buildMadinahLinePlan(chunks, apiData);
    plans.set(n, plan);

    for (const w of plan.wordItems) {
      uniqueStrings.add(w.text);
      const slotsLen = findKashidaSlots(w.text).length;
      const maxK = Math.min(MAX_KASHIDA, slotsLen * 3);
      for (let k = 1; k <= maxK; k += 1) {
        uniqueStrings.add(applyKashidaToWord(w.text, k));
      }
      if (w.isEnd) uniqueStrings.add(`﴿${toArabicIndic(w.ayahNumber)}﴾`);
    }
    if (targetPages.indexOf(n) % 10 === 0) {
      console.log(`Fetched ${targetPages.indexOf(n) + 1}/${targetPages.length} (page ${n})`);
    }
  }

  const uniqueArr = Array.from(uniqueStrings);
  console.log(`Measured unique strings to evaluate in Edge: ${uniqueArr.length}`);

  for (const target of FONT_TARGETS) {
    const { server, url } = await startFontServer(target);
    try {
      console.log(`Measuring widths for font: ${target.id}...`);
      const widths = await measureWidthsInEdge(uniqueArr, url, target.id);
      const jsonData = JSON.parse(readFileSync(target.outPath, 'utf8'));
      for (const n of targetPages) {
        const plan = plans.get(n);
        jsonData[String(n)] = optimizeFixedLinesForFont(plan.wordItems, plan.counts, plan.slots, widths);
      }
      writeFileSync(target.outPath, JSON.stringify(jsonData));
      console.log(`Updated ${target.outPath} (+${targetPages.length} pages).`);
    } finally {
      server.close();
    }
  }
  console.log('DONE: All 51 non-standard pages optimized across all 3 fonts.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
