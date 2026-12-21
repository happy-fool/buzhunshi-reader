/* ==========================================================================
   Direct Native Disk Ebook Streaming (Zero-Copy via Tauri IPC read_file_range)
   Eliminates manual re-picking, folder permission prompts, and IndexedDB copies
   for EPUB / AZW3 / AWZ3 / MOBI opened from anywhere on disk.
   ========================================================================== */

async function nativeReadRangeBytes(path, offset, length) {
  if (length <= 0) return new ArrayBuffer(0);
  const res = await C('read_file_range', { path, offset, length });
  if (res instanceof ArrayBuffer) return res;
  if (ArrayBuffer.isView(res)) {
    return res.buffer.slice(res.byteOffset, res.byteOffset + res.byteLength);
  }
  if (Array.isArray(res)) return new Uint8Array(res).buffer;
  return new ArrayBuffer(0);
}

class NativeDiskSlice {
  constructor(path, start, end) {
    this.path = path;
    this.start = Math.max(0, start);
    this.end = Math.max(this.start, end);
  }
  get size() {
    return Math.max(0, this.end - this.start);
  }
  slice(start = 0, end = this.size) {
    const len = this.size;
    const relStart = start < 0 ? Math.max(len + start, 0) : Math.min(start, len);
    const relEnd = end < 0 ? Math.max(len + end, 0) : Math.min(end, len);
    return new NativeDiskSlice(this.path, this.start + relStart, this.start + Math.max(relStart, relEnd));
  }
  async arrayBuffer() {
    return nativeReadRangeBytes(this.path, this.start, this.size);
  }
  async bytes() {
    return new Uint8Array(await this.arrayBuffer());
  }
  async text() {
    return new TextDecoder().decode(await this.arrayBuffer());
  }
  stream() {
    const slice = this;
    return new ReadableStream({
      async start(controller) {
        try {
          const buf = await slice.arrayBuffer();
          if (buf.byteLength) controller.enqueue(new Uint8Array(buf));
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      }
    });
  }
}

class NativeDiskFile extends NativeDiskSlice {
  constructor({ filepath, filename, size, lastModified }) {
    super(filepath, 0, Number(size) || 0);
    this.filepath = filepath;
    this.name = filename || filepath.split(/[\\/]/).pop() || 'book';
    this.lastModified = Number(lastModified) || 0;
    this.type = '';
    this.isNativeDiskFile = true;
  }
}

function createNativeZipReader(file) {
  const BaseReader = ReaderEbookParsers.Reader;
  if (typeof BaseReader === 'function') {
    class NativeZipReader extends BaseReader {
      constructor(nativeFile) {
        super();
        this.nativeFile = nativeFile;
        this.size = nativeFile.size;
      }
      async init() {
        this.size = this.nativeFile.size;
      }
      async readUint8Array(index, length) {
        const buf = await nativeReadRangeBytes(this.nativeFile.filepath, index, length);
        return new Uint8Array(buf);
      }
    }
    return new NativeZipReader(file);
  }
  return new ReaderEbookParsers.BlobReader(file);
}

async function openDirectDiskEbook(meta, preferredMode, opening = beginBookOpening('直读本地电子书', meta.filename)) {
  const ticket = ++ebookImportId;
  de.value = true;
  try {
    if (!meta?.filepath) throw Error('无效的文件路径。');
    let info = meta;
    if (!info.size) {
      info = await C('stat_file', { path: meta.filepath });
      if (!info?.exists) throw Error('找不到文件，可能已被移动或删除。');
    }
    if (!info.size || info.size > ebookFileLimit) {
      throw Error('请选择不超过 160 MB 的电子书。');
    }
    nameBookOpening(opening, info.filename);
    const file = new NativeDiskFile(info);
    const mode = preferredMode || ebookResumeMode(info) || 'native';
    bookOpeningStage(opening, '直读原书目录与章节');
    const layout = await readEbookLayout(info.filepath, info.filename);
    const prepared = await prepareSectionReading(file, info.filepath, opening, layout);
    if (ticket !== ebookImportId) {
      await prepared.sections?.close?.().catch(() => {});
      return;
    }
    if (prepared.sections) {
      const pair = await openReaderSections(prepared.sections, file, mode, ticket, opening);
      if (pair) {
        pair.directDisk = true;
        if (pair.original) pair.original.directDiskEbook = true;
        if (pair.native) pair.native.directDiskEbook = true;
      }
    } else if (ticket === ebookImportId) {
      prepared.book.directDiskEbook = true;
      openImportedEbook(prepared.book, file, mode, opening);
      if (ebookViewPair) ebookViewPair.directDisk = true;
    }
  } catch (error) {
    if (ticket === ebookImportId) {
      F('打开电子书失败：' + (error?.message || error || '文件无法读取'), 4600);
    }
  } finally {
    if (ticket === ebookImportId) de.value = false;
    finishBookOpeningInput(opening);
  }
}

// Upgrade openEbookPicker to pick native disk path directly (zero IndexedDB copy!)
async function openEbookPickerNative(mode = 'native') {
  if (de.value) return;
  const opening = beginBookOpening('系统选书与读取', '', true);
  try {
    const picked = await C('pick_ebook_path');
    if (picked && picked.exists) {
      await openDirectDiskEbook(picked, mode, opening);
    } else {
      clearBookOpening(opening, true);
    }
  } catch (error) {
    clearBookOpening(opening, true);
    // Fallback to legacy browser file input if native picker unavailable
    const picker = document.getElementById('ebook-file-picker');
    if (picker) {
      picker.dataset.mode = mode === 'ordinary' ? 'ordinary' : 'native';
      picker.click();
    }
  }
}

// Handle CLI / Windows "Open With" file path on boot and second-instance launch
(async () => {
  try {
    const pending = await C('take_pending_open_file');
    if (pending) {
      setTimeout(() => ot(pending, '从系统打开文件'), 120);
    }
  } catch {}
  try {
    if (typeof __TAURI__ !== 'undefined' && __TAURI__.event?.listen) {
      await __TAURI__.event.listen('open-file-path', event => {
        if (typeof event.payload === 'string' && event.payload) {
          ot(event.payload, '从系统打开文件');
        }
      });
    }
  } catch {}
})();
