using AnalysisDictionary.Extractor;

try
{
    var options = CliOptions.Parse(args);
    using var writerLock = SnapshotLock.Acquire(options.OutputDirectory);
    // Each attempt reconnects: a busy server may have dropped the previous session.
    var snapshots = await ServerRetry.RunAsync(() =>
    {
        using var reader = new AnalysisServicesSnapshotReader(options.Server, Console.WriteLine);
        return reader.Read(options.ModelAllowlist);
    }, ServerRetry.DefaultDelays, Console.Error.WriteLine);
    var writing = System.Diagnostics.Stopwatch.StartNew();
    await SnapshotWriter.WriteAsync(options.OutputDirectory, snapshots);
    Console.WriteLine($"Wrote snapshot files ({writing.Elapsed.TotalSeconds:0.0}s)");

    Console.WriteLine($"Published {snapshots.Count} model snapshot(s) to {Path.GetFullPath(options.OutputDirectory)}.");
    return 0;
}
catch (CliUsageException exception)
{
    if (!string.IsNullOrWhiteSpace(exception.Message)) Console.Error.WriteLine(exception.Message);
    Console.Error.WriteLine(CliOptions.HelpText);
    return 2;
}
catch (SnapshotLockedException exception)
{
    Console.Error.WriteLine(exception.Message);
    return 3;
}
catch (Exception exception)
{
    Console.Error.WriteLine($"Snapshot extraction failed: {exception.Message}");
    return 1;
}
