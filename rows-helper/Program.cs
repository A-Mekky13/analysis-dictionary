using System.Text.Json;
using AnalysisDictionary.RowsHelper;
using Microsoft.Data.SqlClient;

// A small local service that shows a table's source rows from DWH, for the dictionary site.
// Settings (environment variables, or rows-helper/settings.local.json, which is git-ignored):
//   ANALYSIS_DICTIONARY_DWH_SERVER    the SQL Server that holds DWH (required)
//   ANALYSIS_DICTIONARY_DWH_DATABASE  the warehouse database (required); also used when a source names no database
//   ANALYSIS_DICTIONARY_DWH_DATABASES other databases on the same server that sources may read, comma-separated (optional)
//   ANALYSIS_DICTIONARY_DATA          the extractor's output folder (default ../web/public/data)
//   ANALYSIS_DICTIONARY_ROWS_URL      where to listen (default http://127.0.0.1:5199, this machine only)
//   ANALYSIS_DICTIONARY_DWH_ENCRYPT   "true" to require an encrypted connection (default: encrypt when the server can)
//   ANALYSIS_DICTIONARY_DWH_USER      a SQL login (or DWH_SQL_USER); without one, Windows sign-in is used
//   ANALYSIS_DICTIONARY_DWH_PASSWORD  its password (or DWH_SQL_PASS); environment only, never the settings file
var settings = Settings.Load(AppContext.BaseDirectory, Directory.GetCurrentDirectory());
var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls(settings.Url);
builder.Logging.SetMinimumLevel(LogLevel.Warning);
var app = builder.Build();

app.Use(async (context, next) =>
{
    // Rows are for the screen only: never cached by a browser or a proxy.
    context.Response.Headers.CacheControl = "no-store";
    await next();
});

app.MapGet("/health", () => Results.Json(new { ok = settings.Ready, database = settings.Database is null ? null : "configured" }));

// wait=long gives a slow source up to 90 seconds instead of 15; the site offers it only after a timeout.
app.MapGet("/rows", async (string model, string table, string? source, string? wait, CancellationToken cancel) =>
{
    if (!settings.Ready) return Problem(503, "not-configured", "The DWH connection is not set up on this machine.");
    var paths = SourcePlan.DetailPaths(settings.DataRoot, model);
    if (paths.Count == 0) return Problem(404, "missing", "That model was not found in the snapshot.");
    var details = new Dictionary<string, JsonDocument>();
    try
    {
        JsonElement? Load(string id)
        {
            if (details.TryGetValue(id, out var cached)) return cached.RootElement;
            if (!paths.TryGetValue(id, out var path) || SourcePlan.ReadData(settings.DataRoot, path) is not { } document) return null;
            details[id] = document;
            return document.RootElement;
        }
        var plan = SourcePlan.Plan(table, source, settings.Database!, Load, settings.OtherDatabases);
        var sources = plan.Options.Select(option => new { name = option.ObjectName, kind = option.Kind, partitions = option.Partitions.Select(part => new { name = part.Name, rows = part.RowCount, processedAt = part.ProcessedAt }) });
        if (plan.Sql is null)
            return Results.Json(new { code = plan.RefusalCode, message = plan.Refusal, chain = plan.CopyChain, source = plan.Source?.ObjectName, sources }, statusCode: 422);
        var waitLong = string.Equals(wait, "long", StringComparison.OrdinalIgnoreCase);
        try
        {
            var result = await RowsReader.ReadAsync(settings.ConnectionStringFor(plan.Database!), plan.Sql, plan.ModelNames,
                waitLong ? RowsReader.LongTimeoutSeconds : RowsReader.TimeoutSeconds, cancel);
            return Results.Json(new
            {
                source = plan.Source!.ObjectName,
                kind = plan.Source.Kind,
                database = plan.Database,
                chain = plan.CopyChain,
                sources,
                sql = plan.Sql,
                columns = result.Columns.Select(column => new { name = column.Name, type = column.Type, modelName = column.ModelName }),
                rows = result.Rows,
                more = result.More,
                elapsedMs = result.ElapsedMs,
            });
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested)
        {
            return Results.StatusCode(499);
        }
        catch (SqlException exception) when (exception.Number == -2)
        {
            return Results.Json(new
            {
                code = "timeout",
                message = waitLong
                    ? $"{plan.Source!.ObjectName} took longer than {RowsReader.LongTimeoutSeconds} seconds."
                    : $"{plan.Source!.ObjectName} took longer than {RowsReader.TimeoutSeconds} seconds; it may be a heavy view.",
                canWaitLonger = !waitLong,
            }, statusCode: 504);
        }
        catch (SqlException exception) when (exception.Number == 208)
        {
            return Problem(404, "source-missing", $"{plan.Source!.ObjectName} was not found in {plan.Database}; the model may point to an old name.");
        }
        catch (SqlException exception) when (exception.Number is 18456 or 4060)
        {
            return Problem(502, "sign-in", "DWH refused the helper's sign-in; check the login it is set up with.");
        }
        catch (SqlException exception)
        {
            app.Logger.LogWarning("DWH query failed with SQL error {Number}", exception.Number);
            return Problem(502, "unreachable", "DWH could not answer right now.");
        }
    }
    finally
    {
        foreach (var document in details.Values) document.Dispose();
    }
});

app.Run();

static IResult Problem(int status, string code, string message) => Results.Json(new { code, message }, statusCode: status);

internal sealed record Settings(string? Server, string? Database, string DataRoot, string Url, bool Encrypt, string? User, IReadOnlyList<string> OtherDatabases)
{
    // Kept out of the record's members so it can never show up in a ToString or a log line.
    private string? password;

    public bool Ready => !string.IsNullOrWhiteSpace(Server) && !string.IsNullOrWhiteSpace(Database) && Directory.Exists(DataRoot)
        && (User is null || !string.IsNullOrEmpty(password));

    /// <summary>The connection to one of the configured databases (the plan only ever names those).</summary>
    public string ConnectionStringFor(string database) => new SqlConnectionStringBuilder
    {
        DataSource = Server,
        InitialCatalog = database,
        // A SQL login when a user is set (the password only ever comes from an environment variable), otherwise Windows sign-in.
        IntegratedSecurity = User is null,
        UserID = User ?? string.Empty,
        Password = User is null ? string.Empty : password ?? string.Empty,
        ApplicationIntent = ApplicationIntent.ReadOnly,
        ApplicationName = "Analysis Dictionary rows helper",
        // Older warehouse servers often cannot negotiate the encryption SqlClient now insists on; SSMS's default is optional.
        Encrypt = Encrypt ? SqlConnectionEncryptOption.Mandatory : SqlConnectionEncryptOption.Optional,
        TrustServerCertificate = true,
        ConnectTimeout = 10,
    }.ConnectionString;

    public static Settings Load(params string[] folders)
    {
        Dictionary<string, string>? local = null;
        foreach (var folder in folders)
        {
            var file = Path.Combine(folder, "settings.local.json");
            if (File.Exists(file)) { local = JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(file)); break; }
        }
        string? Get(string name, string key) => Environment(name) ?? local?.GetValueOrDefault(key);
        var data = Get("ANALYSIS_DICTIONARY_DATA", "data") ?? Path.Combine(Directory.GetCurrentDirectory(), "..", "web", "public", "data");
        var user = Environment("ANALYSIS_DICTIONARY_DWH_USER") ?? Environment("DWH_SQL_USER") ?? local?.GetValueOrDefault("user");
        return new Settings(Get("ANALYSIS_DICTIONARY_DWH_SERVER", "server"), Get("ANALYSIS_DICTIONARY_DWH_DATABASE", "database"),
            Path.GetFullPath(data), Get("ANALYSIS_DICTIONARY_ROWS_URL", "url") ?? "http://127.0.0.1:5199",
            string.Equals(Get("ANALYSIS_DICTIONARY_DWH_ENCRYPT", "encrypt"), "true", StringComparison.OrdinalIgnoreCase),
            string.IsNullOrWhiteSpace(user) ? null : user,
            (Get("ANALYSIS_DICTIONARY_DWH_DATABASES", "databases") ?? string.Empty)
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            // Never read from the settings file: a password stays in the environment only.
            password = Environment("ANALYSIS_DICTIONARY_DWH_PASSWORD") ?? Environment("DWH_SQL_PASS"),
        };
    }

    /// <summary>A variable from this process, or from the Windows user's saved variables (set after this shell started).</summary>
    private static string? Environment(string name)
    {
        var value = System.Environment.GetEnvironmentVariable(name);
        if (string.IsNullOrEmpty(value) && OperatingSystem.IsWindows())
            value = System.Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.User);
        return string.IsNullOrEmpty(value) ? null : value;
    }
}
