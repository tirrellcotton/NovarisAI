// Build the app first, then run with Node and Playwright available on NODE_PATH.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { existsSync, mkdirSync, mkdtempSync } = require('node:fs');
const { createServer } = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const assembly = path.resolve(process.env.NOVARIS_VERIFY_ASSEMBLY ||
    path.join(root, 'bin/Debug/net11.0/NovarisAI.Web.dll'));
const artifacts = path.resolve(root, '../.artifacts/HybridQA');
const modelPrompt = 'Compare local models for coding';
const comparison = [
    'Start with **Qwen Coder 7B** for quick edits. Try the 14B model for larger refactors.',
    '',
    '| Model | Size |',
    '| --- | --- |',
    '| Gemma 4 E2B | 4.6 GB |',
    '| Qwen Coder 7B | 4.7 GB |',
    '| Qwen Coder 14B | 9.0 GB |',
    '',
    'These are disk sizes. Working memory depends on context length.'
].join('\n');

function localOllama(requests) {
    return createServer(async (request, response) => {
        if (request.url !== '/api/chat') return response.writeHead(404).end();
        const body = [];

        for await (const chunk of request) body.push(chunk);
        const payload = JSON.parse(Buffer.concat(body));
        requests.push(payload);
        const prompt = payload.messages.at(-1).content;

        if (prompt.startsWith('Stop ') && requests.filter(item =>
            item.messages.at(-1).content === prompt).length === 1) {
            response.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
            response.flushHeaders();

            if (prompt.startsWith('Stop during reply')) {
                response.write(JSON.stringify({ message: { role: 'assistant', content: 'Partial answer' }, done: false }) + '\n');
            }
            return;
        }

        if (prompt.startsWith('Retry **') && requests.filter(item =>
            item.messages.at(-1).content === prompt).length === 1) {
            return response.writeHead(503).end();
        }
        const content = prompt === modelPrompt ? comparison : 'Example command\n\n```sh\ndotnet build NovarisAI.slnx\n```';

        if (!payload.stream) {
            response.writeHead(200, { 'Content-Type': 'application/json' });
            return response.end(JSON.stringify({ message: { role: 'assistant', content }, done: true }));
        }
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson' });

        for (const part of [content.slice(0, 10), content.slice(10)]) {
            response.write(JSON.stringify({ message: { role: 'assistant', content: part }, done: false }) + '\n');
        }
        response.end('{"done":true}\n');
    }).listen(0, '127.0.0.1');
}

function waitForApp(app) {
    return new Promise((resolve, reject) => {
        let output = '';
        const timer = setTimeout(() => reject(new Error('Novaris startup timed out')), 30000);
        app.once('error', reject);
        app.once('exit', code => {
            clearTimeout(timer);
            reject(new Error('Novaris exited with ' + code));
        });
        app.stdout.on('data', chunk => {
            output += chunk;
            const url = output.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];

            if (!url) return;
            clearTimeout(timer);
            app.stdout.removeAllListeners('data');
            app.stdout.resume();
            resolve(url);
        });
    });
}

async function send(page, prompt) {
    const replies = page.locator('.chat__message--assistant .open-workspace');
    const count = await replies.count();
    await page.locator('textarea[name=Prompt]').fill(prompt);
    await page.locator('[data-chat-submit]').click();
    await replies.nth(count).waitFor();
    await page.waitForURL(/conversationId=\d+/);
}

const modes = [
    ['General', 'gemma4:e2b', [
        ['General', 0.6], ['Brainstorming', 0.8]
    ]],
    ['General', 'phi4', [['Planning', 0.3], ['DecisionMaking', 0.2]]],
    ['Writing', 'gemma4:e2b', [
        ['ProfessionalWriting', 0.5], ['CreativeWriting', 0.9], ['Proofreading', 0.1],
        ['EmailAssistant', 0.5], ['Summarization', 0.2]
    ]],
    ['Writing', 'qwen2.5-coder:7b', [['TechnicalWriting', 0.4]]],
    ['Analysis', 'phi4', [['DataAnalysis', 0.2], ['AnalyticalReasoning', 0.2], ['TechnicalProblemSolving', 0.2]]],
    ['Analysis', 'phi4-mini-reasoning:3.8b', [['Math', 0.2], ['LogicalReasoning', 0.1]]],
    ['Documents', 'phi4', [['DocumentAnalysis', 0.2], ['DocumentComparison', 0.1]]],
    ['Documents', 'gemma4:e2b', [['DocumentSummarization', 0.2], ['InformationExtraction', 0.1]]],
    ['Business', 'phi4', [
        ['BusinessAnalyst', 0.3], ['ProjectManagement', 0.3], ['RequirementsAnalysis', 0.2], ['SwotAnalysis', 0.3]
    ]],
    ['Business', 'gemma4:e2b', [['MeetingNotes', 0.2], ['MarketingAssistant', 0.7]]],
    ['Learning', 'gemma4:e2b', [
        ['PersonalTutor', 0.5], ['StudyGuide', 0.4], ['QuizGenerator', 0.5], ['ExplainConcept', 0.4]
    ]],
    ['Learning', 'phi4', [['ResearchAssistant', 0.2]]],
    ['Development', 'qwen2.5-coder:7b', [
        ['CSharpDeveloper', 0.2], ['Frontend', 0.6], ['PythonDeveloper', 0.2],
        ['UnitTests', 0.2], ['SQL', 0.2], ['Documentation', 0.6]
    ]],
    ['Development', 'qwen2.5-coder:14b', [['CodeReview', 0.2], ['SoftwareArchitecture', 0.2], ['Debugging', 0.1]]]
];

async function openCategory(page, category) {
    await page.locator('.mode-trigger').click();
    const mobile = page.getByRole('combobox', { name: 'Filter assistants' });

    if (await mobile.isVisible()) {
        await mobile.selectOption(category);
        return;
    }
    await page.locator(`#assistant-picker [data-category="${category}"]:visible`).click();
}

async function chooseMode(page, category, preset) {
    await openCategory(page, category);
    const choice = page.locator(`[data-mode="${preset}"] [data-choose]`);
    const name = await choice.locator('strong').innerText();
    const model = await choice.locator('small').innerText();
    await choice.click();
    assert.equal(await page.locator('[data-chat-preset]').inputValue(), preset);
    assert.equal(await page.locator('[data-mode-label]').innerText(), name);
    assert.equal(await page.locator('[data-active-model]').innerText(), model);
}

async function checkActiveModel(page, tag) {
    const names = {
        'gemma4:e2b': 'Gemma 4 E2B',
        'phi4': 'Phi-4',
        'phi4-mini-reasoning:3.8b': 'Phi-4 mini Reasoning',
        'qwen2.5-coder:7b': 'Qwen Coder 7B',
        'qwen2.5-coder:14b': 'Qwen Coder 14B'
    };
    const header = page.locator('[data-active-model]');
    assert.ok(await header.isVisible(), tag);
    assert.equal(await header.innerText(), names[tag], tag);
}

async function checkDefaults(page, requests) {
    const prompts = new Set();

    for (const [category, expected, entries] of modes) {
        for (const [preset, temperature] of entries) {
            await chooseMode(page, category, preset);
            await checkActiveModel(page, expected);
            assert.equal(await page.locator('[data-reasoning]').isVisible(), expected === 'gemma4:e2b', preset);
            await send(page, 'Check ' + preset);
            const request = requests.at(-1);
            assert.equal(request.model, expected, preset);
            assert.equal(request.think, expected === 'gemma4:e2b' ? true : undefined, preset);
            assert.equal(request.options.temperature, temperature, preset);
            const system = request.messages.filter(message => message.role === 'system');
            assert.equal(system.length, 1, preset);
            assert.match(system[0].content, /You are Novaris AI/, preset);
            prompts.add(system[0].content);
        }
    }
    assert.equal(prompts.size, 39);
    assert.match(requests.at(-1).messages[0].content, /root cause analysis/i);
    await chooseMode(page, 'Development', 'SoftwareArchitecture');
    await openCategory(page, 'Recent');
    const recent = page.locator('#assistant-picker [data-mode]:visible');
    assert.deepEqual(await recent.evaluateAll(rows => rows.map(row => row.dataset.mode)),
        ['SoftwareArchitecture', 'Debugging', 'CodeReview', 'Documentation', 'SQL']);
    await page.keyboard.press('Escape');
    console.log('Passed all 39 assistant defaults, temperatures, and distinct system prompts');
}

async function checkPicker(page) {
    const trigger = page.locator('.mode-trigger');
    const picker = page.getByRole('dialog');
    const search = picker.getByRole('searchbox');
    const choices = picker.locator('[data-choose]:visible');
    const favorite = picker.getByRole('button', { name: 'Favorite Professional Writing', exact: true });
    await page.locator('textarea[name=Prompt]').fill('Keep this draft');
    await trigger.press('Enter');
    assert.ok(await search.evaluate(el => el.matches(':focus-visible')));
    await picker.locator('[data-category="All"]').click();
    assert.equal(await choices.count(), 39);
    await search.fill('No such assistant');
    await picker.locator('[data-empty]').waitFor();
    assert.equal(await choices.count(), 0);
    await search.fill('  PROFESSIONAL WRITING  ');
    assert.equal(await choices.count(), 1);
    await favorite.click();
    assert.equal(await favorite.getAttribute('aria-pressed'), 'true');
    await choices.first().press('Enter');
    assert.equal(await page.locator('[data-chat-preset]').inputValue(), 'ProfessionalWriting');
    assert.equal(await page.locator('textarea[name=Prompt]').inputValue(), 'Keep this draft');
    await page.reload();
    await openCategory(page, 'Recent');
    assert.ok(await choices.first().getByText('Professional Writing', { exact: true }).isVisible());
    await picker.locator('[data-category="Favorites"]').click();
    assert.equal(await choices.count(), 1);
    assert.equal(await favorite.getAttribute('aria-pressed'), 'true');
    await favorite.click();
    await picker.locator('[data-empty]').waitFor();
    assert.equal(await choices.count(), 0);
    await picker.locator('[data-category="Writing"]').click();
    await favorite.click();
    await picker.getByRole('button', { name: 'Favorite Email Assistant' }).click();
    await page.keyboard.press('Escape');
    await picker.waitFor({ state: 'hidden' });
    assert.ok(await trigger.evaluate(el => el.matches(':focus')));
    console.log('Passed assistant search, keyboard navigation, draft preservation, favorites and recent selections');
}

async function checkPickerLayouts(page) {
    const picker = page.getByRole('dialog');

    for (const width of [1440, 390]) {
        const height = width === 390 ? 844 : 960;
        await page.setViewportSize({ width, height });

        for (const theme of ['light', 'dark']) {
            if (await page.locator('html').getAttribute('data-theme') !== theme) {
                await page.locator('[data-theme-toggle]').click();
            }
            await page.reload();
            assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
            await page.locator('.mode-trigger').waitFor();
            await page.mouse.move(0, 0);
            const prefix = path.join(artifacts, `assistant-${width}-${theme}`);
            await page.screenshot({ path: prefix + '-welcome.png' });
            await openCategory(page, theme === 'light' ? 'Writing' : 'Business');
            assert.equal(await picker.locator('[data-choose]:visible').count(), 6);
            const box = await picker.boundingBox();
            assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
            assert.ok(await picker.evaluate(el => el.scrollWidth <= el.clientWidth));
            await page.mouse.move(0, 0);
            await page.screenshot({ path: prefix + '-picker.png' });
            await picker.locator('[data-choose]:visible').first().click();
            await checkActiveModel(page, theme === 'light' ? 'gemma4:e2b' : 'phi4');
            console.log('Passed assistant layouts', width, theme);
        }
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.reload();
}

async function checkInvalidMode(page, requests) {
    const count = requests.length;
    const stream = await page.locator('[data-chat-request-form]').getAttribute('data-stream-url');
    await page.locator('[data-chat-preset]').evaluate(select => {
        select.add(new Option('Invalid', '9999', false, true));
    });
    await page.locator('textarea[name=Prompt]').fill('Invalid mode');
    const response = page.waitForResponse(res => res.url().endsWith(stream));
    await page.locator('[data-chat-submit]').click();
    assert.equal((await response).status(), 400);
    await page.locator('[data-chat-request-error]').waitFor();
    assert.equal(await page.locator('[data-chat-request-error]').innerText(), 'Select a supported assistant mode.');
    assert.equal(requests.length, count);
    await page.reload();
}

async function checkBlockedStorage(page, url) {
    await page.addInitScript(() => {
        for (const key of ['localStorage', 'sessionStorage']) {
            Object.defineProperty(window, key, {
                get() { throw new DOMException('Storage blocked', 'SecurityError'); }
            });
        }
    });
    await page.goto(url);
    const prompt = page.locator('textarea[name=Prompt]');
    await prompt.fill('Editable without storage');
    await openCategory(page, 'Learning');
    await page.locator('[data-mode="QuizGenerator"] [data-favorite]').click();
    await page.locator('[data-category="Favorites"]').click();
    await page.locator('[data-mode="QuizGenerator"] [data-choose]').click();
    assert.equal(await page.locator('[data-chat-preset]').inputValue(), 'QuizGenerator');
    assert.equal(await prompt.inputValue(), 'Editable without storage');
    console.log('Passed invalid-mode rejection and blocked browser storage');
}

async function checkHistory(page, requests) {
    await chooseMode(page, 'General', 'General');
    await checkActiveModel(page, 'gemma4:e2b');
    // A stale form must not override the model assigned to General.
    await page.locator('[data-chat-request-form]').evaluate(form => {
        const override = document.createElement('input');
        override.type = 'hidden';
        override.name = 'SelectedModel';
        override.value = 'qwen2.5-coder:7b';
        form.append(override);
    });
    await send(page, modelPrompt);
    assert.equal(requests[0].model, 'gemma4:e2b');
    assert.equal(requests[0].stream, true);
    assert.equal(requests[0].think, true);
    const original = page.url();
    const draft = page.locator('textarea[name=Prompt]');
    await draft.fill('Notes for the comparison');
    const links = page.locator('.recent-list a');
    await links.filter({ hasText: modelPrompt }).waitFor();
    await page.locator('[data-new-chat]:visible').first().click();
    await page.waitForURL(url => !url.searchParams.has('conversationId'));
    await page.locator('.mode-trigger').waitFor();
    assert.equal(await draft.inputValue(), '');
    await draft.fill('Separate new chat');
    await links.filter({ hasText: modelPrompt }).click();
    await page.locator('.mode-trigger').waitFor();
    assert.equal(await draft.inputValue(), 'Notes for the comparison');
    await page.locator('[data-new-chat]:visible').first().click();
    await page.locator('.mode-trigger').waitFor();
    assert.equal(await draft.inputValue(), 'Separate new chat');
    const reasoning = page.getByRole('checkbox', { name: 'Reasoning', exact: true });
    assert.ok(await reasoning.isChecked());
    await reasoning.uncheck();
    await send(page, 'Build the solution');
    assert.equal(requests.at(-1).think, false);
    await page.locator('.chat-search').fill('LOCAL MODELS');
    assert.equal(await page.locator('.recent-list a:visible').count(), 1);
    await links.filter({ hasText: modelPrompt }).click();
    await page.waitForURL(original);
    await page.locator('.mode-trigger').waitFor();
    assert.equal(await draft.inputValue(), 'Notes for the comparison');
    await page.locator('.thread table').waitFor();
    assert.equal(await links.count(), 2);
    await send(page, 'What is the build command?');
    assert.equal(requests.at(-1).think, true);
    assert.equal(await links.count(), 2);
    assert.equal(requests.at(-1).messages.at(-2).content, comparison);
    await page.locator('.chat__message--assistant .open-workspace').first().click();
    await page.locator('[data-panel-preview] table').waitFor();
    await page.getByRole('button', { name: 'Show chart' }).click();
    assert.equal(await page.locator('.comparison-bar').count(), 3);
    assert.equal(await page.locator('.thread table').isVisible(), true);
    await page.getByRole('button', { name: 'Show table' }).click();
    await page.locator('[data-panel-preview] table').waitFor();
    await page.locator('[data-panel-source]').click();
    await page.locator('[data-panel-raw]').waitFor();
    assert.match(await page.locator('[data-panel-raw]').textContent(), /\*\*Qwen Coder 7B\*\*/);
    await page.locator('[data-panel-source]').click();
    await page.locator('[data-panel-expand]').click();
    await page.locator('.workspace[data-view=expanded]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.workspace[data-view=chat]').waitFor();
    await page.reload();
    await page.locator('.thread pre').waitFor();
    await page.locator('button[data-view=split]').click();
    await page.locator('[data-panel-preview] pre').waitFor();
    assert.match(await page.locator('[data-panel-preview] pre').innerText(), /dotnet build NovarisAI\.slnx\b/);
    await page.locator('[data-panel-close]').click();
    return original;
}

async function capture(page, label, view) {
    const mobile = page.viewportSize().width <= 900;
    const control = mobile && view === 'expanded' ? '[data-panel-expand]' : `button[data-view="${view}"]`;
    await page.locator(control).click();
    await page.locator(`.workspace[data-view="${view}"]`).waitFor();
    assert.equal(await page.locator('.thread').isVisible(), view === 'chat' || (view === 'split' && !mobile));
    assert.equal(await page.locator('.workspace-panel').isVisible(), view !== 'chat');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label + ' overflow');
    await page.screenshot({ path: path.join(artifacts, label + '-' + view + '.png') });
}

async function checkReasoningTip(page, width, theme) {
    const checkbox = page.getByRole('checkbox', { name: 'Reasoning', exact: true });
    const tip = page.locator('#reasoning-tip');
    await checkbox.focus();
    await tip.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await tip.isVisible(), false);
    await page.mouse.move(0, 0);
    await checkbox.hover();
    await tip.waitFor();
    const bounds = await tip.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
    await page.screenshot({ path: path.join(artifacts, width + '-' + theme + '-reasoning.png') });
    await page.mouse.move(0, 0);
}

async function checkLayouts(page) {
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });

        for (const theme of ['light', 'dark']) {
            if (await page.locator('html').getAttribute('data-theme') !== theme) {
                await page.locator('[data-theme-toggle]').click();
            }
            await page.reload();
            assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
            await page.locator('.thread pre').waitFor();
            await checkReasoningTip(page, width, theme);
            await page.locator('button[data-view=split]').focus();

            const names = width <= 900 ? ['Chat', 'Response'] : ['Chat', 'Split View', 'Workspace'];
            assert.deepEqual(await page.locator('button[data-view]:visible').count(), names.length);

            for (const name of names) {
                const button = page.getByRole('button', { name, exact: true });
                const tip = button.getByRole('tooltip');
                await page.keyboard.press(name === 'Chat' ? 'Shift+Tab' : 'Tab');
                await tip.waitFor();
                assert.ok(await button.evaluate(el => el.matches(':focus-visible')));
                await page.keyboard.press('Escape');
                assert.equal(await tip.isVisible(), false);
                await button.hover();
                await tip.waitFor();
                const box = await tip.boundingBox();
                assert.ok(box.x >= 0 && box.x + box.width <= width);
                await page.mouse.move(0, 0);
            }
            await page.screenshot({ path: path.join(artifacts, width + '-' + theme + '-tip.png') });
            await capture(page, width + '-' + theme, 'chat');
            await page.locator('.open-workspace').first().click();
            await page.locator('[data-panel-preview] table').waitFor();
            await page.getByRole('button', { name: 'Show chart' }).click();
            await page.locator('.comparison-chart').waitFor();
            await capture(page, width + '-' + theme, 'split');

            if (width === 390) {
                await page.getByRole('button', { name: 'Chat', exact: true }).click();
                await page.getByRole('button', { name: 'Response', exact: true }).click();
                assert.ok(await page.locator('.comparison-chart').isVisible());
            }

            await capture(page, width + '-' + theme, 'expanded');
            await page.locator('[data-panel-close]').click();
            await page.locator('.thread').waitFor();
            console.log('Passed', width, theme);
        }
    }
    await page.locator('[data-sidebar-toggle]:visible').first().click();
    await page.locator('.chat-search').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.chat-search').waitFor({ state: 'hidden' });
}

async function checkStarters(page) {
    const prompt = page.locator('textarea[name=Prompt]');
    const dialog = page.locator('#starter-choice');
    const draft = 'First paragraph.\n\nSecond paragraph.';

    for (const [name, text, mode, expected] of [
        ['Review code', 'Review this code and suggest improvements:', 'CodeReview', 'qwen2.5-coder:14b'],
        ['Plan a project', 'Help me plan a project to ', 'Planning', 'phi4'],
        ['Summarize a document', 'Summarize this document:', 'DocumentSummarization', 'gemma4:e2b'],
        ['Analyze data', 'Analyze this data for trends and outliers:', 'DataAnalysis', 'phi4'],
        ['Improve writing', 'Improve this draft for a professional audience:', 'ProfessionalWriting', 'gemma4:e2b'],
        ['Explain a concept', 'Explain this concept with an example:', 'ExplainConcept', 'gemma4:e2b']
    ]) {
        const button = page.getByRole('button', { name, exact: true });
        await prompt.fill('');
        await button.click();
        assert.equal(await prompt.inputValue(), text);
        assert.equal(await page.locator('[data-chat-preset]').inputValue(), mode);
        await prompt.fill(draft);
        await button.click();
        await dialog.waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await prompt.inputValue(), draft);
        await button.click();
        await dialog.locator('[value=insert]').click();
        await page.locator('textarea[name=Prompt]:focus').waitFor();
        assert.equal(await prompt.inputValue(), text.trimEnd() + '\n\n' + draft);
        await button.click();
        await dialog.locator('[value=replace]').click();
        await page.locator('textarea[name=Prompt]:focus').waitFor();
        assert.equal(await prompt.inputValue(), text);
        await checkActiveModel(page, expected);
        assert.ok(await prompt.evaluate(el => el.matches(':focus')));
    }
}

async function checkUnansweredPrompt(page, requests, action) {
    const prompt = 'Retry **' + action + '**';
    const input = page.locator('textarea[name=Prompt]');
    const submit = page.locator('[data-chat-submit]');
    await input.fill(prompt);
    await submit.click();
    await page.locator('[data-chat-request-error]').waitFor();
    await page.reload();
    const users = page.locator('.chat__message--user');
    const count = await users.count();
    const stale = await page.context().newPage();
    await stale.goto(page.url());
    const attempts = requests.length;
    assert.equal(await input.inputValue(), '');

    if (action === 'Enter') await input.press('Enter');
    else await submit.click();
    await page.locator('.chat__message--assistant:last-child .open-workspace').waitFor();
    assert.equal(requests.length, attempts + 1);
    assert.equal(requests.at(-1).messages.at(-1).content, prompt);
    assert.equal(requests.at(-1).messages.filter(item => item.content === prompt).length, 1);
    assert.equal(await users.count(), count);
    await stale.locator('[data-chat-submit]').click();
    await stale.locator('[data-chat-request-error]').waitFor({ timeout: 7000 });
    await stale.close();
    await submit.click();
    await page.reload();
    assert.equal(await users.count(), count);
    assert.equal(requests.length, attempts + 1);
}

async function checkReplyMotion(page) {
    const labels = page.locator('.chat__message--assistant > .chat__message-role');
    const rotation = label => label.evaluate(el => getComputedStyle(el, '::before').transform);
    const stream = await page.locator('[data-chat-request-form]').getAttribute('data-stream-url');
    const pending = Promise.withResolvers();
    await page.route('**' + stream, async route => {
        await pending.promise;
        await route.continue();
    }, { times: 1 });
    await page.locator('textarea[name=Prompt]').fill('Show the build command');
    await page.locator('[data-chat-submit]').click();
    await page.locator('[data-chat-stop]').waitFor();

    try {
        assert.equal(await rotation(labels.last()), 'none');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        const initial = await rotation(labels.last());
        assert.notEqual(initial, 'none');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.notEqual(await rotation(labels.last()), initial);
        assert.equal(await rotation(labels.first()), 'none');
    } finally {
        pending.resolve();
    }
    await page.locator('.chat__message--assistant:last-child .open-workspace').waitFor();
    await page.locator('[data-chat-submit]').waitFor();
    assert.equal(await rotation(labels.last()), 'none');
}

async function checkSidebarDelete(page) {
    const original = page.url();
    const draft = page.locator('textarea[name=Prompt]');
    await page.locator('[data-new-chat]:visible').first().click();
    await send(page, 'Temporary chat');
    const remove = page.getByRole('button', { name: 'Delete chat: Temporary chat' });
    await remove.hover();
    await page.locator('#chat-sidebar').screenshot({ path: path.join(artifacts, 'delete-chat.png') });
    assert.equal(await remove.evaluate(el => getComputedStyle(el).opacity), '1');
    let dialogs = 0;
    page.on('dialog', async dialog => {
        dialogs++;
        await dialog.dismiss();
    });

    await page.goto(original);
    await draft.fill('Unsent draft');
    await page.locator('.chat-search').fill('Temporary');
    await page.locator('.recent-list a:visible').focus();
    await page.keyboard.press('Tab');
    assert.ok(await remove.evaluate(el => el.matches(':focus-visible')));
    await page.keyboard.press('Enter');
    const dialog = page.locator('#delete-chat');
    await dialog.waitFor();
    assert.equal(await dialog.locator('[data-chat-title]').innerText(), 'Temporary chat');
    assert.ok(await dialog.locator('[value=cancel]').evaluate(el => el.matches(':focus')));
    await page.keyboard.press('Escape');
    assert.equal(await remove.count(), 1);
    await remove.click();
    await dialog.locator('[value=delete]').click();
    await page.getByText('No matching chats').waitFor();
    assert.equal(page.url(), original);
    assert.equal(await draft.inputValue(), 'Unsent draft');
    await page.reload();
    assert.equal(await draft.inputValue(), 'Unsent draft');
    assert.equal(await remove.count(), 0);
    await page.locator('.chat__message--assistant').last().waitFor();

    await page.locator('.history-delete').click();
    await dialog.locator('[value=delete]').click();
    await page.getByText('No saved chats yet').waitFor();
    assert.equal(await page.locator('.chat__message').count(), 0);
    assert.ok(!new URL(page.url()).searchParams.has('conversationId'));
    await page.reload();
    assert.equal(await page.locator('.recent-list a').count(), 0);
    assert.equal(dialogs, 0);
}

async function checkStoppedRetry(page, url, requests, partial) {
    await page.goto(url);
    const title = partial ? 'Stop during reply' : 'Stop before reply';

    if (!partial) {
        await page.locator('input[name=Files]').setInputFiles({
            name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Saved file text')
        });
    }

    await page.locator('textarea[name=Prompt]').fill(title);
    await page.locator('[data-chat-submit]').click();
    await page.waitForURL(/conversationId=\d+/);

    if (partial) await page.getByText('Partial answer').waitFor();
    await page.locator('[data-chat-stop]').click();
    await page.locator('[data-chat-retry]').waitFor();

    if (partial) await page.locator('[data-chat-submit]').click();
    else await page.locator('[data-chat-retry]').click();
    await page.locator('.open-workspace').first().waitFor();
    assert.equal(await page.locator('.chat__message--assistant').count(), 1);
    const calls = requests.filter(item => item.messages.at(-1).content.startsWith(title));
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].messages, calls[1].messages);
    await page.reload();
    assert.equal(await page.locator('.recent-list a').filter({ hasText: title }).count(), 1);
    assert.equal(await page.locator('.chat__message--user').count(), 1);
    assert.equal(await page.locator('.message-files li').count(), partial ? 0 : 1);
    assert.equal(await page.locator('textarea[name=Prompt]').inputValue(), '');
    await page.locator('[data-chat-clear]').click();
    await page.locator('#delete-chat [value=delete]').click();
    await page.waitForURL(location => !location.searchParams.has('conversationId'));
}

async function checkSmallScreens(browser, url) {
    for (const [width, height, colorScheme] of [[320, 640, 'light'], [375, 667, 'dark']]) {
        const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, colorScheme });
        await page.goto(url);
        const starters = page.locator('[data-starter]');
        assert.equal(await starters.count(), 6);
        const bottom = (await page.locator('.chat__form').boundingBox()).y;

        for (const starter of await starters.all()) {
            const box = await starter.boundingBox();
            assert.ok(box.y >= 0 && box.y + box.height <= bottom && box.x >= 0 && box.x + box.width <= width);
        }

        await page.screenshot({ path: path.join(artifacts, width + '-starters.png') });
        await page.locator('[data-attachment-help-trigger]').tap();
        const panel = page.locator('#attachment-limits');
        await panel.waitFor();
        const box = await panel.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height);
        await page.getByRole('button', { name: 'Chat', exact: true }).tap();
        assert.equal(await panel.isVisible(), false);
        await page.setViewportSize({ width, height: 385 });
        await page.locator('textarea[name=Prompt]').fill('Short viewport draft');
        const sendButton = await page.locator('[data-chat-submit]').boundingBox();
        assert.ok(sendButton.y + sendButton.height <= 385);
        await page.close();
    }
}

async function verify(browser, url, requests) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    context.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort());
    await page.goto(url);
    assert.equal(await page.locator('select[data-chat-model], select[name=SelectedModel]').count(), 0);
    await checkActiveModel(page, 'gemma4:e2b');
    await checkPicker(page);
    await checkPickerLayouts(page);
    await checkStarters(page);
    assert.equal(requests.length, 0);
    await page.locator('textarea[name=Prompt]').fill('Keep this draft');
    await page.locator('[data-sidebar-toggle]:visible').click();
    await page.locator('.chat-search').waitFor({ state: 'hidden' });
    await page.locator('[data-sidebar-toggle]:visible').click();
    await page.locator('.chat-search').waitFor();
    await page.locator('button[data-view=split]').click();
    await page.locator('[data-panel-empty]').waitFor();
    await page.locator('[data-panel-close]').click();
    assert.equal(await page.locator('textarea[name=Prompt]').inputValue(), 'Keep this draft');
    const original = await checkHistory(page, requests);
    await checkLayouts(page);
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(original);
    await page.getByRole('button', {name: 'Delete current chat'}).click();
    await page.locator('#delete-chat [value=cancel]').click();
    assert.equal(await page.locator('.recent-list a').count(), 2);
    await page.locator('[data-chat-clear]').click();
    await page.locator('#delete-chat [value=delete]').click();
    await page.waitForURL(location => !location.searchParams.has('conversationId'));
    assert.equal(await page.locator('.recent-list a').count(), 1);
    await page.reload();
    assert.equal(await page.locator('.recent-list a').count(), 1);
    assert.equal(await page.locator('.recent-list a').innerText(), 'Build the solution');
    await page.locator('.recent-list a').first().click();
    await page.locator('.chat__message--assistant').waitFor();
    await checkUnansweredPrompt(page, requests, 'Send');
    await checkUnansweredPrompt(page, requests, 'Enter');
    await checkReplyMotion(page);
    await checkSidebarDelete(page);
    await checkStoppedRetry(page, url, requests, false);
    await checkStoppedRetry(page, url, requests, true);
    await checkSmallScreens(browser, url);
    await checkDefaults(page, requests);
    await checkInvalidMode(page, requests);
    await checkBlockedStorage(page, url);
    assert.deepEqual(errors, []);
    await context.close();
}

async function main() {
    mkdirSync(artifacts, { recursive: true });
    const data = mkdtempSync(path.join(artifacts, 'data-'));
    const requests = [];
    const fixture = localOllama(requests);
    await once(fixture, 'listening');
    const app = spawn('dotnet', [assembly, '--urls', 'http://127.0.0.1:0'], {
        cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
        env: { ...process.env, ASPNETCORE_ENVIRONMENT: 'Development', Novaris__DataDirectory: data,
            Ollama__BaseUrl: 'http://127.0.0.1:' + fixture.address().port }
    });
    let browser;

    try {
        const url = await waitForApp(app);
        assert.ok(existsSync(path.join(data, 'novaris.db')), 'Expected isolated database before sending prompts');
        browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
        await verify(browser, url, requests);
        await require('./attachments.playwright.cjs')(browser, url, requests, send, path.join(data, 'novaris.db'), artifacts);
        await require('./research.playwright.cjs')(browser, url, send, artifacts);
        console.log('Passed workspace checks');
    } finally {
        app.kill();
        fixture.close();
        fixture.closeAllConnections();
        await browser?.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
