/**
 * FILELAB Integrated Image Viewer (PNG, JPG, GIF, WebP, SVG, BMP, AVIF)
 * Supports zoom, 90-degree rotation, transparency grid, metadata, and RGBA pixel inspection.
 */

export function renderImageViewer(container, blob, artifact) {
    const objectUrl = URL.createObjectURL(blob);
    let zoom = 1;
    let rotation = 0;
    let checkerboard = true;

    container.innerHTML = `
        <div class="viewer-toolbar">
            <button data-act="zoom-out" title="Zoom out">-</button>
            <span data-role="zoom-label">100%</span>
            <button data-act="zoom-in" title="Zoom in">+</button>
            <button data-act="zoom-reset">1:1</button>
            <button data-act="rotate">Rotate 90°</button>
            <label class="inline-check"><input type="checkbox" data-act="checker" checked /> Transparency Grid</label>
            <span class="viewer-meta" data-role="dims">Loading...</span>
            <span class="viewer-meta mono" data-role="pixel">Hover image to inspect RGBA</span>
        </div>
        <div class="image-stage checkerboard" data-role="stage">
            <canvas data-role="canvas" class="image-canvas"></canvas>
            <img data-role="hidden-img" style="display:none" alt="preview" />
        </div>
    `;

    const stage = container.querySelector('[data-role="stage"]');
    const canvas = container.querySelector('[data-role="canvas"]');
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const img = container.querySelector('[data-role="hidden-img"]');
    const dimsEl = container.querySelector('[data-role="dims"]');
    const pixelEl = container.querySelector('[data-role="pixel"]');
    const zoomLabel = container.querySelector('[data-role="zoom-label"]');

    function draw() {
        if (!img.naturalWidth) return;
        const swapped = rotation % 180 !== 0;
        const w = swapped ? img.naturalHeight : img.naturalWidth;
        const h = swapped ? img.naturalWidth : img.naturalHeight;
        canvas.width = w;
        canvas.height = h;
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        ctx.restore();
        canvas.style.width = `${Math.round(w * zoom)}px`;
        canvas.style.height = `${Math.round(h * zoom)}px`;
        zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    }

    img.onload = () => {
        const meta = artifact?.originalBytes?.metadata || {};
        const extra = meta.bitDepth ? ` | ${meta.bitDepth}-bit` : "";
        dimsEl.textContent = `${img.naturalWidth} × ${img.naturalHeight} px${extra}`;
        draw();
    };
    img.onerror = () => {
        dimsEl.textContent = "Unable to decode image in browser";
    };
    img.src = objectUrl;

    canvas.addEventListener("mousemove", (ev) => {
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(((ev.clientX - rect.left) / rect.width) * canvas.width)));
        const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(((ev.clientY - rect.top) / rect.height) * canvas.height)));
        try {
            const p = ctx.getImageData(x, y, 1, 1).data;
            const hex = `#${[p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
            pixelEl.textContent = `(${x}, ${y}) rgba(${p[0]}, ${p[1]}, ${p[2]}, ${p[3]}) ${hex}`;
        } catch {}
    });

    container.querySelector('[data-act="zoom-in"]').onclick = () => { zoom = Math.min(8, zoom * 1.25); draw(); };
    container.querySelector('[data-act="zoom-out"]').onclick = () => { zoom = Math.max(0.125, zoom / 1.25); draw(); };
    container.querySelector('[data-act="zoom-reset"]').onclick = () => { zoom = 1; rotation = 0; draw(); };
    container.querySelector('[data-act="rotate"]').onclick = () => { rotation = (rotation + 90) % 360; draw(); };
    container.querySelector('[data-act="checker"]').onchange = (e) => {
        checkerboard = e.target.checked;
        stage.classList.toggle("checkerboard", checkerboard);
    };

    return () => URL.revokeObjectURL(objectUrl);
}
