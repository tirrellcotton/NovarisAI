import { initializeAssistantPicker } from "./modules/assistant-picker.js";
import { initializeWorkspaceShell } from "./modules/workspace-shell.js";
import { initializeConversationList } from "./modules/conversation-list.js";
import { initializeWorkspacePanel } from "./modules/workspace-panel.js";
import { whenDocumentReady } from "./modules/dom.js";
import { initializeChatRequestState } from "./modules/chat-request.js";
import { initializeResearchMode } from "./modules/research-mode.js";
const themeStorageKey = "novaris-theme";
const fallbackTheme = "light";
const supportedThemes = readSupportedThemes();
whenDocumentReady(/** Connect the workspace controls once the page markup is available. */ () => {
    initializeThemeToggle();
    initializeWorkspaceShell();
    initializeConversationList();
    initializeWorkspacePanel();
    initializeSyntaxHighlighting();
    initializeAssistantModel();
    initializeAssistantPicker();
    initializeResearchMode();
    initializeChatRequestState(highlightCodeBlocks);
});
window.addEventListener("novaris-highlight-ready", initializeSyntaxHighlighting);
/** Highlights existing code blocks when the page or the highlighting library becomes ready. */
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
    toggle.addEventListener("click", /** Give the user's choice precedence over the system theme. */ () => {
        const requestedTheme = root.dataset.theme === "dark" ? "light" : "dark";
        root.dataset.themePreference = "explicit";
        applyTheme(requestedTheme, root, toggle);
        storeTheme(requestedTheme);
    });
}
/** Tracks changes to the operating system's color scheme. */
function watchSystemTheme(root, toggle) {
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    systemTheme.addEventListener("change", /** Respect an explicit theme chosen after page load. */ (preference) => {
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
    /** Shows the selected model and exposes reasoning only for assistants that support it. */
    const refresh = () => {
        const assistant = preset.selectedOptions[0];
        model.textContent = assistant?.dataset.modelName ?? "";
        option.hidden = assistant?.dataset.thinking !== "true";
    };
    preset.addEventListener("change", refresh);
    refresh();
    option.addEventListener("mouseenter", /** Restore the tooltip on a new hover. */ () => delete option.dataset.dismissed);
    option.addEventListener("focusin", /** Restore the tooltip when focus returns. */ () => delete option.dataset.dismissed);
    document.addEventListener("keydown", /** Dismiss the explanation before closing split view. */ /** Dismiss the explanation before closing split view. */ event => {
        if (event.key !== "Escape" || !option.matches(":is(:hover, :focus-within):not([data-dismissed])"))
            return;
        event.preventDefault();
        option.dataset.dismissed = "";
    }, true);
}
/**
 * Highlights unprocessed code blocks when Highlight.js is available.
 * @param container - The document or newly rendered response to scan.
 */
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
/** Keeps the page palette, accessible switch state and browser color in sync. */
function applyTheme(theme, root, toggle) {
    root.dataset.theme = theme;
    toggle.setAttribute("aria-checked", String(theme === "dark"));
    updateThemeColor(root);
}
/** Matches the browser toolbar to the active theme's canvas color. */
function updateThemeColor(root) {
    const themeColor = window.getComputedStyle(root).getPropertyValue("--nv-canvas").trim();
    const themeColorMeta = document.querySelector("[data-theme-color]");
    if (themeColor && themeColorMeta) {
        themeColorMeta.content = themeColor;
    }
}
/** Remembers the theme for later visits when local storage is available. */
function storeTheme(theme) {
    try {
        window.localStorage.setItem(themeStorageKey, theme);
    }
    catch {
    }
}
/** Returns the server's theme list, falling back to light when the list is missing or empty. */
function readSupportedThemes() {
    return Array.isArray(window.novarisThemes) && window.novarisThemes.length > 0
        ? window.novarisThemes
        : [fallbackTheme];
}
/** Checks whether the page's initial theme is among the supported choices. */
function isThemeName(value) {
    return value !== null
        && value !== undefined
        && supportedThemes.includes(value);
}
