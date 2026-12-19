import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { renderSessionPage, renderArchivePage, renderHomePage, renderHardPanelPage, type SessionFeed, type ArchiveFeed, type HardPanelFeed, type Tokens } from '../insurance-bench/public-views-site.ts';

const componentLabels = { 'legal-agent': 'Legal agent work', 'legal-reasoning': 'Legal reasoning', documents: 'Documents', 'knowledge-work': 'Knowledge work', 'insurance-workflows': 'Insurance workflows' };
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const percent = (value: unknown): number | null => { const n = number(value); if (n !== null && (n < 0 || n > 100)) throw new Error('Score percentage outside 0–100'); return n; };
const text = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const object = (value: unknown): Record<string, any> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
const array = (value: unknown): Record<string, any>[] => Array.isArray(value) ? value.map(object) : [];
function tokens(value: unknown): Tokens {
  const row = object(value);
  return { inputTokens: number(row.inputTokens), cachedInputTokens: number(row.cachedInputTokens), outputTokens: number(row.outputTokens) };
}
// Explicit projections are the publication boundary. Never copy source files,
// prompts, judge criteria, candidate text, transcripts, or local snapshot paths.
export function projectSessionFeed(input: unknown): SessionFeed {
  const data = object(input);
  if (data.schemaVersion !== 1 || !Array.isArray(data.profiles)) throw new Error('Invalid session aggregate schema');
  const profiles = array(data.profiles).map(row => {
    const verified = row.verified === true && row.status === 'completed';
    const components = object(row.components);
    const legal = object(components['legal-agent']);
    return {
      id: text(row.id), model: text(row.model), effort: text(row.effort), status: text(row.status), verified,
      measuredTasks: number(row.measuredTasks), expectedTasks: number(row.expectedTasks), usageComplete: row.usageComplete === true,
      scoring: (row.metricRegistration === 'posthoc-criterion-rescore' ? 'Post hoc criterion rescore' : row.metricRegistration === 'prospective-criterion' ? 'Prospectively criterion-scored' : 'Scoring registration unavailable') + (row.recoveryScope ? ' · ' + text(row.recoveryScope) : ''),
      score: verified ? percent(row.score) : null, allPassComposite: verified ? percent(row.allPassComposite) : null,
      legalCriterionPercent: verified ? percent(legal.score) : null, legalAllPassPercent: verified ? percent(legal.allPassScore) : null,
      components: Object.entries(componentLabels).map(([key, label]) => { const component = object(components[key]); return { label, score: verified ? percent(component.score) : null, completed: number(component.measured), expected: number(component.expected) }; }),
      candidateTokens: tokens(row.candidateUsage), juryTokens: tokens(row.juryUsage),
      candidateEstimateUsd: number(object(row.costUsd).candidate), juryEstimateUsd: number(object(row.costUsd).jury),
    };
  });
  return { asOf: text(data.asOf), completed: profiles.filter(row => row.verified).length, remaining: profiles.filter(row => !row.verified && row.status !== 'incomplete').length, incomplete: profiles.filter(row => row.status === 'incomplete').length, running: profiles.filter(row => row.status === 'running').length, awaitingVerification: profiles.filter(row => row.status === 'awaiting-verification').length, profiles };
}
export function projectArchiveFeed(input: unknown): ArchiveFeed {
  const data = object(input);
  if (data.schemaVersion !== 1 || !Array.isArray(data.records)) throw new Error('Invalid archive aggregate schema');
  const sources = array(data.sources).map(row => ({ label: text(row.label), status: text(row.status), recordCount: number(row.recordCount) ?? 0 }));
  const labels = new Map(array(data.sources).map(row => [text(row.id), text(row.label)]));
  return { asOf: text(data.asOf), sources, records: array(data.records).map(row => ({
    source: labels.get(text(row.source_id)) || text(row.source_id), benchmark: [row.benchmark_id, row.benchmark_version].filter(Boolean).map(text).join(' · '),
    model: text(row.model_name) || text(row.model_id), effort: text(row.effort_raw) || text(row.effort_normalized), metric: text(row.metric_name),
    value: number(row.metric_value), unit: text(row.unit), date: row.leaderboard_date ? text(row.leaderboard_date) : row.retrieved_at ? `Retrieved ${text(row.retrieved_at).slice(0, 10)}` : '',
    sourceUrl: text(row.source_url), notes: [text(row.subset), number(row.task_count) === null ? '' : `${row.task_count} tasks`, ...(Array.isArray(row.notes) ? row.notes.map(text) : [text(row.notes)])].filter(Boolean).join(' · '),
  })) };
}
export function projectHardPanelFeed(input: unknown): HardPanelFeed {
  const d = object(input);
  if (d.schemaVersion !== 1 || !Array.isArray(d.tasks) || !Array.isArray(d.profiles)) throw new Error('Invalid harder-panel aggregate schema');
  return { asOf: text(d.asOf), version: text(d.version), state: text(d.state), tasks: array(d.tasks).map(t => ({ title: text(t.title), lane: text(t.lane), source: text(t.source), sourceUrl: text(t.sourceUrl) })), profiles: array(d.profiles).map(p => {
    const verified = p.verified === true && p.state === 'completed' && p.measured === p.expected;
    return { model: text(p.model), effort: text(p.effort), state: text(p.state), measured: number(p.measured) ?? 0, expected: number(p.expected) ?? 36, verified, score: verified ? percent(p.score) : null, strictSuccess: verified ? percent(p.strictSuccess) : null, candidateTokens: tokens(p.candidateUsage), juryTokens: tokens(p.juryUsage), candidateEstimateUsd: number(object(p.costUsd).candidate), juryEstimateUsd: number(object(p.costUsd).jury), lanes: array(p.lanes).map(l => ({ label: text(l.label), measured: number(l.measured) ?? 0, expected: number(l.expected) ?? 12, score: verified ? percent(l.score) : null })) };
  }) };
}
export async function buildPublicViews(output = resolve('dist')): Promise<void> {
  const sessionPath = resolve('insurance-bench/results/session-runs/2026-10-22.json');
  const archivePath = resolve('insurance-bench/results/published-archive/2026-10-22/index.json');
  const session = existsSync(sessionPath) ? projectSessionFeed(JSON.parse(readFileSync(sessionPath, 'utf8'))) : null;
  const archive = existsSync(archivePath) ? projectArchiveFeed(JSON.parse(readFileSync(archivePath, 'utf8'))) : null;
  const hardPath = resolve('insurance-bench/results/hard-panel/2026-10-22.json');
  const hard = existsSync(hardPath) ? projectHardPanelFeed(JSON.parse(readFileSync(hardPath, 'utf8'))) : null;
  for (const [route, feed, render] of [['session-runs', session, renderSessionPage], ['published-archive', archive, renderArchivePage], ['hard-panel', hard, renderHardPanelPage]] as const) {
    mkdirSync(resolve(output, route), { recursive: true });
    writeFileSync(resolve(output, route, 'index.html'), (render as (data: any) => string)(feed));
    if (route === 'published-archive' && archive) {
      const chunks: string[] = [];
      for (let offset = 0; offset < archive.records.length; offset += 2000) {
        const name = `records-${String(chunks.length).padStart(3, '0')}.json`;
        chunks.push(name);
        writeFileSync(resolve(output, route, name), JSON.stringify({ records: archive.records.slice(offset, offset + 2000) }) + '\n');
      }
      writeFileSync(resolve(output, route, 'data.json'), JSON.stringify({ ...archive, records: [], recordCount: archive.records.length, chunks }) + '\n');
    } else if (feed) writeFileSync(resolve(output, route, 'data.json'), JSON.stringify(feed) + '\n');
  }
  copyFileSync(resolve('insurance-bench/public-views.css'), resolve(output, 'assets/public-views.css'));
  await build({ entryPoints: [resolve('insurance-bench/public-views-client.ts')], outfile: resolve(output, 'assets/public-views.js'), bundle: true, format: 'esm', target: 'es2022', minify: true });
  // Change navigation only in the built current views; frozen source artifacts
  // and historical self-runs/research remain byte-identical.
  for (const page of ['benchmarks/index.html']) {
    const path = resolve(output, page);
    let html = readFileSync(path, 'utf8');
    html = html.replace('<a href="/self-runs/">Self-runs</a>', '<a href="/session-runs/">Session runs</a><a href="/published-archive/">Published archive</a><a href="/self-runs/">Self-runs</a>');
    html = html.replace('</head>', '<link rel="stylesheet" href="/assets/public-views.css"></head>').replace('class="site-header"', 'class="site-header views-header"');
    writeFileSync(path, html);
  }
  writeFileSync(resolve(output, 'index.html'), renderHomePage(session));
  console.log(`Added session runs (${session?.completed ?? 0} verified) and published archive (${archive?.records.length ?? 0} observations).`);
}
