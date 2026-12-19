/** Wire up the conversation drawer and optional prompt starters. */
export function initializeWorkspaceShell() {
    const sidebar = document.querySelector("#chat-sidebar");
    const main = document.querySelector(".chat-main");
    const overlay = document.querySelector(".rail-overlay");
    if (!sidebar || !main || !overlay)
        return;
    const narrow = matchMedia("(max-width: 900px)");
    const buttons = document.querySelectorAll("[data-sidebar-toggle]");
    const toggle = (open) => {
        sidebar.hidden = !open;
        main.inert = open && narrow.matches;
        overlay.hidden = !main.inert;
        buttons.forEach(button => button.setAttribute("aria-expanded", String(open)));
    };
    const dismiss = () => {
        toggle(false);
        main.querySelector("[data-sidebar-toggle]")?.focus();
    };
    for (const button of buttons) {
        button.addEventListener("click", () => {
            if (!sidebar.hidden)
                return dismiss();
            toggle(true);
            sidebar.querySelector(".chat-search")?.focus();
        });
    }
    overlay.addEventListener("click", dismiss);
    document.addEventListener("keydown", /** Dismiss the drawer before the panel beneath it. */ /** Dismiss the drawer before the panel beneath it. */ event => {
        if (event.key !== "Escape" || overlay.hidden)
            return;
        event.preventDefault();
        dismiss();
    });
    narrow.addEventListener("change", () => toggle(!narrow.matches));
    toggle(!narrow.matches);
    initializeStarters();
}
/** Offer a starting point without overwriting a draft or sending it. */
function initializeStarters() {
    const prompt = document.querySelector("[name=Prompt]");
    const mode = document.querySelector("[data-chat-preset]");
    if (!prompt || !mode)
        return;
    for (const starter of document.querySelectorAll("[data-starter]")) {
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
