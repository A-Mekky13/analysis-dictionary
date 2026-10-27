namespace AnalysisDictionary.Extractor;

// What changed between two extractions of a model. Each extraction compares itself with the
// previous one and adds the differences to a rolling log, so changes stay visible however often it runs.
internal static class ModelChanges
{
    public const int WindowDays = 30;
    private static readonly StringComparer Names = StringComparer.OrdinalIgnoreCase;

    public static ChangeState Capture(ModelSnapshot snapshot)
    {
        var tableNames = snapshot.Tables.ToDictionary(table => table.Id, table => table.Name);
        return new ChangeState(1,
            snapshot.Tables.Select(table => new ChangeStateTable(table.Name, table.Hidden,
                table.Columns.Select(column => new ChangeStateColumn(column.Name, column.DataType, column.Hidden)).ToArray(),
                table.Measures.Select(measure => new ChangeStateMeasure(measure.Name, measure.Expression, measure.Hidden)).ToArray())).ToArray(),
            snapshot.Relationships.Select(relationship => new ChangeStateRelationship(relationship.Id,
                tableNames.GetValueOrDefault(relationship.SourceTableId, relationship.SourceTableId),
                tableNames.GetValueOrDefault(relationship.TargetTableId, relationship.TargetTableId))).ToArray());
    }

    /// <summary>The new log: this extraction's changes first, then earlier ones still inside the window.
    /// Without a previous log and state, history starts now.</summary>
    public static ChangesFile Update(ChangesFile? previousLog, ChangeState? previousState, ChangeState current, DateTimeOffset at)
    {
        if (previousLog is null || previousState is null) return new ChangesFile(2, at, []);
        var kept = previousLog.Entries.Where(entry => entry.At >= at.AddDays(-WindowDays) && entry.At < at);
        return new ChangesFile(2, previousLog.TrackedSince, [.. Compare(previousState, current, at), .. kept]);
    }

    public static IReadOnlyList<ChangeEntry> Compare(ChangeState before, ChangeState after, DateTimeOffset at)
    {
        var entries = new List<ChangeEntry>();
        var oldTables = ByName(before.Tables, table => table.Name);
        var newTables = ByName(after.Tables, table => table.Name);
        foreach (var table in after.Tables.Where(table => !oldTables.ContainsKey(table.Name)))
            entries.Add(new(at, "table", "added", table.Name, table.Name));
        foreach (var table in before.Tables.Where(table => !newTables.ContainsKey(table.Name)))
            entries.Add(new(at, "table", "removed", table.Name, table.Name));

        foreach (var table in after.Tables.Where(table => oldTables.ContainsKey(table.Name)))
        {
            var old = oldTables[table.Name];
            if (old.Hidden != table.Hidden)
                entries.Add(new(at, "table", "changed", table.Name, table.Name, Visibility(table.Hidden)));
            var oldColumns = ByName(old.Columns, column => column.Name);
            var newColumns = ByName(table.Columns, column => column.Name);
            foreach (var column in table.Columns)
            {
                if (!oldColumns.TryGetValue(column.Name, out var was)) { entries.Add(new(at, "column", "added", table.Name, column.Name)); continue; }
                var details = new List<string>();
                if (was.DataType != column.DataType) details.Add($"{was.DataType} → {column.DataType}");
                if (was.Hidden != column.Hidden) details.Add(Visibility(column.Hidden));
                if (details.Count > 0) entries.Add(new(at, "column", "changed", table.Name, column.Name, string.Join(" · ", details)));
            }
            foreach (var column in old.Columns.Where(column => !newColumns.ContainsKey(column.Name)))
                entries.Add(new(at, "column", "removed", table.Name, column.Name));
        }

        // Measure names are unique across a model, so a measure that moves table is a change, not a removal.
        // Measures of added or removed tables are covered by the table's own entry.
        var oldMeasures = ByName(before.Tables.SelectMany(table => table.Measures.Select(measure => (Table: table.Name, Measure: measure))), item => item.Measure.Name);
        var newMeasures = ByName(after.Tables.SelectMany(table => table.Measures.Select(measure => (Table: table.Name, Measure: measure))), item => item.Measure.Name);
        var added = newMeasures.Values.Where(item => !oldMeasures.ContainsKey(item.Measure.Name) && oldTables.ContainsKey(item.Table)).ToList();
        var removed = oldMeasures.Values.Where(item => !newMeasures.ContainsKey(item.Measure.Name) && newTables.ContainsKey(item.Table)).ToList();
        // A removed and an added measure with the same DAX in the same table is a rename, when the match is unambiguous.
        foreach (var gone in removed.ToArray())
        {
            if (string.IsNullOrWhiteSpace(gone.Measure.Expression)) continue;
            var sameDax = added.Where(item => Names.Equals(item.Table, gone.Table) && item.Measure.Expression == gone.Measure.Expression).ToArray();
            if (sameDax.Length != 1 || removed.Count(item => Names.Equals(item.Table, gone.Table) && item.Measure.Expression == gone.Measure.Expression) != 1) continue;
            entries.Add(new(at, "measure", "renamed", sameDax[0].Table, sameDax[0].Measure.Name, $"was {gone.Measure.Name}"));
            added.Remove(sameDax[0]);
            removed.Remove(gone);
        }
        entries.AddRange(added.Select(item => new ChangeEntry(at, "measure", "added", item.Table, item.Measure.Name, After: item.Measure.Expression)));
        entries.AddRange(removed.Select(item => new ChangeEntry(at, "measure", "removed", item.Table, item.Measure.Name, Before: item.Measure.Expression)));
        foreach (var (name, current) in newMeasures)
        {
            if (!oldMeasures.TryGetValue(name, out var was)) continue;
            var details = new List<string>();
            var daxChanged = was.Measure.Expression != current.Measure.Expression;
            if (daxChanged) details.Add("DAX edited");
            if (!Names.Equals(was.Table, current.Table)) details.Add($"moved from {was.Table}");
            if (was.Measure.Hidden != current.Measure.Hidden) details.Add(Visibility(current.Measure.Hidden));
            if (details.Count > 0)
                entries.Add(new(at, "measure", "changed", current.Table, current.Measure.Name, string.Join(" · ", details),
                    daxChanged ? was.Measure.Expression : null, daxChanged ? current.Measure.Expression : null));
        }

        var oldRelationships = ByName(before.Relationships, relationship => relationship.Id);
        var newRelationships = ByName(after.Relationships, relationship => relationship.Id);
        foreach (var relationship in after.Relationships)
        {
            if (!oldRelationships.TryGetValue(relationship.Id, out var was))
                entries.Add(new(at, "relationship", "added", relationship.Source, relationship.Target));
            else if (!Names.Equals(was.Source, relationship.Source) || !Names.Equals(was.Target, relationship.Target))
                entries.Add(new(at, "relationship", "changed", relationship.Source, relationship.Target, $"was {was.Source} → {was.Target}"));
        }
        foreach (var relationship in before.Relationships.Where(relationship => !newRelationships.ContainsKey(relationship.Id)))
            entries.Add(new(at, "relationship", "removed", relationship.Source, relationship.Target));

        string[] kinds = ["measure", "table", "column", "relationship"];
        return entries.OrderBy(entry => Array.IndexOf(kinds, entry.Kind))
            .ThenBy(entry => entry.Table, StringComparer.OrdinalIgnoreCase)
            .ThenBy(entry => entry.Name, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    private static string Visibility(bool hidden) => hidden ? "now hidden" : "now visible";

    // First item per name; names are unique in a model, but a damaged file must not stop an extraction.
    private static Dictionary<string, T> ByName<T>(IEnumerable<T> items, Func<T, string> name)
    {
        var result = new Dictionary<string, T>(Names);
        foreach (var item in items) result.TryAdd(name(item), item);
        return result;
    }
}
