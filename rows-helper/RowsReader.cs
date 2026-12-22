using System.Data;
using System.Globalization;
using Microsoft.Data.SqlClient;

namespace AnalysisDictionary.RowsHelper;

public sealed record RowsColumn(string Name, string Type, string? ModelName);
public sealed record RowsResult(IReadOnlyList<RowsColumn> Columns, IReadOnlyList<string?[]> Rows, long ElapsedMs, bool More);

/// <summary>Runs one planned query on DWH and hands back at most 200 rows as text. The rows are never kept.</summary>
public static class RowsReader
{
    public const int TimeoutSeconds = 60;
    /// <summary>For a slow view, asked for only after the normal wait ran out.</summary>
    public const int LongTimeoutSeconds = 300;
    /// <summary>Longer values are cut: a sample is for looking, not for copying whole documents out.</summary>
    public const int MaxCellLength = 2000;

    public static async Task<RowsResult> ReadAsync(string connectionString, string sql, IReadOnlyDictionary<string, string> modelNames, int timeoutSeconds, CancellationToken cancel)
    {
        var watch = System.Diagnostics.Stopwatch.StartNew();
        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync(cancel);
        // Read uncommitted: a sample need not wait behind the warehouse's own loads, and takes no locks of its own.
        // The transaction is always rolled back, so even a model query with side effects changes nothing.
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.ReadUncommitted, cancel);
        try
        {
            await using (var limit = new SqlCommand($"SET ROWCOUNT {SourcePlan.RowLimit + 1};", connection, transaction))
                await limit.ExecuteNonQueryAsync(cancel);
            await using var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = timeoutSeconds };
            await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SingleResult, cancel);
            var columns = Enumerable.Range(0, reader.FieldCount)
                .Select(index => new RowsColumn(reader.GetName(index), reader.GetDataTypeName(index), modelNames.TryGetValue(reader.GetName(index), out var model) ? model : null))
                .ToArray();
            var rows = new List<string?[]>();
            var more = false;
            while (await reader.ReadAsync(cancel))
            {
                if (rows.Count == SourcePlan.RowLimit) { more = true; break; }
                var row = new string?[reader.FieldCount];
                for (var index = 0; index < reader.FieldCount; index++)
                    row[index] = reader.IsDBNull(index) ? null : Format(reader.GetValue(index));
                rows.Add(row);
            }
            return new RowsResult(columns, rows, watch.ElapsedMilliseconds, more);
        }
        finally
        {
            try { await transaction.RollbackAsync(CancellationToken.None); } catch (InvalidOperationException) { /* already closed */ }
        }
    }

    /// <summary>Values as they are stored, not in a local format: dates in ISO order, numbers with a dot.</summary>
    public static string Format(object value)
    {
        var text = value switch
        {
            DateTime date => date.TimeOfDay == TimeSpan.Zero ? date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : date.ToString("yyyy-MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture),
            DateTimeOffset offset => offset.ToString("yyyy-MM-dd HH:mm:ss.fff zzz", CultureInfo.InvariantCulture),
            TimeSpan time => time.ToString("c", CultureInfo.InvariantCulture),
            bool flag => flag ? "1" : "0",
            byte[] bytes => "0x" + Convert.ToHexString(bytes.AsSpan(0, Math.Min(bytes.Length, 32))) + (bytes.Length > 32 ? "…" : string.Empty),
            IFormattable number => number.ToString(null, CultureInfo.InvariantCulture),
            _ => value.ToString() ?? string.Empty,
        };
        return text.Length > MaxCellLength ? text[..MaxCellLength] + "…" : text;
    }
}
