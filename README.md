# FILELAB — Local File Transformation & Cryptography Laboratory

**Repository:** <https://github.com/Ccropiropi/Filelab>

**FILELAB** is a local-first, offline-first browser Progressive Web App (PWA) for binary inspection, multi-format representation, multi-language byte wrapping, compression, hybrid-key authenticated encryption, source-code obfuscation, and reversible transformation pipelines.

It runs completely client-side using zero-build native **ES Modules**, **Web Workers**, **Web Crypto API**, **IndexedDB**, **Origin Private File System (OPFS)**, and locally vendored WebAssembly/JavaScript libraries — with **no backend** and **zero external runtime network requests**.

---

## Core Architectural Invariant

Every operation in FILELAB enforces strict typed separation across five payload states (`src/core/file-manager.js`) so source bytes cannot be silently overwritten or conflated with wrappers or ciphertexts:

1. **`OriginalBytes`** — Immutable `Blob`/OPFS source reference, original filename, extension, declared MIME, magic-byte sniffed MIME, and computed `SHA-256` digest.
2. **`TextualRepresentation`** — Encoded text or non-executing source-code wrapper generated from bytes.
3. **`TransformedPayload`** — Compressed archive/stream or byte-patched binary output with algorithm parameters and size savings metrics.
4. **`EncryptedPayload`** — Authenticated `.flab` binary container (`AES-256-GCM`) with wrapped per-file Data Encryption Keys (DEKs).
5. **`ReconstructedOutput`** — Decoded, decompressed, or decrypted bytes verified against `OriginalBytes` via `SHA-256`.

---

## Key Capabilities

### 1. Representation & Conversion Engine (`src/engines/encoding/`, `src/engines/languages/`)
All 19 adapters implement a shared contract (`encode`, `decode`, `validate`, `capabilities`) with **`executable: false`** — FILELAB never executes generated code on the host to reconstruct files; trusted browser parsers/decoders recover the exact `Uint8Array` bytes.

- **Pure Byte Encodings (7):** Hexadecimal (continuous & offset/ASCII dump), 8-bit Binary, Decimal (`0–255`), ASCII (lossless escapes), Base64 (Standard & URL-safe), Base32 (Standard & Extended Hex), Base85 (Adobe Ascii85 & RFC 1924).
- **Programming Language Wrappers (12):** Python (`base64` wrapper & `bytes` literal), JavaScript (`Base64` & `Uint8Array`), Java (`Base64` & `byte[]`), C (`uint8_t[]`), C++ (`std::vector<uint8_t>`), C# (`byte[]` & `Base64`), Ruby (`Base64` & binary string), Go (`[]byte` & `Base64`), Rust (`&[u8]` & `Base64`), Lua (escaped string & byte table), Assembly (`NASM db` & `GAS .byte`), and Brainfuck (compact delta program + conditional bounded-step pure-tape VM).
- **Large-File Streaming:** Chunked `Blob.slice()` processing and `Sha256Stream` (`src/engines/integrity/sha256.js`) avoid loading multi-copy giant strings onto the JS heap.

### 2. Compression Engine (`src/engines/compression/`)
Decoupled compression registry with configurable levels, savings metrics $\left(1 - \frac{\text{Compressed}}{\text{Original}}\right) \times 100\%$, and pre-export decompression `SHA-256` verification:
- **Algorithms:** GZIP & Deflate (`fflate` + optional native `CompressionStream`), Brotli (`brotli-wasm`), Zstandard (`@bokuweb/zstd-wasm`), XZ & LZMA (`lzma-wasm`), and directory-preserving multi-file ZIP archives (`fflate`) with batch compression.

### 3. Hybrid Cryptography & `.flab` Container (`src/engines/crypto/`, `src/core/container.js`)
- **Device-Local Key (Primary):** Non-extractable `AES-GCM-256` `CryptoKey` stored in IndexedDB (`extractable: false`).
- **Recovery Key (Optional):** 256-bit offline CSPRNG secret (`FLAB-XXXX-...`) downloadable as a `.flabkey` recovery sheet and never stored alongside encrypted containers by default (`PBKDF2-SHA-256`, `600,000` iterations).
- **Per-File DEK & `.flab` v1 Binary Envelope:** Fresh 256-bit `AES-GCM` DEK per file wrapped independently by the Device Key and optional Recovery Key. Encryption and decryption stream incrementally in `4 MiB` frames via OPFS (`src/storage/opfs.js`, `src/engines/crypto/aes-gcm.js`), with bounded PBKDF2 iterations (`10,000–2,000,000`), KDF parameter AAD authentication, and strict container schema validation. Sensitive original filenames, MIME types, sizes, and operation histories are encrypted inside the private metadata block; the unencrypted outer routing header exposes only key/container routing fields.
- **Imported `.flab` Manifest Verification:** Decrypting an imported `.flab` file verifies decrypted bytes against the authenticated manifest's `original_sha256` and restores the original filename and MIME metadata (`finalizeDecryptedFlabPayload`).
- **Explicit Failure & Key Rotation:** Missing device keys raise `MissingDeviceKeyError` rather than silently generating replacement keys. Device Key wrappers can be rotated without re-encrypting file payloads.

### 4. Source Code Obfuscation (`src/engines/obfuscation/`)
Treated strictly as lexical/AST transformation (not encryption), preserving original source separately with compatibility warnings:
- **JavaScript:** Locally vendored `javascript-obfuscator` (minify, identifier rename, string array/RC4 protection, control-flow flattening, dead-code injection, combined presets, and separate source maps).
- **Python 3:** Tokenizer and scope-/attribute-/keyword-argument-aware AST transformer.
- **C / C++ & Lua:** Preprocessor-safe (`#include`/`#define` preserving) C/C++ lexical transformer and Lua plugin.

### 5. Integrated Viewers, Inspector & Pipeline Editor (`src/engines/viewers/`, `src/core/pipeline.js`)
- **File Inspector:** Compares filename extensions against magic-byte signatures (flagging spoofed files such as a ZIP archive disguised as `.jpg`) and shows the 5-stage pipeline state.
- **Embedded Viewers:** Image (zoom, rotate, transparency checkerboard, RGBA pixel inspector), Video (playback, frame step, speed), Audio (Web Audio decoded waveform + live FFT spectrum), CodeMirror 6 editor (syntax highlighting & search), Virtualized 512 B paged Hex Editor (controlled edits saved as `TransformedPayload`), and Document viewer (`PDF.js`, CSV grid, Markdown, XML, TXT).
- **Reversible Pipeline Presets:** Chain operations (`Compress -> Encrypt -> Base64 -> Python`), persist presets in IndexedDB with secret keys automatically scrubbed, and reverse outputs back to `OriginalBytes` with `SHA-256` verification.

---

## Quick Start

> [!NOTE]
> Serve FILELAB over HTTP (`localhost` / `127.0.0.1`) rather than opening `index.html` via `file://`, because browser security rules restrict ES Modules, Web Workers, OPFS, and Service Workers on `file://` origins.

### Windows (Built-in PowerShell HTTP Server — Zero Dependencies)

```powershell
git clone https://github.com/Ccropiropi/Filelab.git
Set-Location ".\Filelab"
powershell -ExecutionPolicy Bypass -File ".\serve.ps1" -Port 4173
```

Then open in a Chromium/modern browser:
- **Application:** `http://127.0.0.1:4173/`
- **Automated Test Suite:** `http://127.0.0.1:4173/tests/index.html`

*(Any standard static server that serves `.js`/`.mjs` as `application/javascript` and `.wasm` as `application/wasm` also works, e.g. `npx serve .` or `python -m http.server 4173` on systems with Node/Python.)*

### Refreshing Offline Vendor Packages

All third-party libraries are pre-vendored under `vendor/` so clones run offline immediately. To re-download or update pinned packages from npm (`fflate`, `brotli-wasm`, `@bokuweb/zstd-wasm`, `lzma-wasm`, `lzma1`, `pdfjs-dist`, `javascript-obfuscator`, and `codemirror` 6):

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\setup-vendor.ps1"
```

---

## Project Structure

```text
filelab/
├── index.html                  # App shell & local CodeMirror import map
├── manifest.json               # PWA web app manifest
├── service-worker.js           # Same-origin offline cache (filelab-offline-v4, Range synthesis)
├── precache-manifest.json      # Tiered offline precache manifest (277 core, 191 optional)
├── serve.ps1                   # Hardened local HTTP server (canonical root + reparse guard, 206 Range)
├── scripts/
│   └── setup-vendor.ps1        # Offline npm package & importmap vendor fetcher
├── assets/
│   ├── icons/                  # SVG & PNG (192x192, 512x512) PWA icons
│   └── themes/                 # Dark & light workstation CSS variables
├── src/
│   ├── app/                    # main.js, router.js, state.js, jobs.js
│   ├── core/                   # file-manager.js, container.js, pipeline.js, validation.js
│   ├── engines/
│   │   ├── encoding/           # hex, binary, decimal, ascii, base64, base32, base85
│   │   ├── languages/          # 12 non-executing language byte adapters
│   │   ├── compression/        # gzip, deflate, brotli, zstd, xz, lzma, zip
│   │   ├── crypto/             # key-manager.js (hybrid keys) & aes-gcm.js
│   │   ├── obfuscation/        # js-obfuscator, python-ast, cpp-obfuscator, lua
│   │   ├── viewers/            # inspector, image, video, audio, code, hex, document
│   │   └── integrity/          # sha256.js (Web Crypto + streaming) & compare.js
│   ├── workers/                # codec-worker.js & compression-worker.js
│   ├── storage/                # idb.js, opfs.js, storage-manager.js
│   ├── components/             # workstation.js, panel-views.js, command-palette.js
│   └── styles/                 # workstation.css
├── vendor/                     # Locally bundled codecs, CodeMirror 6, PDF.js, obfuscator
└── tests/
    ├── index.html              # In-browser automated test runner UI
    ├── runner.js
    ├── roundtrip/              # encoding.test.js, languages.test.js, compression.test.js
    ├── security/               # crypto.test.js, server.test.ps1 (path traversal & Range)
    ├── unit/                   # obfuscation.test.js
    └── integration/            # pipeline.test.js
```

---

## Testing & Verification

1. **Server Security Suite (PowerShell):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File ".\tests\security\server.test.ps1"
   ```
   Verifies `14` path-containment and HTTP Range checks (`..`, sibling-prefix paths, URL-encoded traversal, NTFS ADS colons, drive prefixes, directory junction escapes, `206`, and `416`).

2. **Browser & Offline Test Suite:**
   Open `http://127.0.0.1:4173/tests/index.html` in a browser to execute all `30` test cases across lossless roundtrip `SHA-256` identity, decompression bomb limits (`128 MiB` default cap), `.flab` adversarial parsing & tamper/key-loss checks, PBKDF2 bounds & `600,000`-iteration recovery, multi-chunk OPFS streaming, imported `.flab` manifest verification, obfuscation, chained reversible pipelines, Web Workers, HTTP `206` Range Service Worker handling, PDF `PDFDataRangeTransport`, and zero-CDN asset checks.

### Security & Engineering Notes
- **Browser Key Boundary:** Non-extractable `CryptoKey`s in IndexedDB block direct JavaScript key export via Web Crypto, but remain bound to the browser profile rather than hardware HSMs. WebAuthn capability is probed honestly without assuming universal PRF derivation across authenticators.
- **Brainfuck Limits:** Brainfuck generation enforces a `256 KiB` default guardrail and reconstructs bytes inside an isolated, zero-I/O, `80,000,000`-step-capped tape VM.
- **C/C++ Obfuscation Scope:** Browser-side C/C++ obfuscation is lexical and preprocessor-safe; full control-flow flattening requires native compiler tooling (e.g., LLVM passes).
- **Offline Reload Verification:** Verified `30/30` automated browser tests both online (`7362.3 ms`) and completely offline with `serve.ps1` stopped (`719 ms` reload, `7057.5 ms` test run, `Active & Controlling — Complete (277/277 core, 191/191 optional)`), plus offline UI boot (`1011 ms`) and Converter `SHA-256` roundtrip verification.

---

## Third-Party Libraries

Bundled locally in `vendor/` (see `vendor/vendor-manifest.json` and individual package `LICENSE` files):
- `fflate` (`0.8.4`) · `brotli-wasm` (`3.0.1`) · `@bokuweb/zstd-wasm` (`0.0.28`) · `lzma-wasm` (`1.0.7`) · `lzma1` (`0.8.0`)
- `codemirror` (`6.0.2`) & `@codemirror/*` / `@lezer/*`
- `pdfjs-dist` (`5.4.149`)
- `javascript-obfuscator` (`5.12.2`)
