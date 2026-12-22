/**
 * Runs a page initializer once the DOM is ready.
 * @param callback - Runs immediately if the document has already been parsed.
 */
export function whenDocumentReady(callback: () => void): void {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", callback, { once: true });
        return;
    }

    callback();
}
