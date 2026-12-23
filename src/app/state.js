/**
 * FILELAB Application State Store
 * Manages multi-tab artifacts, operation undo history, theme, and active panel state.
 */
import { idbGet, idbGetAll, idbPut } from "../storage/idb.js";
import { getWorkspaceMode } from "../storage/storage-manager.js";

class AppStateStore {
    constructor() {
        this._listeners = new Set();
        this.state = {
            activeRoute: "files",
            tabs: [],
            activeTabId: null,
            splitView: true,
            sidebarCollapsed: false,
            inspectorCollapsed: false,
            theme: "dark",
            workspaceMode: "temporary",
            history: [],
            undoStacks: new Map() // tabId -> Array<FileArtifact>
        };
    }

    subscribe(listener) {
        this._listeners.add(listener);
        return () => this._listeners.delete(listener);
    }

    _notify() {
        for (const fn of this._listeners) {
            try { fn(this.state); } catch {}
        }
    }

    async init() {
        const themeRec = await idbGet("settings", "theme");
        const mode = await getWorkspaceMode();
        this.state.theme = themeRec?.value === "light" ? "light" : "dark";
        this.state.workspaceMode = mode;

        if (mode === "persistent") {
            const saved = await idbGetAll("projects");
            if (saved.length > 0) {
                this.state.tabs = saved.map((s) => s.artifact).filter(Boolean);
                this.state.activeTabId = this.state.tabs[0]?.id || null;
            }
        }
        this._notify();
    }

    getActiveArtifact() {
        return this.state.tabs.find((t) => t.id === this.state.activeTabId) || null;
    }

    setRoute(route) {
        this.state.activeRoute = route;
        this._notify();
    }

    async setTheme(theme) {
        this.state.theme = theme === "light" ? "light" : "dark";
        await idbPut("settings", { key: "theme", value: this.state.theme, updatedAt: Date.now() });
        this._notify();
    }

    toggleSidebar() {
        this.state.sidebarCollapsed = !this.state.sidebarCollapsed;
        this._notify();
    }

    toggleInspector() {
        this.state.inspectorCollapsed = !this.state.inspectorCollapsed;
        this._notify();
    }

    toggleSplitView() {
        this.state.splitView = !this.state.splitView;
        this._notify();
    }

    async openArtifact(artifact) {
        const existingIdx = this.state.tabs.findIndex((t) => t.id === artifact.id);
        if (existingIdx >= 0) {
            this.state.tabs[existingIdx] = artifact;
        } else {
            this.state.tabs = [...this.state.tabs, artifact];
        }
        this.state.activeTabId = artifact.id;
        this._logHistory(`Imported ${artifact.originalBytes.filename} (${artifact.originalBytes.detectedFormat})`);
        if (this.state.workspaceMode === "persistent") {
            await idbPut("projects", { id: artifact.id, artifact, updatedAt: Date.now() });
        }
        this._notify();
    }

    selectTab(tabId) {
        if (this.state.tabs.some((t) => t.id === tabId)) {
            this.state.activeTabId = tabId;
            this._notify();
        }
    }

    closeTab(tabId) {
        const idx = this.state.tabs.findIndex((t) => t.id === tabId);
        if (idx === -1) return;
        const nextTabs = this.state.tabs.filter((t) => t.id !== tabId);
        this.state.tabs = nextTabs;
        this.state.undoStacks.delete(tabId);
        if (this.state.activeTabId === tabId) {
            this.state.activeTabId = nextTabs[Math.max(0, idx - 1)]?.id || null;
        }
        this._notify();
    }

    async updateActiveArtifact(updatedArtifact, summaryText = null) {
        const current = this.getActiveArtifact();
        if (current && current.id === updatedArtifact.id) {
            const stack = this.state.undoStacks.get(current.id) || [];
            stack.push(current);
            if (stack.length > 20) stack.shift();
            this.state.undoStacks.set(current.id, stack);
        }
        this.state.tabs = this.state.tabs.map((t) => (t.id === updatedArtifact.id ? updatedArtifact : t));
        if (summaryText) this._logHistory(summaryText);
        if (this.state.workspaceMode === "persistent") {
            await idbPut("projects", { id: updatedArtifact.id, artifact: updatedArtifact, updatedAt: Date.now() });
        }
        this._notify();
    }

    canUndoActive() {
        const cur = this.getActiveArtifact();
        if (!cur) return false;
        const stack = this.state.undoStacks.get(cur.id);
        return Boolean(stack && stack.length > 0);
    }

    undoActive() {
        const cur = this.getActiveArtifact();
        if (!cur) return false;
        const stack = this.state.undoStacks.get(cur.id);
        if (!stack || stack.length === 0) return false;
        const prev = stack.pop();
        this.state.tabs = this.state.tabs.map((t) => (t.id === cur.id ? prev : t));
        this._logHistory(`Undo last transformation on ${prev.originalBytes.filename}`);
        this._notify();
        return true;
    }

    clearTabs() {
        this.state.tabs = [];
        this.state.activeTabId = null;
        this.state.undoStacks.clear();
        this._logHistory("Cleared workspace tabs");
        this._notify();
    }

    _logHistory(message) {
        this.state.history = [
            { timestamp: new Date().toLocaleTimeString(), message },
            ...this.state.history.slice(0, 49)
        ];
    }
}

export const appState = new AppStateStore();
