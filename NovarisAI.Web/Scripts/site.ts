import { initializeWorkspaceShell } from "./modules/workspace-shell.js";
import { initializeConversationList } from "./modules/conversation-list.js";
import { initializeWorkspacePanel } from "./modules/workspace-panel.js";
import { whenDocumentReady } from "./modules/dom.js";
import { initializeChatRequestState } from "./modules/chat-request.js";

type ThemeName = string;

declare global {
    interface Window {
        novarisThemes?: string[];
        hljs?: {
            highlightElement: (element: HTMLElement) => void;
        };
    }
}

const themeStorageKey = "novaris-theme";
const fallbackTheme = "light";
const supportedThemes = readSupportedThemes();

whenDocumentReady(() => {
    initializeThemeToggle();
    initializeWorkspaceShell();
    initializeConversationList();
    initializeWorkspacePanel();
    initializeSyntaxHighlighting();
    initializePresetModelSelection();
    initializeChatRequestState(highlightCodeBlocks);
});

window.addEventListener("novaris-highlight-ready", initializeSyntaxHighlighting);

function initializeSyntaxHighlighting(): void {
    highlightCodeBlocks(document);
}

/** Synchronizes the theme switch with the theme set before the page rendered. */
function initializeThemeToggle(): void {
    const toggle = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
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

function watchSystemTheme(root: HTMLElement, toggle: HTMLButtonElement): void {
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    systemTheme.addEventListener("change", (preference) => {
        if (root.dataset.themePreference !== "explicit") {
            applyTheme(preference.matches ? "dark" : "light", root, toggle);
        }
    });
}

function initializePresetModelSelection(): void {
    const form = document.querySelector<HTMLFormElement>("[data-chat-request-form]");
    const model = document.querySelector<HTMLSelectElement>("[data-chat-model]");
    const preset = form?.querySelector<HTMLSelectElement>("[data-chat-preset]");

    if (!model || !preset) return;

    initializeReasoningOption(model);
    preset.addEventListener("change", /** Apply defaults only when switching modes so manual choices survive. */ () => {
        const defaultModel = preset.selectedOptions[0]?.dataset.defaultModel;
        if (!defaultModel) return;
        model.value = defaultModel;
        model.dispatchEvent(new Event("change"));
    });
}

/** Keep the user's choice across model changes on this page. */
function initializeReasoningOption(model: HTMLSelectElement): void {
    const option = document.querySelector<HTMLElement>("[data-reasoning]");
    if (!option) return;

    const refresh = () => {
        option.hidden = model.selectedOptions[0]?.dataset.thinking !== "true";
    };
    model.addEventListener("change", refresh);
    refresh();

    option.addEventListener("mouseenter", () => delete option.dataset.dismissed);
    option.addEventListener("focusin", () => delete option.dataset.dismissed);
    document.addEventListener("keydown", /** Dismiss the explanation before closing split view. */ event => {
        if (event.key !== "Escape" || !option.matches(":is(:hover, :focus-within):not([data-dismissed])")) return;
        event.preventDefault();
        option.dataset.dismissed = "";
    }, true);
}

function highlightCodeBlocks(container: ParentNode): void {
    if (window.hljs === undefined) {
        return;
    }

    for (const codeBlock of container.querySelectorAll<HTMLElement>("pre code")) {
        if (!codeBlock.classList.contains("hljs")) {
            window.hljs.highlightElement(codeBlock);
        }
    }
}

function applyTheme(
    theme: ThemeName,
    root: HTMLElement,
    toggle: HTMLButtonElement): void {
    root.dataset.theme = theme;
    toggle.setAttribute("aria-checked", String(theme === "dark"));
    updateThemeColor(root);
}

function updateThemeColor(root: HTMLElement): void {
    const themeColor = window.getComputedStyle(root).getPropertyValue("--nv-canvas").trim();
    const themeColorMeta = document.querySelector<HTMLMetaElement>("[data-theme-color]");

    if (themeColor && themeColorMeta) {
        themeColorMeta.content = themeColor;
    }
}

function storeTheme(theme: ThemeName): void {
    try {
        window.localStorage.setItem(themeStorageKey, theme);
    } catch {
    }
}

function readSupportedThemes(): ThemeName[] {
    return Array.isArray(window.novarisThemes) && window.novarisThemes.length > 0
        ? window.novarisThemes
        : [fallbackTheme];
}

function isThemeName(value: string | undefined | null): value is ThemeName {
    return value !== null
        && value !== undefined
        && supportedThemes.includes(value);
}
