import type { ArchiveRecord } from './public-views-site.ts';
const search = document.querySelector<HTMLInputElement>('[data-archive-search]');
const source = document.querySelector<HTMLSelectElement>('[data-archive-source]');
const benchmark = document.querySelector<HTMLSelectElement>('[data-archive-benchmark]');
const body = document.querySelector<HTMLTableSectionElement>('[data-archive-body]');
const previous = document.querySelector<HTMLButtonElement>('[data-archive-previous]');
const next = document.querySelector<HTMLButtonElement>('[data-archive-next]');
const count = document.querySelector('[data-archive-count]');
const pageLabel = document.querySelector('[data-archive-page]');
let records: ArchiveRecord[] = [];
let filtered: ArchiveRecord[] = [];
let page = 0;
const PAGE_SIZE = 100;
function render(): void {
  if (!body) return;
  body.replaceChildren();
  for (const row of filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
    const tr = document.createElement('tr');
    const values = [row.source, row.benchmark, row.model, `${row.value === null ? 'Unavailable' : row.value}${row.unit ? ` ${row.unit}` : ''}`, row.date || 'Not reported', ''];
    const cells = values.map((value, index) => {
      const cell = document.createElement(index === 2 ? 'th' : 'td');
      if (index === 2) cell.setAttribute('scope', 'row');
      cell.textContent = value; tr.append(cell); return cell;
    });
    for (const [index, value] of [[2, row.effort || 'Effort not reported'], [3, row.metric], [5, row.notes]] as const) {
      const small = document.createElement('small'); small.textContent = value; cells[index]!.append(small);
    }
    try {
      const url = new URL(row.sourceUrl);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        const a = document.createElement('a'); a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Source ↗'; cells[5]!.prepend(a);
      }
    } catch {}
    body.append(tr);
  }
  if (!filtered.length) { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 6; td.textContent = 'No observations match these filters.'; tr.append(td); body.append(tr); }
  if (count) count.textContent = `${filtered.length.toLocaleString()} of ${records.length.toLocaleString()} observations`;
  if (pageLabel) pageLabel.textContent = `Page ${page + 1} of ${Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))}`;
  if (previous) previous.disabled = page === 0;
  if (next) next.disabled = (page + 1) * PAGE_SIZE >= filtered.length;
}
function filter(): void {
  const term = search?.value.trim().toLowerCase() ?? '';
  filtered = records.filter(row => (!source?.value || row.source === source.value) && (!benchmark?.value || row.benchmark === benchmark.value) && (!term || [row.model, row.effort, row.metric, row.source, row.benchmark].join(' ').toLowerCase().includes(term)));
  page = 0; render();
}
search?.addEventListener('input', filter); source?.addEventListener('change', filter); benchmark?.addEventListener('change', filter);
previous?.addEventListener('click', () => { page--; render(); }); next?.addEventListener('click', () => { page++; render(); });
document.querySelector('form')?.addEventListener('submit', event => event.preventDefault());
// The archive loads only on this route; the DOM stays bounded at 100 rows.
if (body) fetch('/published-archive/data.json').then(async response => {
  if (!response.ok) throw new Error('Aggregate pending');
  const data = await response.json();
  if (Array.isArray(data.chunks)) {
    const parts = await Promise.all(data.chunks.map(async (name: unknown) => {
      if (typeof name !== 'string' || !/^records-\d{3}\.json$/.test(name)) throw new Error('Invalid archive partition');
      const part = await fetch(`/published-archive/${name}`);
      if (!part.ok) throw new Error('Archive partition unavailable');
      const payload = await part.json();
      if (!Array.isArray(payload.records)) throw new Error('Invalid archive partition');
      return payload.records as ArchiveRecord[];
    }));
    records = parts.flat();
    if (records.length !== data.recordCount) throw new Error('Archive partition count mismatch');
  } else records = Array.isArray(data.records) ? data.records : [];
  for (const [select, key] of [[source, 'source'], [benchmark, 'benchmark']] as const) {
    for (const value of [...new Set(records.map(row => row[key]))].sort()) {
      const option = document.createElement('option'); option.value = value; option.textContent = value; select?.append(option);
    }
  }
  filter();
}).catch(() => { if (count) count.textContent = 'The archive could not load. Reload this page to try again.'; });
