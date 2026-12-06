namespace AnalysisDictionary.RowsHelper;

/// <summary>
/// Queries by the run id the site gives them, so a run is not tied to the request that started it: a new tab can
/// take over a run that is still going (or one that just finished) instead of starting the query again.
/// <list type="bullet">
/// <item>A run keeps going while anyone waits for it. When the last one leaves, it gets <c>orphanGrace</c> for a
/// new tab to pick it up, then it is stopped.</item>
/// <item>A finished run's answer is kept in memory for <c>keepFinished</c>, then dropped. Nothing touches disk.</item>
/// <item><see cref="Cancel"/> stops a run at once (the window was closed).</item>
/// </list>
/// </summary>
public sealed class RunRegistry<T>(TimeSpan orphanGrace, TimeSpan keepFinished)
{
    private sealed class Run(string key, CancellationTokenSource stop)
    {
        public string Key { get; } = key;
        public CancellationTokenSource Stop { get; } = stop;
        public Task<T> Work { get; set; } = Task.FromResult(default(T)!);
        public int Listeners { get; set; }
    }

    private readonly object gate = new();
    private readonly Dictionary<string, Run> runs = new(StringComparer.Ordinal);

    /// <summary>Waits for run <paramref name="id"/> for <paramref name="key"/>, starting it when there is none to join.
    /// Without an id, or when the id belongs to another table, the query simply runs for this request alone.</summary>
    public async Task<T> Attach(string? id, string key, Func<CancellationToken, Task<T>> start, CancellationToken aborted)
    {
        Run? run;
        lock (gate)
        {
            if (id is null || (runs.TryGetValue(id, out run) && run.Key != key))
                run = null;
            else if (run is null || run.Stop.IsCancellationRequested)
            {
                run = new Run(key, new CancellationTokenSource());
                var started = run;
                runs[id] = started;
                started.Work = Task.Run(() => start(started.Stop.Token));
                _ = started.Work.ContinueWith(async _ =>
                {
                    await Task.Delay(keepFinished);
                    lock (gate) if (runs.TryGetValue(id, out var current) && current == started) runs.Remove(id);
                    started.Stop.Dispose();
                }, TaskScheduler.Default);
            }
            if (run is not null) run.Listeners++;
        }
        if (run is null) return await start(aborted);

        try
        {
            return await run.Work.WaitAsync(aborted);
        }
        finally
        {
            bool orphaned;
            lock (gate) orphaned = --run.Listeners == 0 && !run.Work.IsCompleted;
            if (orphaned) _ = StopIfStillOrphaned(id!, run);
        }
    }

    private async Task StopIfStillOrphaned(string id, Run run)
    {
        await Task.Delay(orphanGrace);
        lock (gate)
        {
            if (run.Listeners > 0 || run.Work.IsCompleted) return;
            if (runs.TryGetValue(id, out var current) && current == run) runs.Remove(id);
        }
        TryCancel(run);
    }

    /// <summary>Stops a run now and forgets it.</summary>
    public void Cancel(string id)
    {
        Run? run;
        lock (gate)
        {
            if (!runs.Remove(id, out run)) return;
        }
        TryCancel(run);
    }

    /// <summary>Whether a run is known (running, or finished and still kept).</summary>
    public bool Has(string id)
    {
        lock (gate) return runs.ContainsKey(id);
    }

    private static void TryCancel(Run run)
    {
        try { run.Stop.Cancel(); } catch (ObjectDisposedException) { }
    }
}
