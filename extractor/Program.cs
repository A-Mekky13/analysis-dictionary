using AnalysisDictionary.Extractor;

try
{
    var options = CliOptions.Parse(args);
    using var writerLock = SnapshotLock.Acquire(options.OutputDirectory);
    using var reader = new AnalysisServicesSnapshotReader(options.Server);
    var snapshots = reader.Read(options.ModelAllowlist);
    await SnapshotWriter.WriteAsync(options.OutputDirectory, snapshots);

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
