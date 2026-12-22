import assert from "node:assert/strict";
import { test } from "node:test";
import { initializeWorkspacePanel } from "../wwwroot/js/modules/workspace-panel.js";
import { chartData } from "../wwwroot/js/modules/table-chart.js";

test("chart data preserves labels, numeric scale and units, and rejects incomparable values", () => {
    const points = chartData([["A", "0 GB"], ["B", "4.7 GB"]]);
    assert.deepEqual(points.map(p => [p.label, p.value, p.display]), [["A", 0, "0 GB"], ["B", 4.7, "4.7 GB"]]);

    for (const value of ["2 MB", "-1 GB", "1,5 GB", "N/A", ""]) {
        assert.equal(chartData([["A", "4 GB"], ["B", value]]), null);
    }
    assert.equal(chartData([["A", "0"], ["B", "0"]]), null);
    assert.equal(chartData([["A", "1"]]), null);
    assert.equal(chartData(Array(21).fill(["A", "1"])), null);
});

function element() {
    const node = new EventTarget();
    return Object.assign(node, {
        dataset: {},
        querySelectorAll: () => [],
        focus() {},
        setAttribute(name, value) { this[name] = value; },
        click() { this.dispatchEvent(new Event("click")); },
        replaceChildren() { this.children = []; },
        append(...children) { this.children.push(...children); }
    });
}

function setup(t) {
    const replies = [];
    const openButtons = [];
    const history = {
        querySelectorAll: selector => selector === ".open-workspace" ? openButtons : replies
    };
    const fields = new Map();
    const panel = Object.assign(element(), {
        querySelector(selector) {
            if (!fields.has(selector)) fields.set(selector, element());
            return fields.get(selector);
        }
    });
    const template = { content: { firstElementChild: { cloneNode: element } } };
    const workspace = Object.assign(element(), {
        querySelector: selector => selector === ".workspace-panel" ? panel : history
    });
    const split = element();
    split.dataset.view = "split";
    const layoutLabel = element();
    const tooltip = element();
    split.querySelector = selector => selector === "[data-layout-label]" ? layoutLabel : tooltip;
    const media = {
        matches: false,
        addEventListener(_event, listener) { this.changed = listener; }
    };
    globalThis.window = { matchMedia: () => media };
    globalThis.document = Object.assign(element(), {
        querySelector: selector => selector === ".workspace" ? workspace : selector === 'button[data-view="split"]' ? split : template,
        querySelectorAll: () => [split]
    });
    let update;
    globalThis.MutationObserver = class {
        constructor(callback) { update = () => callback([{ target: history }]); }
        observe() {}
    };
    t.after(() => {
        delete globalThis.document;
        delete globalThis.MutationObserver;
        delete globalThis.window;
    });
    initializeWorkspacePanel();

    function completeReply(source, sanitizedText) {
        const response = {
            parentElement: { querySelector: () => response.nextElementSibling },
            dataset: { source },
            cloneNode: () => ({ childNodes: [sanitizedText] }),
            after(button) {
                button.previousElementSibling = response;
                response.nextElementSibling = button;
                openButtons.push(button);
            }
        };
        replies.push(response);
        update();
    }

    return {
        completeReply, openButtons, split, layoutLabel, tooltip, workspace, panel, field: panel.querySelector,
        setNarrow(matches) { media.matches = matches; media.changed(); },
        clear() { replies.length = 0; openButtons.length = 0; update(); }
    };
}

test("split view follows completed replies until a response is pinned, and resets on history clear", t => {
    const ui = setup(t);
    ui.split.click();
    const preview = ui.field("[data-panel-preview]");
    ui.completeReply("**one**", "one");
    ui.completeReply("**two**", "two");
    assert.deepEqual(preview.children, ["two"]);
    ui.openButtons[0].click();
    ui.completeReply("**three**", "three");
    assert.deepEqual(preview.children, ["one"]);
    ui.clear();
    assert.deepEqual(preview.children, []);
    assert.equal(ui.field("[data-panel-empty]").hidden, false);
    assert.equal(ui.field("[data-panel-copy]").disabled, true);
});

test("narrow layouts name and select the response pane, including while expanded", t => {
    const ui = setup(t);
    ui.setNarrow(true);
    assert.equal(ui.split["aria-label"], "Response");
    assert.equal(ui.layoutLabel.textContent, "Response");
    assert.match(ui.tooltip.textContent, /selected response/);

    ui.split.click();
    assert.equal(ui.panel.hidden, false);
    assert.equal(ui.split["aria-pressed"], "true");
    ui.field("[data-panel-expand]").click();
    assert.equal(ui.workspace.dataset.view, "expanded");
    assert.equal(ui.split["aria-pressed"], "true");
    assert.equal(ui.field("[data-panel-expand]")["aria-label"], "Restore response view");

    ui.setNarrow(false);
    assert.equal(ui.layoutLabel.textContent, "Split View");
    assert.equal(ui.split["aria-pressed"], "false");
    assert.equal(ui.field("[data-panel-expand]")["aria-label"], "Restore split view");
});

test("source is literal Markdown and returning to preview uses only the sanitized reply", t => {
    const ui = setup(t);
    const source = "<script>alert(1)</script> **hello**";
    ui.completeReply(source, "hello");
    ui.openButtons[0].click();
    ui.field("[data-panel-source]").click();
    assert.equal(ui.field("[data-panel-raw]").textContent, source);
    ui.field("[data-panel-source]").click();
    assert.deepEqual(ui.field("[data-panel-preview]").children, ["hello"]);
    assert.equal(ui.field("[data-panel-raw]").hidden, true);
});
