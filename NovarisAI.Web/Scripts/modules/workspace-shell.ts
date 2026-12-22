import { applyStarter } from "./chat-decisions.js";
import { initializeDrafts } from "./chat-drafts.js";

/** Wire up the conversation drawer and optional prompt starters. */
export function initializeWorkspaceShell(): void {
    const sidebar = document.querySelector<HTMLElement>("#chat-sidebar");
    const main = document.querySelector<HTMLElement>(".chat-main");
    const overlay = document.querySelector<HTMLElement>(".rail-overlay");

    if (!sidebar || !main || !overlay) return;

    const narrow = matchMedia("(max-width: 900px)");
    const buttons = document.querySelectorAll<HTMLButtonElement>("[data-sidebar-toggle]");
    /** Keeps the drawer and overlay in sync and blocks interaction behind the mobile drawer. */
    const toggle = (open: boolean): void => {
        sidebar.hidden = !open;
        main.inert = open && narrow.matches;
        overlay.hidden = !main.inert;
        buttons.forEach(
            /** Reports the same drawer state on every toggle. */
            button => button.setAttribute("aria-expanded", String(open)));
    };

    /** Closes the drawer and restores focus to the main sidebar toggle. */
    const dismiss = (): void => {
        toggle(false);
        main.querySelector<HTMLButtonElement>("[data-sidebar-toggle]")?.focus();
    };

    for (const button of buttons) {
        button.addEventListener("click",
            /** Moves focus to search when opening and back to the main toggle when closing. */
            () => {
                if (!sidebar.hidden) return dismiss();
                toggle(true);
                sidebar.querySelector<HTMLInputElement>(".chat-search")?.focus();
            });
    }

    overlay.addEventListener("click", dismiss);
    document.addEventListener("keydown", /** Dismiss the drawer before the panel beneath it. */ event => {
        if (event.key !== "Escape" || overlay.hidden) return;
        event.preventDefault();
        dismiss();
    });
    narrow.addEventListener("change",
        /** Resets the drawer to the default for the new screen width. */
        () => toggle(!narrow.matches));
    toggle(!narrow.matches);
    initializeDrafts();
    initializeStarters();

    for (const dialog of document.querySelectorAll(".chat-decision")) {
        dialog.addEventListener("keydown",
            /** Keep Escape from closing the drawer or response behind the dialog. */
            event => event.stopPropagation());
    }
}

/** Connect each starter to the editable draft and its assigned assistant. */
function initializeStarters(): void {
    const prompt = document.querySelector<HTMLTextAreaElement>("[name=Prompt]");
    const mode = document.querySelector<HTMLSelectElement>("[data-chat-preset]");

    if (!prompt || !mode) return;

    for (const starter of document.querySelectorAll<HTMLButtonElement>("[data-starter]")) {
        starter.addEventListener("click",
            /** Loads an editable draft and notifies the assistant picker of its preset. */
            () => void applyStarter(starter, prompt, mode));
    }
}
