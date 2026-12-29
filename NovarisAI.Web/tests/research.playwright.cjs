const assert = require('node:assert/strict');
const path = require('node:path');

async function checkSelector(page, artifacts, theme) {
    const trigger = page.locator('.research-trigger');
    assert.equal(await trigger.locator('[data-research-label]').innerText(), 'Offline');
    await trigger.click();
    assert.ok(await page.locator('#chat-form').evaluate(form => form.scrollWidth <= form.clientWidth));
    await page.screenshot({ path: path.join(artifacts, 'research-' + theme + '.png') });
    await page.keyboard.press('Escape');
    assert.ok(await trigger.evaluate(element => element === document.activeElement));
    await trigger.click();
    await page.click('[data-research-choice="Hybrid"]');
    await page.reload();
    assert.equal(await trigger.locator('[data-research-label]').innerText(), 'Hybrid');
    await trigger.click();
    await page.click('#research-options [data-mcp-open]');
    await page.screenshot({ path: path.join(artifacts, 'servers-' + theme + '.png') });
    const list = page.locator('[data-mcp-list]');
    assert.equal(await list.locator('input:checked').count(), 0);
    const names = await list.locator('strong').allTextContents();
    assert.equal(names.length, 9);

    for (const provider of ['Microsoft Learn', 'Open-Meteo', 'Cloudflare', 'Exa Web Search', 'Wikipedia',
        'Wikidata', 'OpenAI Docs', 'arXiv', 'Hacker News']) {
        assert.ok(names.some(name => name.includes(provider)), provider);
    }

    const last = list.getByRole('checkbox', { name: /Hacker News/ });
    await last.check();
    await page.reload();
    const saved = JSON.parse(await page.inputValue('[name=Research]'));
    assert.deepEqual(saved.servers.map(server => server.tools), [['hn_search_content']]);
    await trigger.click();
    await page.click('#research-options [data-mcp-open]');
    await last.uncheck();
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
}

async function checkProviderNotice(page) {
    const route = '**/Home/DiscoverMcp';
    const control = page.getByRole('button', { name: 'Test connection to Exa Web Search' });
    const alert = page.locator('[data-mcp-error]');
    await page.route(route, request => request.fulfill({
        status: 400, json: { message: 'Rate limit reached (HTTP 429). Try again later or choose another provider.' }
    }), { times: 1 });
    await control.click();
    await alert.waitFor({ state: 'visible' });
    assert.match(await alert.innerText(), /Exa Web Search.*429.*Try again later/);
    await page.route(route, request => request.fulfill({
        status: 502, contentType: 'text/plain', body: 'private upstream diagnostics'
    }), { times: 1 });
    await control.click();
    await alert.waitFor({ state: 'visible' });
    assert.match(await alert.innerText(), /Exa Web Search.*Could not complete/);
    assert.doesNotMatch(await alert.innerText(), /private upstream diagnostics/);
}

async function checkCustomServer(page) {
    await page.click('[data-mcp-add]');
    await page.fill('[name=Name]', 'Example docs');
    await page.fill('[name=Endpoint]', 'https://127.0.0.1/mcp');
    const rejected = page.waitForResponse(response => response.url().endsWith('/Home/DiscoverMcp'));
    await page.click('[data-mcp-submit]');
    assert.equal((await rejected).status(), 400);
    await page.locator('[data-mcp-error]').waitFor({ state: 'visible' });
    assert.match(await page.locator('[data-mcp-error]').innerText(), /Example docs.*public HTTPS/);
    await page.route('**/Home/DiscoverMcp', route => route.fulfill({
        json: [{ name: 'search', description: 'Documentation search' }]
    }));
    await page.fill('[name=Endpoint]', 'https://docs.example.org/mcp');
    await page.click('[data-mcp-submit]');
    await page.locator('[data-mcp-tools] input').waitFor();
    await page.click('[data-mcp-submit]');
    assert.match(await page.locator('[data-mcp-error]').innerText(), /Approve/);
    await page.check('[data-mcp-tools] input');
    await page.click('[data-mcp-submit]');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.reload();
    const settings = JSON.parse(await page.inputValue('[name=Research]'));
    assert.deepEqual(settings.servers, [{ name: 'Example docs', url: 'https://docs.example.org/mcp', tools: ['search'] }]);
    await page.click('.research-trigger');
    await page.click('[data-research-choice="Offline"]');
    assert.deepEqual(JSON.parse(await page.inputValue('[name=Research]')).servers, []);
}

module.exports = async function verifyResearch(browser, url, send, artifacts) {
    for (const [theme, width] of [['light', 1440], ['dark', 390]]) {
        const page = await browser.newPage({ colorScheme: theme, viewport: { width, height: 900 }, reducedMotion: 'reduce' });
        page.setDefaultTimeout(6000);
        await page.route('https://**', route => route.abort());
        await page.goto(url);
        await checkSelector(page, artifacts, theme);
        await checkProviderNotice(page);
        await checkCustomServer(page);
        await page.close();
    }

    const page = await browser.newPage();
    await page.goto(url);
    const token = await page.locator('#chat-form [name=__RequestVerificationToken]').inputValue();
    const response = await page.request.post(url + '/Home/RenderMarkdown', {
        form: { __RequestVerificationToken: token, markdown: '![remote](https://example.org/image.png)' }
    });
    assert.ok(response.ok());
    assert.doesNotMatch(await response.text(), /<img/i);
    await page.click('.research-trigger');
    await page.click('[data-research-choice="Online"]');
    await send(page, 'Check the latest documentation');
    await page.reload();
    assert.match(await page.locator('.chat__message--assistant').last().innerText(),
        /Local answer.*Exa Web Search.*No matching server is enabled/);
    await page.close();
};
