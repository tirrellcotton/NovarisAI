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

    root.querySelectorAll<HTMLAnchorElement>("a[data-chat-id]").forEach(createRow);
    /** Reapplies the current search after a query or chat list change. */
    const refresh = () => filterConversations(root, search.value, empty);
    search.addEventListener("input", refresh);
    document.addEventListener("novaris:conversation", /** Keep the first prompt when adding follow-ups. */ event => {
        const detail = (event as CustomEvent<ConversationUpdate>).detail;

        if (!validId(detail.id)) return;
        const link = findLink(root, detail.id) ?? createLink(root, detail);
        root.querySelector("[aria-current]")?.removeAttribute("aria-current");
        link.setAttribute("aria-current", "page");
        today.after(link.closest(".history-row") ?? createRow(link));
        refresh();
    });
    document.addEventListener("novaris:cleared", /** Remove only the conversation deleted by the server. */ event => {
        const { id } = (event as CustomEvent<{ id: string }>).detail;

        if (!validId(id)) return;
        const row = findLink(root, id)?.closest(".history-row");

        if (row?.contains(document.activeElement)) search.focus();
        row?.remove();
        refresh();
    });
    refresh();
}

/** Give saved and newly streamed chats the same independent link and delete action. */
function createRow(link: HTMLAnchorElement): HTMLElement {
    const row = document.createElement("div");
    link.replaceWith(row);
    row.className = "history-row";
    const button = document.createElement("button");
    button.type = "submit";
    button.className = "clear history-delete";
    button.setAttribute("form", "clear-chat");
    button.dataset.deleteChat = link.dataset.chatId;
    button.title = "Delete chat";
    button.setAttribute("aria-label", "Delete chat: " + link.title);
    const icon = document.querySelector("[data-chat-clear] svg");

    if (icon) button.append(icon.cloneNode(true));
    row.append(link, button);
    return row;
}

/** Accepts only positive decimal IDs without leading zeros for use in link selectors. */
function validId(id: string): boolean {
    return /^[1-9]\d*$/.test(id);
}

/** Returns the existing sidebar link or null for a chat that has yet to appear. */
function findLink(root: HTMLElement, id: string): HTMLAnchorElement | null {
    return root.querySelector<HTMLAnchorElement>(`a[data-chat-id="${id}"]`);
}

/** Builds a chat link using up to 80 characters of the first prompt as its title. */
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

/** Filters chat titles and distinguishes an empty history from a search with no matches. */
function filterConversations(root: HTMLElement, search: string, empty: HTMLElement): void {
    const query = search.trim().toLocaleLowerCase();
    root.querySelectorAll<HTMLAnchorElement>("a[data-chat-id]").forEach(/** Match titles regardless of case. */ link => {
        link.hidden = !link.title.toLocaleLowerCase().includes(query);
    });
    root.querySelectorAll("section").forEach(/** Hide date groups with no visible chats. */ group => {
        group.hidden = !group.querySelector("a:not([hidden])");
    });
    empty.hidden = !!root.querySelector("a:not([hidden])");
    empty.textContent = query ? "No matching chats" : "No saved chats yet";
}
