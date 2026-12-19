/** Wire up the conversation drawer and optional prompt starters. */
export function initializeWorkspaceShell(): void {
    const sidebar = document.querySelector<HTMLElement>("#chat-sidebar");
    const main = document.querySelector<HTMLElement>(".chat-main");
    const overlay = document.querySelector<HTMLElement>(".rail-overlay");
    if (!sidebar || !main || !overlay) return;

    const narrow = matchMedia("(max-width: 900px)");
    const buttons = document.querySelectorAll<HTMLButtonElement>("[data-sidebar-toggle]");
    const toggle = (open: boolean): void => {
        sidebar.hidden = !open;
        main.inert = open && narrow.matches;
        overlay.hidden = !main.inert;
        buttons.forEach(button => button.setAttribute("aria-expanded", String(open)));
    };

    const dismiss = (): void => {
        toggle(false);
        main.querySelector<HTMLButtonElement>("[data-sidebar-toggle]")?.focus();
    };

    for (const button of buttons) {
        button.addEventListener("click", () => {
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
    narrow.addEventListener("change", () => toggle(!narrow.matches));
    toggle(!narrow.matches);
    initializeStarters();
}

/** Offer a starting point without overwriting a draft or sending it. */
function initializeStarters(): void {
    const prompt = document.querySelector<HTMLTextAreaElement>("[name=Prompt]");
    const mode = document.querySelector<HTMLSelectElement>("[data-chat-preset]");
    if (!prompt || !mode) return;
    for (const starter of document.querySelectorAll<HTMLButtonElement>("[data-starter]")) {
        starter.addEventListener("click", () => {
            if (!prompt.value.trim()) {
                prompt.value = starter.dataset.starter ?? "";
                mode.value = starter.dataset.preset ?? "General";
                mode.dispatchEvent(new Event("change"));
            }
            prompt.focus();
        });
    }
}
