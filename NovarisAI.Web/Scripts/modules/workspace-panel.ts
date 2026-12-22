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
    private needsRender = true;
    private readonly controls = document.querySelectorAll<HTMLButtonElement>("button[data-view]");
    private readonly narrowLayout = window.matchMedia("(max-width: 900px)");

    /** Links the panel to its conversation and the template for opening individual replies. */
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
        this.narrowLayout.addEventListener("change", /** Adapt the same controls when the viewport changes. */
            () => this.updateLayoutControls());
        this.updateLayoutControls();

        for (const control of this.controls) {
            control.addEventListener("mouseenter",
                /** Allows a dismissed hint to reappear when the pointer returns. */
                () => delete control.dataset.dismissed);
            control.addEventListener("focus",
                /** Restores the hint for a new keyboard visit. */
                () => delete control.dataset.dismissed);
            control.addEventListener("click",
                /** Dismisses the hint when applying the chosen layout. */
                () => {
                    control.dataset.dismissed = "";
                    this.setView(control.dataset.view as View);
                });
        }
        this.element("[data-panel-close]").addEventListener("click",
            /** Returns to chat and restores focus. */
            () => this.close());
        this.element("[data-panel-expand]").addEventListener("click",
            /** Switches between full-width and split views. */
            () => {
                this.setView(this.workspace.dataset.view === "expanded" ? "split" : "expanded");
            });
        this.element("[data-panel-copy]").addEventListener("click",
            /** Starts copying without blocking the toolbar. */
            () => void this.copy());
        this.element("[data-panel-source]").addEventListener("click",
            /** Switches the selected reply between Markdown source and preview. */
            () => {
                this.showSource = !this.showSource;
                this.render();
            });
        document.addEventListener("keydown",
            /** Handles Escape only when another control has not already consumed it. */
            event => {
                if (event.key !== "Escape" || event.defaultPrevented) return;
                /** Dismiss visible hints before closing the workspace underneath them. */
                const hints = [...this.controls].filter(
                    /** Includes only visible hints that have yet to be dismissed. */
                    button => button.matches(":is(:hover, :focus-visible):not([data-dismissed])"));

                for (const button of hints) button.dataset.dismissed = "";

                if (!hints.length && !this.panel.hidden) this.close();
            });
        this.observeReplies();
        this.setView("chat");
    }

    /** Names the single response pane and keeps its selected state accurate at narrow widths. */
    private updateLayoutControls(): void {
        const response = document.querySelector<HTMLButtonElement>('button[data-view="split"]');

        if (response) {
            const label = this.narrowLayout.matches ? "Response" : "Split View";
            response.setAttribute("aria-label", label);
            response.querySelector("[data-layout-label]")!.textContent = label;
            response.querySelector('[role="tooltip"]')!.textContent = this.narrowLayout.matches
                ? "Read the selected response. Return to Chat to send another prompt."
                : "Follow the latest reply or keep one open while you chat.";
        }

        this.updatePressedControls();
        this.updateExpandLabel();
    }

    /** Keeps the response toolbar action named for the current layout. */
    private updateExpandLabel(): void {
        const expand = this.element("[data-panel-expand]");
        expand.title = this.workspace.dataset.view === "expanded"
            ? (this.narrowLayout.matches ? "Restore response view" : "Restore split view")
            : "Expand workspace";
        expand.setAttribute("aria-label", expand.title);
    }

    /** Maps the full width response back to its visible Response tab on narrow screens. */
    private updatePressedControls(): void {
        const view = this.workspace.dataset.view;

        for (const control of this.controls) {
            const pressed = control.dataset.view === view ||
                (this.narrowLayout.matches && view === "expanded" && control.dataset.view === "split");
            control.setAttribute("aria-pressed", String(pressed));
        }
    }

    /** Ignore token-by-token text changes until the Markdown renderer marks a reply complete. */
    private observeReplies(): void {
        const observer = new MutationObserver(
            /** Refreshes the selection once per relevant batch of changes. */
            records => {
                if (records.some(
                    /** Detects history changes and replies that have finished rendering. */
                    record => record.target === this.history ||
                        (record.type === "attributes" && (record.target as Element).matches(messageSelector)))) {
                    this.syncReplies();
                }
            });
        observer.observe(this.history, { childList: true, subtree: true, attributeFilter: ["class"] });
    }

    /** Adds controls to completed replies and follows the latest reply unless a pin is still valid. */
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

    /** Adds a button beside the reply so it can stay open during follow-up questions. */
    private attachButton(reply: HTMLElement): void {
        const button = this.template.content.firstElementChild!.cloneNode(true) as HTMLButtonElement;
        button.addEventListener("click",
            /** Pins the reply and moves focus into the split workspace. */
            () => {
                this.pinned = reply;
                this.syncReplies();
                this.setView("split");
                this.element(".workspace-panel__body").focus();
            });
        reply.after(button);
    }

    /** Applies the requested layout and releases any pinned reply when returning to chat. */
    private setView(view: View): void {
        this.workspace.dataset.view = view;
        this.panel.hidden = view === "chat";

        if (this.panel.hidden && !this.narrowLayout.matches) this.pinned = undefined;

        this.updatePressedControls();
        this.updateExpandLabel();
        this.syncReplies();

        if (this.needsRender && !this.panel.hidden) this.renderContent();
        this.updateButtons();
    }

    /** Marks the reply currently visible in the workspace as pressed. */
    private updateButtons(): void {
        for (const button of this.history.querySelectorAll(".open-workspace")) {
            const active = !this.panel.hidden && button.previousElementSibling === this.selected;
            button.setAttribute("aria-pressed", String(active));
        }
    }

    /** Returns focus to the pinned reply’s button or the chat view control. */
    private close(): void {
        const trigger = this.pinned?.nextElementSibling as HTMLElement | undefined;
        this.pinned = undefined;
        this.setView("chat");
        (trigger ?? document.querySelector<HTMLElement>('button[data-view="chat"]'))?.focus();
    }

    /** Returns the selected reply’s Markdown, falling back to its visible text or an empty string. */
    private markdown(): string {
        return this.selected?.dataset.source ?? this.selected?.textContent ?? "";
    }

    /** Resets scrolling and feedback before refreshing the selected reply and toolbar. */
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

    /** Clears stale content and displays the selected source or preview when the panel is open. */
    private renderContent(): void {
        const preview = this.element("[data-panel-preview]");
        const raw = this.element("[data-panel-raw]");
        preview.hidden = !this.selected || this.showSource;
        raw.hidden = !this.selected || !this.showSource;
        preview.replaceChildren();
        raw.textContent = raw.hidden || this.panel.hidden ? "" : this.markdown();

        this.needsRender = Boolean(this.panel.hidden);

        if (this.needsRender) return;

        if (!preview.hidden && this.selected) {
            /** Only clone the sanitized, highlighted DOM. Raw Markdown is always literal text. */
            const fragment = this.selected.cloneNode(true) as HTMLElement;
            preview.append(...fragment.childNodes);
            addTableCharts(preview);
        }
    }

    /** Copies the reply as Markdown and reports whether manual copying is needed. */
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
