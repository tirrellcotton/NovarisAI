/** Enhance the native grouped select while keeping it as the submitted form field. */
export function initializeAssistantPicker() {
    const dialog = document.querySelector("#assistant-picker");
    const trigger = document.querySelector(".mode-trigger");
    const select = document.querySelector("[data-chat-preset]");
    if (!dialog?.showModal || !trigger || !select)
        return;
    new AssistantPicker(dialog, trigger, select).initialize();
}
function readModes(key, allowed) {
    try {
        const values = JSON.parse(localStorage.getItem(key) ?? "[]");
        if (!Array.isArray(values))
            return [];
        return [...new Set(values.filter(value => allowed.has(value)))];
    }
    catch {
        return [];
    }
}
function saveModes(key, modes) {
    try {
        localStorage.setItem(key, JSON.stringify(modes));
    }
    catch {
        // Keep selections available for this page when storage is blocked.
    }
}
const favoritesKey = "novaris-favorites";
const recentKey = "novaris-recent";
class AssistantPicker {
    dialog;
    trigger;
    select;
    category = "All";
    search;
    categorySelect;
    results;
    rows;
    filters;
    favorites;
    recent;
    constructor(dialog, trigger, select) {
        this.dialog = dialog;
        this.trigger = trigger;
        this.select = select;
        this.search = dialog.querySelector("input");
        this.categorySelect = dialog.querySelector("select");
        this.results = dialog.querySelector(".picker-results");
        this.rows = [...dialog.querySelectorAll("[data-mode]")];
        this.filters = [...dialog.querySelectorAll("[data-category]")];
        const allowed = new Set(this.rows.map(row => row.dataset.mode));
        this.favorites = new Set(readModes(favoritesKey, allowed));
        this.recent = readModes(recentKey, allowed).slice(0, 5);
    }
    /** Keep focus and Escape within the modal, including when Split View is open. */
    initialize() {
        this.dialog.addEventListener("keydown", event => event.stopPropagation());
        this.dialog.querySelector("[data-close]").addEventListener("click", () => this.dialog.close());
        this.trigger.addEventListener("click", () => {
            this.filter("All");
            this.dialog.showModal();
        });
        this.search.addEventListener("input", () => this.filter("All", this.search.value));
        this.bindFilters();
        for (const row of this.rows)
            this.bindRow(row);
        this.select.addEventListener("change", () => this.recordSelection());
        this.syncLabel();
        this.select.hidden = true;
        this.trigger.hidden = false;
    }
    /** Use the same categories for the mobile dropdown and desktop filter buttons. */
    bindFilters() {
        for (const button of this.filters) {
            const category = button.dataset.category;
            this.categorySelect.add(new Option(category === "All" ? "All assistants" : category, category));
            button.addEventListener("click", () => this.filter(category));
        }
        this.categorySelect.addEventListener("change", () => this.filter(this.categorySelect.value));
    }
    bindRow(row) {
        const id = row.dataset.mode;
        row.querySelector("[data-choose]").addEventListener("click", () => {
            this.select.value = id;
            this.select.dispatchEvent(new Event("change"));
            this.dialog.close();
        });
        row.querySelector("[data-favorite]").addEventListener("click", () => {
            if (!this.favorites.delete(id))
                this.favorites.add(id);
            saveModes(favoritesKey, [...this.favorites]);
            this.render();
            if (row.hidden)
                this.search.focus();
        });
    }
    recordSelection() {
        const id = this.select.value;
        this.recent = [id, ...this.recent.filter(value => value !== id)].slice(0, 5);
        saveModes(recentKey, this.recent);
        this.syncLabel();
    }
    syncLabel() {
        const option = this.select.selectedOptions[0];
        this.trigger.querySelector("[data-mode-label]").textContent = option.dataset.name ?? option.text;
        const prompt = document.querySelector("[name=Prompt]");
        if (!prompt)
            return;
        prompt.placeholder = option.value === "General" ? "Message Novaris AI…" : option.dataset.suggestion ?? "";
    }
    filter(category, query = "") {
        this.category = category;
        this.categorySelect.value = category;
        this.search.value = query;
        // DOM order also determines keyboard navigation through recent selections.
        const rows = category === "Recent" ? this.recentRows() : this.rows;
        this.results.append(...rows);
        this.render();
        this.results.scrollTop = 0;
    }
    recentRows() {
        return this.recent.map(id => this.rows.find(row => row.dataset.mode === id));
    }
    matches(row, query) {
        const id = row.dataset.mode;
        if (this.category === "Favorites")
            return this.favorites.has(id);
        if (this.category === "Recent")
            return this.recent.includes(id);
        if (this.category !== "All")
            return row.dataset.group === this.category;
        const text = [row.dataset.group, row.textContent].join(" ").toLowerCase();
        return text.includes(query);
    }
    render() {
        const query = this.search.value.trim().toLowerCase();
        let count = 0;
        for (const row of this.rows) {
            const id = row.dataset.mode;
            row.hidden = !this.matches(row, query);
            if (!row.hidden)
                count++;
            row.querySelector("[data-choose]").setAttribute("aria-pressed", String(id === this.select.value));
            row.querySelector("[data-favorite]").setAttribute("aria-pressed", String(this.favorites.has(id)));
        }
        this.updateFilters();
        const title = query ? "Search results" : this.category === "All" ? "All assistants" : this.category;
        this.results.querySelector("[data-results]").textContent = `${title} (${count})`;
        const empty = this.results.querySelector("[data-empty]");
        empty.hidden = count > 0;
        empty.textContent = this.emptyMessage();
    }
    updateFilters() {
        for (const button of this.filters) {
            const category = button.dataset.category;
            button.setAttribute("aria-pressed", String(category === this.category));
            const count = button.querySelector("small");
            if (category === "Favorites")
                count.textContent = String(this.favorites.size);
            if (category === "Recent")
                count.textContent = String(this.recent.length);
        }
    }
    emptyMessage() {
        if (this.category === "Favorites")
            return "Select the star beside an assistant to save it here.";
        if (this.category === "Recent")
            return "Your last five assistant selections will appear here.";
        return "No matching assistants. Try a different name or category.";
    }
}
