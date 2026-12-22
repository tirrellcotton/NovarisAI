import assert from "node:assert/strict";
import { test } from "node:test";
import { initializeConversationList } from "../wwwroot/js/modules/conversation-list.js";

function setup(t) {
    const links = [];
    const search = Object.assign(new EventTarget(), { value: "" });
    const empty = {};
    const today = {
        after({ link }) {
            link.remove();
            links.unshift(link);
        }
    };
    const selectors = { ".chat-search": search, "h2": today, ".history-empty": empty };
    const root = {
        dataset: { chatUrl: "/app/" },
        querySelectorAll: selector => selector === "section" ? [root] : links,
        querySelector(selector) {
            if (selector === "[aria-current]") return links.find(link => link.current);

            if (selector === "a:not([hidden])") return links.find(link => !link.hidden);

            if (selector.startsWith("a[data-chat-id=")) {
                return links.find(link => selector === `a[data-chat-id="${link.dataset.chatId}"]`);
            }
            return selectors[selector];
        }
    };
    globalThis.document = Object.assign(new EventTarget(), {
        baseURI: "http://localhost/app/",
        querySelector: selector => selector === "#conversation-list" ? root : null,
        createElement: () => ({
            dataset: {},
            replaceWith(row) { this.row = row; },
            closest() { return this.row; },
            append(link) { this.link = link; },
            contains(target) { return target === this.link; },
            setAttribute(name, value) { if (name === "aria-current") this.current = value; },
            removeAttribute(name) { if (name === "aria-current") delete this.current; },
            remove() { if (this.link) this.link.remove(); else if (links.includes(this)) links.splice(links.indexOf(this), 1); }
        })
    });
    t.after(() => delete globalThis.document);
    initializeConversationList();
    const notify = (id, prompt) => {
        const name = prompt === undefined ? "novaris:cleared" : "novaris:conversation";
        document.dispatchEvent(new CustomEvent(name, { detail: { id, prompt } }));
    };
    return { links, search, empty, root, notify };
}

test("follow-ups move the original title to the top and deletion preserves the other chat", t => {
    const { notify, links } = setup(t);
    notify("1", "<b>First</b>");
    notify("2", "Second");
    notify("1", "Follow-up");
    assert.deepEqual(links.map(link => link.textContent), ["<b>First</b>", "Second"]);
    assert.equal(links[0].href, "http://localhost/app/?conversationId=1");
    assert.deepEqual(links.map(link => link.current), ["page", undefined]);
    notify("1");
    assert.deepEqual(links.map(link => link.textContent), ["Second"]);
});

test("filtering hides empty groups and applies to newly saved conversations", t => {
    const { notify, links, root, search, empty } = setup(t);
    notify("1", "Lake");
    search.value = "  Pine ";
    search.dispatchEvent(new Event("input"));
    assert.equal(root.hidden, true);
    assert.equal(empty.hidden, false);
    notify("2", "A pine tree");
    assert.equal(root.hidden, false);
    assert.deepEqual(links.map(link => link.hidden), [false, true]);
    assert.equal(empty.hidden, true);
});
