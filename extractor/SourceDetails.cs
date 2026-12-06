using System.Data.Common;
using System.Text.RegularExpressions;

namespace AnalysisDictionary.Extractor;

/// <summary>Text parsing the site needs to query a table's source itself: which database a partition reads from
/// (never the server), and which table a calculated copy repeats.</summary>
internal static class SourceDetails
{
    private static readonly Regex SqlDatabaseCall = new(@"Sql\.Databases?\s*\(\s*""(?:[^""]|"""")*""\s*,\s*""(?<db>(?:[^""]|"""")+)""", RegexOptions.Compiled);
    private static readonly Regex QuotedTable = new(@"^\s*'(?<name>(?:[^']|'')+)'\s*$", RegexOptions.Compiled);
    private static readonly Regex BareTable = new(@"^\s*(?<name>[A-Za-z_][A-Za-z0-9_]*)\s*$", RegexOptions.Compiled);

    /// <summary>The table a calculated table copies whole (its expression is just that table's name), or null.</summary>
    public static string? CopiedTable(string? expression)
    {
        if (string.IsNullOrWhiteSpace(expression)) return null;
        var quoted = QuotedTable.Match(expression);
        if (quoted.Success) return quoted.Groups["name"].Value.Replace("''", "'", StringComparison.Ordinal);
        var bare = BareTable.Match(expression);
        return bare.Success ? bare.Groups["name"].Value : null;
    }

    /// <summary>The database named in a Power Query expression's Sql.Database call, or null.</summary>
    public static string? DatabaseInM(string? expression)
    {
        if (string.IsNullOrWhiteSpace(expression)) return null;
        var match = SqlDatabaseCall.Match(expression);
        return match.Success ? match.Groups["db"].Value.Replace("\"\"", "\"", StringComparison.Ordinal) : null;
    }

    /// <summary>The database a connection string names (Initial Catalog or Database), or null.</summary>
    public static string? DatabaseInConnectionString(string? connectionString)
    {
        if (string.IsNullOrWhiteSpace(connectionString)) return null;
        try
        {
            var builder = new DbConnectionStringBuilder { ConnectionString = connectionString };
            foreach (var key in new[] { "Initial Catalog", "Database" })
                if (builder.TryGetValue(key, out var value) && value?.ToString() is { Length: > 0 } name) return name;
        }
        catch (ArgumentException) { }
        return null;
    }

    /// <summary>Whether a Power Query expression refers to a named data source or shared expression.</summary>
    public static bool Refers(string expression, string name) =>
        expression.Contains($"#\"{name.Replace("\"", "\"\"", StringComparison.Ordinal)}\"", StringComparison.Ordinal)
        || (BareTable.IsMatch(name) && Regex.IsMatch(expression, $@"(?<![\w.#""]){Regex.Escape(name)}(?![\w""])"));
}
