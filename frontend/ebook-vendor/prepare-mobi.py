from pathlib import Path
import sys


source = Path(sys.argv[1]) / "mobi.js"
code = source.read_text(encoding="utf-8")


def replace(old, new):
    global code
    assert code.count(old) == 1, old
    code = code.replace(old, new)

start = code.index("const decompressPalmDOC = array => {")
end = code.index("\nconst read32Bits", start)
replace(code[start:end], """const decompressPalmDOC = array => {
    let output = new Uint8Array(4096)
    let length = 0
    for (let i = 0; i < array.length; i++) {
        // PalmDOC emits at most ten bytes for a single opcode.
        if (length + 10 > output.length) {
            const larger = new Uint8Array(output.length * 2)
            larger.set(output)
            output = larger
        }
        const byte = array[i]
        if (byte === 0 || (byte > 8 && byte <= 127)) output[length++] = byte
        else if (byte <= 8) {
            const literal = array.subarray(i + 1, i + byte + 1)
            output.set(literal, length)
            length += literal.length
            i += byte
        } else if (byte <= 191) {
            const pair = (byte << 8) | array[++i]
            const distance = (pair & 0x3fff) >>> 3
            const count = (pair & 7) + 3
            for (let j = 0; j < count; j++) {
                output[length] = output[length - distance]
                length++
            }
        } else {
            output[length++] = 32
            output[length++] = byte ^ 128
        }
    }
    return output.slice(0, length)
}
""")
replace("""    const decompress = byteArray => {
        let output = new Uint8Array()""",
        """    const decompress = byteArray => {
        const parts = []
        let size = 0""")
replace("""            output = concatTypedArray(output, result)
        }
        return output
    }
    return decompress""",
        """            parts.push(result)
            size += result.length
        }
        const output = new Uint8Array(size)
        let offset = 0
        for (const part of parts) {
            output.set(part, offset)
            offset += part.length
        }
        return output
    }
    return decompress""")


replace(
    "        const { palmdoc, mobi } = this.headers\n        this.#decoder",
    "        const { palmdoc, mobi } = this.headers\n"
    "        if (palmdoc.encryption) throw new Error('此电子书有 DRM 保护。')\n"
    "        this.#decoder",
)

replace(
    "        this.#fileposList = [...new Set(\n"
    "            Array.from(str.matchAll(fileposRegex), m => m[1]))]",
    """        const indexedOffsets = []
        let indexedToc
        try {
            const entries = await this.mobi.getNCX()
            const readEntry = ({ label, offset, children }) => {
                const valid = Number.isInteger(offset) && offset >= 0 && offset < array.length
                if (valid) indexedOffsets.push(String(offset))
                return {
                    label: unescapeHTML(label),
                    href: valid ? `filepos:${offset}` : null,
                    subitems: children?.map(readEntry),
                }
            }
            indexedToc = entries?.map(readEntry)
        } catch (error) {
            console.warn('Unable to read the MOBI navigation index', error)
        }
        this.#fileposList = [...new Set([
            ...Array.from(str.matchAll(fileposRegex), m => m[1]),
            ...indexedOffsets,
        ])]""",
)

replace(
    "        this.metadata = this.mobi.getMetadata()\n"
    "        this.getCover = this.mobi.getCover.bind(this.mobi)\n"
    "        return this\n    }\n    async getGuide() {\n"
    "        const doc = await this.createDocument(this.#sections[0])",
    "        if (!this.toc?.some(entry => entry.href) && indexedOffsets.length) this.toc = indexedToc\n"
    "        this.metadata = this.mobi.getMetadata()\n"
    "        this.getCover = this.mobi.getCover.bind(this.mobi)\n"
    "        return this\n    }\n    async getGuide() {\n"
    "        const doc = await this.createDocument(this.#sections[0])",
)

replace(
    """        for (let i = 0; i < this.mobi.headers.palmdoc.numTextRecords; i++) {
            const buf = await this.mobi.loadText(i)
            recordBuffers.push(buf)
        }""",
    """        const count = this.mobi.headers.palmdoc.numTextRecords
        for (let first = 0; first < count; first += 16) {
            recordBuffers.push(...await this.mobi.loadTextBatch(first, Math.min(16, count - first)))
        }""",
)
replace("    async loadMagic(index) {\n        const start = this.#offsets[index][0]",
        """    async loadRecords(first, count) {
        const last = first + count - 1
        if (!this.#offsets[first] || !this.#offsets[last]) throw new RangeError('Invalid record range')
        const start = this.#offsets[first][0]
        const end = this.#offsets[last][1] ?? this.#file.size
        const bytes = new Uint8Array(await this.#file.slice(start, end).arrayBuffer())
        return this.#offsets.slice(first, last + 1).map(([from, to]) =>
            bytes.subarray(from - start, (to ?? end) - start))
    }
    async loadMagic(index) {
        const start = this.#offsets[index][0]""")
replace("    loadText(index) {\n        return this.loadRecord(index + 1)",
        """    async loadTextBatch(first, count) {
        const records = await super.loadRecords(this.#start + first + 1, count)
        return records.map(bytes => this.#decompress(this.#removeTrailingEntries(bytes)))
    }
    loadText(index) {
        return this.loadRecord(index + 1)""")

# Keep decompressed records independently. Offsets are measured from the end
# for the tail buffer, since its records arrive in reverse order.
replace("class KF8 {", """class RawRecordBuffer {
    length = 0
    records = []
    append(bytes) {
        if (!bytes.length) return
        this.records.push({ start: this.length, bytes })
        this.length += bytes.length
    }
    read(start, end, reverse = false) {
        const output = new Uint8Array(end - start)
        let low = 0, high = this.records.length
        while (low < high) {
            const mid = (low + high) >>> 1
            const record = this.records[mid]
            if (record.start + record.bytes.length <= start) low = mid + 1
            else high = mid
        }
        for (let i = low; i < this.records.length; i++) {
            const { start: base, bytes } = this.records[i]
            if (base >= end) break
            const left = Math.max(base, start), right = Math.min(base + bytes.length, end)
            const offset = reverse ? base + bytes.length - right : left - base
            output.set(bytes.subarray(offset, offset + right - left), reverse ? end - right : left - start)
        }
        return output
    }
}

class KF8 {
    #sectionByFID = new Map()""")
for side in ("Head", "Tail"):
    replace(f"#raw{side} = new Uint8Array()", f"#raw{side} = new RawRecordBuffer()")
replace("""                const index = ++this.#lastLoadedHead
                const data = await this.mobi.loadText(index)
                this.#rawHead = concatTypedArray(this.#rawHead, data)""",
        """                const first = this.#lastLoadedHead + 1
                const remaining = this.mobi.headers.palmdoc.numTextRecords - first
                const count = Math.min(remaining, end - this.#rawHead.length > 65536 ? 16 : 1)
                if (count <= 0) throw new RangeError('Invalid text offset')
                for (const bytes of await this.mobi.loadTextBatch(first, count)) this.#rawHead.append(bytes)
                this.#lastLoadedHead += count""")
replace("""            const index = this.mobi.headers.palmdoc.numTextRecords - 1
                - (++this.#lastLoadedTail)
            const data = await this.mobi.loadText(index)
            this.#rawTail = concatTypedArray(data, this.#rawTail)""",
        """            const endIndex = this.mobi.headers.palmdoc.numTextRecords - 1 - this.#lastLoadedTail
            const distance = this.#fullRawLength - this.#rawTail.length - start
            const count = Math.min(endIndex, distance > 65536 ? 16 : 1)
            if (count <= 0) throw new RangeError('Invalid text offset')
            const records = await this.mobi.loadTextBatch(endIndex - count, count)
            for (let i = records.length - 1; i >= 0; i--) this.#rawTail.append(records[i])
            this.#lastLoadedTail += count""")
replace("return this.#rawHead.slice(start, end)", "return this.#rawHead.read(start, end)")
replace("""        const rawTailStart = this.#fullRawLength - this.#rawTail.length
        return this.#rawTail.slice(start - rawTailStart, end - rawTailStart)""",
        "        return this.#rawTail.read(this.#fullRawLength - end, this.#fullRawLength - start, true)")
replace("            return arr.concat({ skel, frags, fragEnd, length, totalLength })",
        """            for (const frag of frags) this.#sectionByFID.set(frag.index, arr.length)
            arr.push({ skel, frags, fragEnd, length, totalLength })
            return arr""")
replace("""        return this.#sections.findIndex(section =>
            section.frags.some(frag => frag.index === fid))""", "        return this.#sectionByFID.get(fid) ?? -1")
source.write_text(code, encoding="utf-8")
