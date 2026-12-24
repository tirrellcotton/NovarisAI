using System.Text.Json;
using System.Text.RegularExpressions;
using NovarisAI.Core.Models;

namespace NovarisAI.BusinessLogic;

public sealed record ResearchServer(string Name, string Url, string[] Tools);
public sealed record ResearchResult(string Context, string Footer);

public static class ResearchCatalog
{
    internal const string Learn = "https://learn.microsoft.com/api/mcp";
    internal const string Weather = "https://open-meteo.caseyjhand.com/mcp";
    internal const string Cloudflare = "https://docs.mcp.cloudflare.com/mcp";
    internal const string Exa = "https://mcp.exa.ai/mcp";
    internal const string Wikipedia = "https://wikipedia.caseyjhand.com/mcp";
    internal const string Wikidata = "https://wikidata.caseyjhand.com/mcp";
    internal const string OpenAi = "https://developers.openai.com/mcp";
    internal const string Arxiv = "https://arxiv.caseyjhand.com/mcp";
    internal const string HackerNews = "https://hn.caseyjhand.com/mcp";
    internal const string Geocode = "openmeteo_search_locations";
    internal const string Forecast = "openmeteo_get_forecast";

    public static IReadOnlyList<ResearchServer> Servers { get; } =
    [
        new("Microsoft Learn", Learn, ["microsoft_docs_search"]),
        new("Weather · Open-Meteo via cyanheads", Weather, [Geocode, Forecast]),
        new("Cloudflare Docs", Cloudflare, ["search_cloudflare_documentation"]),
        new("Exa Web Search", Exa, ["web_search_exa"]),
        new("Wikipedia", Wikipedia, ["wikipedia_search_articles"]),
        new("Wikidata", Wikidata, ["wikidata_search_entities"]),
        new("OpenAI Docs", OpenAi, ["search_openai_docs"]),
        new("arXiv", Arxiv, ["arxiv_search_papers"]),
        new("Hacker News", HackerNews, ["hn_search_content"])
    ];

    // Built-ins are restricted to reviewed tools at their exact endpoint. For custom
    // servers, require both a read-only declaration and a compatible search schema.
    internal static bool Supports(string url, McpTool tool)
    {
        var known = Servers.FirstOrDefault(server => server.Url == url);

        if (known is not null)
            return known.Tools.Contains(tool.Name) && (url == Weather || QueryKey(tool.InputSchema, url == Exa) is not null);

        return tool.ReadOnly && Regex.IsMatch(tool.Name, @"^[a-zA-Z0-9_.-]{1,128}$") &&
               QueryKey(tool.InputSchema) is not null;
    }

    internal static string? QueryKey(JsonElement schema, bool includeObjective = false)
    {
        if (schema.ValueKind != JsonValueKind.Object ||
            !schema.TryGetProperty("properties", out var fields) || fields.ValueKind != JsonValueKind.Object)
            return null;

        foreach (var key in new[] { "query", "search", "q", "search_query", "searchTerm", "question" })
        {
            if (fields.TryGetProperty(key, out var field) && field.ValueKind == JsonValueKind.Object &&
                field.TryGetProperty("type", out var type) && type.ValueEquals("string") &&
                AcceptsFields(schema, key, includeObjective))
                return key;
        }

        return null;
    }

    private static bool AcceptsFields(JsonElement schema, string key, bool includeObjective) =>
        !schema.TryGetProperty("required", out var required) ||
        required.ValueKind == JsonValueKind.Array && required.EnumerateArray().All(field =>
            field.ValueEquals(key) || includeObjective && field.ValueEquals("objective"));
}
