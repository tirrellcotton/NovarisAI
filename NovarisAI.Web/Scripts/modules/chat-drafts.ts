/** Keeps only unsent prompt text in the current tab, separate from files and saved messages. */
export function initializeDrafts(): void {
    const prompt = document.querySelector<HTMLTextAreaElement>("textarea[name=Prompt]");
    const conversation = document.querySelector<HTMLInputElement>("[data-chat-conversation-id]");

    if (!prompt || !conversation) return;
    let id = conversation.value;

    if (!prompt.value) prompt.value = readDraft(id) ?? "";
    else saveDraft(id, prompt.value);
    prompt.addEventListener("input", /** Save edits before following any navigation link. */
        () => saveDraft(id, prompt.value));
    document.addEventListener("novaris:conversation", /** Move any follow-up typed during the request to the assigned chat. */
        () => {
            if (id !== conversation.value) saveDraft(id, "");
            id = conversation.value;
            saveDraft(id, prompt.value);
        });
    document.addEventListener("novaris:cleared", /** Remove only the deleted chat's draft. */
        event => {
            const deleted = (event as CustomEvent<{ id: string }>).detail.id;
            saveDraft(deleted, "");

            if (id !== deleted) return;
            id = "";
            prompt.value = readDraft(id) ?? "";
        });
    window.addEventListener("pageshow", /** Discard stale form values restored from the back-forward cache. */
        event => {
            if (event.persisted) prompt.value = readDraft(id) ?? prompt.value;
        });
}

/** Distinguishes missing drafts from blocked storage when restoring cached pages. */
function readDraft(id: string): string | undefined {
    try {
        return sessionStorage.getItem("novaris-draft:" + (id || "new")) ?? "";
    } catch {
        return undefined;
    }
}

/** Remove empty drafts and allow editing to continue when browser storage is blocked or full. */
function saveDraft(id: string, text: string): void {
    const key = "novaris-draft:" + (id || "new");

    try {
        if (text) sessionStorage.setItem(key, text);
        else sessionStorage.removeItem(key);
    } catch {
        /** The live composer remains usable without storage. */
    }
}
