import assert from 'node:assert/strict';
import test from 'node:test';
import { projectSessionFeed, projectArchiveFeed, projectHardPanelFeed } from '../scripts/build-insurance-bench-views.ts';
import { renderSessionPage, renderSessionRanking, renderArchivePage, renderHomePage, renderHardPanelPage } from '../insurance-bench/public-views-site.ts';

test('session publication projects aggregates, gates pending scores, and separates measured usage/cost', () => {
  const usage = { inputTokens: 100, cachedInputTokens: 40, outputTokens: 30, reasoningTokens: 20, transcript: 'PRIVATE_TRANSCRIPT' };
  const profile = { id: 'model-high', model: 'Example model', effort: 'high', metricRegistration: 'prospective-criterion', verified: true, status: 'completed', score: 85, allPassComposite: 70, measuredTasks: 32, expectedTasks: 32, usageComplete: true, components: { 'legal-agent': { score: 90, allPassScore: 33.33, measured: 3, expected: 3 } }, candidateUsage: usage, juryUsage: usage, costUsd: { candidate: 1.25, jury: 0.75 }, prompt: 'PRIVATE_PROMPT', criteria: 'PRIVATE_CRITERIA', sourcePath: '/private/path' };
  const feed = projectSessionFeed({ schemaVersion: 1, asOf: '2026-10-22', profiles: [profile, { ...profile, id: 'pending', status: 'running', verified: false }], hiddenSimulatorState: 'PRIVATE_STATE' });
  assert.equal(feed.completed, 1); assert.equal(feed.remaining, 1);
  assert.equal(feed.profiles[1]!.score, null); assert.equal(feed.profiles[1]!.components[0]!.score, null);
  assert.deepEqual(feed.profiles[0]!.candidateTokens, { inputTokens: 100, cachedInputTokens: 40, outputTokens: 30 });
  assert.equal(feed.profiles[0]!.candidateEstimateUsd, 1.25); assert.equal(feed.profiles[0]!.juryEstimateUsd, 0.75);
  const serialized = JSON.stringify(feed); assert(!serialized.includes('PRIVATE_')); assert(!serialized.includes('/private/'));
  const page = renderSessionPage(feed); assert(page.includes('Prospectively criterion-scored')); assert(page.includes('90%')); assert(page.includes('33.33%')); assert(page.includes('not provider invoices'));
  const ranking = renderSessionRanking({ ...feed, profiles: [...feed.profiles, { ...feed.profiles[0]!, id: 'strongest', model: 'Strongest', score: 95 }] });
  assert(ranking.indexOf('Strongest') < ranking.indexOf('Example model'));
  assert.equal((ranking.match(/class="bar-score"/g) ?? []).length, 2);
  assert(!ranking.includes('#run-pending'));
});

test('publication rejects percentage scaling errors while preserving native external scales', () => {
  assert.throws(() => projectSessionFeed({schemaVersion:1, profiles:[{status:'completed',verified:true,score:80,allPassComposite:6333}]}), /outside 0–100/);
  assert.equal(projectArchiveFeed({schemaVersion:1,sources:[],records:[{metric_value:1866.27,unit:'elo'}]}).records[0]!.value,1866.27);
});

test('harder panel never ranks partial or unverified configurations and excludes private fields', () => {
  const profile={model:'Native model',effort:'high',state:'completed',measured:35,expected:36,verified:true,score:99,lanes:[],privatePath:'PRIVATE_PATH'};
  const feed=projectHardPanelFeed({schemaVersion:1,version:'v2',tasks:[{title:'Draft work product',lane:'Legal',source:'Public source',sourceUrl:'https://example.com',rubric:'PRIVATE_RUBRIC'}],profiles:[profile]});
  assert.equal(feed.profiles[0]!.score,null);assert.equal(feed.profiles[0]!.verified,false);assert(!JSON.stringify(feed).includes('PRIVATE_'));
  const page=renderHardPanelPage(feed);assert(page.includes('No configurations have completed'));assert(page.includes('35 / 36 tasks measured'));assert(!page.includes('class="bar-score"'));
});

test('archive preserves native values, blocks unsafe links, and excludes raw snapshots and extra fields', () => {
  const feed = projectArchiveFeed({ schemaVersion: 1, asOf: '2026-10-22', sources: [{ id: 'source', label: 'Publisher', status: 'partial', recordCount: 1 }], records: [{ source_id: 'source', benchmark_id: 'Native test', model_name: '<Example>', effort_raw: 'High', metric_name: 'Elo', metric_value: 1453, unit: 'Elo', source_url: 'javascript:alert(1)', retrieved_at: '2026-10-22T12:00:00Z', snapshot_path: '/private/snapshot', candidates: 'PRIVATE_CANDIDATE' }] });
  assert.equal(feed.records[0]!.value, 1453); assert.equal(feed.records[0]!.source, 'Publisher');
  assert.equal(feed.records[0]!.date, 'Retrieved 2026-10-22');
  assert(!JSON.stringify(feed).includes('/private')); assert(!JSON.stringify(feed).includes('PRIVATE_'));
  const page = renderArchivePage(feed); assert(!page.includes('<Example>')); assert(!page.includes('javascript:')); assert(page.includes('data-archive-search')); assert(page.includes('no weights, new composite, or merged ranking')); assert(page.includes('100 rows per page')); assert(!page.includes('1453'));
});

test('missing aggregate feeds have accessible pending states without invented scores', () => {
  assert(renderSessionPage(null).includes('role="status"'));
  assert(renderSessionPage(null).includes('No missing result is treated as zero'));
  assert(renderArchivePage(null).includes('Archive validation is in progress'));
  assert.throws(() => projectSessionFeed({ profiles: [] }), /schema/);
  assert.throws(() => projectArchiveFeed({ records: [] }), /schema/);
});

test('stopped incomplete runs are distinct from running and verification states', () => {
  const feed = projectSessionFeed({ schemaVersion: 1, asOf: '2026-10-22', profiles: [
    { id: 'stopped', model: 'Stopped model', effort: 'max', status: 'incomplete', verified: true, score: 99, measuredTasks: 31, expectedTasks: 32 },
    { id: 'verify', model: 'Finished model', effort: 'high', status: 'awaiting-verification', measuredTasks: 32, expectedTasks: 32 },
  ] });
  assert.equal(feed.completed, 0);
  assert.equal(feed.incomplete, 1);
  assert.equal(feed.running, 0);
  assert.equal(feed.awaitingVerification, 1);
  assert.equal(feed.remaining, 1);
  assert.equal(feed.profiles[0]!.score, null);
  const page = renderSessionPage(feed);
  assert(page.includes('>Incomplete<'));
  assert(page.includes('>Verifying<'));
  assert(!page.includes('>Pending<'));
  assert(page.includes('Stopped with timeout or grading gaps'));
});

test('ranked homepage has no historical observed-configurations snapshot', () => {
  const home = renderHomePage(projectSessionFeed({ schemaVersion: 1, asOf: '2026-10-22', profiles: [] }));
  assert(home.includes('Insurance AI model rankings'));
  assert(home.includes('Current run status'));
  assert(!home.includes('Observed configurations'));
  assert(!home.includes('weight-workbench'));
  assert(!home.includes('data-filter-coverage'));
});
