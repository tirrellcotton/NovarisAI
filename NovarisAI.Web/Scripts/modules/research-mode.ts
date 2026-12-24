interface Server {
    name: string;
    url: string;
    tools: string[];
}

interface ServerPreference extends Server {
    enabled: boolean;
    builtIn: boolean;
}

interface Tool {
    name: string;
    description: string;
}

// Only surface messages from the local discovery action, never raw fetch or parser errors.
class DiscoveryError extends Error {}

function connectionNotice(provider: string, error: unknown): string {
    if (error instanceof DiscoveryError) return provider + " — " + error.message;

    if (error instanceof DOMException && error.name === "TimeoutError") {
        return provider + " — Connection test timed out. Try again later.";
    }

    return provider + " — Could not complete the connection test. Check that Novaris AI is running and try again.";
}

const modes = ["Offline", "Hybrid", "Online"] as const;
type ResearchMode = typeof modes[number];
const storageKey = "novaris-research";
// Leave room for the same nine custom entries as before the catalog expanded.
const maxServers = 18;
const maxTools = 8;

function isMode(value: unknown): value is ResearchMode {
    return modes.some(mode => mode === value);
}

function endpoint(value: string): string | undefined {
    const url = URL.canParse(value) ? new URL(value) : undefined;

    if (!url || url.protocol !== "https:" || url.username || url.password ||
        url.href.includes("?") || url.href.includes("#") || url.href.length > 500) {
        return undefined;
    }

    return url.href;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function readServer(value: unknown): Server | undefined {
    if (!isRecord(value) || typeof value.name !== "string" || typeof value.url !== "string") {
        return undefined;
    }

    const name = value.name.trim();
    const url = endpoint(value.url);

    if (!name || name.length > 48 || !url || !Array.isArray(value.tools)) {
        return undefined;
    }

    const tools = [...new Set(value.tools.filter(
        (tool: unknown): tool is string => typeof tool === "string" && tool.length > 0 && tool.length <= 128
    ))].slice(0, maxTools);
    return tools.length ? { name, url, tools } : undefined;
}

function loadResearchPreferences() {
    let saved: Record<string, unknown> = {};
    let catalog: unknown = [];

    try {
        catalog = JSON.parse(document.querySelector("#mcp-catalog")?.textContent ?? "[]");
        const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
        saved = isRecord(stored) ? stored : {};
    } catch {
        // Storage may be missing, unavailable, or malformed.
    }

    const storedServers: unknown[] = Array.isArray(saved.servers) ? saved.servers : [];
    const servers = new Map<string, ServerPreference>();

    for (const entry of Array.isArray(catalog) ? catalog : []) {
        const server = readServer(entry);

        if (!server) continue;

        const preference = storedServers.find(value => isRecord(value) && value.url === server.url);
        const enabled = isRecord(preference) && preference.enabled === true &&
            server.tools.every(tool => Array.isArray(preference.tools) && preference.tools.includes(tool));
        servers.set(server.url, { ...server, builtIn: true, enabled });
    }

    for (const entry of storedServers) {
        const server = readServer(entry);

        if (servers.size >= maxServers) break;

        if (!server || servers.has(server.url) || !isRecord(entry) || entry.builtIn !== false) continue;

        servers.set(server.url, { ...server, builtIn: false, enabled: entry.enabled === true });
    }

    const mode: ResearchMode = isMode(saved.mode) ? saved.mode : "Offline";
    return { mode, servers: [...servers.values()] };
}

function button(text: string, action: () => void): HTMLButtonElement {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = text;
    element.addEventListener("click", action);
    return element;
}

/** Connects the research selector and server manager to the chat submission field. */
export function initializeResearchMode(): void {
    const field = document.querySelector<HTMLInputElement>("[data-research-mode]");
    const picker = document.querySelector<HTMLElement>("[data-research-picker]");
    const dialog = document.querySelector<HTMLDialogElement>("#mcp-servers");

    if (!field || !picker || !dialog) return;

    const preferences = loadResearchPreferences();
    const trigger = picker.querySelector<HTMLButtonElement>(".research-trigger")!;
    const options = picker.querySelector<HTMLElement>("#research-options")!;
    const label = picker.querySelector<HTMLElement>("[data-research-label]")!;
    const choices = [...options.querySelectorAll<HTMLButtonElement>("[data-research-choice]")];

    function update(): void {
        const { mode, servers } = preferences;
        const enabled = mode === "Offline" ? [] : servers.filter(server => server.enabled);
        field!.value = JSON.stringify({
            mode, servers: enabled.map(({ name, url, tools }) => ({ name, url, tools }))
        });
        label.textContent = mode;

        for (const choice of choices) {
            choice.setAttribute("aria-pressed", String(choice.dataset.researchChoice === mode));
        }
    }

    function persist(): void {
        update();

        try {
            localStorage.setItem(storageKey, JSON.stringify(preferences));
        } catch {
            // The selection still applies until the page closes.
        }
    }

    // The composer scrolls independently and would clip an absolutely positioned menu.
    function positionOptions(): void {
        if (options.hidden) return;

        const bounds = trigger.getBoundingClientRect();
        const left = Math.min(bounds.left, innerWidth - options.offsetWidth - 12);
        options.style.left = Math.max(12, left) + "px";
        options.style.bottom = Math.max(12, innerHeight - bounds.top + 8) + "px";
        options.style.maxHeight = Math.max(96, bounds.top - 20) + "px";
    }

    window.addEventListener("resize", positionOptions);
    picker.closest("form")?.addEventListener("scroll", positionOptions);

    function toggle(show: boolean, restoreFocus = true): void {
        options.hidden = !show;
        trigger.setAttribute("aria-expanded", String(show));

        if (show) {
            positionOptions();
            options.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
        } else if (restoreFocus) {
            trigger.focus();
        }
    }

    const manager = new ServerManager(dialog, preferences.servers, persist);
    trigger.addEventListener("click", () => toggle(options.hidden === true));

    for (const choice of choices) {
        choice.addEventListener("click", () => {
            const mode = choice.dataset.researchChoice;

            if (!isMode(mode)) return;

            preferences.mode = mode;
            persist();
            toggle(false);
        });
    }

    for (const opener of document.querySelectorAll<HTMLButtonElement>("[data-mcp-open]")) {
        opener.hidden = false;
        opener.addEventListener("click", () => {
            const fromPicker = picker.contains(opener);
            toggle(false, fromPicker);
            manager.open(fromPicker ? trigger : opener);
        });
    }

    document.addEventListener("click", event => {
        if (!options.hidden && event.target instanceof Node && !picker.contains(event.target)) {
            toggle(false, false);
        }
    });
    picker.addEventListener("keydown", event => {
        if (event.key === "Escape" && !options.hidden) {
            event.preventDefault();
            toggle(false);
        }
    });
    picker.addEventListener("focusout", event => {
        if (!options.hidden && event.relatedTarget instanceof Node && !picker.contains(event.relatedTarget)) {
            toggle(false, false);
        }
    });
    update();
    picker.hidden = false;
}

class ServerManager {
    private readonly manager: HTMLElement;
    private readonly list: HTMLUListElement;
    private readonly form: HTMLFormElement;
    private readonly add: HTMLButtonElement;
    private readonly title: HTMLElement;
    private readonly status: HTMLElement;
    private readonly error: HTMLElement;
    private readonly review: HTMLFieldSetElement;
    private readonly tools: HTMLElement;
    private readonly submit: HTMLButtonElement;
    private readonly name: HTMLInputElement;
    private readonly url: HTMLInputElement;
    private editing?: ServerPreference;
    private pendingRemove?: ServerPreference;
    private opener?: HTMLElement;
    private discovery?: AbortController;

    constructor(
        private readonly dialog: HTMLDialogElement,
        private readonly servers: ServerPreference[],
        private readonly persist: () => void
    ) {
        this.manager = this.dialog.querySelector<HTMLElement>("[data-mcp-manager]")!;
        this.list = this.dialog.querySelector<HTMLUListElement>("[data-mcp-list]")!;
        this.form = this.dialog.querySelector<HTMLFormElement>("[data-mcp-setup]")!;
        this.add = this.dialog.querySelector<HTMLButtonElement>("[data-mcp-add]")!;
        this.title = this.dialog.querySelector<HTMLElement>("#mcp-title")!;
        this.status = this.dialog.querySelector<HTMLElement>("[data-mcp-status]")!;
        this.error = this.dialog.querySelector<HTMLElement>("[data-mcp-error]")!;
        this.review = this.dialog.querySelector<HTMLFieldSetElement>("[data-mcp-review]")!;
        this.tools = this.dialog.querySelector<HTMLElement>("[data-mcp-tools]")!;
        this.submit = this.dialog.querySelector<HTMLButtonElement>("[data-mcp-submit]")!;
        this.name = this.form.elements.namedItem("Name") as HTMLInputElement;
        this.url = this.form.elements.namedItem("Endpoint") as HTMLInputElement;
        this.add.addEventListener("click", () => this.edit());
        this.dialog.querySelector("[data-mcp-cancel]")?.addEventListener("click", () => this.showList());
        this.form.addEventListener("input", event => {
            if (event.target === this.name || event.target === this.url) this.resetReview();
        });
        this.form.addEventListener("submit", event => {
            event.preventDefault();
            void this.submitServer();
        });
        this.dialog.addEventListener("close", () => {
            this.resetReview();
            this.opener?.focus();
        });
    }

    open(opener: HTMLElement): void {
        this.opener = opener;
        this.showList();
        this.dialog.showModal();
    }

    private showList(message = ""): void {
        this.resetReview();
        this.editing = undefined;
        this.pendingRemove = undefined;
        this.title.textContent = "MCP servers";
        this.form.hidden = true;
        this.manager.hidden = false;
        this.status.textContent = message;
        this.renderServers();

        if (!this.add.disabled) this.add.focus();
        else this.manager.querySelector<HTMLButtonElement>(".mcp-primary")?.focus();
    }

    private renderServers(): void {
        this.list.replaceChildren(...this.servers.map(server => this.serverRow(server)));
        this.add.disabled = this.servers.length >= maxServers;
    }

    private serverRow(server: ServerPreference): HTMLLIElement {
        const row = document.createElement("li");
        const label = document.createElement("label");
        const check = document.createElement("input");
        const details = document.createElement("span");
        const name = document.createElement("strong");
        const info = document.createElement("small");
        check.type = "checkbox";
        check.checked = server.enabled;
        check.addEventListener("change", () => {
            server.enabled = check.checked;
            this.persist();
        });
        name.textContent = server.name;
        info.textContent = server.url;
        details.append(name, info);
        label.append(check, details);
        row.append(label);

        if (server.builtIn) {
            const test = button("Test connection", () => { void this.testBuiltIn(server, test); });
            test.setAttribute("aria-label", "Test connection to " + server.name);
            row.append(test);
        } else {
            const edit = button("Edit", () => this.edit(server));
            const remove = button("Remove", () => this.confirmRemove(server, row));
            edit.setAttribute("aria-label", "Edit " + server.name);
            remove.setAttribute("aria-label", "Remove " + server.name);
            row.append(edit, remove);
        }

        return row;
    }

    private async testBuiltIn(server: ServerPreference, control: HTMLButtonElement): Promise<void> {
        this.resetReview();
        const controller = new AbortController();
        this.discovery = controller;
        control.disabled = true;
        this.status.textContent = "Testing " + server.name + "…";

        try {
            await this.fetchTools(server.url, controller.signal);

            if (!controller.signal.aborted) this.status.textContent = server.name + " connection verified.";
        } catch (error) {
            if (!controller.signal.aborted) {
                this.status.textContent = "";
                this.error.textContent = connectionNotice(server.name, error);
            }
        } finally {
            control.disabled = false;

            if (this.discovery === controller) {
                this.discovery = undefined;
                control.focus();
            }
        }
    }

    private confirmRemove(server: ServerPreference, row: HTMLLIElement): void {
        this.pendingRemove = server;
        this.renderServers();
        const current = this.list.children[this.servers.indexOf(server)] ?? row;
        const actions = document.createElement("div");
        const prompt = document.createElement("p");
        prompt.textContent = "Remove " + server.name + "?";
        const cancel = button("Cancel", () => this.showList());
        const confirm = button("Remove server", () => this.remove(server));
        actions.className = "mcp-confirm";
        actions.append(prompt, cancel, confirm);
        current.append(actions);
        cancel.focus();
    }

    private remove(server: ServerPreference): void {
        if (this.pendingRemove !== server) return;

        this.servers.splice(this.servers.indexOf(server), 1);
        this.persist();
        this.showList(server.name + " removed.");
    }

    private edit(server?: ServerPreference): void {
        this.editing = server;
        this.resetReview();
        this.name.value = server?.name ?? "";
        this.url.value = server?.url ?? "";
        this.title.textContent = server ? "Edit MCP server" : "Add MCP server";
        this.manager.hidden = true;
        this.form.hidden = false;
        this.name.focus();
    }

    private resetReview(): void {
        this.discovery?.abort();
        this.discovery = undefined;
        this.form.removeAttribute("aria-busy");
        this.submit.disabled = false;
        this.review.hidden = true;
        this.tools.replaceChildren();
        this.status.textContent = "";
        this.error.textContent = "";
        this.submit.textContent = "Test connection";
    }

    private async submitServer(): Promise<void> {
        const name = this.name.value.trim();
        const url = endpoint(this.url.value.trim());
        this.error.textContent = "";

        if (!name || !url) {
            this.error.textContent = "Enter a name and a public HTTPS URL without credentials, query parameters, or a fragment.";
            return;
        }

        if (this.servers.some(server => server !== this.editing && server.url === url)) {
            this.error.textContent = "This endpoint is already listed.";
            return;
        }

        if (this.review.hidden) {
            await this.discover(url);
            return;
        }

        this.save(name, url);
    }

    private async discover(url: string): Promise<void> {
        const controller = new AbortController();
        this.discovery = controller;
        this.submit.disabled = true;
        this.form.setAttribute("aria-busy", "true");
        this.status.textContent = "Testing connection…";

        try {
            const tools = await this.fetchTools(url, controller.signal);

            if (!controller.signal.aborted) this.showTools(tools, url);
        } catch (error) {
            if (!controller.signal.aborted) {
                this.status.textContent = "";
                this.error.textContent = connectionNotice(this.name.value.trim(), error);
                this.submit.focus();
            }
        } finally {
            if (this.discovery === controller) {
                this.discovery = undefined;
                this.form.removeAttribute("aria-busy");
                this.submit.disabled = false;

                if (this.review.hidden) this.submit.focus();
            }
        }
    }

    private async fetchTools(url: string, signal: AbortSignal): Promise<Tool[]> {
        const body = new FormData(this.form);
        body.delete("Name");
        body.delete("Endpoint");
        body.set("url", url);
        const response = await fetch(this.dialog.dataset.testUrl!, {
            method: "POST",
            body,
            signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            headers: { Accept: "application/json" }
        });

        if (!response.ok) {
            const failure: unknown = await response.json();

            if (response.status === 400 && isRecord(failure) && typeof failure.message === "string") {
                throw new DiscoveryError(failure.message);
            }

            throw new Error();
        }

        const tools: unknown = await response.json();

        if (!Array.isArray(tools) || tools.length === 0) {
            throw new DiscoveryError("No compatible read-only tool is available. Check the server address.");
        }

        return tools;
    }

    private showTools(tools: Tool[], url: string): void {
        const previous = this.editing?.url === url ? this.editing.tools : [];
        const labels = tools.map(tool => this.toolOption(tool, previous));
        this.tools.replaceChildren(...labels);
        this.review.hidden = false;
        this.status.textContent = "Connection verified.";
        this.submit.textContent = this.editing ? "Save changes" : "Add server";
        this.tools.querySelector("input")?.focus();
    }

    private toolOption(tool: Tool, previous: string[]): HTMLLabelElement {
        const label = document.createElement("label");
        const check = document.createElement("input");
        const text = document.createElement("span");
        const description = document.createElement("small");
        check.type = "checkbox";
        check.value = tool.name;
        check.checked = previous.includes(tool.name);
        text.textContent = tool.name;
        description.textContent = tool.description;
        text.append(description);
        label.append(check, text);
        return label;
    }

    private save(name: string, url: string): void {
        const tools = [...this.tools.querySelectorAll<HTMLInputElement>("input:checked")].map(check => check.value);

        if (tools.length === 0 || tools.length > maxTools) {
            this.error.textContent = "Approve between 1 and " + maxTools + " search tools.";
            return;
        }

        const server = { name, url, tools, enabled: this.editing?.enabled ?? true, builtIn: false };

        if (this.editing) this.servers[this.servers.indexOf(this.editing)] = server;
        else this.servers.push(server);

        this.persist();
        this.showList(name + " saved.");
    }
}
