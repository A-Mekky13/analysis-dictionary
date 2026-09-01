namespace AnalysisDictionary.Extractor;

internal sealed record CliOptions(string Server, string OutputDirectory, IReadOnlySet<string> ModelAllowlist)
{
    public const string HelpText = """
        Usage:
          dotnet run -- --server <analysis-server> --output <data-directory> [--models <name1,name2>]

        The connection uses the current Windows identity. Credentials are never written to snapshots.
        """;

    public static CliOptions Parse(string[] args)
    {
        if (args.Contains("--help", StringComparer.OrdinalIgnoreCase) || args.Contains("-h", StringComparer.OrdinalIgnoreCase))
            throw new CliUsageException(string.Empty);

        var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var index = 0; index < args.Length; index += 2)
        {
            if (index + 1 >= args.Length || !args[index].StartsWith("--", StringComparison.Ordinal))
                throw new CliUsageException("Every option must have a value.");
            values[args[index]] = args[index + 1];
        }

        var server = values.GetValueOrDefault("--server")
            ?? Environment.GetEnvironmentVariable("ANALYSIS_DICTIONARY_SERVER")
            ?? throw new CliUsageException("Missing --server.");
        var output = values.GetValueOrDefault("--output")
            ?? Environment.GetEnvironmentVariable("ANALYSIS_DICTIONARY_OUTPUT")
            ?? throw new CliUsageException("Missing --output.");

        var allowlist = (values.GetValueOrDefault("--models") ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        return new CliOptions(server, output, allowlist);
    }
}

internal sealed class CliUsageException(string message) : Exception(message);
