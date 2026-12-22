interface Datum {
    label: string;
    display: string;
    value: number;
    unit: string;
}

/** Accept only comparable quantities. Keep mixed units, dates and ambiguous formats as tables. */
export function chartData(rows: string[][]): Datum[] | null {
    if (rows.length < 2 || rows.length > 20) return null;
    const values: Datum[] = [];

    for (const row of rows) {
        if (row.length !== 2 || !row[0].trim()) return null;
        const display = row[1].trim();
        const match = /^(\d{1,12}(?:\.\d{1,8})?)\s*(%|[a-zA-Z]{1,8})?$/.exec(display);

        if (!match) return null;

        const unit = match[2] ?? "";

        if (values.length && unit !== values[0].unit) return null;
        values.push({ label: row[0], display, value: Number(match[1]), unit });
    }
    return values.some(
        /** Requires a positive maximum so the bars have a usable scale. */
        point => point.value > 0) ? values : null;
}

/** Add an optional visual comparison to each eligible table in the workspace copy only. */
export function addTableCharts(preview: HTMLElement): void {
    for (const table of preview.querySelectorAll("table")) {
        const headers = table.tHead?.rows[0]?.cells;

        if (headers?.length !== 2 || table.tBodies.length !== 1) continue;
        const rows = Array.from(table.tBodies[0].rows,
            /** Collects each row in column order for validation. */
            row => Array.from(row.cells,
                /** Extracts plain text without surrounding whitespace. */
                cell => cell.textContent.trim()));
        const values = chartData(rows);

        if (values) attachChart(table, headers[1].textContent.trim(), values);
    }
}

/** Adds a shared heading and a toggle between the original table and its chart. */
function attachChart(table: HTMLTableElement, title: string, values: Datum[]): void {
    const chart = document.createElement("figure");
    chart.className = "comparison-chart";
    chart.hidden = true;
    const maximum = Math.max(...values.map(
        /** Uses the numeric quantity for scaling, independent of display units. */
        point => point.value));

    for (const point of values) chart.append(chartRow(point, maximum));

    const toolbar = document.createElement("div");
    toolbar.className = "comparison-heading";
    const label = document.createElement("strong");
    label.textContent = title;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.textContent = "Show chart";
    toggle.addEventListener("click",
        /** Shows one representation at a time and labels the next available action. */
        () => {
            chart.hidden = !chart.hidden;
            table.hidden = !chart.hidden;
            toggle.textContent = chart.hidden ? "Show chart" : "Show table";
        });
    toolbar.append(label, toggle);
    table.before(toolbar, chart);
}

/** Scales the bar against the largest value while preserving the original quantity label. */
function chartRow(point: Datum, maximum: number): HTMLElement {
    const row = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = point.label;
    const value = document.createElement("small");
    value.textContent = point.display;
    const bar = document.createElement("span");
    bar.className = "comparison-bar";
    bar.style.setProperty("--amount", (100 * point.value / maximum) + "%");
    row.append(label, value, bar);
    return row;
}
