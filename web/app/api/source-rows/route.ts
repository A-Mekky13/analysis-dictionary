// Hands a request for a table's source rows on to the local rows helper. Only names travel: the helper works
// out the query itself from the snapshot, so nothing sent here becomes SQL.
import { helperUrl, noStore, problem, RUN_ID } from '@/lib/source-rows-server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const model = query.get('model') ?? '';
  const table = query.get('table') ?? '';
  const source = query.get('source');
  const wait = query.get('wait');
  const run = query.get('run');
  if (!model || !table || model.length > 200 || table.length > 300 || (source && source.length > 300) || (wait && wait !== 'long') || (run && !RUN_ID.test(run)))
    return problem(400, 'bad-request', 'That table could not be read from the link.');
  const forward = new URLSearchParams({ model, table });
  if (source) forward.set('source', source);
  if (wait) forward.set('wait', wait);
  if (run) forward.set('run', run);
  let answer: Response;
  try {
    answer = await fetch(helperUrl(`/rows?${forward}`), { signal: request.signal, cache: 'no-store' });
  } catch {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    return problem(503, 'helper-down', 'The rows helper is not running on the server.');
  }
  return new Response(answer.body, { status: answer.status, headers: { ...noStore, 'Content-Type': 'application/json' } });
}
