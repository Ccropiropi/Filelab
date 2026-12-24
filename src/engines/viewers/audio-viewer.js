/**
 * FILELAB Integrated Audio Viewer (MP3, WAV, OGG, FLAC)
 * Provides playback, decoded waveform rendering, and real-time FFT spectrum analyzer.
 */

export const MAX_WAVEFORM_DECODE_BYTES = 64 * 1024 * 1024; // 64 MiB guard against full-file PCM decode OOM

export function renderAudioViewer(container, blob) {
    const objectUrl = URL.createObjectURL(blob);
    let audioCtx = null;
    let rafId = null;
    let destroyed = false;

    container.innerHTML = `
        <div class="viewer-toolbar">
            <span class="viewer-meta" data-role="meta">Loading audio...</span>
        </div>
        <div class="audio-stage">
            <audio controls preload="metadata" class="audio-player" src="${objectUrl}"></audio>
            <div class="audio-canvases">
                <div>
                    <div class="canvas-label">Waveform (click to seek)</div>
                    <canvas data-role="wave" width="760" height="120"></canvas>
                </div>
                <div>
                    <div class="canvas-label">Live Frequency Spectrum (FFT)</div>
                    <canvas data-role="fft" width="760" height="120"></canvas>
                </div>
            </div>
        </div>
    `;

    const audio = container.querySelector("audio");
    const waveCanvas = container.querySelector('[data-role="wave"]');
    const fftCanvas = container.querySelector('[data-role="fft"]');
    const metaEl = container.querySelector('[data-role="meta"]');

    audio.addEventListener("loadedmetadata", () => {
        if (blob.size > MAX_WAVEFORM_DECODE_BYTES && Number.isFinite(audio.duration)) {
            metaEl.textContent = `Duration: ${audio.duration.toFixed(2)}s | Streaming mode (>64 MiB; static full-file PCM waveform skipped)`;
        }
    });

    // Render static waveform via Web Audio API only when within safe memory bound
    if (blob.size > MAX_WAVEFORM_DECODE_BYTES) {
        metaEl.textContent = "Streaming audio mode (>64 MiB; full-file waveform decode skipped to bound memory)";
    } else {
        metaEl.textContent = "Decoding audio waveform...";
        (async () => {
            try {
                const Ctx = window.AudioContext || window.webkitAudioContext;
                if (!Ctx) return;
                const decodeCtx = new Ctx();
                const buf = await blob.arrayBuffer();
                const decoded = await decodeCtx.decodeAudioData(buf);
                if (destroyed) {
                    decodeCtx.close();
                    return;
                }
                metaEl.textContent = `Duration: ${decoded.duration.toFixed(2)}s | ${decoded.sampleRate} Hz | ${decoded.numberOfChannels} ch`;

                const wCtx = waveCanvas.getContext("2d");
                const data = decoded.getChannelData(0);
                const step = Math.max(1, Math.floor(data.length / waveCanvas.width));
                const mid = waveCanvas.height / 2;
                wCtx.clearRect(0, 0, waveCanvas.width, waveCanvas.height);
                wCtx.fillStyle = "#58a6ff";
                for (let x = 0; x < waveCanvas.width; x++) {
                    let min = 1;
                    let max = -1;
                    const start = x * step;
                    for (let j = 0; j < step && start + j < data.length; j++) {
                        const v = data[start + j];
                        if (v < min) min = v;
                        if (v > max) max = v;
                    }
                    const top = (1 + min) * mid;
                    const height = Math.max(1, (max - min) * mid);
                    wCtx.fillRect(x, top, 1, height);
                }
                decodeCtx.close();
            } catch {
                metaEl.textContent = "Waveform decode unavailable for this audio stream.";
            }
        })();
    }

    waveCanvas.addEventListener("click", (ev) => {
        if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
        const rect = waveCanvas.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
        audio.currentTime = ratio * audio.duration;
    });

    audio.addEventListener("play", () => {
        if (audioCtx) {
            audioCtx.resume();
            return;
        }
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            audioCtx = new Ctx();
            const src = audioCtx.createMediaElementSource(audio);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 128;
            src.connect(analyser);
            analyser.connect(audioCtx.destination);
            const bins = new Uint8Array(analyser.frequencyBinCount);
            const fCtx = fftCanvas.getContext("2d");

            const drawFft = () => {
                if (destroyed) return;
                analyser.getByteFrequencyData(bins);
                fCtx.clearRect(0, 0, fftCanvas.width, fftCanvas.height);
                const barW = fftCanvas.width / bins.length;
                for (let i = 0; i < bins.length; i++) {
                    const h = (bins[i] / 255) * fftCanvas.height;
                    fCtx.fillStyle = "#3fb950";
                    fCtx.fillRect(i * barW, fftCanvas.height - h, Math.max(1, barW - 2), h);
                }
                rafId = requestAnimationFrame(drawFft);
            };
            drawFft();
        } catch {}
    });

    return () => {
        destroyed = true;
        if (rafId) cancelAnimationFrame(rafId);
        audio.pause();
        audio.removeAttribute("src");
        if (audioCtx) audioCtx.close().catch(() => {});
        URL.revokeObjectURL(objectUrl);
    };
}
