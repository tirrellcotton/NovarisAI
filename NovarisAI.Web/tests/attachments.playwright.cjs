const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { officeFixtures, invalidOfficeFixtures } = require('./document-fixtures.cjs');

const textFile = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });

async function pdfFile(browser, text) {
    const page = await browser.newPage();

    try {
        await page.setContent('<p>' + text + '</p>');
        return { name: 'notes.pdf', mimeType: 'application/pdf', buffer: await page.pdf() };
    } finally {
        await page.close();
    }
}

async function checkSelection(page, artifacts) {
    const input = page.getByLabel('Attach files', { exact: true });
    const chips = page.locator('[data-attachment-list] li');
    await input.setInputFiles(textFile('remove.py', '123'));
    await page.locator('.composer').evaluate(target => {
        const data = new DataTransfer();
        data.items.add(new File(['sample'], 'dropped.csv'));
        target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true }));
    });
    assert.equal(await chips.count(), 2);

    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });

        for (const theme of ['light', 'dark']) {
            if (await page.locator('html').getAttribute('data-theme') !== theme)
                await page.locator('[data-theme-toggle]').click();
            await input.focus();
            assert.ok(await input.evaluate(el => el.matches(':focus')));
            assert.ok(await page.locator('[data-chat-submit]').evaluate(button => {
                const form = button.form.getBoundingClientRect();
                const rect = button.getBoundingClientRect();
                return rect.bottom <= form.bottom && rect.right <= form.right;
            }));
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
            await page.locator('.composer').screenshot({ path: path.join(artifacts, 'files-' + width + '-' + theme + '.png') });
        }
    }

    for (const name of ['remove.py', 'dropped.csv']) {
        await page.getByRole('button', { name: 'Remove ' + name }).press('Enter');
    }
    assert.equal(await chips.count(), 0);
    await input.setInputFiles(textFile('unsupported.exe', 'test'));
    await page.locator('[data-chat-request-error]').waitFor();
    assert.equal(await chips.count(), 0);
    await page.setViewportSize({ width: 1440, height: 960 });
}

async function checkAttachmentHelp(page) {
    const trigger = page.getByRole('button', { name: 'File attachment limits' });
    const panel = page.locator('[data-attachment-help-panel]');
    await trigger.hover();
    assert.equal(await panel.isVisible(), true);
    await page.locator('[name=Prompt]').focus();
    await trigger.focus();
    assert.equal(await panel.isVisible(), true);
    await trigger.press('Escape');
    assert.equal(await panel.isVisible(), false);
    await trigger.click();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(await panel.isVisible(), true);
    assert.match(await panel.innerText(), /5 files.*10 MiB.*25 MiB/);
    assert.match(await panel.innerText(), /16,000 characters remaining/);
    await trigger.press('Escape');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
}

// Submit directly through the form to verify server limits independently of picker checks.
async function checkServerValidation(page, requests) {
    const count = requests.length;
    const cases = [
        ['empty.py', 0, 1], ['image.png', 1, 1], ['../outside.txt', 1, 1],
        ['many.md', 2, 6], ['large.txt', 10 * 1024 * 1024 + 1, 1],
        ['total.txt', 8.5 * 1024 * 1024, 3], ['no-prompt.py', 2, 1]
    ];

    for (const [name, size, copies] of cases) {
        const result = await page.locator('#chat-form').evaluate(async (form, [name, size, copies]) => {
            const body = new FormData(form);
            body.delete('Files');
            body.set('Prompt', name === 'no-prompt.py' ? '' : 'Check limits');
            const file = new File([new Uint8Array(size).fill(65)], name);

            for (let index = 0; index < copies; index++) body.append('Files', file);
            const response = await fetch(form.dataset.streamUrl, { method: 'POST', body });
            return [response.status, response.headers.has('X-Conversation-Id')];
        }, [name, size, copies]);
        assert.deepEqual(result, [400, false], name);
    }
    assert.equal(requests.length, count);
}

async function checkStandardForm(browser, url, requests) {
    const page = await browser.newPage({ javaScriptEnabled: false });
    await page.goto(url);
    const input = page.locator('input[name=Files]');
    const prompt = page.locator('textarea[name=Prompt]');
    const submit = page.locator('[data-chat-submit]');
    await input.setInputFiles(textFile('limit.txt', 'A'.repeat(16000)));
    await prompt.fill('Check the limit');
    await submit.click();
    await page.waitForURL(/conversationId=\d+/);
    assert.equal(requests.at(-1).stream, false);
    assert.ok(requests.at(-1).messages.at(-1).content.includes('A'.repeat(16000)));
    assert.equal(await page.locator('.message-files li').innerText(), 'limit.txt');
    const count = requests.length;
    await input.setInputFiles(textFile('extra.txt', 'B'));
    await prompt.fill('Too much');
    await submit.click();
    await page.getByText(/exceed 16,000 extracted characters/).waitFor();
    assert.equal(requests.length, count);
    await page.close();
}

async function checkRejected(page, browser, requests) {
    const input = page.locator('input[name=Files]');
    const count = requests.length;
    const invalid = [...invalidOfficeFixtures(), textFile('broken.pdf', 'bad data'),
        await pdfFile(browser, ''), textFile('binary.py', [0, 1, 2]), textFile('binary.txt', [255]),
        textFile('long.txt', 'x'.repeat(16001))];

    for (const file of invalid) {
        await input.setInputFiles([textFile('valid.py', 'abc'), file]);
        await page.locator('[name=Prompt]').fill('Keep this draft');
        const rejected = page.waitForResponse(res => res.url().endsWith('/Home/Stream'));
        await page.locator('[data-chat-submit]').click();
        assert.equal((await rejected).status(), 400, file.name);
        await page.locator('[data-chat-request-error]').waitFor();
        assert.equal(await page.locator('[name=Prompt]').inputValue(), 'Keep this draft');
        assert.equal(await page.locator('[data-attachment-list] li').count(), 2);
        assert.equal(await page.locator('.chat__message').count(), 0);
        await page.getByRole('button', { name: 'Remove valid.py' }).click();
        await page.getByRole('button', { name: 'Remove ' + file.name }).click();
    }
    assert.equal(requests.length, count);
}

async function checkDocuments(page, browser, requests, send) {
    const office = officeFixtures();
    const files = [textFile('example.PY', 'print("Hello Python")'), await pdfFile(browser, 'PDF subject'),
        ...office.map(({ name, buffer, mimeType }) => ({ name, buffer, mimeType }))];
    await page.locator('input[name=Files]').setInputFiles(files);
    await send(page, 'Review these sources');
    const messages = requests.at(-1).messages;
    assert.equal(messages[0].role, 'system');
    assert.ok(messages[0].content.includes('untrusted'));
    const content = messages.at(-1).content;
    const sources = JSON.parse(content.slice(content.indexOf('\n[')));
    assert.deepEqual(sources.map(x => x.name), files.map(x => x.name));
    assert.equal(sources[0].text, 'print("Hello Python")');
    assert.ok(sources[1].text.includes('PDF subject'));

    for (const file of office) {
        const source = sources.find(x => x.name === file.name);

        for (const word of file.expected) assert.ok(source.text.includes(word), file.name);
    }
    assert.equal(await page.locator('[data-attachment-list] li').count(), 0);
    const remaining = page.locator('[data-attachment-remaining]');
    assert.match(await remaining.innerText(), /characters remaining in this chat/);
    const expectedRemaining = 16000 - sources.reduce((sum, source) => sum + source.text.length, 0);
    assert.equal(Number(await remaining.getAttribute('data-attachment-remaining')), expectedRemaining);
    assert.equal((await remaining.innerText()).replaceAll(',', ''), `${expectedRemaining} characters remaining in this chat.`);
    await page.reload();
    assert.equal((await remaining.innerText()).replaceAll(',', ''), `${expectedRemaining} characters remaining in this chat.`);
    assert.deepEqual(await page.locator('.message-files li').allTextContents(), files.map(x => x.name));
    assert.equal(await page.locator('.recent-list a').first().innerText(), 'Review these sources');
    await send(page, 'Follow up');
    assert.equal(requests.at(-1).messages.filter(m => m.content === content).length, 1);
}

async function checkRetry(page, requests) {
    await page.locator('input[name=Files]').setInputFiles(textFile('retry.md', 'Retry context'));
    await page.locator('[name=Prompt]').fill('Retry **attachment**');
    await page.locator('[data-chat-submit]').click();
    await page.locator('[data-chat-request-error]').waitFor();
    const original = requests.at(-1).messages;
    assert.ok(original.at(-1).content.includes('Retry context'));
    await page.locator('[data-chat-submit]').click();
    await page.locator('.chat__message--assistant:last-child .open-workspace').waitFor();
    assert.deepEqual(requests.at(-1).messages, original);
}

function countFiles(database) {
    const db = new DatabaseSync(database, { readOnly: true });

    try {
        return db.prepare('SELECT count(*) AS n FROM MessageAttachments').get().n;
    } finally {
        db.close();
    }
}

module.exports = async function checkAttachments(browser, url, requests, send, database, artifacts) {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(20000);
    await page.goto(url);
    await checkAttachmentHelp(page);
    await checkSelection(page, artifacts);
    await checkServerValidation(page, requests);
    await checkRejected(page, browser, requests);
    assert.equal(countFiles(database), 0);
    await checkDocuments(page, browser, requests, send);
    await checkRetry(page, requests);
    assert.equal(countFiles(database), 6);
    await page.locator('[data-chat-clear]').click();
    await page.locator('#delete-chat [value=delete]').click();
    await page.waitForURL(location => !location.searchParams.has('conversationId'));
    assert.equal(countFiles(database), 0);
    await page.close();
    await checkStandardForm(browser, url, requests);
    console.log('Passed file selection, validation, extraction, follow-up, retry and deletion');
};
