interface ConversationUpdate {
    id: string;
    prompt: string;
}

/** Connects saved chat search with the current conversation's streaming and deletion events. */
export function initializeConversationList(): void {
    const root = document.querySelector<HTMLElement>("#conversation-list");
    const search = root?.querySelector<HTMLInputElement>(".chat-search");
    const today = root?.querySelector("h2");
    const empty = root?.querySelector<HTMLElement>(".history-empty");
    if (!root || !search || !today || !empty) return;

    const refresh = () => filterConversations(root, search.value, empty);
    search.addEventListener("input", refresh);
    document.addEventListener("novaris:conversation", /** Keep the first prompt when adding follow-ups. */ event => {
        const detail = (event as CustomEvent<ConversationUpdate>).detail;
        if (!validId(detail.id)) return;
        const link = findLink(root, detail.id) ?? createLink(root, detail);
        root.querySelector("[aria-current]")?.removeAttribute("aria-current");
        link.setAttribute("aria-current", "page");
        today.after(link);
        refresh();
    });
    document.addEventListener("novaris:cleared", /** Remove only the conversation deleted by the server. */ event => {
        const { id } = (event as CustomEvent<{ id: string }>).detail;
        if (validId(id)) findLink(root, id)?.remove();
        refresh();
    });
    refresh();
}

function validId(id: string): boolean {
    return /^[1-9]\d*$/.test(id);
}

function findLink(root: HTMLElement, id: string): HTMLAnchorElement | null {
    return root.querySelector<HTMLAnchorElement>(`a[data-chat-id="${id}"]`);
}

function createLink(root: HTMLElement, { id, prompt }: ConversationUpdate): HTMLAnchorElement {
    const url = new URL(root.dataset.chatUrl ?? "/", document.baseURI);
    url.searchParams.set("conversationId", id);
    const link = document.createElement("a");
    link.href = url.href;
    link.dataset.chatId = id;
    link.title = Array.from(prompt.trim()).slice(0, 80).join("") || "Untitled chat";
    link.textContent = link.title;
    return link;
}

function filterConversations(root: HTMLElement, search: string, empty: HTMLElement): void {
    const query = search.trim().toLocaleLowerCase();
    root.querySelectorAll<HTMLAnchorElement>("a[data-chat-id]").forEach(link => {
        link.hidden = !link.title.toLocaleLowerCase().includes(query);
    });
    root.querySelectorAll("section").forEach(group => {
        group.hidden = !group.querySelector("a:not([hidden])");
    });
    empty.hidden = !!root.querySelector("a:not([hidden])");
    empty.textContent = query ? "No matching chats" : "No saved chats yet";
}
