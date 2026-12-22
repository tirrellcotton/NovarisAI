const mib = 1024 * 1024;
/** Keeps the multipart file input, drop target and keyboard-accessible file list in sync. */
export function initializeAttachments(form, report) {
    const input = form.querySelector('input[name="Files"]');
    const list = form.querySelector("[data-attachment-list]");
    const composer = form.querySelector(".composer");
    const remaining = form.querySelector("[data-attachment-remaining]");
    if (!input || !list || !composer)
        return;
    let files = [];
    const extensions = input.accept.split(",");
    /** Rebuild the actual input for both native submissions and FormData requests. */
    const update = (selection) => {
        const transfer = new DataTransfer();
        files = selection;
        for (const file of files)
            transfer.items.add(file);
        input.files = transfer.files;
        list.replaceChildren(...files.map(
        /** Pair each chip with its position in this selection. */
        (file, index) => fileChip(file,
        /** Remove only this occurrence, even if filenames repeat. */
        () => remove(index))));
    };
    /** Move focus to a neighboring button or the file input after removal. */
    const remove = (index) => {
        report("");
        update(files.filter(
        /** Keep the remaining files in submission order. */
        (_, i) => i !== index));
        const buttons = list.querySelectorAll("button");
        (buttons[index] ?? buttons[index - 1] ?? input).focus();
    };
    /** Reject the entire batch on failure, preserving previously selected files. */
    function add(batch) {
        const next = files.concat(Array.from(batch));
        const error = validateSelection(next, extensions);
        update(error ? files : next);
        report(error);
    }
    input.addEventListener("change",
    /** Validate files chosen through the native picker. */
    () => { if (input.files)
        add(input.files); });
    initializeDropTarget(composer, input, add);
    initializeAttachmentHelp(form);
    return {
        /** Return filenames to display with the outgoing message. */
        names: () => files.map(
        /** Expose only the name to the message renderer. */
        file => file.name),
        /** Reset the upload field and visible list. */
        clear: () => update([]),
        /** Display the remaining server-confirmed extracted-text budget. */
        setRemaining(value) {
            if (!remaining)
                return;
            const count = value === null ? NaN : Number(value);
            if (!Number.isInteger(count) || count < 0 || count > 16000) {
                delete remaining.dataset.attachmentRemaining;
                remaining.textContent = "Remaining file-text budget unavailable. The chat limit is 16,000 characters.";
                return;
            }
            remaining.dataset.attachmentRemaining = String(count);
            remaining.textContent = `${count.toLocaleString()} characters remaining in this chat.`;
        },
        /** Lock attachment changes during submission. */
        setBusy(busy) {
            input.disabled = busy;
            list.querySelectorAll("button").forEach(
            /** Keep removal buttons in sync with the upload field. */
            button => button.disabled = busy);
        }
    };
}
/** Show attachment limits on pointer, keyboard focus, and touch activation. */
function initializeAttachmentHelp(form) {
    const help = form.querySelector("[data-attachment-help]");
    const trigger = help?.querySelector("[data-attachment-help-trigger]");
    const panel = help?.querySelector("[data-attachment-help-panel]");
    if (!help || !trigger || !panel)
        return;
    /** Place the fixed panel inside the viewport, above the trigger when space permits. */
    const position = () => {
        const rect = trigger.getBoundingClientRect();
        const width = panel.getBoundingClientRect().width;
        const height = panel.getBoundingClientRect().height;
        panel.style.left = `${Math.max(16, Math.min(rect.left, window.innerWidth - width - 16))}px`;
        panel.style.top = `${Math.max(16, rect.top - height - 8)}px`;
    };
    let pinned = false;
    /** Measure only after the panel is visible, including on devices without hover. */
    const show = () => {
        help.classList.add("is-open");
        trigger.setAttribute("aria-expanded", "true");
        position();
    };
    /** Dismiss without moving keyboard focus or changing the selected files. */
    const hide = () => {
        pinned = false;
        help.classList.remove("is-open");
        trigger.setAttribute("aria-expanded", "false");
    };
    help.addEventListener("mouseenter", show);
    trigger.addEventListener("focus", show);
    trigger.addEventListener("click", /** Keep the help visible until the next activation or dismissal. */ () => {
        if (pinned)
            return hide();
        pinned = true;
        show();
    });
    help.addEventListener("mouseleave", /** Close a hover preview without dismissing keyboard help. */ () => {
        if (!pinned && !help.contains(document.activeElement))
            hide();
    });
    help.addEventListener("focusout", /** Allow focus to move to the scrollable help text. */ /** Allow focus to move to the scrollable help text. */ event => {
        if (!help.contains(event.relatedTarget))
            hide();
    });
    document.addEventListener("pointerdown", /** Close touch help on an outside tap. */ /** Close touch help on an outside tap. */ event => {
        if (!help.contains(event.target))
            hide();
    });
    document.addEventListener("keydown", /** Escape dismisses help before the workspace beneath it. */ /** Escape dismisses help before the workspace beneath it. */ event => {
        if (event.key !== "Escape" || !help.classList.contains("is-open"))
            return;
        hide();
        event.preventDefault();
        event.stopPropagation();
    }, true);
    window.addEventListener("resize", position);
    form.addEventListener("scroll", position);
}
/** Return the first file count, extension or size error, or an empty string for a valid selection. */
function validateSelection(files, extensions) {
    if (files.length > 5)
        return "Attach up to 5 files per message.";
    for (const file of files) {
        if (!extensions.some(
        /** Allow uppercase filename suffixes for accepted extensions. */
        extension => file.name.toLowerCase().endsWith(extension))) {
            return "Choose text, source code, CSV, PDF, DOCX, XLSX or PPTX files.";
        }
        if (!file.size)
            return "Choose a non-empty file.";
        if (file.size > 10 * mib)
            return "Each file must be 10 MiB or smaller.";
    }
    return files.reduce(
    /** Count bytes across the entire selection for the per-message limit. */
    (sum, file) => sum + file.size, 0) > 25 * mib
        ? "Attachments must total 25 MiB or less." : "";
}
/** Enable file drops on the composer while the file input is available. */
function initializeDropTarget(composer, input, add) {
    composer.addEventListener("dragover",
    /** Signal whether the composer can accept a file drop. */
    event => {
        if (!event.dataTransfer?.types.includes("Files"))
            return;
        event.preventDefault();
        event.dataTransfer.dropEffect = input.disabled ? "none" : "copy";
        composer.classList.toggle("is-dropping", !input.disabled);
    });
    composer.addEventListener("dragleave",
    /** Keep the highlight when moving between children of the composer. */
    event => {
        if (!composer.contains(event.relatedTarget))
            composer.classList.remove("is-dropping");
    });
    composer.addEventListener("drop",
    /** Prevent browser navigation and validate dropped files when enabled. */
    event => {
        composer.classList.remove("is-dropping");
        if (!event.dataTransfer?.files.length)
            return;
        event.preventDefault();
        if (!input.disabled)
            add(event.dataTransfer.files);
    });
}
/** Build a list item with the filename, display size and accessible removal button. */
function fileChip(file, remove) {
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
export function showMessageFiles(content, names) {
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
