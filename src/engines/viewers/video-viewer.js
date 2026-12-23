/**
 * FILELAB Integrated Video Viewer (MP4, WebM, MOV)
 */

export function renderVideoViewer(container, blob, artifact) {
    const objectUrl = URL.createObjectURL(blob);
    const brand = artifact?.originalBytes?.metadata?.ftypBrand;

    container.innerHTML = `
        <div class="viewer-toolbar">
            <button data-act="step-back">-1 Frame</button>
            <button data-act="step-fwd">+1 Frame</button>
            <label>Speed
                <select data-act="rate">
                    <option value="0.5">0.5x</option>
                    <option value="1" selected>1x</option>
                    <option value="1.5">1.5x</option>
                    <option value="2">2x</option>
                </select>
            </label>
            <span class="viewer-meta" data-role="meta">${brand ? `Container: ${brand}` : "Loading video metadata..."}</span>
        </div>
        <div class="media-stage">
            <video controls playsinline preload="metadata" class="video-player" src="${objectUrl}"></video>
        </div>
    `;

    const video = container.querySelector("video");
    const metaEl = container.querySelector('[data-role="meta"]');

    video.addEventListener("loadedmetadata", () => {
        const dur = Number.isFinite(video.duration) ? `${video.duration.toFixed(2)}s` : "unknown";
        metaEl.textContent = `${video.videoWidth} × ${video.videoHeight} | Duration: ${dur}${brand ? ` | Box: ${brand}` : ""}`;
    });
    video.addEventListener("error", () => {
        metaEl.textContent = "Browser codec unsupported for this video container/stream.";
    });

    container.querySelector('[data-act="step-back"]').onclick = () => {
        video.pause();
        video.currentTime = Math.max(0, video.currentTime - 1 / 30);
    };
    container.querySelector('[data-act="step-fwd"]').onclick = () => {
        video.pause();
        video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 1 / 30);
    };
    container.querySelector('[data-act="rate"]').onchange = (e) => {
        video.playbackRate = Number(e.target.value) || 1;
    };

    return () => {
        video.pause();
        video.removeAttribute("src");
        URL.revokeObjectURL(objectUrl);
    };
}
