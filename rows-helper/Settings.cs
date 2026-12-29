using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace AnalysisDictionary.RowsHelper;

/// <summary>A SQL Server and the databases on it that sources may read. The password is kept out of the record's
/// members so it can never show up in a ToString or a log line.</summary>
public sealed record SourceServer(string Address, IReadOnlyList<string> Databases, string? User)
{
    private readonly string? password;

    public SourceServer(string address, IReadOnlyList<string> databases, string? user, string? password)
        : this(address, databases, user) => this.password = password;

    /// <summary>False when a SQL login is set but its password is missing.</summary>
    public bool CanSignIn => User is null || !string.IsNullOrEmpty(password);

    public string ConnectionString(string database, bool encrypt) => new SqlConnectionStringBuilder
    {
        DataSource = Address,
        InitialCatalog = database,
        // A SQL login when a user is set (the password only ever comes from an environment variable), otherwise Windows sign-in.
        IntegratedSecurity = User is null,
        UserID = User ?? string.Empty,
        Password = User is null ? string.Empty : password ?? string.Empty,
        ApplicationIntent = ApplicationIntent.ReadOnly,
        ApplicationName = "Analysis Dictionary rows helper",
        // Older warehouse servers often cannot negotiate the encryption SqlClient now insists on; SSMS's default is optional.
        Encrypt = encrypt ? SqlConnectionEncryptOption.Mandatory : SqlConnectionEncryptOption.Optional,
        TrustServerCertificate = true,
        ConnectTimeout = 10,
    }.ConnectionString;
}

/// <summary>The helper's settings: the warehouse server, and any other servers whose databases the models load from.
/// The snapshot names only a database, so each database belongs to exactly one server here.</summary>
public sealed record Settings(SourceServer? Main, string? Database, IReadOnlyList<SourceServer> Others, string DataRoot, string Url, bool Encrypt)
{
    private static readonly Regex LoginLabel = new("^[A-Za-z0-9_]+$", RegexOptions.Compiled);

    public bool Ready => Main is { CanSignIn: true } && !string.IsNullOrWhiteSpace(Database) && Directory.Exists(DataRoot);

    /// <summary>Every database sources may read besides the warehouse itself, on any configured server.</summary>
    public IReadOnlyList<string> OtherDatabases => [.. Main?.Databases ?? [], .. Others.SelectMany(server => server.Databases)];

    /// <summary>The server that holds a database; the warehouse server unless another one lists it.</summary>
    public SourceServer ServerFor(string database) =>
        Others.FirstOrDefault(server => server.Databases.Contains(database, StringComparer.OrdinalIgnoreCase)) ?? Main!;

    /// <summary>The query to copy, headed by its server when that is not the warehouse's. A comment, because T-SQL has
    /// no statement that changes server.</summary>
    public string? CopySqlFor(string database, string? copySql)
    {
        var server = ServerFor(database);
        return copySql is null || ReferenceEquals(server, Main)
            ? copySql
            : $"-- Server: {server.Address.ReplaceLineEndings(" ")}\n{copySql}";
    }

    public static Settings Load(params string[] folders)
    {
        var file = folders.Select(folder => Path.Combine(folder, "settings.local.json")).FirstOrDefault(File.Exists);
        return Parse(file is null ? null : File.ReadAllText(file), Environment);
    }

    /// <summary>Reads the settings file's text and the environment. Throws <see cref="SettingsException"/>, which
    /// never quotes a password, when they contradict themselves.</summary>
    public static Settings Parse(string? json, Func<string, string?> environment)
    {
        JsonDocument document;
        try { document = JsonDocument.Parse(json ?? "{}"); }
        catch (JsonException exception) { throw new SettingsException($"settings.local.json is not valid JSON (line {exception.LineNumber + 1})."); }
        using (document)
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) throw new SettingsException("settings.local.json must hold one { } object.");
            string? Get(string name, string key) => environment(name) ?? Text(root, key);

            var user = environment("ANALYSIS_DICTIONARY_DWH_USER") ?? environment("DWH_SQL_USER") ?? Text(root, "user");
            var address = Get("ANALYSIS_DICTIONARY_DWH_SERVER", "server");
            var database = Get("ANALYSIS_DICTIONARY_DWH_DATABASE", "database");
            var main = address is null ? null : new SourceServer(address, List(Get("ANALYSIS_DICTIONARY_DWH_DATABASES", "databases")), user,
                // Never read from the settings file: a password stays in the environment only.
                environment("ANALYSIS_DICTIONARY_DWH_PASSWORD") ?? environment("DWH_SQL_PASS"));
            var others = Servers(root, environment);

            // Two servers for one database would leave the helper guessing which to ask.
            var owners = new Dictionary<string, SourceServer>(StringComparer.OrdinalIgnoreCase);
            if (main is not null && database is not null) owners[database] = main;
            foreach (var server in main is null ? others : [main, .. others])
                foreach (var name in server.Databases)
                    if (!owners.TryAdd(name, server) && !ReferenceEquals(owners[name], server))
                        throw new SettingsException($"The database {name} is listed under two servers; it can only be on one.");

            return new Settings(main, database, others,
                Path.GetFullPath(Get("ANALYSIS_DICTIONARY_DATA", "data") ?? Path.Combine(Directory.GetCurrentDirectory(), "..", "web", "public", "data")),
                Get("ANALYSIS_DICTIONARY_ROWS_URL", "url") ?? "http://127.0.0.1:5199",
                string.Equals(Get("ANALYSIS_DICTIONARY_DWH_ENCRYPT", "encrypt"), "true", StringComparison.OrdinalIgnoreCase));
        }
    }

    private static IReadOnlyList<SourceServer> Servers(JsonElement root, Func<string, string?> environment)
    {
        if (!root.TryGetProperty("servers", out var list)) return [];
        if (list.ValueKind != JsonValueKind.Array) throw new SettingsException("\"servers\" must be a [ ] list.");
        var servers = new List<SourceServer>();
        foreach (var item in list.EnumerateArray())
        {
            var databases = item.ValueKind == JsonValueKind.Object ? List(Text(item, "databases")) : [];
            if (databases.Count == 0 || Text(item, "server") is not { } address)
                throw new SettingsException("Each entry in \"servers\" needs a \"server\" and its \"databases\".");
            var login = Text(item, "login");
            if (login is null) { servers.Add(new SourceServer(address, databases, null)); continue; }
            if (!LoginLabel.IsMatch(login)) throw new SettingsException("A \"login\" is a label of letters, digits and underscores, not the login itself.");
            // A missing user must not fall back to Windows sign-in: the empty user makes CanSignIn false instead.
            var user = environment($"{login}_SQL_USER");
            servers.Add(new SourceServer(address, databases, user ?? string.Empty, user is null ? null : environment($"{login}_SQL_PASS")));
        }
        return servers;
    }

    private static string? Text(JsonElement item, string key)
    {
        if (!item.TryGetProperty(key, out var value) || value.ValueKind == JsonValueKind.Null) return null;
        if (value.ValueKind != JsonValueKind.String) throw new SettingsException($"\"{key}\" in settings.local.json must be text in quotes.");
        return string.IsNullOrWhiteSpace(value.GetString()) ? null : value.GetString();
    }

    private static IReadOnlyList<string> List(string? names) =>
        (names ?? string.Empty).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    /// <summary>A variable from this process, or from the Windows user's saved variables (set after this shell started).</summary>
    private static string? Environment(string name)
    {
        var value = System.Environment.GetEnvironmentVariable(name);
        if (string.IsNullOrEmpty(value) && OperatingSystem.IsWindows())
            value = System.Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.User);
        return string.IsNullOrEmpty(value) ? null : value;
    }
}

public sealed class SettingsException(string message) : Exception(message);
