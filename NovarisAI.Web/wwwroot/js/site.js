import { initializeAssistantPicker } from "./modules/assistant-picker.js";
import { initializeWorkspaceShell } from "./modules/workspace-shell.js";
import { initializeConversationList } from "./modules/conversation-list.js";
import { initializeWorkspacePanel } from "./modules/workspace-panel.js";
import { whenDocumentReady } from "./modules/dom.js";
import { initializeChatRequestState } from "./modules/chat-request.js";
const themeStorageKey = "novaris-theme";
const fallbackTheme = "light";
const supportedThemes = readSupportedThemes();
whenDocumentReady(() => {
    initializeThemeToggle();
    initializeWorkspaceShell();
    initializeConversationList();
    initializeWorkspacePanel();
    initializeSyntaxHighlighting();
    initializeAssistantModel();
    initializeAssistantPicker();
    initializeChatRequestState(highlightCodeBlocks);
});
window.addEventListener("novaris-highlight-ready", initializeSyntaxHighlighting);
function initializeSyntaxHighlighting() {
    highlightCodeBlocks(document);
}
/** Synchronizes the theme switch with the theme set before the page rendered. */
function initializeThemeToggle() {
    const toggle = document.querySelector("[data-theme-toggle]");
    if (!toggle) {
        return;
    }
    const root = document.documentElement;
    const initialTheme = root.dataset.theme;
    const activeTheme = isThemeName(initialTheme) ? initialTheme : fallbackTheme;
    applyTheme(activeTheme, root, toggle);
    watchSystemTheme(root, toggle);
    toggle.addEventListener("click", () => {
        const requestedTheme = root.dataset.theme === "dark" ? "light" : "dark";
        root.dataset.themePreference = "explicit";
        applyTheme(requestedTheme, root, toggle);
        storeTheme(requestedTheme);
    });
}
function watchSystemTheme(root, toggle) {
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    systemTheme.addEventListener("change", (preference) => {
        if (root.dataset.themePreference !== "explicit") {
            applyTheme(preference.matches ? "dark" : "light", root, toggle);
        }
    });
}
/** Display the server-assigned model and retain the reasoning preference across assistants. */
function initializeAssistantModel() {
    const preset = document.querySelector("[data-chat-preset]");
    const model = document.querySelector("[data-active-model]");
    const option = document.querySelector("[data-reasoning]");
    if (!preset || !model || !option)
        return;
    const refresh = () => {
        const assistant = preset.selectedOptions[0];
        model.textContent = assistant?.dataset.modelName ?? "";
        option.hidden = assistant?.dataset.thinking !== "true";
    };
    preset.addEventListener("change", refresh);
    refresh();
    option.addEventListener("mouseenter", () => delete option.dataset.dismissed);
    option.addEventListener("focusin", () => delete option.dataset.dismissed);
    document.addEventListener("keydown", /** Dismiss the explanation before closing split view. */ /** Dismiss the explanation before closing split view. */ event => {
        if (event.key !== "Escape" || !option.matches(":is(:hover, :focus-within):not([data-dismissed])"))
            return;
        event.preventDefault();
        option.dataset.dismissed = "";
    }, true);
}
function highlightCodeBlocks(container) {
    if (window.hljs === undefined) {
        return;
    }
    for (const codeBlock of container.querySelectorAll("pre code")) {
        if (!codeBlock.classList.contains("hljs")) {
            window.hljs.highlightElement(codeBlock);
        }
    }
}
function applyTheme(theme, root, toggle) {
    root.dataset.theme = theme;
    toggle.setAttribute("aria-checked", String(theme === "dark"));
    updateThemeColor(root);
}
function updateThemeColor(root) {
    const themeColor = window.getComputedStyle(root).getPropertyValue("--nv-canvas").trim();
    const themeColorMeta = document.querySelector("[data-theme-color]");
    if (themeColor && themeColorMeta) {
        themeColorMeta.content = themeColor;
    }
}
function storeTheme(theme) {
    try {
        window.localStorage.setItem(themeStorageKey, theme);
    }
    catch {
    }
}
function readSupportedThemes() {
    return Array.isArray(window.novarisThemes) && window.novarisThemes.length > 0
        ? window.novarisThemes
        : [fallbackTheme];
}
function isThemeName(value) {
    return value !== null
        && value !== undefined
        && supportedThemes.includes(value);
}
