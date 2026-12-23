/**
 * FILELAB Integrated File Inspector & Format Metadata Extractor
 * Always distinguishes declared file extension from magic-byte detected content.
 */

export function formatByteSize(bytes) {
    if (bytes === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]} (${bytes.toLocaleString()} B)`;
}

function escapeHtml(s) {
    return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

/**
 * Render the Inspector panel for a given FileArtifact.
 * @param {HTMLElement} container
 * @param {object} artifact
 */
export function renderInspectorPanel(container, artifact) {
    if (!container) return;
    if (!artifact?.originalBytes) {
        container.innerHTML = `<div class="empty-state">Import a file to inspect properties, magic bytes, and SHA-256 digest.</div>`;
        return;
    }

    const orig = artifact.originalBytes;
    const metaEntries = Object.entries(orig.metadata || {});
    const metaSummary = metaEntries.length > 0
        ? metaEntries.map(([k, v]) => `${k}: ${v}`).join(", ")
        : "Format-specific defaults";

    const mismatchBanner = orig.extensionMismatch
        ? `<div class="alert alert-warning">
             <strong>Extension / Magic-Byte Mismatch Detected</strong><br/>
             <span>${escapeHtml(orig.mismatchReason)}</span>
           </div>`
        : "";

    const stageBadges = [
        { label: "Original Bytes", active: true, size: orig.size },
        { label: "Textual Repr", active: Boolean(artifact.textualRepresentation), size: artifact.textualRepresentation?.size },
        { label: "Transformed", active: Boolean(artifact.transformedPayload), size: artifact.transformedPayload?.size },
        { label: "Encrypted .flab", active: Boolean(artifact.encryptedPayload), size: artifact.encryptedPayload?.size },
        {
            label: "Reconstructed",
            active: Boolean(artifact.reconstructedOutput),
            size: artifact.reconstructedOutput?.size,
            ok: artifact.reconstructedOutput?.matchesOriginal
        }
    ];

    container.innerHTML = `
        <div class="inspector-card">
            <div class="inspector-header">
                <h3>File Inspector</h3>
                <span class="badge badge-format">${escapeHtml(orig.detectedFormat)}</span>
            </div>
            ${mismatchBanner}
            <table class="inspector-table">
                <tbody>
                    <tr><th>Filename</th><td class="mono">${escapeHtml(orig.filename)}</td></tr>
                    <tr><th>Declared MIME</th><td class="mono">${escapeHtml(orig.declaredMime)}</td></tr>
                    <tr><th>Size</th><td>${escapeHtml(formatByteSize(orig.size))}</td></tr>
                    <tr><th>Extension</th><td><span class="badge">${escapeHtml(orig.extension)}</span></td></tr>
                    <tr><th>Detected Format</th><td><strong>${escapeHtml(orig.detectedFormat)}</strong> <span class="muted">(${escapeHtml(orig.detectedMime)})</span></td></tr>
                    <tr><th>Encoding</th><td>${escapeHtml(orig.encoding)}</td></tr>
                    <tr><th>SHA-256</th><td class="mono wrap-all" title="${escapeHtml(orig.sha256)}">${escapeHtml(orig.sha256)}</td></tr>
                    <tr><th>Metadata</th><td class="mono">${escapeHtml(metaSummary)}</td></tr>
                </tbody>
            </table>
            <div class="stage-strip">
                ${stageBadges.map((s) => `
                    <div class="stage-pill ${s.active ? "active" : ""} ${s.ok === true ? "ok" : s.ok === false ? "err" : ""}">
                        <span>${escapeHtml(s.label)}</span>
                        ${s.active && s.size !== undefined ? `<small>${escapeHtml(formatByteSize(s.size).split(" (")[0])}</small>` : ""}
                    </div>
                `).join("")}
            </div>
        </div>
    `;
}
