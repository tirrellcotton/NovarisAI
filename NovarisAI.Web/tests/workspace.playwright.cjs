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
    path.join(root, 'bin/Debug/net10.0/NovarisAI.Web.dll'));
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
        if (prompt.startsWith('Retry **') && requests.filter(item =>
            item.messages.at(-1).content === prompt).length === 1) {
            return response.writeHead(503).end();
        }
        const content = prompt === modelPrompt ? comparison : 'Example command\n\n```sh\ndotnet build NovarisAI.sln\n```';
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

async function checkDefaults(page) {
    const mode = page.locator('[data-chat-preset]');
    const model = page.locator('[data-chat-model]');
    assert.equal(await model.inputValue(), 'gemma4:e2b');
    const coding = ['CSharpDeveloper', 'Frontend', 'PythonDeveloper', 'CodeReview',
        'UnitTests', 'SoftwareArchitecture', 'SQL', 'Documentation'];
    for (const [preset, expected] of [
        ...coding.map(name => [name, 'qwen2.5-coder:7b']),
        ['Math', 'phi4-mini-reasoning:3.8b'], ['AnalyticalReasoning', 'phi4'],
        ['TechnicalProblemSolving', 'phi4'], ['General', 'gemma4:e2b']
    ]) {
        await model.selectOption('qwen2.5-coder:14b');
        await mode.selectOption(preset);
        assert.equal(await model.inputValue(), expected, preset);
        assert.equal(await page.locator('[data-reasoning]').isVisible(), expected === 'gemma4:e2b', preset);
        const name = await model.locator('option:checked').innerText();
        assert.ok((await mode.locator('option:checked').innerText()).endsWith('(' + name + ')'), preset);
    }
}

async function checkHistory(page, requests) {
    await page.locator('[data-chat-preset]').selectOption('General');
    assert.equal(await page.locator('[data-chat-model]').inputValue(), 'gemma4:e2b');
    await page.locator('[data-chat-model]').selectOption('qwen2.5-coder:7b');
    await send(page, modelPrompt);
    assert.equal(requests[0].model, 'qwen2.5-coder:7b');
    assert.equal(requests[0].stream, true);
    assert.equal('think' in requests[0], false);
    const original = page.url();
    const links = page.locator('.recent-list a');
    await links.filter({ hasText: modelPrompt }).waitFor();
    await page.locator('[data-new-chat]:visible').first().click();
    await page.waitForURL(url => !url.searchParams.has('conversationId'));
    const reasoning = page.getByRole('checkbox', { name: 'Reasoning', exact: true });
    assert.ok(await reasoning.isChecked());
    await reasoning.uncheck();
    await send(page, 'Build the solution');
    assert.equal(requests.at(-1).think, false);
    await page.locator('.chat-search').fill('LOCAL MODELS');
    assert.equal(await page.locator('.recent-list a:visible').count(), 1);
    await links.filter({ hasText: modelPrompt }).click();
    await page.waitForURL(original);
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
    assert.match(await page.locator('[data-panel-preview] pre').innerText(), /dotnet build NovarisAI.sln/);
    await page.locator('[data-panel-close]').click();
    return original;
}

async function capture(page, label, view) {
    await page.locator(`button[data-view="${view}"]`).click();
    await page.locator(`.workspace[data-view="${view}"]`).waitFor();
    const mobile = page.viewportSize().width <= 900;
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
            await page.locator('[data-chat-model]').focus();
            for (const name of ['Chat', 'Split View', 'Workspace']) {
                const button = page.getByRole('button', { name, exact: true });
                const tip = button.getByRole('tooltip');
                await page.keyboard.press('Tab');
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
    const model = page.locator('[data-chat-model]');
    for (const [name, text, mode] of [
        ['Review code', 'Review this code and suggest improvements:', 'CodeReview'],
        ['Plan a project', 'Help me design the architecture for ', 'SoftwareArchitecture'],
        ['Write docs', 'Write clear documentation for ', 'Documentation']
    ]) {
        const button = page.getByRole('button', { name, exact: true });
        await button.click();
        assert.equal(await prompt.inputValue(), text);
        assert.equal(await page.locator('[data-chat-preset]').inputValue(), mode);
        await prompt.fill(text + 'my draft');
        await model.selectOption('phi4');
        await button.click();
        assert.equal(await prompt.inputValue(), text);
        assert.equal(await model.inputValue(), 'qwen2.5-coder:7b');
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
    await page.getByText('No matching chats').waitFor();
    assert.equal(page.url(), original);
    assert.equal(await draft.inputValue(), 'Unsent draft');
    await page.reload();
    assert.equal(await remove.count(), 0);
    await page.locator('.chat__message--assistant').last().waitFor();

    await page.locator('.history-delete').click();
    await page.getByText('No saved chats yet').waitFor();
    assert.equal(await page.locator('.chat__message').count(), 0);
    assert.ok(!new URL(page.url()).searchParams.has('conversationId'));
    await page.reload();
    assert.equal(await page.locator('.recent-list a').count(), 0);
    assert.equal(dialogs, 0);
}

async function verify(browser, url, requests) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    context.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort());
    await page.goto(url);
    await checkDefaults(page);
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
    await page.locator('[data-chat-clear]').click();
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
