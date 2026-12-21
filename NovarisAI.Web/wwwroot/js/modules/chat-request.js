import { hasPrompt, initializePromptKeyboard } from "./prompt-keyboard.js";
import { initializeHistoryScroll } from "./history-scroll.js";
import { initializeAttachments, showMessageFiles } from "./attachments.js";
/** Initializes chat requests when the page contains all required chat elements. */
export function initializeChatRequestState(highlightCodeBlocks) {
    const elements = findChatElements();
    if (!elements) {
        return;
    }
    new ChatRequestController(elements, highlightCodeBlocks).initialize();
}
/** Finds the chat form, history, and optional validation and clearing controls. */
function findChatElements() {
    const form = document.querySelector("[data-chat-request-form]");
    const responsePanel = document.querySelector("[data-chat-response]");
    if (!form || !responsePanel) {
        return null;
    }
    const controls = findChatFormControls(form);
    const history = responsePanel.querySelector("[data-chat-history]");
    if (!controls || !history) {
        return null;
    }
    const clearHistoryForm = document.querySelector("[data-chat-clear-form]");
    const clearHistoryButton = clearHistoryForm?.querySelector("[data-chat-clear]");
    const requestError = form.querySelector("[data-chat-request-error]");
    return {
        form, ...controls, responsePanel, history, requestError,
        clearHistoryForm, clearHistoryButton
    };
}
/** Finds the required inputs, buttons, and status indicators in the chat form. */
function findChatFormControls(form) {
    const submitButton = form.querySelector("[data-chat-submit]");
    const stopButton = form.querySelector("[data-chat-stop]");
    const requestStatus = form.querySelector("[data-chat-request-status]");
    const submitStatus = submitButton?.querySelector(".chat__submit-status");
    const conversationId = form.querySelector("[data-chat-conversation-id]");
    const prompt = form.querySelector("[name=Prompt]");
    if (!submitButton || !stopButton || !requestStatus || !submitStatus || !conversationId || !prompt) {
        return null;
    }
    return { submitButton, stopButton, requestStatus, submitStatus, conversationId, prompt };
}
class ChatRequestController {
    elements;
    highlightCodeBlocks;
    activeRequest;
    attachments;
    uploadingMessage;
    followLatestMessage;
    /** Creates a controller and initializes history scrolling for its chat elements. */
    constructor(elements, highlightCodeBlocks) {
        this.elements = elements;
        this.highlightCodeBlocks = highlightCodeBlocks;
        this.followLatestMessage = initializeHistoryScroll(elements.history);
        this.attachments = initializeAttachments(elements.form, message => this.showError(message));
    }
    /** Connects keyboard shortcuts and chat request lifecycle event handlers. */
    initialize() {
        const { form, prompt, submitButton, stopButton, clearHistoryForm } = this.elements;
        initializePromptKeyboard(form, prompt, submitButton);
        stopButton.addEventListener("click", /** Stops the active stream. */ () => this.stopRequest());
        clearHistoryForm?.addEventListener("submit", /** Clears the selected conversation. */ /** Clears the selected conversation. */ event => this.clearHistory(event));
        form.addEventListener("submit", /** Submits the prompt. */ /** Submits the prompt. */ event => this.submit(event));
        window.addEventListener("pageshow", /** Restores controls after page navigation. */ () => this.resetRequestState());
    }
    /** Aborts the active request and disables repeated stop actions. */
    stopRequest() {
        this.activeRequest?.abort();
        this.elements.stopButton.disabled = true;
    }
    /** Restores idle form controls and clears the active request reference. */
    resetRequestState() {
        const { form, submitButton, stopButton, submitStatus, clearHistoryButton } = this.elements;
        this.activeRequest = undefined;
        form.removeAttribute("aria-busy");
        submitButton.disabled = false;
        submitButton.classList.remove("chat__submit--loading");
        submitStatus.hidden = true;
        stopButton.hidden = true;
        if (clearHistoryButton) {
            clearHistoryButton.disabled = false;
        }
    }
    /** Hides the waiting indicator once response content arrives. */
    markResponseStarted() {
        const { submitButton, submitStatus } = this.elements;
        submitButton.classList.remove("chat__submit--loading");
        submitStatus.hidden = true;
    }
    /** Displays a request error beside the chat actions. */
    showError(message) {
        const { requestError } = this.elements;
        if (requestError) {
            requestError.textContent = message;
        }
    }
    /** Clears the request error before a new operation. */
    clearError() {
        const { requestError } = this.elements;
        if (requestError) {
            requestError.textContent = "";
        }
    }
    /** Appends a plain-text chat message and returns its content element. */
    appendMessage(role, content) {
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
    async renderMarkdown(messageContent, markdown, signal) {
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
        }
        catch {
            // Keep the plain text when rendering fails or the request is stopped.
        }
    }
    /** Builds a Markdown rendering request with the form's verification token. */
    createMarkdownRequestBody(markdown) {
        const requestBody = new FormData();
        const antiForgeryToken = this.elements.form.querySelector("input[name=__RequestVerificationToken]");
        requestBody.append("markdown", markdown);
        if (antiForgeryToken !== null) {
            requestBody.append(antiForgeryToken.name, antiForgeryToken.value);
        }
        return requestBody;
    }
    /** Displays server-rendered HTML and highlights its code blocks. */
    applyRenderedMarkdown(messageContent, html) {
        messageContent.innerHTML = html;
        messageContent.classList.add("markdown-content--rendered");
        this.highlightCodeBlocks(messageContent);
    }
    /** Synchronizes the conversation field and URL when the server supplies an ID. */
    updateConversationLocation(id) {
        const { conversationId } = this.elements;
        if (id === null) {
            return;
        }
        conversationId.value = id;
        const url = new URL(window.location.href);
        if (id.length === 0) {
            url.searchParams.delete("conversationId");
        }
        else {
            url.searchParams.set("conversationId", id);
        }
        window.history.replaceState({}, "", url);
    }
    /** Starts request tracking and switches the form to its pending state. */
    beginRequest() {
        this.clearError();
        const controller = new AbortController();
        this.activeRequest = controller;
        this.showRequestPending();
        return controller;
    }
    /** Marks the form busy and displays the waiting controls. */
    showRequestPending() {
        const { form, submitButton, stopButton, requestStatus, submitStatus, clearHistoryButton } = this.elements;
        requestStatus.textContent = "";
        stopButton.hidden = false;
        stopButton.disabled = false;
        form.setAttribute("aria-busy", "true");
        submitButton.disabled = true;
        if (clearHistoryButton) {
            clearHistoryButton.disabled = true;
        }
        submitButton.classList.add("chat__submit--loading");
        submitStatus.hidden = false;
    }
    clearPendingMessage() {
        const pending = this.elements.form.querySelector("[data-pending-message]");
        if (pending)
            pending.value = "";
    }
    /** Reuse the saved user message when the composer is empty. */
    prepareMessages() {
        const { form, responsePanel, prompt } = this.elements;
        responsePanel.hidden = false;
        const promptContent = prompt.value;
        const requestBody = new FormData(form);
        if (promptContent.trim()) {
            requestBody.delete("PendingMessageId");
            const userMessageContent = this.appendMessage("user", promptContent);
            this.prepareUpload(userMessageContent);
            void this.renderMarkdown(userMessageContent, promptContent);
        }
        const responseContent = this.appendMessage("assistant", "");
        this.followLatestMessage();
        prompt.value = "";
        return { promptContent, responseContent, requestBody };
    }
    prepareUpload(content) {
        const names = this.attachments?.names();
        if (!names?.length || !content.parentElement)
            return;
        this.uploadingMessage = content.parentElement;
        showMessageFiles(content, names);
        this.attachments?.setBusy(true);
        this.elements.prompt.readOnly = true;
    }
    /** Acknowledge only persisted messages so a retry references the saved files once. */
    acceptMessage(response) {
        const pending = this.elements.form.querySelector("[data-pending-message]");
        if (pending)
            pending.value = response.headers.get("X-Pending-Message-Id") ?? "";
        if (!this.uploadingMessage)
            return;
        this.attachments?.clear();
        this.endUpload();
    }
    endUpload() {
        this.uploadingMessage = undefined;
        this.attachments?.setBusy(false);
        this.elements.prompt.readOnly = false;
    }
    /** Coordinates fetching, streaming, and final rendering of a chat response. */
    async sendRequest(requestBody, responseContent, controller) {
        const response = await this.fetchChatResponse(requestBody, controller.signal);
        await readChatResponse(response, responseContent, /** Hides the waiting indicator. */ () => this.markResponseStarted(), controller.signal);
        this.clearPendingMessage();
        await this.finishResponse(responseContent, controller.signal);
    }
    /** Posts the chat form and validates the server's response. */
    async fetchChatResponse(requestBody, signal) {
        const { form } = this.elements;
        const response = await fetch(form.dataset.streamUrl ?? form.action, {
            method: "POST",
            body: requestBody,
            signal,
            headers: {
                Accept: "text/plain"
            }
        });
        const id = response.headers.get("X-Conversation-Id");
        this.updateConversationLocation(id);
        if (id) {
            this.acceptMessage(response);
            document.dispatchEvent(new CustomEvent("novaris:conversation", {
                detail: { id, prompt: requestBody.get("Prompt") }
            }));
        }
        if (!response.ok) {
            const message = await response.text();
            throw new Error(message || "Unable to complete the request.");
        }
        return response;
    }
    /** Ends streaming controls and renders the completed assistant message. */
    async finishResponse(responseContent, signal) {
        this.elements.stopButton.hidden = true;
        this.activeRequest = undefined;
        await this.renderMarkdown(responseContent, responseContent.textContent ?? "", signal);
    }
    /** Removes empty responses and handles cancellation or displays the request error. */
    handleRequestError(error, responseContent, promptContent, controller) {
        if (responseContent.textContent?.trim().length === 0) {
            responseContent.parentElement?.remove();
        }
        if (this.uploadingMessage) {
            this.uploadingMessage.remove();
            this.endUpload();
            this.elements.prompt.value = promptContent;
            this.elements.responsePanel.hidden = this.elements.history.childElementCount === 0;
        }
        if (controller.signal.aborted) {
            this.restoreStoppedPrompt(promptContent);
            return;
        }
        this.showError(error instanceof Error ? error.message : "Unable to complete the request.");
    }
    /** Announces cancellation and restores the submitted prompt if the input is empty. */
    restoreStoppedPrompt(promptContent) {
        const { requestStatus, prompt } = this.elements;
        requestStatus.textContent = "Request stopped.";
        if (prompt.value.length === 0) {
            prompt.value = promptContent;
        }
        prompt.focus();
    }
    /** Coordinates history deletion with busy controls, error reporting, and cleanup. */
    async clearHistory(event) {
        const { submitButton, clearHistoryForm, clearHistoryButton } = this.elements;
        event.preventDefault();
        if (submitButton.disabled || !clearHistoryForm || !clearHistoryButton) {
            return;
        }
        const target = event.submitter?.dataset.deleteChat;
        if (target !== undefined && target !== event.submitter?.closest(".history-row")?.querySelector("a")?.dataset.chatId)
            return;
        const id = target ?? this.elements.conversationId.value;
        submitButton.disabled = true;
        clearHistoryButton.disabled = true;
        clearHistoryForm.setAttribute("aria-busy", "true");
        this.clearError();
        try {
            await this.deleteConversationHistory(clearHistoryForm, id);
            if (id === this.elements.conversationId.value)
                this.resetConversation();
            document.dispatchEvent(new CustomEvent("novaris:cleared", { detail: { id } }));
        }
        catch (error) {
            this.showError(error instanceof Error ? error.message : "Unable to clear conversation history.");
        }
        finally {
            clearHistoryForm.removeAttribute("aria-busy");
            this.resetRequestState();
        }
    }
    /** Deletes the selected chat using the existing anti-forgery form. */
    async deleteConversationHistory(form, id) {
        const requestBody = new FormData(form);
        requestBody.set("conversationId", id);
        const response = await fetch(form.action, { method: "POST", body: requestBody });
        if (!response.ok) {
            throw new Error("Unable to clear conversation history. Please try again.");
        }
    }
    /** Clears displayed messages and resets the conversation selection and status. */
    resetConversation() {
        const { history, responsePanel, requestStatus, prompt } = this.elements;
        this.clearPendingMessage();
        this.attachments?.clear();
        history.replaceChildren();
        responsePanel.hidden = true;
        this.updateConversationLocation("");
        requestStatus.textContent = "Conversation history cleared.";
        prompt.focus();
    }
    /** Intercepts form submission and starts a request when the form is ready. */
    async submit(event) {
        event.preventDefault();
        if (!this.canSubmit()) {
            return;
        }
        await this.executeSubmission();
    }
    /** Checks for a new or pending prompt and a ready form. */
    canSubmit() {
        const { form, submitButton, prompt } = this.elements;
        if (!prompt.value.trim() && this.attachments?.names().length) {
            this.showError("Enter a prompt for your attachments.");
            prompt.focus();
            return false;
        }
        return hasPrompt(form, prompt) && form.checkValidity() && !submitButton.disabled;
    }
    /** Runs a prepared chat submission and restores controls after success or failure. */
    async executeSubmission() {
        const controller = this.beginRequest();
        const { promptContent, responseContent, requestBody } = this.prepareMessages();
        try {
            await this.sendRequest(requestBody, responseContent, controller);
        }
        catch (error) {
            this.handleRequestError(error, responseContent, promptContent, controller);
        }
        finally {
            this.resetRequestState();
        }
    }
}
/** Decodes streamed response chunks, reports arriving content, and releases the reader. */
async function readChatResponse(response, content, onContent, signal) {
    const reader = response.body?.getReader();
    if (reader === undefined) {
        throw new Error("The browser could not read the streamed response.");
    }
    const decoder = new TextDecoder();
    try {
        while (true) {
            const { done, value } = await reader.read();
            signal.throwIfAborted();
            if (done) {
                content.textContent += decoder.decode();
                return;
            }
            const chunk = decoder.decode(value, { stream: true });
            content.textContent += chunk;
            if (chunk.length > 0) {
                onContent();
            }
        }
    }
    finally {
        reader.releaseLock();
    }
}
