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
    private static readonly Regex QualifiedSqlObject = new(
        @"\b(?:from|join)\s+(?<object>(?:\[[^\]]+\]|[A-Za-z0-9_]+)(?:\s*\.\s*(?:\[[^\]]+\]|[A-Za-z0-9_]+)){1,2})",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    // A name with no schema (SQL Server finds it through the login's default schema). Not followed by a dot (that
    // would be a qualified name), an opening bracket (a function such as OPENQUERY) or a closing one (TRIM(' ' FROM x)).
    private static readonly Regex UnqualifiedSqlObject = new(
        @"\b(?:from|join)\s+(?<object>\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_\]])(?!\s*[.()])",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly HashSet<string> SqlWords = new(StringComparer.OrdinalIgnoreCase) { "select", "where", "values", "openquery", "openrowset" };

    /// <summary>The table or view a SQL query reads from: the first schema-qualified name after FROM or JOIN, or,
    /// when there is none, the first plain name, kept as written (its schema is not guessed).</summary>
    public static string? SqlObject(string? query)
    {
        if (string.IsNullOrWhiteSpace(query)) return null;
        var qualified = QualifiedSqlObject.Match(query);
        if (qualified.Success)
            return qualified.Groups["object"].Value.Replace("[", string.Empty).Replace("]", string.Empty).Replace(" ", string.Empty);
        foreach (Match match in UnqualifiedSqlObject.Matches(query))
        {
            var name = match.Groups["object"].Value.Trim('[', ']');
            if (name.Length > 0 && !SqlWords.Contains(name)) return name;
        }
        return null;
    }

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
