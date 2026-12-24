using System.Net;
using System.Text.Json;
using NovarisAI.BusinessLogic;
using NovarisAI.Core.Interfaces;
using NovarisAI.Core.Models;
using NovarisAI.Services;

const string question = "Search for the latest .NET documentation.";
const string endpoint = "https://research.example.org/mcp";
const string approvedTool = "find_docs";
const string evidence = "Example documentation at https://docs.example.org/guide";

await CheckSkippedAsync("Offline mode", Settings("Offline"), question);
await CheckSkippedAsync("Invalid settings", "{", question);
await CheckSkippedAsync("Ordinary hybrid prompt", Settings("Hybrid"), "Write a thank-you note.");
await CheckLookupAsync("Hybrid", question);
await CheckLookupAsync("Online", question);
await CheckBuiltInLookupsAsync();
await CheckExaAsync();
await CheckWikiLinksAsync();
await CheckForecastAsync();
await CheckRejectedToolAsync(new McpTool("other_tool", "Search", QuerySchema(), true));
await CheckRejectedToolAsync(new McpTool(approvedTool, "Search", QuerySchema(), false));
await CheckRejectedToolAsync(new McpTool(approvedTool, "Search", JsonSerializer.SerializeToElement(new { type = "object" }), true));
await CheckCustomDiscoveryAsync();
await CheckFailureAsync();
await CheckDiscoveryFailuresAsync();
await CheckCancellationAsync();
CheckEndpointValidation();

Console.WriteLine("Research checks passed.");

static string Settings(string mode, string name = "Docs provider") => JsonSerializer.Serialize(new
{
    mode,
    servers = new[] { new { name, url = endpoint, tools = new[] { approvedTool } } }
});

static JsonElement QuerySchema() => JsonSerializer.SerializeToElement(new
{
    type = "object",
    properties = new { query = new { type = "string" } },
    required = new[] { "query" }
});

static McpTool ApprovedTool() => new(approvedTool, "Search documentation", QuerySchema(), true);

static async Task CheckSkippedAsync(string scenario, string settings, string prompt)
{
    var client = new StubMcpClient([ApprovedTool()]);
    var result = await new ResearchService(client).LookupAsync(settings, prompt, CancellationToken.None);
    Require(client.ListCalls == 0 && client.CallCalls == 0, $"{scenario} must stay local.");
    Require(string.IsNullOrEmpty(result.Context), $"{scenario} must yield no research context.");
}

static async Task CheckLookupAsync(string mode, string prompt)
{
    var client = new StubMcpClient([ApprovedTool()]) { Response = evidence };
    var result = await new ResearchService(client).LookupAsync(Settings(mode), prompt, CancellationToken.None);
    Require(client.ListCalls == 1 && client.CallCalls == 1, $"{mode} must discover and call the approved tool.");
    Require(client.CalledUrl == endpoint && client.CalledTool == approvedTool, "The call must target the enabled provider and tool.");
    Require(client.Arguments.GetProperty("query").GetString() == prompt, "The tool must receive the research query.");
    Require(result.Context.Contains(evidence, StringComparison.Ordinal), "Research context must include returned evidence.");
    Require(result.Footer.Contains("Docs provider", StringComparison.Ordinal), "The lookup must identify its provider.");
    Require(result.Footer.Contains("https://docs.example.org/guide", StringComparison.Ordinal), "The footer must link to returned sources.");
}

static async Task CheckRejectedToolAsync(McpTool tool)
{
    var client = new StubMcpClient([tool]) { Response = evidence };
    var result = await new ResearchService(client).LookupAsync(Settings("Online"), question, CancellationToken.None);
    Require(client.ListCalls == 1 && client.CallCalls == 0, "An unapproved or incompatible tool must never be called.");
    Require(string.IsNullOrEmpty(result.Context), "An unapproved or incompatible tool must yield no research context.");
    Require(result.Footer.Contains("tool", StringComparison.OrdinalIgnoreCase), "The footer must identify the tool problem.");
}

static async Task CheckBuiltInLookupsAsync()
{
    (string Prompt, string Tool)[] scenarios =
    [
        ("What changed in .NET 11?", "microsoft_docs_search"),
        ("Cloudflare Workers docs", "search_cloudflare_documentation"),
        ("Search Wikipedia for Ada Lovelace", "wikipedia_search_articles"),
        ("Search Wikidata for Chicago", "wikidata_search_entities"),
        ("Find arXiv papers on transformers", "arxiv_search_papers"),
        ("Hacker News about Rust", "hn_search_content"),
        ("OpenAI API documentation", "search_openai_docs"),
        ("Search the web for coffee", "web_search_exa")
    ];
    Require(ResearchCatalog.Servers.Count == scenarios.Length + 1, "The catalog must include the eight search providers and weather.");
    var settings = EnabledBuiltIns();
    var tools = scenarios.Select(scenario => new McpTool(scenario.Tool, "Search", QuerySchema(), false)).ToArray();

    foreach (var (prompt, toolName) in scenarios)
    {
        var provider = ResearchCatalog.Servers.Single(server => server.Tools.Contains(toolName));
        var client = new StubMcpClient(tools) { Response = evidence };
        var result = await new ResearchService(client).LookupAsync(settings, prompt, CancellationToken.None);
        Require(client.ListCalls == 1 && client.CallCalls == 1, $"'{prompt}' must use one provider.");
        Require(client.CalledUrl == provider.Url && client.CalledTool == toolName, $"'{prompt}' must reach the approved {toolName} tool.");
        Require(result.Context.Contains(evidence, StringComparison.Ordinal), $"'{prompt}' must pass returned evidence to the answer.");
    }
}

static string EnabledBuiltIns() => JsonSerializer.Serialize(new { mode = "Hybrid", servers = ResearchCatalog.Servers });

static async Task CheckExaAsync()
{
    var schema = JsonSerializer.SerializeToElement(new
    {
        type = "object",
        properties = new { query = new { type = "string" }, objective = new { type = "string" } },
        required = new[] { "query", "objective" }
    });
    var client = new StubMcpClient([new McpTool("web_search_exa", "Search", schema, false)])
        { Response = evidence };
    var service = new ResearchService(client);
    var result = await service.LookupAsync(EnabledBuiltIns(), "Search the web for NASA Artemis", default);
    Require(result.Context.Contains(evidence) && client.Arguments.GetProperty("query").GetString() == "NASA Artemis",
        "Exa must receive the requested search terms.");
    Require(!string.IsNullOrWhiteSpace(client.Arguments.GetProperty("objective").GetString()),
        "Exa requires a search objective.");
    Require((await service.DiscoverAsync(endpoint, default)).Count == 0, "The Exa exception must be endpoint-specific.");
}

static async Task CheckWikiLinksAsync()
{
    var client = new StubMcpClient([
        new McpTool("wikipedia_search_articles", "Search", QuerySchema(), true),
        new McpTool("wikidata_search_entities", "Search", QuerySchema(), true)
    ]) { Response = """{"results":[{"pageid":974,"id":"Q7259"}]}""" };
    var service = new ResearchService(client);
    var article = await service.LookupAsync(EnabledBuiltIns(), "Who was Ada Lovelace?", default);
    Require(article.Footer.Contains("https://en.wikipedia.org/?curid=974"), "The article must link to the source page.");
    var entity = await service.LookupAsync(EnabledBuiltIns(), "Search Wikidata for Ada Lovelace", default);
    Require(entity.Footer.Contains("https://www.wikidata.org/wiki/Q7259"), "The entity must link to the source record.");
}

static async Task CheckCustomDiscoveryAsync()
{
    var client = new StubMcpClient(
    [
        ApprovedTool(),
        new McpTool("microsoft_docs_search", "Search", QuerySchema(), false),
        new McpTool("needs_another_field", "Search", JsonSerializer.SerializeToElement(new
        {
            type = "object",
            properties = new { query = new { type = "string" }, scope = new { type = "string" } },
            required = new[] { "query", "scope" }
        }), true)
    ]);
    var tools = await new ResearchService(client).DiscoverAsync(endpoint, CancellationToken.None);
    Require(tools.Select(tool => tool.Name).SequenceEqual([approvedTool]),
        "A custom host must declare a read-only tool with a compatible search schema, even if it uses a built-in tool name.");
}

static async Task CheckForecastAsync()
{
    const string geocode = "openmeteo_search_locations";
    const string forecast = "openmeteo_get_forecast";
    const string forecastText = "The forecast calls for light rain.";
    var provider = ResearchCatalog.Servers.Single(server => server.Tools.Contains(forecast));
    var settings = EnabledBuiltIns();
    var client = new StubMcpClient(
        [new McpTool(geocode, "Find a city", default, true), new McpTool(forecast, "Fetch a forecast", default, true)])
    {
        Respond = (tool, arguments) =>
        {
            if (tool == geocode)
            {
                Require(arguments.GetProperty("name").GetString() == "Chicago", "Geocoding must use the city from the question.");
                return """{"results":[{"latitude":42,"longitude":-87}]}""";
            }

            Require(tool == forecast, "Weather lookup may call only its approved tools.");
            Require(arguments.GetProperty("latitude").GetDouble() == 42 &&
                    arguments.GetProperty("longitude").GetDouble() == -87, "Forecast lookup must use the geocoded coordinates.");
            return forecastText;
        }
    };
    var result = await new ResearchService(client).LookupAsync(settings, "What is the weather in Chicago today?", CancellationToken.None);
    Require(client.CallCalls == 2, "A weather lookup must geocode and fetch a forecast.");
    Require(client.CalledUrl == provider.Url, "Weather lookup must reach the approved forecast provider.");
    Require(result.Context.Contains(forecastText, StringComparison.Ordinal), "The answer must receive the forecast.");
    Require(result.Footer.Contains("https://open-meteo.com/", StringComparison.Ordinal), "The weather lookup must credit Open-Meteo.");
}

static async Task CheckFailureAsync()
{
    const string detail = "private upstream diagnostics";
    (Exception Error, string Notice)[] scenarios =
    [
        (new HttpRequestException(detail, null, HttpStatusCode.TooManyRequests), "rate limit"),
        (new HttpRequestException(detail, null, HttpStatusCode.Unauthorized), "access"),
        (new HttpRequestException(detail, null, HttpStatusCode.Forbidden), "access"),
        (new HttpRequestException(detail, null, HttpStatusCode.ServiceUnavailable), "unavailable"),
        (new HttpRequestException(detail), "connect"),
        (new TaskCanceledException(detail), "timed out")
    ];
    var settings = Settings("Online", "Docs [Open](https://bad.test)");

    foreach (var (error, notice) in scenarios)
    {
        var client = new StubMcpClient([ApprovedTool()]) { Error = error };
        var result = await new ResearchService(client).LookupAsync(settings, question, CancellationToken.None);
        Require(client.CallCalls == 1, "The provider failure check must exercise an attempted lookup.");
        Require(string.IsNullOrEmpty(result.Context), "A provider failure must yield no research context.");
        Require(result.Footer.Contains("Docs", StringComparison.Ordinal) &&
                result.Footer.Contains(notice, StringComparison.OrdinalIgnoreCase), $"The footer must identify the provider and indicate '{notice}'.");
        Require(!result.Footer.Contains(detail, StringComparison.Ordinal), "The footer must omit raw provider error details.");
        Require(!result.Footer.Contains("](https://bad.test)", StringComparison.Ordinal), "The provider name must not introduce a Markdown link.");
    }
}

static async Task CheckDiscoveryFailuresAsync()
{
    var exa = ResearchCatalog.Servers.Single(server => server.Name == "Exa Web Search");
    var client = new StubMcpClient([]) { DiscoveryError = new HttpRequestException("private", null, HttpStatusCode.TooManyRequests) };
    var service = new ResearchService(client);
    var result = await service.LookupAsync(EnabledBuiltIns(), "Search the web for coffee", default);
    Require(result.Footer.Contains(exa.Name) && result.Footer.Contains("429") && !result.Footer.Contains("private"),
        "Discovery rate limits must identify the selected provider without exposing diagnostics.");
    Require(client.CallCalls == 0 && result.Context == "", "A discovery failure must skip the tool call.");

    var weather = ResearchCatalog.Servers.Single(server => server.Tools.Contains("openmeteo_get_forecast"));
    var partial = new ResearchService(new StubMcpClient([new McpTool("openmeteo_get_forecast", "", default, true)]));
    Require((await partial.DiscoverAsync(weather.Url, default)).Count == 0,
        "A weather server without geocoding must not pass its connection test.");
    var missing = await partial.LookupAsync(EnabledBuiltIns(), "Weather in Chicago", default);
    Require(missing.Footer.Contains(weather.Name) && missing.Footer.Contains("tool"),
        "Incomplete weather support must be reported as a tool problem.");
}

static async Task CheckCancellationAsync()
{
    using var cancellation = new CancellationTokenSource();
    var client = new StubMcpClient([ApprovedTool()]) { CancelOnCall = cancellation.Cancel };

    try
    {
        await new ResearchService(client).LookupAsync(Settings("Online"), question, cancellation.Token);
    }
    catch (OperationCanceledException)
    {
        Require(client.CallCalls == 1, "Cancellation must propagate from the provider call.");
        return;
    }

    throw new InvalidOperationException("The lookup must propagate cancellation.");
}

static void CheckEndpointValidation()
{
    Require(McpClient.IsValidUrl(endpoint), "HTTPS public hostnames must be accepted.");
    Require(!McpClient.IsValidUrl("http://research.example.org/mcp"), "Insecure HTTP endpoints must be rejected.");
    Require(!McpClient.IsValidUrl("https://localhost/mcp"), "Loopback hostnames must be rejected.");
    Require(!McpClient.IsValidUrl("https://127.0.0.1/mcp"), "Loopback IP addresses must be rejected.");
    Require(!McpClient.IsValidUrl("https://192.168.1.1/mcp"), "Private IP addresses must be rejected.");
}

static void Require(bool condition, string message)
{
    if (!condition)
    {
        throw new InvalidOperationException(message);
    }
}

sealed class StubMcpClient(IReadOnlyList<McpTool> tools) : IMcpClient
{
    public int ListCalls { get; private set; }
    public int CallCalls { get; private set; }
    public string? CalledUrl { get; private set; }
    public string? CalledTool { get; private set; }
    public JsonElement Arguments { get; private set; }
    public string Response { get; init; } = "";
    public Func<string, JsonElement, string>? Respond { get; init; }
    public Exception? Error { get; init; }
    public Exception? DiscoveryError { get; init; }
    public Action? CancelOnCall { get; init; }

    public Task<IReadOnlyList<McpTool>> ListAsync(string url, CancellationToken cancellationToken)
    {
        ListCalls++;
        return DiscoveryError is null ? Task.FromResult(tools) : Task.FromException<IReadOnlyList<McpTool>>(DiscoveryError);
    }

    public Task<string> CallAsync(string url, string tool, JsonElement arguments, CancellationToken cancellationToken)
    {
        CallCalls++;
        CalledUrl = url;
        CalledTool = tool;
        Arguments = arguments.Clone();
        CancelOnCall?.Invoke();
        cancellationToken.ThrowIfCancellationRequested();
        return Error is null ? Task.FromResult(Respond?.Invoke(tool, arguments) ?? Response) : Task.FromException<string>(Error);
    }
}
