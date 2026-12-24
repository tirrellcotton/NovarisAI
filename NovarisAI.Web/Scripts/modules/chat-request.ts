import { confirmDeletion } from "./chat-decisions.js";
import { hasPrompt, initializePromptKeyboard } from "./prompt-keyboard.js";
import { initializeHistoryScroll } from "./history-scroll.js";
import { initializeAttachments, showMessageFiles } from "./attachments.js";

/** Applies syntax highlighting to code blocks in a rendered message. */
type HighlightCodeBlocks = (container: ParentNode) => void;
type ChatElements = NonNullable<ReturnType<typeof findChatElements>>;

interface ChatSubmission {
    promptContent: string;
    userMessage?: HTMLElement;
    responseContent: HTMLElement;
    requestBody: FormData;
}

/** Initializes chat requests when the page contains all required chat elements. */
export function initializeChatRequestState(highlightCodeBlocks: HighlightCodeBlocks): void {
    const elements = findChatElements();

    if (!elements) {
        return;
    }

    new ChatRequestController(elements, highlightCodeBlocks).initialize();
}

/** Finds the chat form, history, and optional validation and clearing controls. */
function findChatElements() {
    const form = document.querySelector<HTMLFormElement>("[data-chat-request-form]");
    const responsePanel = document.querySelector<HTMLElement>("[data-chat-response]");

    if (!form || !responsePanel) {
        return null;
    }

    const controls = findChatFormControls(form);
    const history = responsePanel.querySelector<HTMLElement>("[data-chat-history]");

    if (!controls || !history) {
        return null;
    }

    const clearHistoryForm = document.querySelector<HTMLFormElement>("[data-chat-clear-form]");
    const clearHistoryButton = clearHistoryForm?.querySelector<HTMLButtonElement>("[data-chat-clear]");
    const retryButton = form.querySelector<HTMLButtonElement>("[data-chat-retry]");
    const requestError = form.querySelector<HTMLElement>("[data-chat-request-error]");

    return {
        form, ...controls, responsePanel, history, requestError, retryButton,
        clearHistoryForm, clearHistoryButton
    };
}

/** Finds the required inputs, buttons, and status indicators in the chat form. */
function findChatFormControls(form: HTMLFormElement) {
    const submitButton = form.querySelector<HTMLButtonElement>("[data-chat-submit]");
    const stopButton = form.querySelector<HTMLButtonElement>("[data-chat-stop]");
    const requestStatus = form.querySelector<HTMLElement>("[data-chat-request-status]");
    const submitStatus = submitButton?.querySelector<HTMLElement>(".chat__submit-status");
    const conversationId = form.querySelector<HTMLInputElement>("[data-chat-conversation-id]");
    const prompt = form.querySelector<HTMLTextAreaElement>("[name=Prompt]");

    if (!submitButton || !stopButton || !requestStatus || !submitStatus || !conversationId || !prompt) {
        return null;
    }

    return { submitButton, stopButton, requestStatus, submitStatus, conversationId, prompt };
}

class ChatRequestController {
    private activeRequest: AbortController | undefined;
    private readonly attachments: ReturnType<typeof initializeAttachments>;
    private uploadingMessage?: HTMLElement;
    private retrySubmission?: ChatSubmission;
    private stopRequested = false;
    private responseAcknowledged = false;
    private validationRejected = false;
    private readonly followLatestMessage: () => void;

    /** Creates a controller and initializes history scrolling for its chat elements. */
    constructor(
        private readonly elements: ChatElements,
        private readonly highlightCodeBlocks: HighlightCodeBlocks) {
        this.followLatestMessage = initializeHistoryScroll(elements.history);
        this.attachments = initializeAttachments(elements.form,
            /** Displays attachment validation errors alongside other request errors. */
            message => this.showError(message));
    }

    /** Connects keyboard shortcuts and chat request lifecycle event handlers. */
    initialize(): void {
        const { form, prompt, submitButton, stopButton, clearHistoryForm } = this.elements;
        initializePromptKeyboard(form, prompt, submitButton);
        this.elements.retryButton?.addEventListener("click", /** Retries the last unanswered message. */ () => this.retry());
        this.updateRetryButton();
        stopButton.addEventListener("click", /** Stops the active stream. */ () => this.stopRequest());
        clearHistoryForm?.addEventListener("submit", /** Clears the selected conversation. */ event => this.clearHistory(event));
        form.addEventListener("submit", /** Submits the prompt. */ event => this.submit(event));
        window.addEventListener("pageshow", /** Restores controls after page navigation. */ () => this.resetRequestState());
    }

    /** Aborts the active request and disables repeated stop actions. */
    private stopRequest(): void {
        this.stopRequested = true;

        if (this.responseAcknowledged) {
            this.activeRequest?.abort();
        }
        this.elements.stopButton.disabled = true;
        this.elements.requestStatus.textContent = "Stopping request.";
    }

    /** Restores idle form controls and clears the active request reference. */
    private resetRequestState(): void {
        const { form, submitButton, stopButton, submitStatus, clearHistoryButton } = this.elements;
        this.activeRequest = undefined;
        form.removeAttribute("aria-busy");
        submitButton.disabled = false;
        submitButton.classList.remove("chat__submit--loading");
        submitStatus.hidden = true;
        stopButton.hidden = true;
        this.updateRetryButton();

        if (clearHistoryButton) {
            clearHistoryButton.disabled = false;
        }
    }

    /** Hides the waiting indicator once response content arrives. */
    private markResponseStarted(): void {
        const { submitButton, submitStatus } = this.elements;
        submitButton.classList.remove("chat__submit--loading");
        submitStatus.hidden = true;
    }

    /** Displays a request error beside the chat actions. */
    private showError(message: string): void {
        const { requestError } = this.elements;

        if (requestError) {
            requestError.textContent = message;
        }
    }

    /** Clears the request error before a new operation. */
    private clearError(): void {
        const { requestError } = this.elements;

        if (requestError) {
            requestError.textContent = "";
        }
    }

    /** Appends a plain-text chat message and returns its content element. */
    private appendMessage(role: "user" | "assistant", content: string): HTMLElement {
        const { history } = this.elements;
        const message = document.createElement("article");
        const roleLabel = document.createElement("p");
        const messageContent = document.createElement("div");

        message.className = `chat__message chat__message--${role}`;
        roleLabel.className = "chat__message-role";
        roleLabel.textContent = role === "assistant" ? "Novaris AI" : role;
        messageContent.className = "chat__message-content markdown-content";
        messageContent.textContent = content;

        message.append(roleLabel, messageContent);
        history.append(message);

        return messageContent;
    }

    /** Requests rendered Markdown while preserving plain text if rendering fails. */
    private async renderMarkdown(
        messageContent: HTMLElement,
        markdown: string,
        signal?: AbortSignal): Promise<void> {
        const markdownUrl = this.elements.form.dataset.markdownUrl;

        if (markdownUrl === undefined) {
            return;
        }

        try {
            const response = await fetch(markdownUrl, {
                method: "POST",
                body: this.createMarkdownRequestBody(markdown),
                signal,
                headers: {
                    Accept: "text/html"
                }
            });

            if (!response.ok) {
                return;
            }

            messageContent.dataset.source = markdown;
            this.applyRenderedMarkdown(messageContent, await response.text());
        } catch {
            /** Keep the plain text when rendering fails or the request is stopped. */
        }
    }

    /** Builds a Markdown rendering request with the form's verification token. */
    private createMarkdownRequestBody(markdown: string): FormData {
        const requestBody = new FormData();
        const antiForgeryToken = this.elements.form.querySelector<HTMLInputElement>(
            "input[name=__RequestVerificationToken]");
        requestBody.append("markdown", markdown);

        if (antiForgeryToken !== null) {
            requestBody.append(antiForgeryToken.name, antiForgeryToken.value);
        }
        return requestBody;
    }

    /** Displays server-rendered HTML and highlights its code blocks. */
    private applyRenderedMarkdown(messageContent: HTMLElement, html: string): void {
        messageContent.innerHTML = html;
        messageContent.classList.add("markdown-content--rendered");
        this.highlightCodeBlocks(messageContent);
    }

    /** Synchronizes the conversation field and URL when the server supplies an ID. */
    private updateConversationLocation(id: string | null): void {
        const { conversationId } = this.elements;

        if (id === null) {
            return;
        }

        conversationId.value = id;

        const url = new URL(window.location.href);

        if (id.length === 0) {
            url.searchParams.delete("conversationId");
        } else {
            url.searchParams.set("conversationId", id);
        }
        window.history.replaceState({}, "", url);
    }

    /** Starts request tracking and switches the form to its pending state. */
    private beginRequest(): AbortController {
        this.clearError();
        const controller = new AbortController();
        this.activeRequest = controller;
        this.stopRequested = false;
        this.responseAcknowledged = false;
        this.validationRejected = false;
        this.showRequestPending();
        return controller;
    }

    /** Marks the form busy and displays the waiting controls. */
    private showRequestPending(): void {
        const { form, submitButton, stopButton, requestStatus, submitStatus, clearHistoryButton } = this.elements;
        requestStatus.textContent = "";
        stopButton.hidden = false;
        stopButton.disabled = false;
        form.setAttribute("aria-busy", "true");
        submitButton.disabled = true;
        this.updateRetryButton();

        if (clearHistoryButton) {
            clearHistoryButton.disabled = true;
        }
        submitButton.classList.add("chat__submit--loading");
        submitStatus.hidden = false;
    }

    /** Clears the saved prompt ID so an empty submission cannot retry it. */
    private clearPendingMessage(): void {
        const pending = this.elements.form.querySelector<HTMLInputElement>("[data-pending-message]");

        if (pending) pending.value = "";
    }

    /** Creates optimistic message elements for a new prompt or a saved retry. */
    private prepareMessages(isRetry: boolean): ChatSubmission {
        const { form, responsePanel, prompt } = this.elements;
        responsePanel.hidden = false;
        const previous = isRetry ? this.retrySubmission : undefined;
        const requestBody = previous?.requestBody ?? new FormData(form);
        const research = form.querySelector<HTMLInputElement>("[data-research-mode]");

        if (research) {
            requestBody.set(research.name, research.value);
        }

        const promptContent = previous?.promptContent ?? (isRetry ? "" : prompt.value);
        let userMessage = previous?.userMessage;

        if (isRetry) {
            previous?.responseContent.parentElement?.remove();

            if (!previous) {
                requestBody.delete("Prompt");
                requestBody.delete("Files");
            }
        } else {
            requestBody.delete("PendingMessageId");
            const userMessageContent = this.appendMessage("user", promptContent);
            userMessage = userMessageContent.parentElement ?? undefined;
            this.prepareUpload(userMessageContent);
            void this.renderMarkdown(userMessageContent, promptContent);
        }

        const responseContent = this.appendMessage("assistant", "");
        this.followLatestMessage();

        if (!isRetry || prompt.value === promptContent) {
            prompt.value = "";
        }

        return { promptContent, userMessage, responseContent, requestBody };
    }

    /** Shows the selected filenames and locks the composer while the upload is pending. */
    private prepareUpload(content: HTMLElement): void {
        const names = this.attachments?.names();

        if (!names?.length || !content.parentElement) return;
        this.uploadingMessage = content.parentElement;
        showMessageFiles(content, names);
        this.attachments?.setBusy(true);
        this.elements.prompt.readOnly = true;
    }

    /** Acknowledge only persisted messages so a retry references the saved files once. */
    private acceptMessage(response: Response, requestBody: FormData, id: string): void {
        const pending = this.elements.form.querySelector<HTMLInputElement>("[data-pending-message]");

        const messageId = response.headers.get("X-Pending-Message-Id");

        if (!messageId) return;

        if (pending) pending.value = messageId;
        this.attachments?.setRemaining(response.headers.get("X-Attachment-Remaining"));
        requestBody.set("ConversationId", id);
        requestBody.set("PendingMessageId", messageId);
        requestBody.delete("Prompt");
        requestBody.delete("Files");

        if (!this.uploadingMessage) return;
        this.attachments?.clear();
        this.endUpload();
    }

    /** Releases the pending message reference and restores editing after an upload. */
    private endUpload(): void {
        this.uploadingMessage = undefined;
        this.attachments?.setBusy(false);
        this.elements.prompt.readOnly = false;
    }

    /** Coordinates fetching, streaming, and final rendering of a chat response. */
    private async sendRequest(
        requestBody: FormData,
        responseContent: HTMLElement,
        controller: AbortController): Promise<void> {
        const response = await this.fetchChatResponse(requestBody, controller.signal);
        await readChatResponse(response, responseContent, /** Hides the waiting indicator. */ () => this.markResponseStarted(), controller.signal);
        this.clearPendingMessage();
        this.retrySubmission = undefined;
        await this.finishResponse(responseContent, controller.signal);
    }

    /** Posts the chat form and validates the server's response. */
    private async fetchChatResponse(requestBody: FormData, signal: AbortSignal): Promise<Response> {
        const { form } = this.elements;
        const response = await fetch(form.dataset.streamUrl ?? form.action, {
            method: "POST",
            body: requestBody,
            signal,
            headers: {
                Accept: "application/x-ndjson"
            }
        });

        this.responseAcknowledged = true;
        const id = response.headers.get("X-Conversation-Id");
        this.updateConversationLocation(id);

        if (id) {
            const prompt = requestBody.get("Prompt");
            this.acceptMessage(response, requestBody, id);
            document.dispatchEvent(new CustomEvent("novaris:conversation", {
                detail: { id, prompt }
            }));
        }

        if (!response.ok) {
            this.validationRejected = response.status === 400 && !id && requestBody.has("Prompt");
            const message = await response.text();
            throw new Error(message || "Unable to complete the request.");
        }

        if (this.stopRequested) {
            this.activeRequest?.abort();
            signal.throwIfAborted();
        }

        return response;
    }

    /** Ends streaming controls and renders the completed assistant message. */
    private async finishResponse(responseContent: HTMLElement, signal: AbortSignal): Promise<void> {
        this.elements.stopButton.hidden = true;
        this.activeRequest = undefined;
        await this.renderMarkdown(responseContent, responseContent.textContent ?? "", signal);
    }

    /** Records an unanswered submission and keeps any partial text visible until Retry. */
    private handleRequestError(error: unknown, submission: ChatSubmission): void {
        const { responseContent } = submission;

        if (responseContent.textContent?.trim().length === 0) {
            responseContent.parentElement?.remove();
        }

        if (this.validationRejected) {
            submission.userMessage?.remove();
            this.elements.responsePanel.hidden = this.elements.history.childElementCount === 0;

            if (!this.elements.prompt.value) {
                this.elements.prompt.value = submission.promptContent;
            }
        } else if (this.uploadingMessage) {
            this.attachments?.clear();
        }

        this.endUpload();
        this.retrySubmission = this.validationRejected ? undefined : submission;

        if (this.stopRequested) {
            this.elements.requestStatus.textContent = "Request stopped.";
            return;
        }

        this.showError(error instanceof Error ? error.message : "Unable to complete the request.");
    }

    /** Displays Retry when an unanswered message can be submitted again. */
    private updateRetryButton(): void {
        const { retryButton, form, submitButton } = this.elements;

        if (retryButton) {
            retryButton.hidden = submitButton.disabled || !(
                this.retrySubmission || form.querySelector<HTMLInputElement>("[data-pending-message]")?.value);
        }
    }

    /** Retries a saved message without consuming a separate draft or its attachments. */
    private async retry(): Promise<void> {
        if (this.elements.submitButton.disabled || this.elements.retryButton?.hidden) {
            return;
        }

        await this.executeSubmission(true);
    }

    /** Coordinates history deletion with busy controls, error reporting, and cleanup. */
    private async clearHistory(event: SubmitEvent): Promise<void> {
        const { submitButton, clearHistoryForm, clearHistoryButton } = this.elements;
        event.preventDefault();

        if (submitButton.disabled || !clearHistoryForm || !clearHistoryButton) {
            return;
        }

        const target = event.submitter?.dataset.deleteChat;

        if (target !== undefined && target !== event.submitter?.closest(".history-row")?.querySelector("a")?.dataset.chatId) return;
        const id = target ?? this.elements.conversationId.value;

        if (!await confirmDeletion(id) || submitButton.disabled) return;
        submitButton.disabled = true;
        clearHistoryButton.disabled = true;
        clearHistoryForm.setAttribute("aria-busy", "true");
        this.clearError();

        try {
            await this.deleteConversationHistory(clearHistoryForm, id);

            if (id === this.elements.conversationId.value) this.resetConversation();
            document.dispatchEvent(new CustomEvent("novaris:cleared", { detail: { id } }));
        } catch (error) {
            this.showError(error instanceof Error ? error.message : "Unable to clear conversation history.");
        } finally {
            clearHistoryForm.removeAttribute("aria-busy");
            this.resetRequestState();
        }
    }

    /** Deletes the selected chat using the existing anti-forgery form. */
    private async deleteConversationHistory(form: HTMLFormElement, id: string): Promise<void> {
        const requestBody = new FormData(form);
        requestBody.set("conversationId", id);
        const response = await fetch(form.action, { method: "POST", body: requestBody });

        if (!response.ok) {
            throw new Error("Unable to clear conversation history. Please try again.");
        }
    }

    /** Clears displayed messages and resets the conversation selection and status. */
    private resetConversation(): void {
        const { history, responsePanel, requestStatus, prompt } = this.elements;
        this.clearPendingMessage();
        this.retrySubmission = undefined;
        prompt.value = "";
        this.attachments?.clear();
        this.attachments?.setRemaining("16000");
        history.replaceChildren();
        responsePanel.hidden = true;
        this.updateConversationLocation("");
        requestStatus.textContent = "Chat deleted.";
        prompt.focus();
    }

    /** Intercepts form submission and starts a request when the form is ready. */
    private async submit(event: SubmitEvent): Promise<void> {
        event.preventDefault();

        if (!this.canSubmit()) {
            return;
        }
        const prompt = this.elements.prompt.value;
        const isRetry = !prompt.trim() || (this.retrySubmission?.promptContent === prompt &&
            !this.attachments?.names().length);
        await this.executeSubmission(isRetry);
    }

    /** Checks for a new prompt and a ready form. */
    private canSubmit(): boolean {
        const { form, submitButton, prompt } = this.elements;

        if (!prompt.value.trim() && this.attachments?.names().length) {
            this.showError("Enter a prompt for your attachments.");
            prompt.focus();
            return false;
        }
        return (hasPrompt(form, prompt) || Boolean(this.retrySubmission)) &&
            form.checkValidity() && !submitButton.disabled;
    }

    /** Runs a prepared chat submission and restores controls after success or failure. */
    private async executeSubmission(isRetry: boolean): Promise<void> {
        const controller = this.beginRequest();
        const submission = this.prepareMessages(isRetry);
        const { responseContent, requestBody } = submission;

        try {
            await this.sendRequest(requestBody, responseContent, controller);
        } catch (error) {
            this.handleRequestError(error, submission);
        } finally {
            this.resetRequestState();

            if (this.stopRequested && this.retrySubmission) {
                this.elements.retryButton?.focus();
            }
        }
    }
}

/** Decodes streamed response chunks, reports arriving content, and releases the reader. */
async function readChatResponse(
    response: Response,
    content: HTMLElement,
    onContent: () => void,
    signal: AbortSignal): Promise<void> {
    const reader = response.body?.getReader();

    if (reader === undefined) {
        throw new Error("The browser could not read the streamed response.");
    }

    const decoder = new TextDecoder();
    const append = createStreamAppender(response, content, onContent);

    try {
        while (true) {
            const { done, value } = await reader.read();
            signal.throwIfAborted();

            if (done) {
                append(decoder.decode(), true);
                return;
            }

            append(decoder.decode(value, { stream: true }));
        }
    } finally {
        reader.releaseLock();
    }
}

/** Appends plain text or decodes complete records from a negotiated response stream. */
function createStreamAppender(response: Response, content: HTMLElement, onContent: () => void) {
    const framed = response.headers.get("Content-Type")?.startsWith("application/x-ndjson");
    let buffer = "";

    /** Updates the transcript when the server produces assistant text. */
    function appendText(text: string): void {
        if (!text) return;
        content.textContent += text;
        onContent();
    }

    /** Retains incomplete records until the next network chunk. */
    function append(chunk: string, final = false): void {
        if (!framed) {
            appendText(chunk);
            return;
        }

        const records = (buffer + chunk).split("\n");
        buffer = records.pop() ?? "";

        for (const record of records) {
            const frame = JSON.parse(record) as { text?: string; error?: string };

            if (frame.error !== undefined) {
                throw new Error(frame.error);
            }

            appendText(frame.text ?? "");
        }

        if (final && buffer.length > 0) {
            throw new Error("The response ended unexpectedly.");
        }
    }
    return append;
}
