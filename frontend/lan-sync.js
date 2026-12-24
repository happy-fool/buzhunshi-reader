/* ==========================================================================
   InkIsle-Style Local-First LAN Sync UI, Offline SVG QR Encoder & Merge Engine
   - Pure-JS ISO/IEC 18004 QR Code Generator (V1-V10, Byte Mode, ECC-L)
   - 4-Channel Discovery UI, 6-Digit PIN & QR Pairing, Camera Scanner Modal
   - Non-Destructive Bidirectional Merge with Pre-Merge Diff Preview
   ========================================================================== */

const lanSyncModalOpen = _(false);
const lanSyncStatus = _(null);
const lanSyncBusy = _(false);
const lanSyncRescanning = _(false);
const lanSyncPushing = _(false);
const lanSyncError = _('');
const lanSyncNotice = _('');
const lanSyncSelectedIp = _('');
const lanSyncDeviceNameDraft = _('');
const lanSyncManualInput = _('');
const lanSyncPairPeer = _(null); // { deviceId, deviceName, host, port }
const lanSyncPairPinDraft = _('');
const lanSyncIncludeSources = _(localStorage.getItem('xiyue_lan_include_sources') !== '0');
const lanSyncAutoPush = _(localStorage.getItem('xiyue_lan_auto_push') === '1');
const lanSyncConfirmMerge = _(localStorage.getItem('xiyue_lan_confirm_merge') !== '0');
const lanSyncLogsOpen = _(false);
let lanSyncPollTimer = 0;

function lanSyncWithTimeout(promise, ms, timeoutMessage) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
    Promise.resolve(promise).then(
      val => { clearTimeout(timer); resolve(val); },
      err => { clearTimeout(timer); reject(err); }
    );
  });
}

function lanSyncActiveIp(st) {
  if (!st) return '';
  if (lanSyncSelectedIp.value) return lanSyncSelectedIp.value;
  return st.localIp || '';
}

function lanSyncActivePairUri(st) {
  if (!st) return '';
  const ip = lanSyncActiveIp(st);
  if (!ip || ip === st.localIp) return st.pairUri || '';
  return `buzhunshi-sync://pair?host=${encodeURIComponent(ip)}&port=${st.wsPort}&pin=${encodeURIComponent(st.pin)}&id=${encodeURIComponent(st.deviceId)}&name=${encodeURIComponent(st.deviceName || '')}`;
}

// Incoming diff review queue
const lanSyncPendingEnvelopes = _([]); // [{ envelope, payload, diff }]
const lanSyncActiveReview = _(null);   // { envelope, payload, diff }

// Dedicated QR Scanner modal state
const lanSyncScannerOpen = _(false);
const lanSyncScannerError = _('');
const lanSyncScannerHint = _('');
let lanSyncScannerStream = null;
let lanSyncScannerRaf = 0;
let lanSyncListenersBound = false;
let lanSyncAutoPushTimer = 0;
let lanSyncApplyingRemote = false;

/* --------------------------------------------------------------------------
   1. Pure-JS Offline QR Code SVG Encoder (Versions 1..10, Byte Mode, ECC-L)
   Zero CDN, works offline in Android WebView & Windows WebView2
   -------------------------------------------------------------------------- */
const LAN_QR_GF_EXP = new Uint8Array(512);
const LAN_QR_GF_LOG = new Uint8Array(256);
(function initLanQrGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    LAN_QR_GF_EXP[i] = x;
    LAN_QR_GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) LAN_QR_GF_EXP[i] = LAN_QR_GF_EXP[i - 255];
})();

function lanQrGfMul(a, b) {
  return a === 0 || b === 0 ? 0 : LAN_QR_GF_EXP[LAN_QR_GF_LOG[a] + LAN_QR_GF_LOG[b]];
}

function lanQrRsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = LAN_QR_GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= lanQrGfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function lanQrRsRemainder(data, ecCount) {
  const gen = lanQrRsGenerator(ecCount);
  const res = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ res[0];
    for (let i = 0; i < ecCount - 1; i++) res[i] = res[i + 1];
    res[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i++) res[i] ^= lanQrGfMul(gen[i + 1], factor);
    }
  }
  return res;
}

// [version, totalDataBytes, ecPerBlock, blocksG1, dataG1, blocksG2, dataG2, alignmentCenters]
const LAN_QR_SPECS = [
  null,
  [1, 19, 7, 1, 19, 0, 0, []],
  [2, 34, 10, 1, 34, 0, 0, [6, 18]],
  [3, 55, 15, 1, 55, 0, 0, [6, 22]],
  [4, 80, 20, 1, 80, 0, 0, [6, 26]],
  [5, 108, 26, 1, 108, 0, 0, [6, 30]],
  [6, 136, 18, 2, 68, 0, 0, [6, 34]],
  [7, 156, 20, 2, 78, 0, 0, [6, 22, 38]],
  [8, 194, 24, 2, 97, 0, 0, [6, 24, 42]],
  [9, 232, 30, 2, 116, 0, 0, [6, 26, 46]],
  [10, 274, 18, 2, 68, 2, 69, [6, 28, 50]]
];

function lanQrBuildMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let ver = 1;
  while (ver <= 10) {
    const countBits = ver <= 9 ? 8 : 16;
    const capBytes = LAN_QR_SPECS[ver][1];
    if (4 + countBits + bytes.length * 8 <= capBytes * 8) break;
    ver++;
  }
  if (ver > 10) return null;

  const [, totalData, ecPerBlock, b1, d1, b2, d2, align] = LAN_QR_SPECS[ver];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    dataBytes.push(v);
  }
  const pads = [0xec, 0x11];
  let pi = 0;
  while (dataBytes.length < totalData) {
    dataBytes.push(pads[pi & 1]);
    pi++;
  }

  // Split into RS blocks & interleave
  const blocks = [];
  const ecs = [];
  let offset = 0;
  for (let i = 0; i < b1; i++) {
    const blk = dataBytes.slice(offset, offset + d1);
    offset += d1;
    blocks.push(blk);
    ecs.push(lanQrRsRemainder(blk, ecPerBlock));
  }
  for (let i = 0; i < b2; i++) {
    const blk = dataBytes.slice(offset, offset + d2);
    offset += d2;
    blocks.push(blk);
    ecs.push(lanQrRsRemainder(blk, ecPerBlock));
  }
  const codewords = [];
  const maxD = Math.max(d1, d2);
  for (let i = 0; i < maxD; i++) {
    for (const blk of blocks) if (i < blk.length) codewords.push(blk[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecs) codewords.push(ec[i]);
  }

  const size = ver * 4 + 17;
  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    grid[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr, c = tc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (border || core));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const ar of align) {
    for (const ac of align) {
      if (isFunc[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(ar + dr, ac + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) { setFunc(8, i, false); setFunc(i, 8, false); }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false);
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false);
  setFunc(size - 8, 8, true);

  // Version info for V7+
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vBits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits zigzag
  const cwBits = [];
  for (const b of codewords) {
    for (let i = 7; i >= 0; i--) cwBits.push((b >>> i) & 1);
  }
  let bi = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFunc[r][c]) {
          grid[r][c] = bi < cwBits.length ? cwBits[bi++] : 0;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate mask 0..7 and choose lowest penalty
  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r, c) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ];

  const writeFormat = (mGrid, maskIdx) => {
    const data = (0b01 << 3) | maskIdx; // ECC-L = 01
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fmt = ((data << 10) | rem) ^ 0x5412;
    const bit = i => ((fmt >>> i) & 1);
    for (let i = 0; i <= 5; i++) mGrid[8][i] = bit(14 - i);
    mGrid[8][7] = bit(8);
    mGrid[8][8] = bit(7);
    mGrid[7][8] = bit(6);
    for (let i = 0; i <= 5; i++) mGrid[5 - i][8] = bit(5 - i);
    for (let i = 0; i < 8; i++) mGrid[8][size - 1 - i] = bit(i);
    for (let i = 0; i < 7; i++) mGrid[size - 1 - i][8] = bit(14 - i);
  };

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = null;
  for (let m = 0; m < 8; m++) {
    const cand = grid.map((row, r) => {
      const nr = new Uint8Array(size);
      for (let c = 0; c < size; c++) {
        nr[c] = isFunc[r][c] ? row[c] : (row[c] ^ (maskFns[m](r, c) ? 1 : 0));
      }
      return nr;
    });
    writeFormat(cand, m);
    // Simple penalty: run lengths + 2x2 blocks + balance
    let score = 0;
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 0; c < size; c++) {
        darkCount += cand[r][c];
        if (c > 0 && cand[r][c] === cand[r][c - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
        if (r > 0 && c > 0 && cand[r][c] === cand[r - 1][c] && cand[r][c] === cand[r][c - 1] && cand[r][c] === cand[r - 1][c - 1]) {
          score += 3;
        }
      }
    }
    score += Math.abs(Math.round((darkCount * 100) / (size * size)) - 50) * 2;
    if (score < bestScore) {
      bestScore = score;
      bestMask = m;
      bestGrid = cand;
    }
  }
  void bestMask;
  return bestGrid;
}

function lanSyncRenderQrSvg(text) {
  const mat = lanQrBuildMatrix(text);
  if (!mat) return null;
  const n = mat.length;
  const quiet = 3;
  const total = n + quiet * 2;
  const parts = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
    }
  }
  return c('svg', {
    class: 'lan-qr-svg',
    viewBox: `0 0 ${total} ${total}`,
    'shape-rendering': 'crispEdges',
    role: 'img',
    'aria-label': '局域网同步配对二维码'
  }, [
    c('rect', { width: total, height: total, fill: '#ffffff' }),
    c('path', { d: parts.join(''), fill: '#111111' })
  ]);
}

/* --------------------------------------------------------------------------
   2. Parse Pair Input: QR URI (`buzhunshi-sync://pair?...`) or `IP[:PORT]#PIN`
   -------------------------------------------------------------------------- */
function lanSyncParsePairInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (/^buzhunshi-sync:\/\//i.test(text) || /^https?:\/\//i.test(text)) {
    try {
      const normalized = text.replace(/^buzhunshi-sync:\/\//i, 'http://');
      const u = new URL(normalized);
      const host = (u.searchParams.get('ip') || u.searchParams.get('host') || '').trim();
      const port = Number(u.searchParams.get('port')) || 41721;
      const pin = (u.searchParams.get('pin') || '').trim();
      if (host && pin) return { host, port, pin };
    } catch {}
  }
  // Support: 192.168.1.10#123456 or 192.168.1.10:41721#123456 or "192.168.1.10 123456"
  const m = text.match(/^([0-9a-zA-Z.\-]+)(?::(\d{2,5}))?[\s#@:]+(\d{4,8})$/);
  if (m) {
    return { host: m[1], port: m[2] ? Number(m[2]) : 41721, pin: m[3] };
  }
  return null;
}

/* --------------------------------------------------------------------------
   3. Bookshelf, Progress, Sources, Annotations & Clean Rules Sync Engine
   -------------------------------------------------------------------------- */
function lanSyncBookMatchKey(book) {
  if (!book) return '';
  const fp = String(book.filepath || '');
  if (fp.startsWith('legado-book:')) return 'online:' + fp;
  const name = String(book.filename || fp.split(/[\\/]/).pop() || '').trim().toLowerCase();
  const sz = Number(book.size) || 0;
  return `file:${name}|${sz}`;
}

async function lanSyncCollectPayload(requestReply = true) {
  const recents = Array.isArray(A.value) ? A.value.map(b => ({ ...b })) : [];
  const progress = {};
  for (const b of recents) {
    if (!b?.filepath) continue;
    try {
      const pos = kf(Wl(b.filepath, b.size));
      if (pos && Object.keys(pos).length) {
        progress[b.filepath] = {
          matchKey: lanSyncBookMatchKey(b),
          filepath: b.filepath,
          filename: b.filename || '',
          size: Number(b.size) || 0,
          lastRead: Number(b.lastRead) || 0,
          pos
        };
      }
    } catch {}
  }

  // Collect annotations across all books
  const annotations = {};
  const haPrefix = 'xiyue_annotations_v5_';
  for (let idx = 0; idx < localStorage.length; idx++) {
    const k = localStorage.key(idx);
    if (!k || !k.startsWith(haPrefix)) continue;
    const fp = k.slice(haPrefix.length);
    try {
      const arr = JSON.parse(localStorage.getItem(k) || '[]');
      if (Array.isArray(arr) && arr.length) {
        const rec = recents.find(r => r.filepath === fp);
        annotations[fp] = {
          matchKey: rec ? lanSyncBookMatchKey(rec) : ('path:' + fp),
          marks: arr
        };
      }
    } catch {}
  }

  // Collect text cleaning rules
  let cleanRules = null;
  try {
    const raw = localStorage.getItem('xiyue_text_processing_v4');
    if (raw) cleanRules = JSON.parse(raw);
  } catch {}

  // Collect Legado book sources if enabled
  let legadoSourcesList = [];
  if (lanSyncIncludeSources.value) {
    try {
      const loaded = await C('legado_load_sources');
      if (Array.isArray(loaded)) legadoSourcesList = loaded;
    } catch {}
  }

  return {
    schemaVersion: 1,
    app: 'buzhunshi-reader',
    sentAtMs: Date.now(),
    requestReply: !!requestReply,
    recents,
    progress,
    shelfMeta: typeof shelfMeta !== 'undefined' && shelfMeta.value
      ? { groups: [...(shelfMeta.value.groups || [])], books: { ...(shelfMeta.value.books || {}) } }
      : { groups: [], books: {} },
    showcase: {
      ids: typeof homeShowcaseIds !== 'undefined' ? [...(homeShowcaseIds.value || [])] : [],
      mode: typeof homeRightMode !== 'undefined' ? homeRightMode.value : 'history'
    },
    annotations,
    cleanRules,
    legadoSources: legadoSourcesList
  };
}

async function lanSyncComputeDiff(payload) {
  const localRecents = Array.isArray(A.value) ? A.value : [];
  const localByPath = new Map(localRecents.map(b => [b.filepath, b]));
  const localByKey = new Map(localRecents.map(b => [lanSyncBookMatchKey(b), b]));

  let newOnlineBooks = 0;
  let updatedProgress = 0;
  let remoteOnlyLocalBooks = 0;
  const bookSamples = [];

  for (const rb of payload.recents || []) {
    if (!rb?.filepath) continue;
    const isOnline = String(rb.filepath).startsWith('legado-book:');
    const mk = lanSyncBookMatchKey(rb);
    const localBook = localByPath.get(rb.filepath) || localByKey.get(mk);
    if (!localBook) {
      if (isOnline) {
        newOnlineBooks++;
        if (bookSamples.length < 5) bookSamples.push(`+ 在线书：${rb.filename || rb.filepath}`);
      } else {
        remoteOnlyLocalBooks++;
      }
    } else {
      const incProg = payload.progress?.[rb.filepath];
      if (incProg?.pos) {
        const localPos = kf(Wl(localBook.filepath, localBook.size)) || {};
        const incLast = Number(rb.lastRead || incProg.lastRead || 0);
        const locLast = Number(localBook.lastRead || 0);
        const pctDiff = Math.abs((Number(incProg.pos.bookPercent ?? incProg.pos.percent ?? 0)) - (Number(localPos.bookPercent ?? localPos.percent ?? 0)));
        const chDiff = (incProg.pos.chapterIndex ?? -1) !== (localPos.chapterIndex ?? -1);
        if ((incLast > locLast || !Object.keys(localPos).length) && (pctDiff >= 0.5 || chDiff)) {
          updatedProgress++;
          if (bookSamples.length < 5) bookSamples.push(`↻ 进度：${localBook.filename || rb.filename}`);
        }
      }
    }
  }

  // Book sources diff
  let newSources = 0;
  let updatedSources = 0;
  const incSources = Array.isArray(payload.legadoSources) ? payload.legadoSources : [];
  if (incSources.length) {
    try {
      const localSources = await C('legado_load_sources');
      const localMap = new Map((localSources || []).map(s => [s.bookSourceUrl, s]));
      for (const s of incSources) {
        if (!s?.bookSourceUrl) continue;
        const exist = localMap.get(s.bookSourceUrl);
        if (!exist) newSources++;
        else if ((Number(s.lastUpdateTime) || 0) > (Number(exist.lastUpdateTime) || 0)) updatedSources++;
      }
    } catch {}
  }

  // Annotations diff
  let newMarks = 0;
  const haPrefix = 'xiyue_annotations_v5_';
  for (const [rfp, entry] of Object.entries(payload.annotations || {})) {
    const localBook = localByPath.get(rfp) || localByKey.get(entry?.matchKey || '');
    const targetFp = localBook ? localBook.filepath : (rfp.startsWith('legado-book:') ? rfp : null);
    if (!targetFp) continue;
    let existingIds = new Set();
    try {
      const arr = JSON.parse(localStorage.getItem(haPrefix + targetFp) || '[]');
      existingIds = new Set((arr || []).map(m => m?.id).filter(Boolean));
    } catch {}
    for (const m of entry?.marks || []) {
      if (m?.id && !existingIds.has(m.id)) newMarks++;
    }
  }

  // Shelf groups diff
  const localGroups = new Set((typeof shelfMeta !== 'undefined' && shelfMeta.value?.groups) || []);
  let newGroups = 0;
  for (const g of payload.shelfMeta?.groups || []) {
    if (g && !localGroups.has(g)) newGroups++;
  }

  return {
    newOnlineBooks,
    updatedProgress,
    remoteOnlyLocalBooks,
    newSources,
    updatedSources,
    newMarks,
    newGroups,
    bookSamples,
    totalChanges: newOnlineBooks + updatedProgress + newSources + updatedSources + newMarks + newGroups
  };
}

async function lanSyncApplyMerge(envelope, payload) {
  lanSyncApplyingRemote = true;
  try {
    const localRecents = Array.isArray(A.value) ? A.value.map(b => ({ ...b })) : [];
    const localByPath = new Map(localRecents.map(b => [b.filepath, b]));
    const localByKey = new Map(localRecents.map(b => [lanSyncBookMatchKey(b), b]));

    let recentsChanged = false;
    let appliedOnline = 0;
    let appliedProgress = 0;

    // 1. Merge recents & progress (non-destructive)
    for (const rb of payload.recents || []) {
      if (!rb?.filepath) continue;
      const isOnline = String(rb.filepath).startsWith('legado-book:');
      const mk = lanSyncBookMatchKey(rb);
      let target = localByPath.get(rb.filepath) || localByKey.get(mk);

      if (!target && isOnline) {
        target = { ...rb };
        localRecents.push(target);
        localByPath.set(target.filepath, target);
        localByKey.set(mk, target);
        recentsChanged = true;
        appliedOnline++;
      }

      if (target) {
        const incProg = payload.progress?.[rb.filepath];
        const incLast = Number(rb.lastRead || incProg?.lastRead || 0);
        const locLast = Number(target.lastRead || 0);
        if (incProg?.pos) {
          const posKey = Wl(target.filepath, target.size);
          const localPos = kf(posKey) || {};
          if (incLast > locLast || !Object.keys(localPos).length) {
            If(posKey, { ...localPos, ...incProg.pos });
            appliedProgress++;
          }
        }
        if (incLast > locLast) {
          target.lastRead = incLast;
          recentsChanged = true;
        }
        if (rb.chapterCount && (!target.chapterCount || rb.chapterCount > target.chapterCount)) {
          target.chapterCount = rb.chapterCount;
          recentsChanged = true;
        }
      }
    }

    if (recentsChanged) {
      localRecents.sort((a, b) => (Number(b.lastRead) || 0) - (Number(a.lastRead) || 0));
      A.value = localRecents;
      try { localStorage.setItem('xiyue_recents', JSON.stringify(localRecents)); } catch {}
    }

    // 2. Merge shelfMeta (groups union + per-book meta)
    if (payload.shelfMeta && typeof shelfSaveMeta === 'function' && typeof shelfMeta !== 'undefined') {
      const curMeta = shelfMeta.value || { groups: [], books: {} };
      const groups = [...(curMeta.groups || [])];
      for (const g of payload.shelfMeta.groups || []) {
        if (g && !groups.includes(g)) groups.push(g);
      }
      const nextBooks = { ...(curMeta.books || {}) };
      for (const [rfp, rmeta] of Object.entries(payload.shelfMeta.books || {})) {
        if (!rmeta || typeof rmeta !== 'object') continue;
        const matched = localByPath.get(rfp) || (rfp.startsWith('legado-book:') ? { filepath: rfp } : null);
        if (!matched) continue;
        const cur = nextBooks[matched.filepath] || {};
        nextBooks[matched.filepath] = {
          ...rmeta,
          ...cur,
          title: cur.title || rmeta.title || null,
          author: cur.author || rmeta.author || null,
          group: cur.group || rmeta.group || null,
          pinned: Boolean(cur.pinned || rmeta.pinned),
          isOnline: Boolean(cur.isOnline || rmeta.isOnline)
        };
      }
      await shelfSaveMeta({ groups, books: nextBooks });
    }

    // 3. Merge annotations (union by mark.id)
    const haPrefix = 'xiyue_annotations_v5_';
    let appliedMarks = 0;
    for (const [rfp, entry] of Object.entries(payload.annotations || {})) {
      const localBook = localByPath.get(rfp) || localByKey.get(entry?.matchKey || '');
      const targetFp = localBook ? localBook.filepath : (rfp.startsWith('legado-book:') ? rfp : null);
      if (!targetFp) continue;
      let existing = [];
      try { existing = JSON.parse(localStorage.getItem(haPrefix + targetFp) || '[]') || []; } catch {}
      const byId = new Map(existing.filter(m => m?.id).map(m => [m.id, m]));
      let changed = false;
      for (const m of entry?.marks || []) {
        if (!m?.id) continue;
        const prev = byId.get(m.id);
        if (!prev) {
          byId.set(m.id, m);
          appliedMarks++;
          changed = true;
        } else {
          const pt = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
          const nt = Date.parse(m.updatedAt || m.createdAt || '') || 0;
          if (nt > pt) {
            byId.set(m.id, m);
            changed = true;
          }
        }
      }
      if (changed) {
        localStorage.setItem(haPrefix + targetFp, JSON.stringify([...byId.values()]));
      }
    }
    if (appliedMarks > 0 && typeof annVersion !== 'undefined') annVersion.value++;

    // 4. Merge Legado book sources (non-destructive by bookSourceUrl)
    let appliedSources = 0;
    if (Array.isArray(payload.legadoSources) && payload.legadoSources.length) {
      try {
        const localSources = (await C('legado_load_sources')) || [];
        const byUrl = new Map(localSources.map(s => [s.bookSourceUrl, s]));
        let srcChanged = false;
        for (const inc of payload.legadoSources) {
          if (!inc?.bookSourceUrl) continue;
          const prev = byUrl.get(inc.bookSourceUrl);
          if (!prev) {
            byUrl.set(inc.bookSourceUrl, inc);
            appliedSources++;
            srcChanged = true;
          } else if ((Number(inc.lastUpdateTime) || 0) > (Number(prev.lastUpdateTime) || 0)) {
            byUrl.set(inc.bookSourceUrl, {
              ...inc,
              favorite: Boolean(prev.favorite || inc.favorite),
              pinned: Boolean(prev.pinned || inc.pinned)
            });
            appliedSources++;
            srcChanged = true;
          }
        }
        if (srcChanged) {
          const merged = [...byUrl.values()];
          await C('legado_save_sources', { sources: merged });
          if (typeof legadoSources !== 'undefined') legadoSources.value = merged;
        }
      } catch (err) {
        console.warn('lanSync merge sources error:', err);
      }
    }

    // 5. Merge text clean rules (preserve local, append missing global replacements)
    if (payload.cleanRules && typeof payload.cleanRules === 'object') {
      try {
        const curRaw = localStorage.getItem('xiyue_text_processing_v4');
        const curObj = curRaw ? JSON.parse(curRaw) : null;
        if (!curObj) {
          localStorage.setItem('xiyue_text_processing_v4', JSON.stringify(payload.cleanRules));
        } else if (Array.isArray(payload.cleanRules.replacements) && Array.isArray(curObj.replacements)) {
          const sigs = new Set(curObj.replacements.map(r => `${r.pattern}|${r.replacement}|${!!r.regex}`));
          let added = 0;
          for (const r of payload.cleanRules.replacements) {
            const sig = `${r.pattern}|${r.replacement}|${!!r.regex}`;
            if (!sigs.has(sig)) {
              curObj.replacements.push(r);
              sigs.add(sig);
              added++;
            }
          }
          if (added > 0) localStorage.setItem('xiyue_text_processing_v4', JSON.stringify(curObj));
        }
      } catch {}
    }

    const summary = [
      appliedOnline ? `在线书 +${appliedOnline}` : '',
      appliedProgress ? `进度更新 ${appliedProgress}` : '',
      appliedSources ? `书源 +${appliedSources}` : '',
      appliedMarks ? `标注 +${appliedMarks}` : ''
    ].filter(Boolean).join(' · ') || '两端数据已一致';
    F(`局域网同步合并完成（来自 ${envelope.fromDeviceName}）：${summary}`);

    // 6. Bidirectional convergence: if sender requested a reply, send merged state back once
    if (payload.requestReply && envelope.fromDeviceId) {
      try {
        const replyPayload = await lanSyncCollectPayload(false);
        await C('lan_sync_push', {
          payloadJson: JSON.stringify(replyPayload),
          targetDeviceId: envelope.fromDeviceId
        });
      } catch (err) {
        console.warn('lanSync reply push failed:', err);
      }
    }
  } finally {
    lanSyncApplyingRemote = false;
  }
}

/* --------------------------------------------------------------------------
   4. Backend Actions & Lifecycle
   -------------------------------------------------------------------------- */
async function lanSyncRefreshStatus() {
  try {
    const st = await C('lan_sync_status');
    lanSyncStatus.value = st;
    if (!lanSyncDeviceNameDraft.value && st?.deviceName) {
      lanSyncDeviceNameDraft.value = st.deviceName;
    }
  } catch (err) {
    console.warn('lan_sync_status failed:', err);
  }
}

async function lanSyncDrainIncoming() {
  try {
    const list = await C('lan_sync_take_incoming');
    if (!Array.isArray(list) || !list.length) return;
    for (const env of list) {
      try {
        const payload = JSON.parse(env.payloadJson || '{}');
        const diff = await lanSyncComputeDiff(payload);
        if (lanSyncConfirmMerge.value) {
          lanSyncPendingEnvelopes.value = [...lanSyncPendingEnvelopes.value, { envelope: env, payload, diff }];
          if (!lanSyncActiveReview.value) {
            lanSyncActiveReview.value = lanSyncPendingEnvelopes.value[0];
          }
        } else {
          await lanSyncApplyMerge(env, payload);
        }
      } catch (err) {
        console.warn('Failed to parse incoming LAN sync envelope:', err);
      }
    }
    await lanSyncRefreshStatus();
  } catch {}
}

async function lanSyncPublishLocalSnapshot() {
  try {
    const payload = await lanSyncCollectPayload(false);
    await C('lan_sync_update_snapshot', { payloadJson: JSON.stringify(payload) });
  } catch {}
}

async function lanSyncInit() {
  if (!lanSyncListenersBound) {
    lanSyncListenersBound = true;
    // Bind event listeners non-blockingly so lan_sync_start runs immediately
    try {
      Promise.resolve(un('lan-sync-peers-updated', () => { lanSyncRefreshStatus(); })).catch(() => {});
      Promise.resolve(un('lan-sync-incoming', () => { lanSyncDrainIncoming(); })).catch(() => {});
    } catch {}
  }
  try {
    const st = await lanSyncWithTimeout(C('lan_sync_start'), 8000, '局域网同步服务启动超时，请点击「重新扫描」重试');
    lanSyncStatus.value = st;
    if (st?.deviceName) lanSyncDeviceNameDraft.value = st.deviceName;
    lanSyncPublishLocalSnapshot();
    if (st?.pendingIncoming > 0) await lanSyncDrainIncoming();
  } catch (err) {
    lanSyncError.value = '启动局域网同步服务失败：' + (err?.message || err);
    await lanSyncRefreshStatus();
  }
}

async function lanSyncOpenFirewall() {
  lanSyncBusy.value = true;
  lanSyncError.value = '';
  lanSyncNotice.value = '正在请求管理员权限添加 Windows 防火墙放行规则…';
  try {
    const msg = await C('lan_sync_open_firewall');
    lanSyncNotice.value = msg || '已配置 Windows 防火墙放行规则';
    F('已放行局域网同步端口');
  } catch (err) {
    lanSyncNotice.value = '';
    lanSyncError.value = String(err?.message || err);
  } finally {
    lanSyncBusy.value = false;
  }
}

function closeLanSyncModal() {
  lanSyncModalOpen.value = false;
  if (lanSyncPollTimer) {
    clearInterval(lanSyncPollTimer);
    lanSyncPollTimer = 0;
  }
}

async function openLanSyncModal() {
  lanSyncModalOpen.value = true;
  lanSyncError.value = '';
  lanSyncNotice.value = '';
  await lanSyncInit();
  if (lanSyncPollTimer) clearInterval(lanSyncPollTimer);
  lanSyncPollTimer = setInterval(() => {
    if (!lanSyncModalOpen.value) {
      clearInterval(lanSyncPollTimer);
      lanSyncPollTimer = 0;
      return;
    }
    lanSyncRefreshStatus();
  }, 4000);
}

async function lanSyncSaveDeviceName() {
  const name = lanSyncDeviceNameDraft.value.trim();
  if (!name) return;
  try {
    lanSyncStatus.value = await C('lan_sync_set_device_name', { name });
    F(`设备名称已更新为「${name}」`);
  } catch (err) {
    lanSyncError.value = String(err?.message || err);
  }
}

async function lanSyncDoRefreshPin() {
  try {
    lanSyncStatus.value = await C('lan_sync_refresh_pin');
    F('已刷新 6 位配对码与二维码');
  } catch (err) {
    lanSyncError.value = String(err?.message || err);
  }
}

async function lanSyncDoRescan() {
  if (lanSyncRescanning.value) return;
  lanSyncRescanning.value = true;
  lanSyncError.value = '';
  try {
    lanSyncStatus.value = await C('lan_sync_rescan');
    F(`扫描完成，当前发现 ${lanSyncStatus.value?.peers?.length || 0} 台设备`);
  } catch (err) {
    lanSyncError.value = '扫描失败：' + (err?.message || err);
  } finally {
    lanSyncRescanning.value = false;
  }
}

async function lanSyncDoPair(host, port, pin) {
  lanSyncBusy.value = true;
  lanSyncError.value = '';
  lanSyncNotice.value = `正在连接 ${host}:${Number(port) || 41721} 进行配对…`;
  try {
    lanSyncStatus.value = await lanSyncWithTimeout(
      C('lan_sync_pair', { host, port: Number(port) || 41721, pin: String(pin).trim() }),
      10000,
      `连接 ${host}:${Number(port) || 41721} 超时（请确认同 Wi-Fi；若手机连电脑超时，请在电脑端反向输入手机 IP#配对码配对，或在 Windows 防火墙放行 41721 端口）`
    );
    lanSyncPairPeer.value = null;
    lanSyncPairPinDraft.value = '';
    lanSyncManualInput.value = '';
    lanSyncNotice.value = `已成功配对 ${host}，现在可以点击「立即双向同步」`;
    F('配对成功！可以立即点击「双向同步」');
  } catch (err) {
    lanSyncNotice.value = '';
    lanSyncError.value = '配对失败：' + (err?.message || err);
  } finally {
    lanSyncBusy.value = false;
  }
}

async function lanSyncTestConnection() {
  const raw = lanSyncManualInput.value.trim();
  const parsed = lanSyncParsePairInput(raw);
  const hostMatch = !parsed && raw.match(/^([0-9a-zA-Z.\-]+)(?::(\d{2,5}))?$/);
  const host = parsed ? parsed.host : (hostMatch ? hostMatch[1] : '');
  const port = parsed ? parsed.port : (hostMatch && hostMatch[2] ? Number(hostMatch[2]) : 41721);
  if (!host) {
    lanSyncError.value = '请先在输入框填写目标设备 IP（或 IP#配对码）再测试连通性';
    return;
  }
  lanSyncBusy.value = true;
  lanSyncError.value = '';
  lanSyncNotice.value = `正在测试 ${host}:${port} 连通性…`;
  try {
    const res = await lanSyncWithTimeout(C('lan_sync_ping', { host, port }), 8000, `测试 ${host}:${port} 超时`);
    await lanSyncRefreshStatus();
    if (res?.ok) {
      lanSyncNotice.value = res.message || `连通正常 (${host}:${port})`;
      F(lanSyncNotice.value);
    } else {
      lanSyncNotice.value = '';
      lanSyncError.value = res?.message || `无法连接到 ${host}:${port}`;
    }
  } catch (err) {
    lanSyncNotice.value = '';
    lanSyncError.value = '测试失败：' + (err?.message || err);
  } finally {
    lanSyncBusy.value = false;
  }
}

async function lanSyncSubmitManualPair() {
  const parsed = lanSyncParsePairInput(lanSyncManualInput.value);
  if (!parsed) {
    lanSyncError.value = '格式不正确：请输入「IP#6位配对码」（如 192.168.1.5#123456）或粘贴配对链接';
    return;
  }
  await lanSyncDoPair(parsed.host, parsed.port, parsed.pin);
}

async function lanSyncDoUnpair(deviceId) {
  try {
    lanSyncStatus.value = await C('lan_sync_unpair', { deviceId });
    F('已解除设备配对');
  } catch (err) {
    lanSyncError.value = String(err?.message || err);
  }
}

async function lanSyncPushNow(targetDeviceId = null, silent = false) {
  if (lanSyncPushing.value) return;
  lanSyncPushing.value = true;
  if (!silent) {
    lanSyncError.value = '';
    lanSyncNotice.value = '正在打包并双向交换书架与书源数据…';
  }
  try {
    const payload = await lanSyncCollectPayload(false);
    const json = JSON.stringify(payload);
    const report = await lanSyncWithTimeout(
      C('lan_sync_push', {
        payloadJson: json,
        targetDeviceId: targetDeviceId || null
      }),
      35000,
      '推送同步超时（请确认两台设备仍在同一 Wi-Fi 且未息屏）'
    );
    await lanSyncRefreshStatus();
    await lanSyncDrainIncoming();
    if (!silent) {
      if (report.accepted > 0) {
        lanSyncNotice.value = `已完成双向同步（成功 ${report.accepted}/${report.attempted} 台，如对方有新数据将弹出合并预览）`;
        F(`已与 ${report.accepted}/${report.attempted} 台设备完成同步`);
      } else {
        lanSyncNotice.value = '';
        lanSyncError.value = (report.errors || []).join('；') || '推送同步失败';
      }
    }
  } catch (err) {
    if (!silent) {
      lanSyncNotice.value = '';
      lanSyncError.value = '同步失败：' + (err?.message || err);
    }
  } finally {
    lanSyncPushing.value = false;
  }
}

function lanSyncScheduleAutoPush() {
  if (!lanSyncAutoPush.value || lanSyncApplyingRemote) return;
  if (!lanSyncStatus.value?.pairedCount) return;
  clearTimeout(lanSyncAutoPushTimer);
  lanSyncAutoPushTimer = setTimeout(() => {
    lanSyncPushNow(null, true);
  }, 1800);
}

async function lanSyncConfirmActiveReview() {
  const item = lanSyncActiveReview.value;
  if (!item) return;
  lanSyncBusy.value = true;
  try {
    await lanSyncApplyMerge(item.envelope, item.payload);
    const rest = lanSyncPendingEnvelopes.value.filter(x => x !== item);
    lanSyncPendingEnvelopes.value = rest;
    lanSyncActiveReview.value = rest[0] || null;
  } finally {
    lanSyncBusy.value = false;
  }
}

function lanSyncRejectActiveReview() {
  const item = lanSyncActiveReview.value;
  if (!item) return;
  const rest = lanSyncPendingEnvelopes.value.filter(x => x !== item);
  lanSyncPendingEnvelopes.value = rest;
  lanSyncActiveReview.value = rest[0] || null;
  F('已忽略本次同步包');
}

/* --------------------------------------------------------------------------
   5. Dedicated QR Camera Scanner Modal (Strict Mount-Before-Stream Lifecycle)
   -------------------------------------------------------------------------- */
function lanSyncStopScanner() {
  if (lanSyncScannerRaf) {
    cancelAnimationFrame(lanSyncScannerRaf);
    lanSyncScannerRaf = 0;
  }
  if (lanSyncScannerStream) {
    for (const track of lanSyncScannerStream.getTracks()) {
      try { track.stop(); } catch {}
    }
    lanSyncScannerStream = null;
  }
  lanSyncScannerOpen.value = false;
}

async function lanSyncStartScanner() {
  lanSyncScannerError.value = '';
  lanSyncScannerHint.value = '正在请求摄像头权限…';
  lanSyncScannerOpen.value = true;
  await Pt();
  const video = document.getElementById('lan-qr-scanner-video');
  if (!video) {
    lanSyncScannerError.value = '无法挂载摄像头预览视图';
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    lanSyncScannerError.value = '当前环境不支持调用摄像头，请改用「相册选图」或手动输入 IP#PIN。';
    lanSyncScannerHint.value = '';
    return;
  }

  const attempts = [
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
    { video: { facingMode: 'environment' }, audio: false },
    { video: true, audio: false }
  ];
  let stream = null;
  let lastErr = null;
  for (const constraints of attempts) {
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!stream) {
    lanSyncScannerError.value = `摄像头打开失败（${lastErr?.name || 'Error'}: ${lastErr?.message || lastErr}）。请检查系统相机权限，或使用手动输入 IP#PIN 配对。`;
    lanSyncScannerHint.value = '';
    return;
  }
  if (!lanSyncScannerOpen.value) {
    for (const t of stream.getTracks()) t.stop();
    return;
  }
  lanSyncScannerStream = stream;
  video.srcObject = stream;
  try { await video.play(); } catch {}

  if (typeof BarcodeDetector === 'undefined') {
    lanSyncScannerError.value = '当前 WebView 未内置 BarcodeDetector 扫码引擎，请直接查看对方屏幕上的 6 位配对码并在上方输入「IP#配对码」。';
    lanSyncScannerHint.value = '';
    return;
  }
  lanSyncScannerHint.value = '请将另一台设备上的配对二维码对准取景框…';
  const detector = new BarcodeDetector({ formats: ['qr_code'] });
  const tick = async () => {
    if (!lanSyncScannerOpen.value || !lanSyncScannerStream) return;
    try {
      if (video.readyState >= 2) {
        const codes = await detector.detect(video);
        for (const code of codes) {
          const parsed = lanSyncParsePairInput(code.rawValue);
          if (parsed) {
            lanSyncStopScanner();
            F(`识别到设备 ${parsed.host}，正在自动配对…`);
            await lanSyncDoPair(parsed.host, parsed.port, parsed.pin);
            return;
          }
        }
      }
    } catch {}
    lanSyncScannerRaf = requestAnimationFrame(tick);
  };
  lanSyncScannerRaf = requestAnimationFrame(tick);
}

/* --------------------------------------------------------------------------
   6. Render LAN Sync Modal, Pre-Merge Diff Preview Modal & Settings Entry
   -------------------------------------------------------------------------- */
function renderLanSyncModal() {
  const lh = (tag, props, children) => c(
    tag,
    props,
    Array.isArray(children) ? children.filter(x => x != null && x !== false) : children
  );
  const nodes = [];

  // A) Main LAN Sync Dialog
  if (lanSyncModalOpen.value) {
    const st = lanSyncStatus.value;
    const peers = st?.peers || [];
    const pairedPeers = peers.filter(p => p.paired);
    const discoveredPeers = peers.filter(p => !p.paired);
    const activeIp = lanSyncActiveIp(st);
    const activeUri = lanSyncActivePairUri(st);
    const allIpCandidates = (st?.allIps || []).map(entry => {
      const m = String(entry).match(/^(\d+\.\d+\.\d+\.\d+)\s*(?:\((.*)\))?$/);
      return m ? { ip: m[1], label: m[2] || m[1] } : null;
    }).filter(Boolean);

    nodes.push(lh('div', {
      key: 'lan-main-mask',
      class: 'legado-modal-mask lan-sync-mask',
      onClick: e => { if (e.target === e.currentTarget) closeLanSyncModal(); }
    }, [
      lh('div', { class: 'legado-modal lan-sync-modal', role: 'dialog', 'aria-label': '局域网书架与书源同步' }, [
        lh('header', { class: 'legado-modal-head' }, [
          lh('div', { class: 'lan-head-title' }, [
            lh('h3', null, '局域网同步（Windows ↔ Android）'),
            st?.running ? lh('span', { class: 'lan-status-badge is-online' }, `在线 · ${activeIp}:${st.wsPort}`) : lh('span', { class: 'lan-status-badge' }, '启动中…')
          ]),
          lh('button', { type: 'button', class: 'legado-modal-close', 'aria-label': '关闭', onClick: closeLanSyncModal }, '×')
        ]),
        lh('div', { class: 'legado-modal-body lan-sync-body' }, [
          lanSyncError.value ? lh('div', { class: 'lan-sync-alert' }, lanSyncError.value) : null,
          lanSyncNotice.value ? lh('div', { class: 'lan-sync-ok' }, lanSyncNotice.value) : null,

          // Card 1: This Device + QR Code + 6-Digit PIN
          lh('section', { class: 'lan-card lan-identity-card' }, [
            lh('div', { class: 'lan-qr-col' }, [
              activeUri ? lanSyncRenderQrSvg(activeUri) : lh('div', { class: 'lan-qr-placeholder' }, '生成中…'),
              lh('span', { class: 'lan-qr-cap' }, '扫码一键配对')
            ]),
            lh('div', { class: 'lan-info-col' }, [
              lh('div', { class: 'lan-field-row' }, [
                lh('label', { class: 'lan-field-label' }, '本机名称'),
                lh('div', { class: 'lan-inline-input' }, [
                  lh('input', {
                    type: 'text',
                    value: lanSyncDeviceNameDraft.value,
                    maxlength: 32,
                    onInput: e => { lanSyncDeviceNameDraft.value = e.target.value; }
                  }),
                  lh('button', { type: 'button', class: 'legado-link-btn', onClick: lanSyncSaveDeviceName }, '保存')
                ])
              ]),
              lh('div', { class: 'lan-pin-box' }, [
                lh('div', null, [
                  lh('span', { class: 'lan-field-label' }, '6 位配对码'),
                  lh('div', { class: 'lan-pin-digits' }, st?.pin || '------')
                ]),
                lh('button', { type: 'button', class: 'legado-link-btn', onClick: lanSyncDoRefreshPin }, '刷新配对码')
              ]),
              lh('p', { class: 'lan-meta-line' }, st ? `本机局域网地址：${activeIp}:${st.wsPort}（快速配对码：${activeIp}#${st.pin}）` : '正在探测局域网网卡…'),
              allIpCandidates.length > 1 ? lh('div', { class: 'lan-ip-chips' }, allIpCandidates.map(item =>
                lh('button', {
                  key: item.ip,
                  type: 'button',
                  class: ue(['legado-link-btn', { active: activeIp === item.ip }]),
                  title: `切换广播/二维码 IP 为 ${item.ip}`,
                  onClick: () => { lanSyncSelectedIp.value = item.ip; }
                }, `${item.ip}`)
              )) : null,
              lh('div', { class: 'lan-action-row' }, [
                lh('button', {
                  type: 'button',
                  class: 'home-primary lan-sync-now-btn',
                  disabled: lanSyncPushing.value || !pairedPeers.length,
                  onClick: () => lanSyncPushNow(null, false)
                }, lanSyncPushing.value ? '同步中…' : `立即双向同步（${pairedPeers.length} 台已配对）`),
                lh('button', {
                  type: 'button',
                  class: 'legado-link-btn',
                  disabled: lanSyncRescanning.value,
                  onClick: lanSyncDoRescan
                }, lanSyncRescanning.value ? '四通道扫描中…' : '重新扫描'),
                lh('button', {
                  type: 'button',
                  class: 'legado-link-btn',
                  onClick: lanSyncStartScanner
                }, '📷 扫码配对'),
                !window.__buzhunshiIsAndroid ? lh('button', {
                  type: 'button',
                  class: 'legado-link-btn',
                  disabled: lanSyncBusy.value,
                  title: '自动为 Windows 防火墙添加 TCP 41721 / UDP 41720 放行规则',
                  onClick: lanSyncOpenFirewall
                }, '🛡 放行防火墙') : null
              ])
            ])
          ]),

          // Card 2: Manual IP#PIN Pair Input
          lh('section', { class: 'lan-card' }, [
            lh('div', { class: 'lan-card-head' }, [
              lh('h4', null, '手动配对（支持跨网段 / 防火墙反向配对）')
            ]),
            lh('div', { class: 'lan-inline-input' }, [
              lh('input', {
                type: 'text',
                placeholder: '输入对方「IP#6位配对码」，如 192.168.3.25#123456',
                value: lanSyncManualInput.value,
                onInput: e => { lanSyncManualInput.value = e.target.value; },
                onKeydown: e => { if (e.key === 'Enter') lanSyncSubmitManualPair(); }
              }),
              lh('button', {
                type: 'button',
                class: 'legado-link-btn',
                disabled: lanSyncBusy.value,
                onClick: lanSyncTestConnection
              }, '测试连通'),
              lh('button', {
                type: 'button',
                class: 'legado-link-btn active',
                disabled: lanSyncBusy.value,
                onClick: lanSyncSubmitManualPair
              }, lanSyncBusy.value ? '配对中…' : '配对')
            ]),
            lh('p', { class: 'lan-empty-hint' }, '小贴士：如果手机连电脑超时，通常是 Windows 防火墙拦住了入站端口——直接在电脑端输入手机屏幕上显示的「IP#配对码」反向发起配对即可秒连！')
          ]),

          // Card 3: Paired & Discovered Peers
          lh('section', { class: 'lan-card' }, [
            lh('div', { class: 'lan-card-head' }, [
              lh('h4', null, `局域网设备（已配对 ${pairedPeers.length} · 发现 ${discoveredPeers.length}）`),
              lanSyncPendingEnvelopes.value.length
                ? lh('button', {
                    type: 'button',
                    class: 'legado-link-btn active',
                    onClick: () => { lanSyncActiveReview.value = lanSyncPendingEnvelopes.value[0]; }
                  }, `查看待合并同步包 (${lanSyncPendingEnvelopes.value.length})`)
                : null
            ]),
            peers.length ? lh('ul', { class: 'lan-peer-list' }, peers.map(peer => {
              const isPickingPin = lanSyncPairPeer.value?.deviceId === peer.deviceId;
              return lh('li', { key: peer.deviceId, class: ue(['lan-peer-item', { paired: peer.paired }]) }, [
                lh('div', { class: 'lan-peer-info' }, [
                  lh('strong', null, peer.deviceName),
                  lh('span', { class: 'lan-peer-sub' }, `${peer.host}:${peer.port} · ${peer.paired ? '已配对（HMAC 签名）' : `发现通道：${peer.source}`}`)
                ]),
                lh('div', { class: 'lan-peer-actions' }, peer.paired ? [
                  lh('button', {
                    type: 'button',
                    class: 'legado-link-btn active',
                    disabled: lanSyncPushing.value,
                    onClick: () => lanSyncPushNow(peer.deviceId, false)
                  }, '同步'),
                  lh('button', {
                    type: 'button',
                    class: 'legado-link-btn danger',
                    onClick: () => lanSyncDoUnpair(peer.deviceId)
                  }, '解绑')
                ] : (isPickingPin ? [
                  lh('input', {
                    type: 'text',
                    class: 'lan-pin-mini-input',
                    placeholder: '输入对方 6 位 PIN',
                    maxlength: 8,
                    value: lanSyncPairPinDraft.value,
                    onInput: e => { lanSyncPairPinDraft.value = e.target.value; },
                    onKeydown: e => { if (e.key === 'Enter') lanSyncDoPair(peer.host, peer.port, lanSyncPairPinDraft.value); }
                  }),
                  lh('button', {
                    type: 'button',
                    class: 'legado-link-btn active',
                    disabled: lanSyncBusy.value,
                    onClick: () => lanSyncDoPair(peer.host, peer.port, lanSyncPairPinDraft.value)
                  }, '确认'),
                  lh('button', {
                    type: 'button',
                    class: 'legado-link-btn',
                    onClick: () => { lanSyncPairPeer.value = null; }
                  }, '取消')
                ] : [
                  lh('button', {
                    type: 'button',
                    class: 'legado-link-btn active',
                    onClick: () => { lanSyncPairPeer.value = peer; lanSyncPairPinDraft.value = ''; }
                  }, '配对')
                ]))
              ]);
            })) : lh('p', { class: 'lan-empty-hint' }, '暂未发现其他设备。请确认手机与电脑连接在同一 Wi-Fi 下，并都在「不准时阅读」中打开此界面；如遇路由器 AP 隔离，可直接用上方扫码或 IP#PIN 手动配对。')
          ]),

          // Card 4: Sync Options & Logs
          lh('section', { class: 'lan-card lan-options-card' }, [
            lh('label', { class: 'lan-toggle-row' }, [
              lh('input', {
                type: 'checkbox',
                checked: lanSyncIncludeSources.value,
                onChange: e => {
                  lanSyncIncludeSources.value = e.target.checked;
                  localStorage.setItem('xiyue_lan_include_sources', e.target.checked ? '1' : '0');
                }
              }),
              lh('span', null, '同步 Legado 书源 / 图源列表（按网址无损合并，保留收藏与置顶）')
            ]),
            lh('label', { class: 'lan-toggle-row' }, [
              lh('input', {
                type: 'checkbox',
                checked: lanSyncConfirmMerge.value,
                onChange: e => {
                  lanSyncConfirmMerge.value = e.target.checked;
                  localStorage.setItem('xiyue_lan_confirm_merge', e.target.checked ? '1' : '0');
                }
              }),
              lh('span', null, '接收对方数据时先弹出差异预览确认（推荐，防止误覆盖）')
            ]),
            lh('label', { class: 'lan-toggle-row' }, [
              lh('input', {
                type: 'checkbox',
                checked: lanSyncAutoPush.value,
                onChange: e => {
                  lanSyncAutoPush.value = e.target.checked;
                  localStorage.setItem('xiyue_lan_auto_push', e.target.checked ? '1' : '0');
                }
              }),
              lh('span', null, '书架 / 进度变动时自动向已配对设备推送同步（默认关闭）')
            ]),
            lh('div', { class: 'lan-logs-toggle' }, [
              lh('button', {
                type: 'button',
                class: 'legado-link-btn',
                onClick: () => { lanSyncLogsOpen.value = !lanSyncLogsOpen.value; }
              }, lanSyncLogsOpen.value ? '收起同步日志' : `查看同步诊断日志 (${st?.logs?.length || 0})`)
            ]),
            lanSyncLogsOpen.value && st?.logs?.length
              ? lh('pre', { class: 'lan-log-box' }, st.logs.join('\n'))
              : null
          ])
        ])
      ])
    ]));
  }

  // B) Pre-Merge Diff Review Modal
  if (lanSyncActiveReview.value) {
    const { envelope, diff } = lanSyncActiveReview.value;
    nodes.push(lh('div', {
      key: 'lan-diff-mask',
      class: 'legado-modal-mask lan-diff-mask',
      onClick: e => { if (e.target === e.currentTarget) lanSyncRejectActiveReview(); }
    }, [
      lh('div', { class: 'legado-modal lan-diff-modal', role: 'dialog', 'aria-label': '同步差异预览确认' }, [
        lh('header', { class: 'legado-modal-head' }, [
          lh('h3', null, `收到来自「${envelope.fromDeviceName}」的同步请求`),
          lh('button', { type: 'button', class: 'legado-modal-close', onClick: lanSyncRejectActiveReview }, '×')
        ]),
        lh('div', { class: 'legado-modal-body' }, [
          lh('p', { class: 'lan-meta-line', style: 'margin-top:0' }, `来源地址：${envelope.fromHost}:${envelope.fromPort} · 签名校验通过（HMAC-SHA256）· 无损合并不会删除本机任何书籍或书源`),
          lh('div', { class: 'lan-diff-grid' }, [
            lh('div', { class: 'lan-diff-stat' }, [lh('strong', null, `+${diff.newOnlineBooks}`), lh('span', null, '新增在线书籍')]),
            lh('div', { class: 'lan-diff-stat' }, [lh('strong', null, `${diff.updatedProgress}`), lh('span', null, '阅读进度更新')]),
            lh('div', { class: 'lan-diff-stat' }, [lh('strong', null, `+${diff.newSources + diff.updatedSources}`), lh('span', null, '书源新增/更新')]),
            lh('div', { class: 'lan-diff-stat' }, [lh('strong', null, `+${diff.newMarks}`), lh('span', null, '新增批注高亮')])
          ]),
          diff.bookSamples?.length
            ? lh('ul', { class: 'lan-diff-samples' }, diff.bookSamples.map((line, i) => lh('li', { key: i }, line)))
            : null,
          diff.remoteOnlyLocalBooks > 0
            ? lh('p', { class: 'lan-empty-hint' }, `注：对方另有 ${diff.remoteOnlyLocalBooks} 本仅存放在对方磁盘的本地文件，将自动跳过死路径（若本机已导入同名同大小文件，则会自动同步进度与批注）。`)
            : null,
          lh('div', { class: 'lan-action-row', style: 'justify-content:flex-end;margin-top:16px' }, [
            lh('button', { type: 'button', class: 'legado-link-btn', onClick: lanSyncRejectActiveReview }, '暂不合并'),
            lh('button', {
              type: 'button',
              class: 'home-primary',
              disabled: lanSyncBusy.value,
              onClick: lanSyncConfirmActiveReview
            }, lanSyncBusy.value ? '合并中…' : '确认无损合并并回传')
          ])
        ])
      ])
    ]));
  }

  // C) Dedicated QR Camera Scanner Modal
  if (lanSyncScannerOpen.value) {
    nodes.push(lh('div', {
      key: 'lan-scanner-mask',
      class: 'legado-modal-mask lan-scanner-mask',
      onClick: e => { if (e.target === e.currentTarget) lanSyncStopScanner(); }
    }, [
      lh('div', { class: 'legado-modal lan-scanner-modal', role: 'dialog', 'aria-label': '扫码配对' }, [
        lh('header', { class: 'legado-modal-head' }, [
          lh('h3', null, '扫描局域网同步二维码'),
          lh('button', { type: 'button', class: 'legado-modal-close', onClick: lanSyncStopScanner }, '×')
        ]),
        lh('div', { class: 'legado-modal-body lan-scanner-body' }, [
          lh('div', { class: 'lan-scanner-viewport' }, [
            lh('video', { id: 'lan-qr-scanner-video', playsinline: true, muted: true, autoplay: true }),
            lh('div', { class: 'lan-scanner-frame', 'aria-hidden': 'true' })
          ]),
          lanSyncScannerHint.value ? lh('p', { class: 'lan-meta-line' }, lanSyncScannerHint.value) : null,
          lanSyncScannerError.value ? lh('div', { class: 'lan-sync-alert' }, lanSyncScannerError.value) : null,
          lh('div', { class: 'lan-action-row', style: 'justify-content:flex-end;margin-top:10px' }, [
            lh('button', { type: 'button', class: 'legado-link-btn', onClick: lanSyncStopScanner }, '关闭扫码')
          ])
        ])
      ])
    ]));
  }

  return nodes.length ? (R(), O('div', { class: 'lan-sync-portal', key: 'lan-sync-portal' }, nodes, -2)) : ce('', true);
}

function showLanSyncSettingsTab(host) {
  host.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'lan-settings-panel';
  wrap.innerHTML = `
    <h3 style="margin-top:0">局域网书架与书源同步（Windows ↔ Android）</h3>
    <p style="opacity:.78;font-size:13px;line-height:1.65">
      无需公网服务器或账号登录，局域网 Wi-Fi 直连无损双向合并：同步在线书架、多端同名书籍阅读进度、书架分组、批注高亮、文本净化规则以及 Legado 书源/图源，支持四通道自动发现、二维码/6 位配对码校验与 HMAC-SHA256 签名验证。
    </p>
  `;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-primary';
  btn.textContent = '打开局域网同步面板（扫码 / 配对 / 立即同步）';
  btn.onclick = () => {
    if (typeof p !== 'undefined') p.value = false;
    openLanSyncModal();
  };
  wrap.append(btn);
  host.append(wrap);
}

// Auto-initialize LAN sync listener passively shortly after app mount
setTimeout(() => { lanSyncInit(); }, 1600);
