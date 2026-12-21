const mib = 1024 * 1024;

/** Keeps the multipart file input, drop target and keyboard-accessible file list in sync. */
export function initializeAttachments(form: HTMLFormElement, report: (message: string) => void) {
    const input = form.querySelector<HTMLInputElement>('input[name="Files"]');
    const list = form.querySelector<HTMLUListElement>("[data-attachment-list]");
    const composer = form.querySelector<HTMLElement>(".composer");
    if (!input || !list || !composer) return;

    let files: File[] = [];
    const extensions = input.accept.split(",");

    /** Rebuild the actual input for both native submissions and FormData requests. */
    const update = (selection: File[]): void => {
        const transfer = new DataTransfer();
        files = selection;
        for (const file of files) transfer.items.add(file);
        input.files = transfer.files;
        list.replaceChildren(...files.map((file, index) => fileChip(file, () => remove(index))));
    };

    const remove = (index: number): void => {
        report("");
        update(files.filter((_, i) => i !== index));
        const buttons = list.querySelectorAll("button");
        (buttons[index] ?? buttons[index - 1] ?? input).focus();
    };

    /** Reject the entire batch on failure, preserving previously selected files. */
    function add(batch: FileList): void {
        const next = files.concat(Array.from(batch));
        const error = validateSelection(next, extensions);
        update(error ? files : next);
        report(error);
    }

    input.addEventListener("change", () => { if (input.files) add(input.files); });
    initializeDropTarget(composer, input, add);

    return {
        names: () => files.map(file => file.name),
        clear: () => update([]),
        setBusy(busy: boolean) {
            input.disabled = busy;
            list.querySelectorAll("button").forEach(button => button.disabled = busy);
        }
    };
}

function validateSelection(files: File[], extensions: string[]): string {
    if (files.length > 5) return "Attach up to 5 files per message.";
    for (const file of files) {
        if (!extensions.some(extension => file.name.toLowerCase().endsWith(extension))) {
            return "Choose text, source code, CSV, PDF, DOCX, XLSX or PPTX files.";
        }
        if (!file.size) return "Choose a non-empty file.";
        if (file.size > 10 * mib) return "Each file must be 10 MiB or smaller.";
    }
    return files.reduce((sum, file) => sum + file.size, 0) > 25 * mib
        ? "Attachments must total 25 MiB or less." : "";
}

function initializeDropTarget(composer: HTMLElement, input: HTMLInputElement, add: (batch: FileList) => void): void {
    composer.addEventListener("dragover", event => {
        if (!event.dataTransfer?.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = input.disabled ? "none" : "copy";
        composer.classList.toggle("is-dropping", !input.disabled);
    });
    composer.addEventListener("dragleave", event => {
        if (!composer.contains(event.relatedTarget as Node | null)) composer.classList.remove("is-dropping");
    });
    composer.addEventListener("drop", event => {
        composer.classList.remove("is-dropping");
        if (!event.dataTransfer?.files.length) return;
        event.preventDefault();
        if (!input.disabled) add(event.dataTransfer.files);
    });
}

function fileChip(file: File, remove: () => void): HTMLLIElement {
    const chip = document.createElement("li");
    const name = document.createElement("bdi");
    name.textContent = name.title = file.name;
    const size = document.createElement("small");
    size.textContent = file.size >= mib ? (file.size / mib).toFixed(1) + " MiB" : Math.ceil(file.size / 1024) + " KiB";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "×";
    button.setAttribute("aria-label", "Remove " + file.name);
    button.addEventListener("click", remove);
    chip.append(name, size, button);
    return chip;
}

/** Keep filenames outside the Markdown container so rendering never interprets them as markup. */
export function showMessageFiles(content: HTMLElement, names: string[]): void {
    const list = document.createElement("ul");
    list.className = "message-files";
    list.setAttribute("aria-label", "Attached files");
    for (const name of names) {
        const item = document.createElement("li");
        const label = document.createElement("bdi");
        label.textContent = name;
        item.append(label);
        list.append(item);
    }
    content.before(list);
}
