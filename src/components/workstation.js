/**
 * FILELAB Developer Workstation Shell
 * Coordinates topbar, tab bar, collapsible sidebar, active tool pane, inspector pane,
 * drag-and-drop import, job queue drawer, and keyboard shortcuts.
 */
import { appState } from "../app/state.js";
import { ROUTES, navigateTo } from "../app/router.js";
import { jobManager } from "../app/jobs.js";
import { createFileArtifact } from "../core/file-manager.js";
import { renderInspectorPanel } from "../engines/viewers/inspector.js";
import { openCommandPalette } from "./command-palette.js";
import {
    renderBinaryLabPanel,
    renderCompressionPanel,
    renderConverterPanel,
    renderEncryptionPanel,
    renderFilesPanel,
    renderObfuscationPanel,
    renderPipelinePanel,
    renderSettingsPanel,
    renderViewerPanel
} from "./panel-views.js";

function escapeHtml(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function makeSampleFile(kind) {
    if (kind === "png") {
        // Valid 1x1 PNG pixel (lossless raster)
        const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new File([arr], "sample_pixel.png", { type: "image/png" });
    }
    if (kind === "spoof") {
        // Extension claims .jpg, magic bytes are PK\x03\x04 ZIP header
        const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00]);
        return new File([bytes], "photo.jpg", { type: "image/jpeg" });
    }
    const pyCode = [
        "from pathlib import Path",
        "import hashlib",
        "",
        "def _digest(payload: bytes) -> str:",
        '    return hashlib.sha256(payload).hexdigest()',
        "",
        'DATA = b"FILELAB_SAMPLE"',
        'print(_digest(DATA))',
        ""
    ].join("\n");
    return new File([pyCode], "sample_script.py", { type: "text/x-python" });
}

export function mountWorkstation(rootEl) {
    let installPromptEvent = null;
    let showJobDrawer = false;
    let activeCleanup = null;

    window.addEventListener("beforeinstallprompt", (ev) => {
        ev.preventDefault();
        installPromptEvent = ev;
        renderShell();
    });

    async function importFiles(fileList) {
        const files = Array.from(fileList || []);
        for (const f of files) {
            await jobManager.runLocal(`Import ${f.name}`, async ({ reportProgress }) => {
                const artifact = await createFileArtifact(f, {
                    onHashProgress: (done, total) => reportProgress(total ? (done / total) * 100 : 100)
                });
                await appState.openArtifact(artifact);
            });
        }
    }

    async function loadSample(kind) {
        const file = makeSampleFile(kind);
        await importFiles([file]);
    }

    async function triggerPwaInstall() {
        if (!installPromptEvent) return;
        installPromptEvent.prompt();
        await installPromptEvent.userChoice;
        installPromptEvent = null;
        renderShell();
    }

    rootEl.innerHTML = `
        <div class="app-shell">
            <header class="topbar">
                <div class="topbar-left">
                    <button data-act="toggle-sidebar" title="Toggle Sidebar">☰</button>
                    <div class="brand">
                        <span>FILELAB</span>
                        <span class="pill pill-offline" data-role="net-pill">${navigator.onLine ? "LOCAL · OFFLINE READY" : "OFFLINE MODE"}</span>
                    </div>
                </div>
                <div class="topbar-right">
                    <input type="file" multiple data-role="global-file-input" style="display:none" />
                    <button data-act="quick-import">+ Import File</button>
                    <button data-act="cmd-palette">⌘ Command (Ctrl+K)</button>
                    <button data-act="toggle-jobs" data-role="jobs-btn">Jobs (0)</button>
                    <button data-act="toggle-inspector">Inspector</button>
                    <button data-act="theme-toggle">Theme</button>
                </div>
            </header>
            <div class="tabbar" data-role="tabbar"></div>
            <div class="workspace-body" data-role="ws-body">
                <nav class="sidebar" data-role="sidebar"></nav>
                <main class="main-pane" data-role="main-pane"></main>
                <aside class="inspector-pane" data-role="inspector-pane"></aside>
            </div>
        </div>
        <div class="job-drawer" data-role="job-drawer" style="display:none"></div>
    `;

    const wsBody = rootEl.querySelector('[data-role="ws-body"]');
    const tabbar = rootEl.querySelector('[data-role="tabbar"]');
    const sidebar = rootEl.querySelector('[data-role="sidebar"]');
    const mainPane = rootEl.querySelector('[data-role="main-pane"]');
    const inspectorPane = rootEl.querySelector('[data-role="inspector-pane"]');
    const jobDrawer = rootEl.querySelector('[data-role="job-drawer"]');
    const jobsBtn = rootEl.querySelector('[data-role="jobs-btn"]');
    const globalFileInput = rootEl.querySelector('[data-role="global-file-input"]');

    rootEl.querySelector('[data-act="toggle-sidebar"]').onclick = () => appState.toggleSidebar();
    rootEl.querySelector('[data-act="toggle-inspector"]').onclick = () => appState.toggleInspector();
    rootEl.querySelector('[data-act="theme-toggle"]').onclick = () => {
        appState.setTheme(appState.state.theme === "dark" ? "light" : "dark");
    };
    rootEl.querySelector('[data-act="quick-import"]').onclick = () => globalFileInput.click();
    globalFileInput.onchange = (e) => {
        if (e.target.files?.length) importFiles(e.target.files);
        e.target.value = "";
    };
    rootEl.querySelector('[data-act="cmd-palette"]').onclick = () => {
        openCommandPalette({
            onTriggerImport: () => globalFileInput.click(),
            onRunDemoSample: loadSample
        });
    };
    rootEl.querySelector('[data-act="toggle-jobs"]').onclick = () => {
        showJobDrawer = !showJobDrawer;
        jobDrawer.style.display = showJobDrawer ? "block" : "none";
    };

    window.addEventListener("keydown", (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
            ev.preventDefault();
            openCommandPalette({
                onTriggerImport: () => globalFileInput.click(),
                onRunDemoSample: loadSample
            });
        }
    });

    // Global drag-and-drop anywhere on shell
    window.addEventListener("dragover", (e) => e.preventDefault());
    window.addEventListener("drop", (e) => {
        if (e.target.closest('[data-role="dropzone"]')) return;
        e.preventDefault();
        if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
    });

    window.addEventListener("online", () => {
        rootEl.querySelector('[data-role="net-pill"]').textContent = "LOCAL · OFFLINE READY";
    });
    window.addEventListener("offline", () => {
        rootEl.querySelector('[data-role="net-pill"]').textContent = "OFFLINE MODE";
    });

    function renderJobs() {
        const jobs = jobManager.list();
        const running = jobs.filter((j) => j.status === "running").length;
        jobsBtn.textContent = `Jobs (${running > 0 ? `${running} running` : jobs.length})`;
        jobDrawer.innerHTML = `
            <div class="controls-row" style="justify-content:space-between;margin-bottom:8px">
                <strong>Background Jobs</strong>
                <button data-act="clear-jobs">Clear</button>
            </div>
            ${jobs.length === 0 ? `<div class="muted">No jobs recorded.</div>` : jobs.slice(0, 10).map((j) => `
                <div style="padding:6px 0;border-bottom:1px solid var(--border)">
                    <div class="controls-row" style="justify-content:space-between">
                        <span>${escapeHtml(j.label)}</span>
                        <span class="badge">${escapeHtml(j.status)} (${j.progress}%)</span>
                    </div>
                    ${j.status === "running" ? `<button data-cancel-job="${j.id}" style="margin-top:4px">Cancel</button>` : ""}
                    ${j.error ? `<div class="muted" style="color:var(--danger)">${escapeHtml(j.error)}</div>` : ""}
                </div>
            `).join("")}
        `;
        jobDrawer.querySelector('[data-act="clear-jobs"]')?.addEventListener("click", () => jobManager.clearFinished());
        jobDrawer.querySelectorAll("[data-cancel-job]").forEach((b) => {
            b.onclick = () => {
                const target = jobs.find((x) => x.id === b.dataset.cancelJob);
                target?.cancel?.();
            };
        });
    }

    let renderSeq = 0;
    async function renderShell() {
        const seq = ++renderSeq;
        const st = appState.state;
        document.documentElement.dataset.theme = st.theme;

        wsBody.classList.toggle("sidebar-collapsed", st.sidebarCollapsed);
        wsBody.classList.toggle("inspector-collapsed", st.inspectorCollapsed);

        // Tabs
        tabbar.innerHTML = st.tabs.length === 0
            ? `<span class="muted" style="font-size:12px;padding:0 6px">No open file tabs — import a file or pick a sample in Files</span>`
            : st.tabs.map((t) => `
                <div class="tab-item ${t.id === st.activeTabId ? "active" : ""}" data-tab="${t.id}">
                    <span>${escapeHtml(t.originalBytes.filename)}</span>
                    <button class="tab-close" data-close-tab="${t.id}" title="Close tab">×</button>
                </div>
            `).join("");

        tabbar.querySelectorAll("[data-tab]").forEach((el) => {
            el.onclick = (ev) => {
                if (ev.target.closest("[data-close-tab]")) return;
                appState.selectTab(el.dataset.tab);
            };
        });
        tabbar.querySelectorAll("[data-close-tab]").forEach((btn) => {
            btn.onclick = (ev) => {
                ev.stopPropagation();
                appState.closeTab(btn.dataset.closeTab);
            };
        });

        // Sidebar
        const iconMap = {
            folder: "📁", code: "⇄", binary: "01", archive: "🗜", lock: "🔒",
            shield: "🛡", flow: "⛓", eye: "👁", gear: "⚙"
        };
        sidebar.innerHTML = ROUTES.map((r) => `
            <button class="nav-btn ${st.activeRoute === r.id ? "active" : ""}" data-route="${r.id}" title="${r.label}">
                <span>${iconMap[r.icon] || "•"}</span>
                <span class="nav-label">${r.label}</span>
            </button>
        `).join("");
        sidebar.querySelectorAll("[data-route]").forEach((b) => {
            b.onclick = () => navigateTo(b.dataset.route);
        });

        // Inspector
        const activeArtifact = appState.getActiveArtifact();
        renderInspectorPanel(inspectorPane, activeArtifact);

        // Main Pane
        if (activeCleanup) {
            try { activeCleanup(); } catch {}
            activeCleanup = null;
        }

        let maybeCleanup = null;
        if (st.activeRoute === "files") {
            renderFilesPanel(mainPane, { importFiles, loadSample });
        } else if (st.activeRoute === "converter") {
            maybeCleanup = renderConverterPanel(mainPane, activeArtifact);
        } else if (st.activeRoute === "binary") {
            maybeCleanup = renderBinaryLabPanel(mainPane, activeArtifact);
        } else if (st.activeRoute === "compression") {
            renderCompressionPanel(mainPane, activeArtifact);
        } else if (st.activeRoute === "encryption") {
            await renderEncryptionPanel(mainPane, activeArtifact);
        } else if (st.activeRoute === "obfuscation") {
            maybeCleanup = renderObfuscationPanel(mainPane, activeArtifact);
        } else if (st.activeRoute === "pipeline") {
            await renderPipelinePanel(mainPane, activeArtifact);
        } else if (st.activeRoute === "viewer") {
            maybeCleanup = await renderViewerPanel(mainPane, activeArtifact);
        } else if (st.activeRoute === "settings") {
            await renderSettingsPanel(mainPane, { installPromptEvent, triggerPwaInstall });
        }

        if (seq === renderSeq && typeof maybeCleanup === "function") {
            activeCleanup = maybeCleanup;
        } else if (typeof maybeCleanup === "function") {
            maybeCleanup();
        }
    }

    appState.subscribe(renderShell);
    jobManager.subscribe(renderJobs);
    renderJobs();
    renderShell();
}
