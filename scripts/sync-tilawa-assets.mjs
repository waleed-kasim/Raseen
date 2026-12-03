import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MIRROR_DIR = path.join(ROOT, 'public', 'tilawa', 'v2');
const UPSTREAM_BASE = 'https://tilawa.dev/v2/';
const ORT_VERSION = '1.30.0';

const PINNED_MODELS = [
  {
    tier: 'full',
    path: 'models/tilawa-v2-full-c16-l128-int8/1/model.onnx',
    bytes: 67805289,
    sha256: '755f72bd74d7a1867823ad1a5849c04439454a0fbf571713a49168a01c157f8a',
  },
  {
    tier: 'lite',
    path: 'models/tilawa-v2-lite-c16-l128-int8/1/model.onnx',
    bytes: 24684101,
    sha256: '46a9eb19dd20174dd7236364202f98d6f35027c6aba9e1c550d4ad69f34557af',
  },
];

const PINNED_REFERENCE = {
  path: 'reference/ref-v3.json',
  src: path.join(ROOT, 'node_modules', '@tilawa', 'core', 'assets', 'ref-v3.json'),
  bytes: 8517218,
  sha256: 'e99a307aec4fd5d5d5bf8f3ad0d9dcb7f6f92c92f3e98c56a0ece874482d1c37',
};

const ORT_FILES = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];

const NOTICE_TEXT = `Tilawa v2 Offline Assets Notice
==============================

1. @tilawa/core (v2.0.1) & ONNX Runtime Web (${ORT_VERSION})
   Licensed under the MIT License (Copyright (c) 2026 yazinsai / Microsoft Corporation).

2. Tilawa v2 Acoustic Models (tilawa-v2-full-c16-l128-int8, tilawa-v2-lite-c16-l128-int8)
   Model weights are licensed under Creative Commons Attribution 4.0 International (CC BY 4.0).
   Source: https://github.com/yazinsai/tilawa

3. Quran Reference (ref-v3.json)
   Phonemized from the Uthmani Quran text by Tanzil (https://tanzil.net) using quran-transcript (MIT).
`;

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(readFileSync(filePath));
}

function collectFiles(dir, base = dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFiles(full, base));
    } else {
      out.push(path.relative(base, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

function buildExpectedAllowlist() {
  const ortSrcDir = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
  const entries = [];

  for (const m of PINNED_MODELS) {
    entries.push({ path: m.path, bytes: m.bytes, sha256: m.sha256 });
  }
  entries.push({
    path: PINNED_REFERENCE.path,
    bytes: PINNED_REFERENCE.bytes,
    sha256: PINNED_REFERENCE.sha256,
  });

  for (const name of ORT_FILES) {
    const src = path.join(ortSrcDir, name);
    if (!existsSync(src)) {
      throw new Error(`Missing ORT runtime file in node_modules: ${src}`);
    }
    const buf = readFileSync(src);
    entries.push({
      path: `runtime/ort/${ORT_VERSION}/${name}`,
      bytes: buf.length,
      sha256: sha256Buffer(buf),
    });
  }

  const noticeBuf = Buffer.from(NOTICE_TEXT, 'utf8');
  entries.push({
    path: 'NOTICE.txt',
    bytes: noticeBuf.length,
    sha256: sha256Buffer(noticeBuf),
  });

  return entries;
}

function verifyMirror() {
  if (!existsSync(MIRROR_DIR)) {
    console.error(`FAIL: Mirror directory missing: ${MIRROR_DIR}`);
    process.exit(1);
  }
  const manifestPath = path.join(MIRROR_DIR, 'asset-manifest.json');
  if (!existsSync(manifestPath)) {
    console.error(`FAIL: Missing asset-manifest.json at ${manifestPath}`);
    process.exit(1);
  }

  const expected = buildExpectedAllowlist();
  const expectedMap = new Map(expected.map((e) => [e.path, e]));

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    console.error(`FAIL: Invalid asset-manifest.json: ${err.message}`);
    process.exit(1);
  }

  if (!parsed || parsed.schema !== 1 || parsed.ort !== ORT_VERSION || !Array.isArray(parsed.files)) {
    console.error('FAIL: asset-manifest.json schema or ort version mismatch');
    process.exit(1);
  }

  const actualFiles = collectFiles(MIRROR_DIR).filter((p) => p !== 'asset-manifest.json');
  for (const rel of actualFiles) {
    if (!expectedMap.has(rel)) {
      console.error(`FAIL: Unapproved file in mirror: ${rel}`);
      process.exit(1);
    }
  }

  for (const entry of expected) {
    const full = path.join(MIRROR_DIR, entry.path);
    if (!existsSync(full)) {
      console.error(`FAIL: Missing required asset: ${entry.path}`);
      process.exit(1);
    }
    const buf = readFileSync(full);
    if (buf.length !== entry.bytes) {
      console.error(`FAIL: Byte length mismatch for ${entry.path} (expected ${entry.bytes}, got ${buf.length})`);
      process.exit(1);
    }
    const digest = sha256Buffer(buf);
    if (digest !== entry.sha256) {
      console.error(`FAIL: SHA-256 mismatch for ${entry.path}`);
      process.exit(1);
    }
  }

  if (parsed.files.length !== expected.length) {
    console.error(`FAIL: Manifest file count mismatch (expected ${expected.length}, got ${parsed.files.length})`);
    process.exit(1);
  }

  console.log(`PASS: Verified ${expected.length} Tilawa v2 offline assets in public/tilawa/v2/`);
}

async function stageMirror() {
  mkdirSync(MIRROR_DIR, { recursive: true });

  // 1. Copy reference from installed @tilawa/core
  const refDest = path.join(MIRROR_DIR, PINNED_REFERENCE.path);
  mkdirSync(path.dirname(refDest), { recursive: true });
  if (!existsSync(PINNED_REFERENCE.src)) {
    throw new Error(`Missing reference in @tilawa/core: ${PINNED_REFERENCE.src}`);
  }
  copyFileSync(PINNED_REFERENCE.src, refDest);
  const refHash = sha256File(refDest);
  if (refHash !== PINNED_REFERENCE.sha256) {
    throw new Error(`Reference checksum mismatch: ${refHash}`);
  }

  // 2. Copy ORT Web runtime files from node_modules/onnxruntime-web/dist
  const ortSrcDir = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
  for (const name of ORT_FILES) {
    const src = path.join(ortSrcDir, name);
    const dest = path.join(MIRROR_DIR, 'runtime', 'ort', ORT_VERSION, name);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
  }

  // 3. Stage models (reuse if already valid, otherwise fetch from tilawa.dev/v2)
  for (const m of PINNED_MODELS) {
    const dest = path.join(MIRROR_DIR, m.path);
    mkdirSync(path.dirname(dest), { recursive: true });
    if (existsSync(dest)) {
      const buf = readFileSync(dest);
      if (buf.length === m.bytes && sha256Buffer(buf) === m.sha256) {
        console.log(`Cached (${m.tier}): ${m.path}`);
        continue;
      }
    }
    const url = UPSTREAM_BASE + m.path;
    console.log(`Downloading (${m.tier}): ${url}`);
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length !== m.bytes || sha256Buffer(bytes) !== m.sha256) {
      throw new Error(`Checksum/size mismatch for downloaded ${m.path}`);
    }
    writeFileSync(dest, bytes);
    console.log(`Staged (${m.tier}): ${m.path} (${bytes.length} bytes)`);
  }

  // 4. Write NOTICE.txt and asset-manifest.json
  writeFileSync(path.join(MIRROR_DIR, 'NOTICE.txt'), NOTICE_TEXT, 'utf8');
  const manifest = {
    schema: 1,
    ort: ORT_VERSION,
    files: buildExpectedAllowlist(),
  };
  writeFileSync(path.join(MIRROR_DIR, 'asset-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  verifyMirror();
}

const isCheckOnly = process.argv.includes('--check');
if (isCheckOnly) {
  verifyMirror();
} else {
  stageMirror().catch((err) => {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  });
}
