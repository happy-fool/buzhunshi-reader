# Electronic book parsers

The bundled parsers come from Foliate JS at commit 78914aef4466eb960965702401634c2cb348e9b1. The checkout includes zip.js 2.8.22 and fflate 0.8.2 in its vendor bundle. The accompanying license files cover those three components. [Foliate JS source](https://github.com/johnfactotum/foliate-js/tree/78914aef4466eb960965702401634c2cb348e9b1)

To rebuild, run prepare-mobi.py with a fresh checkout as its argument. It adds the indexed MOBI6 TOC fallback, encrypted-file checks, batched text-record reads, KF8 fragment and byte-range lookups, and reduced allocation in the PalmDOC and Huffman decoders. Then copy parser-entry.js into that checkout and run esbuild 0.25.12 with the following options. Keep the generated output in ebook-vendor/parsers.js.

```text
esbuild parser-entry.js --bundle --format=iife --global-name=ReaderEbookParsers --target=chrome120 --minify --legal-comments=inline --outfile=parsers.js
```
