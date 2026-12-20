import { addTableCharts } from "./table-chart.js";

type View = "chat" | "split" | "expanded";

const messageSelector = ".chat__message--assistant > .chat__message-content.markdown-content--rendered";

/** Connects the response workspace to completed assistant messages in this conversation. */
export function initializeWorkspacePanel(): void {
    const workspace = document.querySelector<HTMLElement>(".workspace");
    const panel = workspace?.querySelector<HTMLElement>(".workspace-panel");
    const history = workspace?.querySelector<HTMLElement>("[data-chat-history]");
    const template = document.querySelector<HTMLTemplateElement>("#open-workspace");
    if (!workspace || !panel || !history || !template) return;

    new ResponsePanel(workspace, panel, history, template).initialize();
}

class ResponsePanel {
    private pinned?: HTMLElement;
    private selected?: HTMLElement;
    private showSource = false;
    private readonly controls = document.querySelectorAll<HTMLButtonElement>("button[data-view]");

    constructor(
        private readonly workspace: HTMLElement,
        private readonly panel: HTMLElement,
        private readonly history: HTMLElement,
        private readonly template: HTMLTemplateElement
    ) {}

    /** The panel partial and this controller share the same required elements. */
    private element<T extends HTMLElement = HTMLElement>(selector: string): T {
        return this.panel.querySelector<T>(selector)!;
    }

    /** Wires the toolbar, keyboard dismissal and the initial conversation. */
    initialize(): void {
        for (const control of this.controls) {
            control.addEventListener("mouseenter", () => delete control.dataset.dismissed);
            control.addEventListener("focus", () => delete control.dataset.dismissed);
            control.addEventListener("click", () => {
                control.dataset.dismissed = "";
                this.setView(control.dataset.view as View);
            });
        }
        this.element("[data-panel-close]").addEventListener("click", () => this.close());
        this.element("[data-panel-expand]").addEventListener("click", () => {
            this.setView(this.workspace.dataset.view === "expanded" ? "split" : "expanded");
        });
        this.element("[data-panel-copy]").addEventListener("click", () => void this.copy());
        this.element("[data-panel-source]").addEventListener("click", () => {
            this.showSource = !this.showSource;
            this.render();
        });
        document.addEventListener("keydown", event => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            // Dismiss visible hints before closing the workspace underneath them.
            const hints = [...this.controls].filter(button =>
                button.matches(":is(:hover, :focus-visible):not([data-dismissed])"));
            for (const button of hints) button.dataset.dismissed = "";
            if (!hints.length && !this.panel.hidden) this.close();
        });
        this.observeReplies();
        this.setView("chat");
    }

    /** Ignore token-by-token text changes until the Markdown renderer marks a reply complete. */
    private observeReplies(): void {
        const observer = new MutationObserver(records => {
            if (records.some(record => record.target === this.history ||
                (record.type === "attributes" && (record.target as Element).matches(messageSelector)))) {
                this.syncReplies();
            }
        });
        observer.observe(this.history, { childList: true, subtree: true, attributeFilter: ["class"] });
    }

    private syncReplies(): void {
        const replies = Array.from(this.history.querySelectorAll<HTMLElement>(messageSelector));
        for (const reply of replies) {
            if (!reply.parentElement?.querySelector(":scope > .open-workspace")) this.attachButton(reply);
        }
        if (this.pinned && !replies.includes(this.pinned)) this.pinned = undefined;
        const next = this.pinned ?? replies.at(-1);
        if (next !== this.selected) {
            this.selected = next;
            this.showSource = false;
            this.render();
        }
    }

    private attachButton(reply: HTMLElement): void {
        const button = this.template.content.firstElementChild!.cloneNode(true) as HTMLButtonElement;
        button.addEventListener("click", () => {
            this.pinned = reply;
            this.syncReplies();
            this.setView("split");
            this.element(".workspace-panel__body").focus();
        });
        reply.after(button);
    }

    private setView(view: View): void {
        const wasHidden = this.panel.hidden;
        this.workspace.dataset.view = view;
        this.panel.hidden = view === "chat";
        if (this.panel.hidden) this.pinned = undefined;
        for (const control of this.controls) {
            control.setAttribute("aria-pressed", String(control.dataset.view === view));
        }
        const expand = this.element("[data-panel-expand]");
        expand.title = view === "expanded" ? "Restore split view" : "Expand workspace";
        expand.setAttribute("aria-label", expand.title);
        this.syncReplies();
        if (wasHidden && !this.panel.hidden) this.renderContent();
        this.updateButtons();
    }

    private updateButtons(): void {
        for (const button of this.history.querySelectorAll(".open-workspace")) {
            const active = !this.panel.hidden && button.previousElementSibling === this.selected;
            button.setAttribute("aria-pressed", String(active));
        }
    }

    private close(): void {
        const trigger = this.pinned?.nextElementSibling as HTMLElement | undefined;
        this.setView("chat");
        (trigger ?? document.querySelector<HTMLElement>('button[data-view="chat"]'))?.focus();
    }

    private markdown(): string {
        return this.selected?.dataset.source ?? this.selected?.textContent ?? "";
    }

    private render(): void {
        this.element("[data-panel-empty]").hidden = !!this.selected;
        this.element<HTMLButtonElement>("[data-panel-source]").disabled = !this.selected;
        this.element<HTMLButtonElement>("[data-panel-copy]").disabled = !this.selected;
        this.element("[data-panel-source] span").textContent = this.showSource ? "Preview" : "Source";
        this.element(".workspace-panel__status").textContent = "";
        this.element(".workspace-panel__body").scrollTop = 0;
        this.renderContent();
        this.updateButtons();
    }

    private renderContent(): void {
        const preview = this.element("[data-panel-preview]");
        const raw = this.element("[data-panel-raw]");
        preview.hidden = !this.selected || this.showSource;
        raw.hidden = !this.selected || !this.showSource;
        preview.replaceChildren();
        raw.textContent = raw.hidden || this.panel.hidden ? "" : this.markdown();
        if (this.panel.hidden) return;
        if (!preview.hidden && this.selected) {
            // Only clone the sanitized, highlighted DOM. Raw Markdown is always literal text.
            const fragment = this.selected.cloneNode(true) as HTMLElement;
            preview.append(...fragment.childNodes);
            addTableCharts(preview);
        }
    }

    private async copy(): Promise<void> {
        const status = this.element(".workspace-panel__status");
        try {
            await navigator.clipboard.writeText(this.markdown());
            status.textContent = "Markdown copied";
        } catch {
            status.textContent = "Copy unavailable. Select the source and copy it manually.";
        }
    }
}
