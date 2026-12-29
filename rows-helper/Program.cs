using System.Text.Json;
using System.Text.RegularExpressions;
using AnalysisDictionary.RowsHelper;
using Microsoft.Data.SqlClient;

// A small local service that shows a table's source rows from DWH (or another configured server), for the dictionary site.
// Settings (environment variables, or rows-helper/settings.local.json, which is git-ignored):
//   ANALYSIS_DICTIONARY_DWH_SERVER    the SQL Server that holds DWH (required)
//   ANALYSIS_DICTIONARY_DWH_DATABASE  the warehouse database (required); also used when a source names no database
//   ANALYSIS_DICTIONARY_DWH_DATABASES other databases on the same server that sources may read, comma-separated (optional)
//   ANALYSIS_DICTIONARY_DATA          the extractor's output folder (default ../web/public/data)
//   ANALYSIS_DICTIONARY_ROWS_URL      where to listen (default http://127.0.0.1:5199, this machine only)
//   ANALYSIS_DICTIONARY_DWH_ENCRYPT   "true" to require an encrypted connection (default: encrypt when the server can)
//   ANALYSIS_DICTIONARY_DWH_USER      a SQL login (or DWH_SQL_USER); without one, Windows sign-in is used
//   ANALYSIS_DICTIONARY_DWH_PASSWORD  its password (or DWH_SQL_PASS); environment only, never the settings file
// Sources on other SQL Servers: a "servers" list in the settings file, each with its "server", its "databases"
// (comma-separated) and optionally a "login" label. The label X reads the SQL login from X_SQL_USER and X_SQL_PASS in the
// environment; without a label, Windows sign-in is used.
Settings settings;
try { settings = Settings.Load(AppContext.BaseDirectory, Directory.GetCurrentDirectory()); }
catch (SettingsException exception)
{
    Console.Error.WriteLine($"The rows helper cannot start: {exception.Message}");
    return 1;
}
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

// Queries by the id the site gives each run. A run outlives the request that started it, so the window's
// "open in a new tab" picks up a running or just-finished query instead of starting it again; closing the window
// stops it at once. Answers are kept in memory for 15 minutes at most.
var runs = new RunRegistry<IResult>(orphanGrace: TimeSpan.FromSeconds(15), keepFinished: TimeSpan.FromMinutes(15));
var runId = new Regex("^[A-Za-z0-9-]{8,64}$", RegexOptions.Compiled);

app.MapPost("/cancel", (string run) =>
{
    runs.Cancel(run);
    return Results.NoContent();
});

app.MapGet("/health", () => Results.Json(new { ok = settings.Ready, database = settings.Database is null ? null : "configured" }));

// wait=long gives a slow source up to 5 minutes instead of 1; at the minute the site offers to stop it.
app.MapGet("/rows", async (string model, string table, string? source, string? wait, string? run, CancellationToken aborted) =>
{
    var waitLong = string.Equals(wait, "long", StringComparison.OrdinalIgnoreCase);
    var id = run is not null && runId.IsMatch(run) ? run : null;
    try
    {
        // A run is only joined by a request for the same table and source.
        return await runs.Attach(id, string.Join('\u001f', model, table, source, waitLong), cancel => Query(model, table, source, waitLong, cancel), aborted);
    }
    catch (OperationCanceledException) when (aborted.IsCancellationRequested)
    {
        // This tab stopped waiting; the run itself may carry on for another tab.
        return Results.StatusCode(499);
    }
});

async Task<IResult> Query(string model, string table, string? source, bool waitLong, CancellationToken cancel)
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
        var sources = plan.Options.Select(option => new { name = option.ObjectName, kind = option.Kind, partitions = option.Partitions.Select(part => new { name = part.Name, rows = part.RowCount, processedAt = part.ProcessedAt, index = part.Index }) });
        if (plan.Sql is null)
            return Results.Json(new { code = plan.RefusalCode, message = plan.Refusal, chain = plan.CopyChain, source = plan.Source?.ObjectName, sources }, statusCode: 422);
        var server = settings.ServerFor(plan.Database!);
        var copySql = settings.CopySqlFor(plan.Database!, plan.CopySql);
        if (!server.CanSignIn)
            return Problem(503, "not-configured", $"The sign-in for the {plan.Database} database is not set up on this machine.", copySql);
        try
        {
            var result = await RowsReader.ReadAsync(server.ConnectionString(plan.Database!, settings.Encrypt), plan.Sql, plan.ModelNames,
                waitLong ? RowsReader.LongTimeoutSeconds : RowsReader.TimeoutSeconds, cancel);
            return Results.Json(new
            {
                source = plan.Source!.ObjectName,
                kind = plan.Source.Kind,
                database = plan.Database,
                chain = plan.CopyChain,
                sources,
                sql = plan.Sql,
                copySql,
                columns = result.Columns.Select(column => new { name = column.Name, type = column.Type, modelName = column.ModelName }),
                rows = result.Rows,
                more = result.More,
                elapsedMs = result.ElapsedMs,
            });
        }
        catch (Exception exception) when (cancel.IsCancellationRequested && exception is OperationCanceledException or SqlException)
        {
            // Stopped by the site (the window closed): SqlClient reports a cancelled command as a SqlException.
            return Results.StatusCode(499);
        }
        catch (SqlException exception) when (exception.Number == -2)
        {
            return Results.Json(new
            {
                code = "timeout",
                message = waitLong
                    ? $"{plan.Source!.ObjectName} took longer than {Duration(RowsReader.LongTimeoutSeconds)}."
                    : $"{plan.Source!.ObjectName} took longer than {Duration(RowsReader.TimeoutSeconds)}; it may be a heavy view.",
                canWaitLonger = !waitLong,
                copySql,
            }, statusCode: 504);
        }
        catch (SqlException exception) when (exception.Number == 208)
        {
            // The same error means "the source is gone" and "the source (a view) reads something that is gone".
            var missing = SourcePlan.MissingObject(exception.Message);
            return missing is not null && !SourcePlan.SameObject(missing, plan.Source!.ObjectName)
                ? Problem(424, "source-broken", $"{plan.Source.ObjectName} is in {plan.Database} but cannot run: it reads {missing}, which no longer exists.", copySql)
                : Problem(404, "source-missing", $"{plan.Source!.ObjectName} was not found in {plan.Database}; the model may point to an old name.", copySql);
        }
        catch (SqlException exception) when (exception.Number is 18456 or 4060)
        {
            return Problem(502, "sign-in", $"The server that holds {plan.Database} refused the helper's sign-in; check the login it is set up with.");
        }
        catch (SqlException exception)
        {
            app.Logger.LogWarning("A query on {Database} failed with SQL error {Number}", plan.Database, exception.Number);
            return Problem(502, "unreachable", $"The server that holds {plan.Database} could not answer right now.", copySql);
        }
    }
    finally
    {
        foreach (var document in details.Values) document.Dispose();
    }
}

app.Run();
return 0;

static string Duration(int seconds) => seconds % 60 == 0 ? (seconds == 60 ? "a minute" : $"{seconds / 60} minutes") : $"{seconds} seconds";

// copySql: the query to try in SSMS, when there is one (a timeout or a broken view is exactly when it helps).
static IResult Problem(int status, string code, string message, string? copySql = null) =>
    copySql is null ? Results.Json(new { code, message }, statusCode: status) : Results.Json(new { code, message, copySql }, statusCode: status);
