namespace AnalysisDictionary.Extractor;

/// <summary>
/// Retries a whole extraction when the server is temporarily unable to serve it: out of memory, not accepting
/// connections, or a request timing out. Anything else (bad server name, permissions, bugs) fails at once.
/// </summary>
internal static class ServerRetry
{
    public static readonly IReadOnlyList<TimeSpan> DefaultDelays = [TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(60)];

    /// <summary>A short reason when the error is a temporary server condition worth retrying; otherwise null.</summary>
    public static string? TransientReason(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            var message = current.Message;
            if (message.Contains("not enough memory", StringComparison.OrdinalIgnoreCase)) return "server out of memory";
            if (message.Contains("timed out", StringComparison.OrdinalIgnoreCase)) return "request timed out";
            // Matched by name so this file stays free of the Analysis Services client library (and testable without it).
            if (current.GetType().Name == "ConnectionException"
                || message.Contains("connection cannot be made", StringComparison.OrdinalIgnoreCase))
                return "server not accepting connections";
        }
        return null;
    }

    public static async Task<T> RunAsync<T>(
        Func<T> attempt,
        IReadOnlyList<TimeSpan> delays,
        Action<string> log,
        Func<TimeSpan, Task>? wait = null)
    {
        wait ??= Task.Delay;
        for (var retry = 0; ; retry++)
        {
            try
            {
                return attempt();
            }
            catch (Exception exception) when (retry < delays.Count && TransientReason(exception) is { } reason)
            {
                var delay = delays[retry];
                log($"Server busy ({reason}); retrying in {delay.TotalSeconds:0}s (attempt {retry + 2} of {delays.Count + 1})...");
                await wait(delay);
            }
        }
    }
}
