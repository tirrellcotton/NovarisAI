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

async function checkHistory(page, requests) {
    await page.locator('[data-chat-preset]').selectOption('Math');
    assert.equal(await page.locator('[data-chat-model]').inputValue(), 'phi4-mini-reasoning:3.8b');
    await page.locator('[data-chat-preset]').selectOption('General');
    await page.locator('[data-chat-model]').selectOption('qwen2.5-coder:7b');
    await send(page, modelPrompt);
    assert.equal(requests[0].model, 'qwen2.5-coder:7b');
    assert.equal(requests[0].stream, true);
    const original = page.url();
    const links = page.locator('.recent-list a');
    await links.filter({ hasText: modelPrompt }).waitFor();
    await page.locator('[data-new-chat]:visible').first().click();
    await page.waitForURL(url => !url.searchParams.has('conversationId'));
    await send(page, 'Build the solution');
    await page.locator('.chat-search').fill('LOCAL MODELS');
    assert.equal(await page.locator('.recent-list a:visible').count(), 1);
    await links.filter({ hasText: modelPrompt }).click();
    await page.waitForURL(original);
    await page.locator('.thread table').waitFor();
    assert.equal(await links.count(), 2);
    await send(page, 'What is the build command?');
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

async function verify(browser, url, requests) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort());
    await page.goto(url);
    await page.locator('[data-starter]').first().click();
    assert.equal(await page.locator('[data-chat-preset]').inputValue(), 'CodeReview');
    await page.locator('textarea[name=Prompt]').fill('Keep this draft');
    await page.locator('[data-starter]').last().click();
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
    page.once('dialog', dialog => dialog.accept());
    await page.locator('[data-chat-clear]').click();
    await page.waitForURL(location => !location.searchParams.has('conversationId'));
    assert.equal(await page.locator('.recent-list a').count(), 1);
    await page.reload();
    assert.equal(await page.locator('.recent-list a').count(), 1);
    assert.equal(await page.locator('.recent-list a').innerText(), 'Build the solution');
    assert.deepEqual(errors, []);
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
