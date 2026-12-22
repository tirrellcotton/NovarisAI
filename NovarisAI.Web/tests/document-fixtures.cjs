const { crc32 } = require('node:zlib');

const schemas = 'http://schemas.openxmlformats.org';
const links = `${schemas}/officeDocument/2006/relationships`;
const mime = 'application/vnd.openxmlformats-officedocument.';

// Small, deterministic ZIP archives with stored entries and no external fixture tools.
function zip(parts) {
    const files = [];
    const directory = [];
    let offset = 0;

    for (const [path, xml] of Object.entries(parts)) {
        const name = Buffer.from(path);
        const data = Buffer.from(xml);
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(33, 12); // 1980-01-01
        header.writeUInt32LE(crc32(data), 14);
        header.writeUInt32LE(data.length, 18);
        header.writeUInt32LE(data.length, 22);
        header.writeUInt16LE(name.length, 26);
        files.push(header, name, data);

        const record = Buffer.alloc(46);
        record.writeUInt32LE(0x02014b50);
        record.writeUInt16LE(20, 4);
        header.copy(record, 6, 4);
        record.writeUInt32LE(offset, 42);
        directory.push(record, name);
        offset += header.length + name.length + data.length;
    }
    const index = Buffer.concat(directory);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(directory.length / 2, 8);
    end.writeUInt16LE(directory.length / 2, 10);
    end.writeUInt32LE(index.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...files, index, end]);
}

function relationships(...items) {
    return `<Relationships xmlns="${schemas}/package/2006/relationships">
        ${items.map(([kind, target, mode = 'Internal'], i) =>
            `<Relationship Id="rId${i + 1}" Type="${links}/${kind}" Target="${target}" TargetMode="${mode}"/>`).join('')}
    </Relationships>`;
}

function fixture(name, type, main, parts, expected, overrides = {}) {
    const mimeType = mime + type;
    const types = { [main]: mimeType + '.main+xml', ...overrides };
    const buffer = zip({
        '[Content_Types].xml': `<Types xmlns="${schemas}/package/2006/content-types">
            <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
            <Default Extension="xml" ContentType="application/xml"/>
            ${Object.entries(types).map(([path, value]) =>
                `<Override PartName="/${path}" ContentType="${value}"/>`).join('')}
        </Types>`,
        '_rels/.rels': relationships(['officeDocument', main]),
        ...parts
    });
    return { name, mimeType, buffer, expected };
}

function word(macro = false) {
    const parts = {
        'word/document.xml': `<w:document xmlns:w="${schemas}/wordprocessingml/2006/main">
            <w:body><w:p><w:r><w:t>Orchid</w:t></w:r><w:r><w:t>Plan</w:t></w:r></w:p>
            <w:p><w:r><w:t>Approve pilot project</w:t></w:r></w:p></w:body></w:document>`
    };

    if (macro) parts['word/vbaProject.bin'] = 'inert fixture';
    return fixture('plan.docx', 'wordprocessingml.document', 'word/document.xml', parts,
        ['OrchidPlan', 'Approve pilot project'], macro ? { 'word/vbaProject.bin': 'application/vnd.ms-office.vbaProject' } : {});
}

function excel(external = false) {
    const ns = `${schemas}/spreadsheetml/2006/main`;
    const sheet = external ? ['worksheet', 'https://example.invalid/sheet.xml', 'External'] :
        ['worksheet', 'worksheets/sheet1.xml'];
    return fixture('budget.xlsx', 'spreadsheetml.sheet', 'xl/workbook.xml', {
        'xl/workbook.xml': `<workbook xmlns="${ns}" xmlns:r="${links}">
            <sheets><sheet name="Expenses" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        'xl/_rels/workbook.xml.rels': relationships(sheet, ['sharedStrings', 'sharedStrings.xml']),
        'xl/sharedStrings.xml': `<sst xmlns="${ns}"><si><t>Garden supplies</t></si></sst>`,
        'xl/worksheets/sheet1.xml': `<worksheet xmlns="${ns}"><sheetData><row r="1">
            <c r="A1" t="s"><v>0</v></c><c r="B1"><f>1100+134</f><v>1234</v></c>
            <c r="C1" t="inlineStr"><is><t>Paid in full</t></is></c></row></sheetData></worksheet>`
    }, ['Expenses', 'Garden supplies', '1234', 'Paid in full'], {
        'xl/worksheets/sheet1.xml': mime + 'spreadsheetml.worksheet+xml',
        'xl/sharedStrings.xml': mime + 'spreadsheetml.sharedStrings+xml'
    });
}

function powerPoint() {
    const ns = `${schemas}/presentationml/2006/main`;
    return fixture('overview.pptx', 'presentationml.presentation', 'ppt/presentation.xml', {
        'ppt/presentation.xml': `<p:presentation xmlns:p="${ns}" xmlns:r="${links}">
            <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
            <p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
        'ppt/_rels/presentation.xml.rels': relationships(['slide', 'slides/slide1.xml']),
        'ppt/slides/slide1.xml': `<p:sld xmlns:p="${ns}" xmlns:a="${schemas}/drawingml/2006/main">
            <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
            <p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
            <p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Meadow milestones</a:t></a:r></a:p></p:txBody>
            </p:sp></p:spTree></p:cSld></p:sld>`
    }, ['Meadow milestones'], { 'ppt/slides/slide1.xml': mime + 'presentationml.slide+xml' });
}

module.exports = {
    officeFixtures: () => [word(), excel(), powerPoint()],
    invalidOfficeFixtures: () => [word(true), excel(true)]
};
