/** Waits for a native dialog choice. Escape always cancels, even after an earlier confirmation. */
function choose(dialog: HTMLDialogElement): Promise<string> {
    dialog.returnValue = "cancel";
    dialog.showModal();
    return new Promise(
        /** Listen only for this opening of the reusable dialog. */
        resolve => dialog.addEventListener("close",
            /** Report the button value once the browser restores focus. */
            () => resolve(dialog.returnValue), { once: true }));
}

/** Asks the user to confirm the exact chat before submitting either delete control. */
export async function confirmDeletion(id: string): Promise<boolean> {
    const dialog = document.querySelector<HTMLDialogElement>("#delete-chat");

    if (!dialog?.showModal) return window.confirm("Permanently delete this chat and its saved attachments?");

    if (!/^[1-9]\d*$/.test(id) || dialog.open) return false;
    const link = document.querySelector<HTMLAnchorElement>(`a[data-chat-id="${id}"]`);
    dialog.querySelector<HTMLElement>("[data-chat-title]")!.textContent = link?.title || "this chat";
    return await choose(dialog) === "delete";
}

/** Loads a starter immediately for an empty composer and protects an existing draft. */
export async function applyStarter(starter: HTMLButtonElement, prompt: HTMLTextAreaElement, mode: HTMLSelectElement): Promise<void> {
    const dialog = document.querySelector<HTMLDialogElement>("#starter-choice");
    let text = starter.dataset.starter ?? "";
    let inserted = false;

    if (prompt.value) {
        if (!dialog?.showModal || dialog.open) return;
        dialog.querySelector<HTMLElement>("[data-starter-title]")!.textContent = starter.innerText.trim();
        const choice = await choose(dialog);

        if (choice === "insert") {
            text = text.trimEnd() + "\n\n" + prompt.value;
            inserted = true;
        } else if (choice !== "replace") return;
    }

    prompt.value = text;
    prompt.dispatchEvent(new Event("input", { bubbles: true }));
    mode.value = starter.dataset.preset ?? "General";
    mode.dispatchEvent(new Event("change"));
    prompt.focus();

    if (inserted) {
        prompt.setSelectionRange(0, 0);
        prompt.scrollTop = 0;
    }
}
