namespace AnalysisDictionary.Extractor;

/// <summary>Serializes extractor runs that share an output directory.</summary>
internal static class SnapshotLock
{
    public const string FileName = ".snapshot-writer.lock";

    // Taken before the server read, so a second run fails in seconds rather than
    // after extracting every model. Held until publication and pruning finish.
    public static FileStream Acquire(string outputDirectory)
    {
        var fullOutput = Path.GetFullPath(outputDirectory);
        Directory.CreateDirectory(fullOutput);
        try
        {
            return new FileStream(Path.Combine(fullOutput, FileName), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        }
        // Windows reports ERROR_SHARING_VIOLATION (32) or ERROR_LOCK_VIOLATION (33). Other
        // errors, and contention on other platforms, surface unchanged rather than misreported.
        catch (IOException exception) when (OperatingSystem.IsWindows() && (exception.HResult & 0xFFFF) is 32 or 33)
        {
            throw new SnapshotLockedException(fullOutput);
        }
    }
}

internal sealed class SnapshotLockedException(string outputDirectory)
    : Exception($"Another extraction is already writing to {outputDirectory}. Wait for it to finish, then try again.");
