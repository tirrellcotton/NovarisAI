/** Enhance the native grouped select while keeping it as the submitted form field. */
export function initializeAssistantPicker(): void {
    const dialog = document.querySelector<HTMLDialogElement>("#assistant-picker");
    const trigger = document.querySelector<HTMLButtonElement>(".mode-trigger");
    const select = document.querySelector<HTMLSelectElement>("[data-chat-preset]");

    if (!dialog?.showModal || !trigger || !select) return;

    new AssistantPicker(dialog, trigger, select).initialize();
}

/** Restore distinct, available assistant IDs or return an empty list if storage is unreadable. */
function readModes(key: string, allowed: Set<string>): string[] {
    try {
        const values: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");

        if (!Array.isArray(values)) return [];
        return [...new Set(values.filter(
            /** Ignore assistants removed from the catalog. */
            value => allowed.has(value)
        ))];
    } catch {
        return [];
    }
}

/** Persist assistant IDs in display order when browser storage is available. */
function saveModes(key: string, modes: string[]): void {
    try {
        localStorage.setItem(key, JSON.stringify(modes));
    } catch {
        /** Keep selections available on this page when storage is blocked. */
    }
}

const favoritesKey = "novaris-favorites";
const recentKey = "novaris-recent";

/** Filters assistants in a modal, updates the native form field and remembers favorites and recent choices locally. */
class AssistantPicker {
    private category = "All";
    private readonly search: HTMLInputElement;
    private readonly categorySelect: HTMLSelectElement;
    private readonly results: HTMLElement;
    private readonly rows: HTMLElement[];
    private readonly filters: HTMLButtonElement[];
    private readonly favorites: Set<string>;
    private recent: string[];

    /** Collect the picker controls and restore saved choices against the current catalog. */
    constructor(
        private readonly dialog: HTMLDialogElement,
        private readonly trigger: HTMLButtonElement,
        private readonly select: HTMLSelectElement
    ) {
        this.search = dialog.querySelector("input")!;
        this.categorySelect = dialog.querySelector("select")!;
        this.results = dialog.querySelector(".picker-results")!;
        this.rows = [...dialog.querySelectorAll<HTMLElement>("[data-mode]")];
        this.filters = [...dialog.querySelectorAll<HTMLButtonElement>("[data-category]")];
        const allowed = new Set(this.rows.map(
            /** Use the submitted mode ID to identify each available assistant. */
            row => row.dataset.mode!
        ));
        this.favorites = new Set(readModes(favoritesKey, allowed));
        this.recent = readModes(recentKey, allowed).slice(0, 5);
    }

    /** Connect modal controls and replace the native selector with the picker trigger. */
    initialize(): void {
        this.dialog.addEventListener("keydown",
            /** Keep modal keystrokes from triggering workspace shortcuts. */
            event => event.stopPropagation()
        );
        this.dialog.querySelector("[data-close]")!.addEventListener("click",
            /** Dismiss the picker without changing the selection. */
            () => this.dialog.close()
        );
        this.trigger.addEventListener("click",
            /** Reset the search and category each time the picker opens. */
            () => {
                this.filter("All");
                this.dialog.showModal();
            }
        );

        this.search.addEventListener("input",
            /** Search across all categories as the user types. */
            () => this.filter("All", this.search.value)
        );
        this.bindFilters();

        for (const row of this.rows) this.bindRow(row);

        this.select.addEventListener("change",
            /** Remember changes from both the picker and external controls. */
            () => this.recordSelection()
        );
        this.syncLabel();
        this.select.hidden = true;
        this.trigger.hidden = false;
    }

    /** Use the same categories for the mobile dropdown and desktop filter buttons. */
    private bindFilters(): void {
        for (const button of this.filters) {
            const category = button.dataset.category!;
            this.categorySelect.add(new Option(category === "All" ? "All assistants" : category, category));
            button.addEventListener("click",
                /** Show the category chosen on desktop. */
                () => this.filter(category)
            );
        }

        this.categorySelect.addEventListener("change",
            /** Apply the mobile dropdown selection. */
            () => this.filter(this.categorySelect.value)
        );
    }

    /** Connect the selection and favorite buttons for one assistant. */
    private bindRow(row: HTMLElement): void {
        const id = row.dataset.mode!;
        row.querySelector("[data-choose]")!.addEventListener("click",
            /** Notify listeners on the submitted field before closing the dialog. */
            () => {
                this.select.value = id;
                this.select.dispatchEvent(new Event("change"));
                this.dialog.close();
            }
        );

        row.querySelector("[data-favorite]")!.addEventListener("click",
            /** Restore focus to search if removing a favorite hides this row. */
            () => {
                if (!this.favorites.delete(id)) this.favorites.add(id);

                saveModes(favoritesKey, [...this.favorites]);
                this.render();

                if (row.hidden) this.search.focus();
            }
        );
    }

    /** Keep the five most recent distinct assistants, newest first. */
    private recordSelection(): void {
        const id = this.select.value;
        this.recent = [id, ...this.recent.filter(
            /** Drop the previous occurrence of the newly selected assistant. */
            value => value !== id
        )].slice(0, 5);
        saveModes(recentKey, this.recent);
        this.syncLabel();
    }

    /** Reflect the selected assistant in the trigger label and prompt placeholder. */
    private syncLabel(): void {
        const option = this.select.selectedOptions[0];
        this.trigger.querySelector("[data-mode-label]")!.textContent = option.dataset.name ?? option.text;
        const prompt = document.querySelector<HTMLTextAreaElement>("[name=Prompt]");

        if (!prompt) return;

        prompt.placeholder = option.value === "General" ? "Message Novaris AI…" : option.dataset.suggestion ?? "";
    }

    /** Apply the category and search query and return to the top of the results. */
    private filter(category: string, query = ""): void {
        this.category = category;
        this.categorySelect.value = category;
        this.search.value = query;

        /** DOM order also determines keyboard navigation through recent selections. */
        const rows = category === "Recent" ? this.recentRows() : this.rows;
        this.results.append(...rows);
        this.render();
        this.results.scrollTop = 0;
    }

    /** Return assistant rows in order of most recent use. */
    private recentRows(): HTMLElement[] {
        return this.recent.map(
            /** Reuse the original row so its button handlers stay attached. */
            id => this.rows.find(
                /** Match the saved ID to the current catalog entry. */
                row => row.dataset.mode === id
            )!
        );
    }

    /** Test category membership or search all assistants by group and visible text. */
    private matches(row: HTMLElement, query: string): boolean {
        const id = row.dataset.mode!;

        if (this.category === "Favorites") return this.favorites.has(id);

        if (this.category === "Recent") return this.recent.includes(id);

        if (this.category !== "All") return row.dataset.group === this.category;

        const text = [row.dataset.group, row.textContent].join(" ").toLowerCase();
        return text.includes(query);
    }

    /** Refresh visible rows, button states, result counts and the empty message. */
    private render(): void {
        const query = this.search.value.trim().toLowerCase();
        let count = 0;

        for (const row of this.rows) {
            const id = row.dataset.mode!;
            row.hidden = !this.matches(row, query);

            if (!row.hidden) count++;
            row.querySelector("[data-choose]")!.setAttribute("aria-pressed", String(id === this.select.value));
            row.querySelector("[data-favorite]")!.setAttribute("aria-pressed", String(this.favorites.has(id)));
        }

        this.updateFilters();
        const title = query ? "Search results" : this.category === "All" ? "All assistants" : this.category;
        this.results.querySelector("[data-results]")!.textContent = `${title} (${count})`;
        const empty = this.results.querySelector<HTMLElement>("[data-empty]")!;
        empty.hidden = count > 0;
        empty.textContent = this.emptyMessage();
    }

    /** Mark the active category and refresh the favorite and recent counts. */
    private updateFilters(): void {
        for (const button of this.filters) {
            const category = button.dataset.category;
            button.setAttribute("aria-pressed", String(category === this.category));
            const count = button.querySelector("small")!;

            if (category === "Favorites") count.textContent = String(this.favorites.size);

            if (category === "Recent") count.textContent = String(this.recent.length);
        }
    }

    /** Explain how to populate the current category or refine an empty search. */
    private emptyMessage(): string {
        if (this.category === "Favorites") return "Select the star beside an assistant to save it here.";

        if (this.category === "Recent") return "Your last five assistant selections will appear here.";
        return "No matching assistants. Try a different name or category.";
    }
}
