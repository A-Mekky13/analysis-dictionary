using System.Text;

namespace AnalysisDictionary.Extractor;

// Token/reference approach informed by Tabular Editor 2 FormulaFixup.
// See THIRD-PARTY-NOTICES.md. This scanner does not evaluate DAX.
internal static class DaxMeasureLineage
{
    private sealed record Token(char Kind, string Text);

    public static MeasureLineageSnapshot Build(IReadOnlyList<TableSnapshot> tables, Action<string>? diagnostic = null)
    {
        var comparer = StringComparer.OrdinalIgnoreCase;
        var byTable = tables.ToDictionary(t => t.Name, comparer);
        var byMeasure = tables.SelectMany(t => t.Measures.Select(m => (Table: t, Measure: m)))
            .GroupBy(x => x.Measure.Name, comparer).ToDictionary(g => g.Key, g => g.ToArray(), comparer);
        var columnNames = tables.SelectMany(t => t.Columns).Select(c => c.Name).ToHashSet(comparer);
        var dependencies = new List<LineageDiscoverer.RawDependency>();
        var unresolved = 0;
        foreach (var table in tables)
        foreach (var measure in table.Measures)
        {
            var before = unresolved;
            var tokens = Scan(measure.Expression, out var valid);
            if (!valid) { unresolved++; diagnostic?.Invoke($"{table.Name}[{measure.Name}]: malformed token"); continue; }
            // Virtual columns can shadow real measures. Do not guess in that case.
            var aliases = tokens.Where(t => t.Kind == 's').Select(t => t.Text).ToHashSet(comparer);
            for (var i = 0; i < tokens.Count; i++)
            {
                var token = tokens[i];
                if (token.Kind != 'r') continue;
                var qualifier = i > 0 && tokens[i - 1].Kind is 'i' or 'q' ? tokens[i - 1].Text : null;
                TableSnapshot? targetTable = null;
                MeasureSnapshot? target = null;
                if (qualifier is not null)
                {
                    if (!byTable.TryGetValue(qualifier, out targetTable)) { unresolved++; continue; }
                    if (targetTable.Columns.Any(c => comparer.Equals(c.Name, token.Text))) continue;
                    target = targetTable.Measures.FirstOrDefault(m => comparer.Equals(m.Name, token.Text));
                    if (target is null) { unresolved++; continue; }
                }
                else
                {
                    if (!byMeasure.TryGetValue(token.Text, out var candidates))
                    {
                        if (!columnNames.Contains(token.Text) && !aliases.Contains(token.Text)) unresolved++;
                        continue;
                    }
                    if (candidates.Length != 1 || columnNames.Contains(token.Text) || aliases.Contains(token.Text))
                    { unresolved++; continue; }
                    targetTable = candidates[0].Table;
                    target = candidates[0].Measure;
                }
                dependencies.Add(new(table.Name, measure.Name, "MEASURE", targetTable!.Name, target.Name, "MEASURE"));
            }
            if (unresolved > before) diagnostic?.Invoke($"{table.Name}[{measure.Name}]: {unresolved - before} unresolved reference(s)");
        }
        var result = LineageDiscoverer.Resolve(dependencies, tables);
        return result with {
            Status = unresolved == 0 ? "complete" : "partial",
            UnresolvedCount = unresolved,
            Warning = unresolved == 0 ? null : "Some DAX references are ambiguous or unsupported and were omitted. Lineage may be incomplete."
        };
    }

    private static List<Token> Scan(string text, out bool valid)
    {
        var tokens = new List<Token>();
        valid = true;
        for (var i = 0; i < text.Length;)
        {
            var c = text[i];
            if (char.IsWhiteSpace(c)) { i++; continue; }
            if (i + 1 < text.Length && ((c == '/' && text[i + 1] == '/') || (c == '-' && text[i + 1] == '-')))
            { while (i < text.Length && text[i] != '\n' && text[i] != '\r') i++; continue; }
            if (i + 1 < text.Length && c == '/' && text[i + 1] == '*')
            {
                var end = text.IndexOf("*/", i + 2, StringComparison.Ordinal);
                if (end < 0) { valid = false; break; }
                i = end + 2; continue;
            }
            if (c is '\'' or '"' or '[')
            {
                var close = c == '[' ? ']' : c;
                var value = new StringBuilder();
                var closed = false;
                i++;
                while (i < text.Length)
                {
                    if (text[i] == close)
                    {
                        i++;
                        if (i < text.Length && text[i] == close) { value.Append(close); i++; continue; }
                        closed = true; break;
                    }
                    value.Append(text[i++]);
                }
                if (!closed) { valid = false; break; }
                tokens.Add(new(c == '[' ? 'r' : c == '\'' ? 'q' : 's', value.ToString()));
                continue;
            }
            if (char.IsLetter(c) || c == '_')
            {
                var start = i++;
                while (i < text.Length && (char.IsLetterOrDigit(text[i]) || text[i] == '_')) i++;
                var name = text[start..i];
                tokens.Add(new(name.Equals("RETURN", StringComparison.OrdinalIgnoreCase) ? 'p' : 'i', name));
                continue;
            }
            tokens.Add(new('p', c.ToString())); i++;
        }
        return tokens;
    }
}
