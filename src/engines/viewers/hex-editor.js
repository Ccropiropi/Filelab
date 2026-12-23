/**
 * FILELAB Virtualized Hex & Binary Inspector / Controlled Byte Editor
 * Slices Blobs on demand in 512-byte pages (32 rows x 16 bytes) without duplicating huge files.
 * Byte edits produce a new patch map / Blob without ever mutating OriginalBytes.
 */

const BYTES_PER_ROW = 16;
const ROWS_PER_PAGE = 32;
const PAGE_BYTES = BYTES_PER_ROW * ROWS_PER_PAGE; // 512 B per page

export function renderHexEditor(container, sourceBlob, { onCommitEdits = null } = {}) {
    let pageOffset = 0;
    let selectedOffset = null;
    const edits = new Map(); // offset -> byte (0..255)
    let currentSlice = new Uint8Array(0);

    container.innerHTML = `
        <div class="viewer-toolbar">
            <button data-act="prev">Prev Page</button>
            <button data-act="next">Next Page</button>
            <label>Jump Hex: <input type="text" data-role="jump" placeholder="0x0" class="input-sm mono" /></label>
            <button data-act="go">Go</button>
            <span class="viewer-meta mono" data-role="info">Offset: 0x00000000</span>
            <div class="toolbar-right">
                <label>Edit Byte (hex): <input type="text" data-role="byte-edit" maxlength="2" placeholder="FF" class="input-xs mono" /></label>
                <button data-act="apply-byte">Set</button>
                <button data-act="commit" class="btn-primary">Save as Transformed</button>
                <button data-act="reset">Revert Edits</button>
            </div>
        </div>
        <div class="hex-grid-wrap" data-role="grid"></div>
    `;

    const grid = container.querySelector('[data-role="grid"]');
    const infoEl = container.querySelector('[data-role="info"]');
    const jumpInput = container.querySelector('[data-role="jump"]');
    const editInput = container.querySelector('[data-role="byte-edit"]');

    async function loadPage() {
        const end = Math.min(sourceBlob.size, pageOffset + PAGE_BYTES);
        currentSlice = new Uint8Array(await sourceBlob.slice(pageOffset, end).arrayBuffer());
        renderPage();
    }

    function getEffectiveByte(absOffset, sliceIndex) {
        return edits.has(absOffset) ? edits.get(absOffset) : currentSlice[sliceIndex];
    }

    function renderPage() {
        if (sourceBlob.size === 0) {
            grid.innerHTML = `<div class="empty-state">Empty file (0 bytes).</div>`;
            return;
        }
        const rowsHtml = [];
        for (let rowStart = 0; rowStart < currentSlice.length; rowStart += BYTES_PER_ROW) {
            const absRow = pageOffset + rowStart;
            const offsetLabel = absRow.toString(16).padStart(8, "0").toUpperCase();
            let hexCells = "";
            let asciiCells = "";

            for (let col = 0; col < BYTES_PER_ROW; col++) {
                const idx = rowStart + col;
                if (idx < currentSlice.length) {
                    const absOff = pageOffset + idx;
                    const val = getEffectiveByte(absOff, idx);
                    const isSel = selectedOffset === absOff;
                    const isMod = edits.has(absOff);
                    const cls = `hex-cell${isSel ? " selected" : ""}${isMod ? " modified" : ""}`;
                    const hexStr = val.toString(16).padStart(2, "0").toUpperCase();
                    const ch = val >= 0x20 && val <= 0x7e ? String.fromCharCode(val) : ".";
                    const escapedCh = ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch === "&" ? "&amp;" : ch;
                    hexCells += `<span class="${cls}" data-off="${absOff}">${hexStr}</span>${col === 7 ? '<span class="hex-gap"></span>' : ""}`;
                    asciiCells += `<span class="ascii-cell${isSel ? " selected" : ""}${isMod ? " modified" : ""}" data-off="${absOff}">${escapedCh}</span>`;
                } else {
                    hexCells += `<span class="hex-cell empty">  </span>${col === 7 ? '<span class="hex-gap"></span>' : ""}`;
                    asciiCells += `<span class="ascii-cell empty"> </span>`;
                }
            }

            rowsHtml.push(`
                <div class="hex-row mono">
                    <span class="hex-offset">${offsetLabel}</span>
                    <span class="hex-bytes">${hexCells}</span>
                    <span class="hex-ascii">${asciiCells}</span>
                </div>
            `);
        }
        grid.innerHTML = rowsHtml.join("");

        const editNotice = edits.size > 0 ? ` | ${edits.size} pending byte edit(s)` : "";
        const selText = selectedOffset !== null ? ` | Selected: 0x${selectedOffset.toString(16).toUpperCase()}` : "";
        infoEl.textContent = `Showing 0x${pageOffset.toString(16).padStart(8, "0").toUpperCase()}–0x${Math.min(sourceBlob.size, pageOffset + currentSlice.length).toString(16).padStart(8, "0").toUpperCase()} / ${sourceBlob.size} B${selText}${editNotice}`;
    }

    grid.addEventListener("click", (ev) => {
        const cell = ev.target.closest("[data-off]");
        if (!cell) return;
        selectedOffset = Number(cell.dataset.off);
        const rel = selectedOffset - pageOffset;
        if (rel >= 0 && rel < currentSlice.length) {
            const val = getEffectiveByte(selectedOffset, rel);
            editInput.value = val.toString(16).padStart(2, "0").toUpperCase();
        }
        renderPage();
    });

    container.querySelector('[data-act="prev"]').onclick = () => {
        pageOffset = Math.max(0, pageOffset - PAGE_BYTES);
        loadPage();
    };
    container.querySelector('[data-act="next"]').onclick = () => {
        if (pageOffset + PAGE_BYTES < sourceBlob.size) {
            pageOffset += PAGE_BYTES;
            loadPage();
        }
    };
    container.querySelector('[data-act="go"]').onclick = () => {
        const raw = jumpInput.value.trim().replace(/^0x/i, "");
        const parsed = parseInt(raw || "0", 16);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed < sourceBlob.size) {
            pageOffset = Math.floor(parsed / PAGE_BYTES) * PAGE_BYTES;
            selectedOffset = parsed;
            loadPage();
        }
    };
    container.querySelector('[data-act="apply-byte"]').onclick = () => {
        if (selectedOffset === null) return;
        const hex = editInput.value.trim();
        if (!/^[0-9a-fA-F]{1,2}$/.test(hex)) return;
        edits.set(selectedOffset, parseInt(hex, 16));
        renderPage();
    };
    container.querySelector('[data-act="reset"]').onclick = () => {
        edits.clear();
        renderPage();
    };
    container.querySelector('[data-act="commit"]').onclick = async () => {
        if (edits.size === 0 || !onCommitEdits) return;
        const full = new Uint8Array(await sourceBlob.arrayBuffer());
        for (const [off, val] of edits.entries()) {
            if (off >= 0 && off < full.length) full[off] = val;
        }
        await onCommitEdits(full, edits.size);
    };

    loadPage();
    return () => {};
}
