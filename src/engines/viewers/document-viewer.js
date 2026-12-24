/**
 * FILELAB Integrated Document Viewer
 * Supports PDF (locally vendored PDF.js), TXT, Markdown, CSV, and XML.
 */

function escapeHtml(s) {
    return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function renderSafeMarkdown(mdText) {
    const lines = mdText.split(/\r?\n/);
    const out = [];
    let inCode = false;
    for (const line of lines) {
        if (line.trim().startsWith("```")) {
            inCode = !inCode;
            out.push(inCode ? `<pre class="md-code"><code>` : `</code></pre>`);
            continue;
        }
        if (inCode) {
            out.push(escapeHtml(line) + "\n");
            continue;
        }
        const esc = escapeHtml(line);
        if (/^###\s+(.+)/.test(esc)) out.push(`<h3>${esc.replace(/^###\s+/, "")}</h3>`);
        else if (/^##\s+(.+)/.test(esc)) out.push(`<h2>${esc.replace(/^##\s+/, "")}</h2>`);
        else if (/^#\s+(.+)/.test(esc)) out.push(`<h1>${esc.replace(/^#\s+/, "")}</h1>`);
        else if (/^[-*]\s+(.+)/.test(esc)) out.push(`<li>${esc.replace(/^[-*]\s+/, "")}</li>`);
        else if (!esc.trim()) out.push("<br/>");
        else {
            const inline = esc
                .replace(/`([^`]+)`/g, "<code>$1</code>")
                .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
                .replace(/\*([^*]+)\*/g, "<em>$1</em>");
            out.push(`<p>${inline}</p>`);
        }
    }
    return `<div class="md-preview">${out.join("")}</div>`;
}

function parseCsvRows(text, maxRows = 500) {
    const rows = [];
    let row = [];
    let cell = "";
    let inQuotes = false;
    for (let i = 0; i < text.length && rows.length < maxRows; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"' && text[i + 1] === '"') {
                cell += '"';
                i++;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                cell += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ",") {
            row.push(cell);
            cell = "";
        } else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && text[i + 1] === "\n") i++;
            row.push(cell);
            rows.push(row);
            row = [];
            cell = "";
        } else {
            cell += ch;
        }
    }
    if (cell.length > 0 || row.length > 0) {
        row.push(cell);
        rows.push(row);
    }
    return rows;
}

export function createBlobRangeTransport(pdfjsLib, blob, chunkSize = 256 * 1024) {
    class BlobDataRangeTransport extends pdfjsLib.PDFDataRangeTransport {
        constructor(fileBlob, initialChunk) {
            super(fileBlob.size, initialChunk, false);
            this._blob = fileBlob;
        }

        requestDataRange(begin, end) {
            const clampedEnd = Math.min(this._blob.size, end);
            this._blob.slice(begin, clampedEnd).arrayBuffer().then((buf) => {
                this.onDataRange(begin, new Uint8Array(buf));
            }).catch(() => {
                this.onDataRange(begin, null);
            });
        }
    }

    const headLen = Math.min(blob.size, chunkSize);
    return blob.slice(0, headLen).arrayBuffer().then((buf) => {
        const transport = new BlobDataRangeTransport(blob, new Uint8Array(buf));
        return transport;
    });
}

async function renderPdfDocument(container, blob) {
    container.innerHTML = `
        <div class="viewer-toolbar">
            <button data-act="prev">Prev Page</button>
            <span data-role="page-info">Page 1 / ?</span>
            <button data-act="next">Next Page</button>
            <button data-act="zoom-out">-</button>
            <span data-role="zoom-label">125%</span>
            <button data-act="zoom-in">+</button>
            <input type="text" data-role="search" placeholder="Search PDF text..." class="input-sm" />
            <button data-act="find">Search</button>
            <span class="viewer-meta" data-role="meta">Loading PDF.js...</span>
        </div>
        <div class="pdf-stage">
            <canvas data-role="canvas"></canvas>
            <pre class="pdf-text-extract" data-role="text-layer"></pre>
        </div>
    `;

    const pdfjsLib = await import("/vendor/parsers/pdfjs-dist/build/pdf.min.mjs");
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/vendor/parsers/pdfjs-dist/build/pdf.worker.min.mjs";

    const rangeTransport = await createBlobRangeTransport(pdfjsLib, blob);
    const doc = await pdfjsLib.getDocument({
        length: blob.size,
        range: rangeTransport,
        cMapUrl: "/vendor/parsers/pdfjs-dist/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "/vendor/parsers/pdfjs-dist/standard_fonts/",
        iccUrl: "/vendor/parsers/pdfjs-dist/iccs/",
        wasmUrl: "/vendor/parsers/pdfjs-dist/wasm/"
    }).promise;
    const meta = await doc.getMetadata().catch(() => ({ info: {} }));

    let pageNum = 1;
    let scale = 1.25;
    const canvas = container.querySelector('[data-role="canvas"]');
    const ctx = canvas.getContext("2d");
    const pageInfo = container.querySelector('[data-role="page-info"]');
    const zoomLabel = container.querySelector('[data-role="zoom-label"]');
    const textLayer = container.querySelector('[data-role="text-layer"]');
    const metaEl = container.querySelector('[data-role="meta"]');

    const title = meta?.info?.Title ? `Title: ${meta.info.Title} | ` : "";
    metaEl.textContent = `${title}${doc.numPages} page(s)`;

    async function drawPage() {
        const page = await doc.getPage(pageNum);
        const viewport = page.getViewport({ scale });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;

        const textContent = await page.getTextContent();
        textLayer.textContent = textContent.items.map((item) => item.str).join(" ");
        pageInfo.textContent = `Page ${pageNum} / ${doc.numPages}`;
        zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    }

    container.querySelector('[data-act="prev"]').onclick = () => {
        if (pageNum > 1) { pageNum--; drawPage(); }
    };
    container.querySelector('[data-act="next"]').onclick = () => {
        if (pageNum < doc.numPages) { pageNum++; drawPage(); }
    };
    container.querySelector('[data-act="zoom-in"]').onclick = () => {
        scale = Math.min(3, scale + 0.25); drawPage();
    };
    container.querySelector('[data-act="zoom-out"]').onclick = () => {
        scale = Math.max(0.5, scale - 0.25); drawPage();
    };
    container.querySelector('[data-act="find"]').onclick = async () => {
        const query = container.querySelector('[data-role="search"]').value.trim().toLowerCase();
        if (!query) return;
        for (let p = 1; p <= doc.numPages; p++) {
            const page = await doc.getPage(p);
            const tc = await page.getTextContent();
            const txt = tc.items.map((it) => it.str).join(" ").toLowerCase();
            if (txt.includes(query)) {
                pageNum = p;
                await drawPage();
                metaEl.textContent = `Match found on page ${p}`;
                return;
            }
        }
        metaEl.textContent = `No matches for "${query}"`;
    };

    await drawPage();
    return () => doc.destroy();
}

export async function renderDocumentViewer(container, blob, artifact) {
    const format = artifact?.originalBytes?.detectedFormat || "Plain Text";
    const ext = artifact?.originalBytes?.rawExtension || "";

    if (format === "PDF" || ext === "pdf") {
        return renderPdfDocument(container, blob);
    }

    const previewBlob = blob.size > 512 * 1024 ? blob.slice(0, 512 * 1024) : blob;
    const text = await previewBlob.text();
    const truncatedNotice = blob.size > 512 * 1024 ? `<div class="alert alert-info">Preview truncated to first 512 KiB of ${blob.size.toLocaleString()} B.</div>` : "";

    if (ext === "csv" || format === "CSV") {
        const rows = parseCsvRows(text);
        const header = rows[0] || [];
        const bodyRows = rows.slice(1);
        container.innerHTML = `
            ${truncatedNotice}
            <div class="doc-scroll">
                <table class="csv-table">
                    <thead><tr>${header.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead>
                    <tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody>
                </table>
            </div>
        `;
        return () => {};
    }

    if (ext === "md" || format === "Markdown") {
        container.innerHTML = `${truncatedNotice}<div class="doc-scroll">${renderSafeMarkdown(text)}</div>`;
        return () => {};
    }

    // TXT / XML with live search highlight count
    container.innerHTML = `
        <div class="viewer-toolbar">
            <input type="text" data-role="doc-search" placeholder="Search text..." class="input-sm" />
            <button data-act="find">Highlight Count</button>
            <span class="viewer-meta" data-role="match-info">${text.split(/\r?\n/).length} lines</span>
        </div>
        ${truncatedNotice}
        <pre class="doc-text-view mono" data-role="content"></pre>
    `;
    const pre = container.querySelector('[data-role="content"]');
    pre.textContent = text;

    container.querySelector('[data-act="find"]').onclick = () => {
        const q = container.querySelector('[data-role="doc-search"]').value;
        if (!q) return;
        const count = text.split(q).length - 1;
        container.querySelector('[data-role="match-info"]').textContent = `${count} match(es) in preview`;
    };
    return () => {};
}
