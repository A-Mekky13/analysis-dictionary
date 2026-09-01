namespace AnalysisDictionary.Extractor;

internal static class LayoutEngine
{
    public static IReadOnlyDictionary<string, NodePosition> Compute(ModelSnapshot snapshot)
    {
        var count = snapshot.Tables.Count;
        var degrees = snapshot.Tables.ToDictionary(table => table.Id, _ => 0);
        foreach (var link in snapshot.Relationships)
        {
            if (degrees.ContainsKey(link.SourceTableId)) degrees[link.SourceTableId]++;
            if (degrees.ContainsKey(link.TargetTableId)) degrees[link.TargetTableId]++;
        }

        var maxDegree = Math.Max(1, degrees.Values.DefaultIfEmpty(1).Max());
        var radius = Math.Max(70, Math.Cbrt(Math.Max(1, count)) * 23);
        var result = new Dictionary<string, NodePosition>();
        const double goldenAngle = Math.PI * (3 - 2.23606797749979);

        for (var index = 0; index < count; index++)
        {
            var table = snapshot.Tables[index];
            var y = 1 - 2 * ((index + 0.5) / count);
            var radial = Math.Sqrt(Math.Max(0, 1 - y * y));
            var theta = goldenAngle * index;
            var centrality = degrees[table.Id] / (double)maxDegree;
            var layer = Math.Max(0.28, 0.94 - centrality * 0.58);
            result[table.Id] = new NodePosition(
                Math.Cos(theta) * radial * radius * layer,
                y * radius * layer,
                Math.Sin(theta) * radial * radius * layer);
        }

        return result;
    }
}
