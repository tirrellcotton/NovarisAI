// Only surface messages from the local discovery action, never raw fetch or parser errors.
class DiscoveryError extends Error {
}
function connectionNotice(provider, error) {
    if (error instanceof DiscoveryError)
        return provider + " — " + error.message;
    if (error instanceof DOMException && error.name === "TimeoutError") {
        return provider + " — Connection test timed out. Try again later.";
    }
    return provider + " — Could not complete the connection test. Check that Novaris AI is running and try again.";
}
const modes = ["Offline", "Hybrid", "Online"];
const storageKey = "novaris-research";
// Leave room for the same nine custom entries as before the catalog expanded.
const maxServers = 18;
const maxTools = 8;
function isMode(value) {
    return modes.some(mode => mode === value);
}
function endpoint(value) {
    const url = URL.canParse(value) ? new URL(value) : undefined;
    if (!url || url.protocol !== "https:" || url.username || url.password ||
        url.href.includes("?") || url.href.includes("#") || url.href.length > 500) {
        return undefined;
    }
    return url.href;
}
function isRecord(value) {
    return typeof value === "object" && value !== null;
}
function readServer(value) {
    if (!isRecord(value) || typeof value.name !== "string" || typeof value.url !== "string") {
        return undefined;
    }
    const name = value.name.trim();
    const url = endpoint(value.url);
    if (!name || name.length > 48 || !url || !Array.isArray(value.tools)) {
        return undefined;
    }
    const tools = [...new Set(value.tools.filter((tool) => typeof tool === "string" && tool.length > 0 && tool.length <= 128))].slice(0, maxTools);
    return tools.length ? { name, url, tools } : undefined;
}
function loadResearchPreferences() {
    let saved = {};
    let catalog = [];
    try {
        catalog = JSON.parse(document.querySelector("#mcp-catalog")?.textContent ?? "[]");
        const stored = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
        saved = isRecord(stored) ? stored : {};
    }
    catch {
        // Storage may be missing, unavailable, or malformed.
    }
    const storedServers = Array.isArray(saved.servers) ? saved.servers : [];
    const servers = new Map();
    for (const entry of Array.isArray(catalog) ? catalog : []) {
        const server = readServer(entry);
        if (!server)
            continue;
        const preference = storedServers.find(value => isRecord(value) && value.url === server.url);
        const enabled = isRecord(preference) && preference.enabled === true &&
            server.tools.every(tool => Array.isArray(preference.tools) && preference.tools.includes(tool));
        servers.set(server.url, { ...server, builtIn: true, enabled });
    }
    for (const entry of storedServers) {
        const server = readServer(entry);
        if (servers.size >= maxServers)
            break;
        if (!server || servers.has(server.url) || !isRecord(entry) || entry.builtIn !== false)
            continue;
        servers.set(server.url, { ...server, builtIn: false, enabled: entry.enabled === true });
    }
    const mode = isMode(saved.mode) ? saved.mode : "Offline";
    return { mode, servers: [...servers.values()] };
}
function button(text, action) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = text;
    element.addEventListener("click", action);
    return element;
}
/** Connects the research selector and server manager to the chat submission field. */
export function initializeResearchMode() {
    const field = document.querySelector("[data-research-mode]");
    const picker = document.querySelector("[data-research-picker]");
    const dialog = document.querySelector("#mcp-servers");
    if (!field || !picker || !dialog)
        return;
    const preferences = loadResearchPreferences();
    const trigger = picker.querySelector(".research-trigger");
    const options = picker.querySelector("#research-options");
    const label = picker.querySelector("[data-research-label]");
    const choices = [...options.querySelectorAll("[data-research-choice]")];
    function update() {
        const { mode, servers } = preferences;
        const enabled = mode === "Offline" ? [] : servers.filter(server => server.enabled);
        field.value = JSON.stringify({
            mode, servers: enabled.map(({ name, url, tools }) => ({ name, url, tools }))
        });
        label.textContent = mode;
        for (const choice of choices) {
            choice.setAttribute("aria-pressed", String(choice.dataset.researchChoice === mode));
        }
    }
    function persist() {
        update();
        try {
            localStorage.setItem(storageKey, JSON.stringify(preferences));
        }
        catch {
            // The selection still applies until the page closes.
        }
    }
    // The composer scrolls independently and would clip an absolutely positioned menu.
    function positionOptions() {
        if (options.hidden)
            return;
        const bounds = trigger.getBoundingClientRect();
        const left = Math.min(bounds.left, innerWidth - options.offsetWidth - 12);
        options.style.left = Math.max(12, left) + "px";
        options.style.bottom = Math.max(12, innerHeight - bounds.top + 8) + "px";
        options.style.maxHeight = Math.max(96, bounds.top - 20) + "px";
    }
    window.addEventListener("resize", positionOptions);
    picker.closest("form")?.addEventListener("scroll", positionOptions);
    function toggle(show, restoreFocus = true) {
        options.hidden = !show;
        trigger.setAttribute("aria-expanded", String(show));
        if (show) {
            positionOptions();
            options.querySelector("[aria-pressed=true]")?.focus();
        }
        else if (restoreFocus) {
            trigger.focus();
        }
    }
    const manager = new ServerManager(dialog, preferences.servers, persist);
    trigger.addEventListener("click", () => toggle(options.hidden === true));
    for (const choice of choices) {
        choice.addEventListener("click", () => {
            const mode = choice.dataset.researchChoice;
            if (!isMode(mode))
                return;
            preferences.mode = mode;
            persist();
            toggle(false);
        });
    }
    for (const opener of document.querySelectorAll("[data-mcp-open]")) {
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
    dialog;
    servers;
    persist;
    manager;
    list;
    form;
    add;
    title;
    status;
    error;
    review;
    tools;
    submit;
    name;
    url;
    editing;
    pendingRemove;
    opener;
    discovery;
    constructor(dialog, servers, persist) {
        this.dialog = dialog;
        this.servers = servers;
        this.persist = persist;
        this.manager = this.dialog.querySelector("[data-mcp-manager]");
        this.list = this.dialog.querySelector("[data-mcp-list]");
        this.form = this.dialog.querySelector("[data-mcp-setup]");
        this.add = this.dialog.querySelector("[data-mcp-add]");
        this.title = this.dialog.querySelector("#mcp-title");
        this.status = this.dialog.querySelector("[data-mcp-status]");
        this.error = this.dialog.querySelector("[data-mcp-error]");
        this.review = this.dialog.querySelector("[data-mcp-review]");
        this.tools = this.dialog.querySelector("[data-mcp-tools]");
        this.submit = this.dialog.querySelector("[data-mcp-submit]");
        this.name = this.form.elements.namedItem("Name");
        this.url = this.form.elements.namedItem("Endpoint");
        this.add.addEventListener("click", () => this.edit());
        this.dialog.querySelector("[data-mcp-cancel]")?.addEventListener("click", () => this.showList());
        this.form.addEventListener("input", event => {
            if (event.target === this.name || event.target === this.url)
                this.resetReview();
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
    open(opener) {
        this.opener = opener;
        this.showList();
        this.dialog.showModal();
    }
    showList(message = "") {
        this.resetReview();
        this.editing = undefined;
        this.pendingRemove = undefined;
        this.title.textContent = "MCP servers";
        this.form.hidden = true;
        this.manager.hidden = false;
        this.status.textContent = message;
        this.renderServers();
        if (!this.add.disabled)
            this.add.focus();
        else
            this.manager.querySelector(".mcp-primary")?.focus();
    }
    renderServers() {
        this.list.replaceChildren(...this.servers.map(server => this.serverRow(server)));
        this.add.disabled = this.servers.length >= maxServers;
    }
    serverRow(server) {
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
        }
        else {
            const edit = button("Edit", () => this.edit(server));
            const remove = button("Remove", () => this.confirmRemove(server, row));
            edit.setAttribute("aria-label", "Edit " + server.name);
            remove.setAttribute("aria-label", "Remove " + server.name);
            row.append(edit, remove);
        }
        return row;
    }
    async testBuiltIn(server, control) {
        this.resetReview();
        const controller = new AbortController();
        this.discovery = controller;
        control.disabled = true;
        this.status.textContent = "Testing " + server.name + "…";
        try {
            await this.fetchTools(server.url, controller.signal);
            if (!controller.signal.aborted)
                this.status.textContent = server.name + " connection verified.";
        }
        catch (error) {
            if (!controller.signal.aborted) {
                this.status.textContent = "";
                this.error.textContent = connectionNotice(server.name, error);
            }
        }
        finally {
            control.disabled = false;
            if (this.discovery === controller) {
                this.discovery = undefined;
                control.focus();
            }
        }
    }
    confirmRemove(server, row) {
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
    remove(server) {
        if (this.pendingRemove !== server)
            return;
        this.servers.splice(this.servers.indexOf(server), 1);
        this.persist();
        this.showList(server.name + " removed.");
    }
    edit(server) {
        this.editing = server;
        this.resetReview();
        this.name.value = server?.name ?? "";
        this.url.value = server?.url ?? "";
        this.title.textContent = server ? "Edit MCP server" : "Add MCP server";
        this.manager.hidden = true;
        this.form.hidden = false;
        this.name.focus();
    }
    resetReview() {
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
    async submitServer() {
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
    async discover(url) {
        const controller = new AbortController();
        this.discovery = controller;
        this.submit.disabled = true;
        this.form.setAttribute("aria-busy", "true");
        this.status.textContent = "Testing connection…";
        try {
            const tools = await this.fetchTools(url, controller.signal);
            if (!controller.signal.aborted)
                this.showTools(tools, url);
        }
        catch (error) {
            if (!controller.signal.aborted) {
                this.status.textContent = "";
                this.error.textContent = connectionNotice(this.name.value.trim(), error);
                this.submit.focus();
            }
        }
        finally {
            if (this.discovery === controller) {
                this.discovery = undefined;
                this.form.removeAttribute("aria-busy");
                this.submit.disabled = false;
                if (this.review.hidden)
                    this.submit.focus();
            }
        }
    }
    async fetchTools(url, signal) {
        const body = new FormData(this.form);
        body.delete("Name");
        body.delete("Endpoint");
        body.set("url", url);
        const response = await fetch(this.dialog.dataset.testUrl, {
            method: "POST",
            body,
            signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            headers: { Accept: "application/json" }
        });
        if (!response.ok) {
            const failure = await response.json();
            if (response.status === 400 && isRecord(failure) && typeof failure.message === "string") {
                throw new DiscoveryError(failure.message);
            }
            throw new Error();
        }
        const tools = await response.json();
        if (!Array.isArray(tools) || tools.length === 0) {
            throw new DiscoveryError("No compatible read-only tool is available. Check the server address.");
        }
        return tools;
    }
    showTools(tools, url) {
        const previous = this.editing?.url === url ? this.editing.tools : [];
        const labels = tools.map(tool => this.toolOption(tool, previous));
        this.tools.replaceChildren(...labels);
        this.review.hidden = false;
        this.status.textContent = "Connection verified.";
        this.submit.textContent = this.editing ? "Save changes" : "Add server";
        this.tools.querySelector("input")?.focus();
    }
    toolOption(tool, previous) {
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
    save(name, url) {
        const tools = [...this.tools.querySelectorAll("input:checked")].map(check => check.value);
        if (tools.length === 0 || tools.length > maxTools) {
            this.error.textContent = "Approve between 1 and " + maxTools + " search tools.";
            return;
        }
        const server = { name, url, tools, enabled: this.editing?.enabled ?? true, builtIn: false };
        if (this.editing)
            this.servers[this.servers.indexOf(this.editing)] = server;
        else
            this.servers.push(server);
        this.persist();
        this.showList(name + " saved.");
    }
}
