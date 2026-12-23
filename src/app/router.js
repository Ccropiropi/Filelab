/**
 * FILELAB Hash Router for Developer Workstation Views
 */
import { appState } from "./state.js";

export const ROUTES = [
    { id: "files", label: "Files", icon: "folder" },
    { id: "converter", label: "Converter", icon: "code" },
    { id: "binary", label: "Binary Lab", icon: "binary" },
    { id: "compression", label: "Compression", icon: "archive" },
    { id: "encryption", label: "Encryption", icon: "lock" },
    { id: "obfuscation", label: "Obfuscation", icon: "shield" },
    { id: "pipeline", label: "Pipeline", icon: "flow" },
    { id: "viewer", label: "Viewer", icon: "eye" },
    { id: "settings", label: "Settings", icon: "gear" }
];

export function initRouter() {
    const applyHash = () => {
        const raw = (location.hash || "").replace(/^#\/?/, "").trim();
        if (ROUTES.some((r) => r.id === raw)) {
            appState.setRoute(raw);
        }
    };
    window.addEventListener("hashchange", applyHash);
    applyHash();
}

export function navigateTo(routeId) {
    if (!ROUTES.some((r) => r.id === routeId)) return;
    if (location.hash !== `#/${routeId}`) {
        location.hash = `#/${routeId}`;
    }
    appState.setRoute(routeId);
}
