/**
 * FILELAB Entrypoint
 */
import { appState } from "./state.js";
import { initRouter } from "./router.js";
import { mountWorkstation } from "../components/workstation.js";

async function bootstrap() {
    if ("serviceWorker" in navigator) {
        try {
            const reg = await navigator.serviceWorker.register("/service-worker.js", {
                scope: "/",
                updateViaCache: "none"
            });
            reg.update().catch(() => {});
        } catch (err) {
            console.warn("Service worker registration skipped:", err);
        }
    }

    await appState.init();
    initRouter();

    const root = document.getElementById("app");
    mountWorkstation(root);
}

bootstrap();
