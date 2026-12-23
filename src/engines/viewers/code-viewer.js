/**
 * FILELAB Code Viewer & Editor (Locally Vendored CodeMirror 6)
 */
import { basicSetup } from "codemirror";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import { oneDark } from "@codemirror/theme-one-dark";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { rust } from "@codemirror/lang-rust";
import { json } from "@codemirror/lang-json";
import { html } from "@codemirror/lang-html";
import { xml } from "@codemirror/lang-xml";
import { markdown } from "@codemirror/lang-markdown";

function resolveLanguageExtension(langOrExt) {
    const k = String(langOrExt || "").toLowerCase();
    if (["js", "mjs", "javascript", "javascript-uint8array"].includes(k)) return javascript();
    if (["py", "python", "python-bytes"].includes(k)) return python();
    if (["java", "java-bytes"].includes(k)) return java();
    if (["c", "cpp", "h", "hpp", "c-uint8", "cpp-vector", "csharp", "cs", "csharp-bytes", "go", "go-bytes"].includes(k)) {
        return cpp();
    }
    if (["rs", "rust", "rust-bytes"].includes(k)) return rust();
    if (["json"].includes(k)) return json();
    if (["html", "htm"].includes(k)) return html();
    if (["xml", "svg"].includes(k)) return xml();
    if (["md", "markdown"].includes(k)) return markdown();
    return [];
}

export function createCodeViewer(container, {
    code = "",
    language = "text",
    readOnly = false,
    darkTheme = true,
    onChange = null
} = {}) {
    container.innerHTML = `
        <div class="viewer-toolbar">
            <span class="badge" data-role="lang-badge">${language || "plain"}</span>
            <button data-act="search">Find / Replace (Ctrl+F)</button>
            <span class="viewer-meta" data-role="stats">${code.split(/\r?\n/).length} lines | ${code.length} chars</span>
        </div>
        <div class="code-editor-host" data-role="host"></div>
    `;

    const host = container.querySelector('[data-role="host"]');
    const statsEl = container.querySelector('[data-role="stats"]');
    const langComp = new Compartment();
    const readOnlyComp = new Compartment();
    const themeComp = new Compartment();

    const extensions = [
        basicSetup,
        langComp.of(resolveLanguageExtension(language)),
        readOnlyComp.of(EditorState.readOnly.of(readOnly)),
        themeComp.of(darkTheme ? oneDark : []),
        EditorView.updateListener.of((update) => {
            if (update.docChanged) {
                const text = update.state.doc.toString();
                statsEl.textContent = `${update.state.doc.lines} lines | ${text.length} chars`;
                onChange?.(text);
            }
        })
    ];

    const view = new EditorView({
        state: EditorState.create({ doc: code, extensions }),
        parent: host
    });

    container.querySelector('[data-act="search"]').onclick = () => {
        view.focus();
        openSearchPanel(view);
    };

    return {
        getValue: () => view.state.doc.toString(),
        setValue: (newCode, newLang = null) => {
            const effects = [];
            if (newLang !== null) {
                effects.push(langComp.reconfigure(resolveLanguageExtension(newLang)));
                container.querySelector('[data-role="lang-badge"]').textContent = newLang || "plain";
            }
            view.dispatch({
                changes: { from: 0, to: view.state.doc.length, insert: newCode },
                effects
            });
        },
        setTheme: (isDark) => {
            view.dispatch({ effects: themeComp.reconfigure(isDark ? oneDark : []) });
        },
        destroy: () => view.destroy()
    };
}
