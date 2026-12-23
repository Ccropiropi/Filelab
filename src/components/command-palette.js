/**
 * FILELAB Command Palette (Ctrl+K / Cmd+K)
 */
import { ROUTES, navigateTo } from "../app/router.js";
import { appState } from "../app/state.js";

export function openCommandPalette({ onTriggerImport, onRunDemoSample } = {}) {
    const existing = document.getElementById("filelab-cmd-palette");
    if (existing) {
        existing.remove();
        return;
    }

    const actions = [
        ...ROUTES.map((r) => ({
            id: `nav:${r.id}`,
            title: `Go to ${r.label}`,
            category: "Navigation",
            run: () => navigateTo(r.id)
        })),
        {
            id: "act:import",
            title: "Import File from Disk",
            category: "Action",
            run: () => onTriggerImport?.()
        },
        {
            id: "act:sample-png",
            title: "Load Sample PNG Test Artifact",
            category: "Sample",
            run: () => onRunDemoSample?.("png")
        },
        {
            id: "act:toggle-theme",
            title: `Switch to ${appState.state.theme === "dark" ? "Light" : "Dark"} Theme`,
            category: "View",
            run: () => appState.setTheme(appState.state.theme === "dark" ? "light" : "dark")
        },
        {
            id: "act:toggle-inspector",
            title: "Toggle Inspector Panel",
            category: "View",
            run: () => appState.toggleInspector()
        },
        ...appState.state.tabs.map((t) => ({
            id: `tab:${t.id}`,
            title: `Switch Tab: ${t.originalBytes.filename}`,
            category: t.originalBytes.detectedFormat,
            run: () => appState.selectTab(t.id)
        }))
    ];

    const backdrop = document.createElement("div");
    backdrop.id = "filelab-cmd-palette";
    backdrop.className = "palette-backdrop";
    backdrop.innerHTML = `
        <div class="palette-modal" role="dialog" aria-label="Command Palette">
            <input type="text" class="palette-input" placeholder="Type a command, tool, or open file..." autofocus />
            <div class="palette-list"></div>
        </div>
    `;

    const input = backdrop.querySelector(".palette-input");
    const list = backdrop.querySelector(".palette-list");
    let selectedIndex = 0;
    let filtered = actions;

    function render() {
        const q = input.value.trim().toLowerCase();
        filtered = actions.filter((a) => !q || a.title.toLowerCase().includes(q) || a.category.toLowerCase().includes(q));
        selectedIndex = Math.min(selectedIndex, Math.max(0, filtered.length - 1));
        list.innerHTML = filtered.length === 0
            ? `<div class="palette-item muted">No matching commands</div>`
            : filtered.map((a, i) => `
                <div class="palette-item ${i === selectedIndex ? "active" : ""}" data-idx="${i}">
                    <span>${a.title}</span>
                    <span class="badge">${a.category}</span>
                </div>
            `).join("");
    }

    function executeSelected() {
        const item = filtered[selectedIndex];
        backdrop.remove();
        item?.run();
    }

    input.addEventListener("input", () => { selectedIndex = 0; render(); });
    input.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") backdrop.remove();
        else if (ev.key === "ArrowDown") {
            ev.preventDefault();
            selectedIndex = Math.min(filtered.length - 1, selectedIndex + 1);
            render();
        } else if (ev.key === "ArrowUp") {
            ev.preventDefault();
            selectedIndex = Math.max(0, selectedIndex - 1);
            render();
        } else if (ev.key === "Enter") {
            ev.preventDefault();
            executeSelected();
        }
    });

    list.addEventListener("click", (ev) => {
        const row = ev.target.closest("[data-idx]");
        if (!row) return;
        selectedIndex = Number(row.dataset.idx);
        executeSelected();
    });

    backdrop.addEventListener("click", (ev) => {
        if (ev.target === backdrop) backdrop.remove();
    });

    document.body.appendChild(backdrop);
    render();
    input.focus();
}
