'use client';

import { useEffect, useState } from 'react';
import { SourceRows, type SourceRowsTarget } from '@/components/source-rows';
import { loadGraph, loadModelOptions, loadTableDetail } from '@/lib/model-loader';
import { readResume, rowsPageHref, type RowsResume } from '@/lib/source-rows';

/** The pop-out tab: reads model, table and source from its link, finds their names in the snapshot, and runs. */
export function SourceRowsPage() {
  const [state, setState] = useState<{ target: SourceRowsTarget; source: string | null; resume: RowsResume | null } | { error: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const model = params.get('model') ?? '';
    const table = params.get('table') ?? '';
    const source = params.get('source');
    const resume = readResume(params);
    // The run is joined once; a reload or a shared link queries afresh.
    if (params.has('run')) history.replaceState(null, '', rowsPageHref(model, table, source));
    const controller = new AbortController();
    (async () => {
      const option = (await loadModelOptions(controller.signal)).find((item) => item.id === model);
      if (!option) throw new Error('That model is not in the current snapshot.');
      const graph = await loadGraph(option, controller.signal);
      const entry = graph.tables.find((item) => item.id === table);
      if (!entry) throw new Error('That table is not in the current snapshot.');
      const detail = entry.detailPath ? await loadTableDetail(entry.detailPath, controller.signal) : null;
      setState({
        source,
        resume,
        target: {
          model,
          modelName: graph.name,
          table,
          tableName: entry.name,
          sourceHint: detail?.sourceKind === 'CALCULATED' ? null : detail?.sourceObject,
          expressionPath: detail?.calculatedExpressionPath,
        },
      });
    })().catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ error: error instanceof Error ? error.message : 'This link could not be opened.' });
    });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (state && 'target' in state) document.title = `${state.target.tableName} source rows — Analysis Dictionary`;
  }, [state]);

  if (!state)
    return (
      <main className="rows-page-wait">
        {/* Fades in only if finding the table takes a moment, so a quick load shows no flash. */}
        <span className="rows-running rows-page-opening">
          <i className="rows-spinner" aria-hidden="true" />
          Opening the table
        </span>
      </main>
    );
  if ('error' in state)
    return (
      <main className="rows-page-wait">
        <p>{state.error}</p>
      </main>
    );
  return (
    <SourceRows
      target={state.target}
      variant="page"
      initialSource={state.source}
      resume={state.resume}
      onSelectTable={() => location.assign(`/?${new URLSearchParams({ model: state.target.model, table: state.target.table })}`)}
      // Keep the link in step with the chosen source, so it can be shared or reopened as it is.
      onSourceChange={(source) => history.replaceState(null, '', rowsPageHref(state.target.model, state.target.table, source))}
    />
  );
}
