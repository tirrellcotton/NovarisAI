using System.Text.Json;
using System.Text.RegularExpressions;
using NovarisAI.Core.Interfaces;
using NovarisAI.Core.Models;
using static NovarisAI.BusinessLogic.ResearchCatalog;

namespace NovarisAI.BusinessLogic;

public sealed class ResearchService(IMcpClient client)
{
    private sealed record Settings(string Mode, ResearchServer[] Servers);
    private static readonly ResearchResult Local = new("", "");
    private const RegexOptions MatchOptions = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;

    public async Task<IReadOnlyList<McpTool>> DiscoverAsync(string url, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        var tools = await client.ListAsync(url, timeout.Token);
        var supported = tools.Where(tool => Supports(url, tool)).DistinctBy(tool => tool.Name).Take(64).ToArray();

        if (url == Weather && supported.Length != 2)
            return [];

        return supported;
    }

    public async Task<ResearchResult> LookupAsync(string? settings, string question, CancellationToken cancellationToken)
    {
        var options = Parse(settings);

        if (options is null || string.IsNullOrWhiteSpace(question))
            return Local;

        if (question.Length > 1024)
            return new("", "\n\n> **Local answer** · Use a shorter question for online research (up to 1,024 characters).");

        var preferred = PreferredUrl(question);

        if (options.Mode == "Hybrid" && preferred is null)
            return Local;

        var target = SelectServer(options.Servers, preferred ?? Exa);

        if (target is null)
            return ResearchFailure.LocalAnswer(Servers.Single(server => server.Url == (preferred ?? Exa)),
                "No matching server is enabled. Enable one in MCP servers.");

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));

        try
        {
            var text = await FetchAsync(target, question, timeout.Token);
            cancellationToken.ThrowIfCancellationRequested();
            return string.IsNullOrWhiteSpace(text)
                ? ResearchFailure.LocalAnswer(target, target.Url == Weather
                    ? "No forecast was returned. Include a city and region in your question."
                    : "No results were returned. Try different search terms.")
                : WithSources(target, text);
        }
        catch (Exception error) when (!cancellationToken.IsCancellationRequested)
        {
            return ResearchFailure.LocalAnswer(target, ResearchFailure.Describe(error));
        }
    }

    private static Settings? Parse(string? json)
    {
        if (json is not { Length: > 0 and <= 32768 })
            return null;

        try
        {
            var options = JsonSerializer.Deserialize<Settings>(json, JsonSerializerOptions.Web);
            return options is { Mode: "Hybrid" or "Online", Servers.Length: <= 18 } &&
                   options.Servers.All(IsValid) ? options : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static bool IsValid(ResearchServer? server) =>
        server is { Name.Length: > 0 and <= 48, Url.Length: > 0 and <= 500, Tools.Length: > 0 and <= 8 } &&
        server.Tools.All(name => name is { Length: > 0 and <= 128 });

    // Named searches take precedence over topic words in the search terms.
    private static readonly (string Url, string Pattern)[] Routes =
    [
        (Exa, @"\b(exa|search (?:the )?web|web search)\b"),
        (Wikipedia, @"\bwikipedia\b"),
        (Wikidata, @"\bwikidata\b"),
        (Arxiv, @"\barxiv\b"),
        (HackerNews, @"\bhacker\s*news\b"),
        (Weather, @"\b(weather|forecast|temperature|rain|snow|humidity)\b"),
        (Arxiv, @"\b(research papers?|scientific papers?|preprints?)\b"),
        (Cloudflare, @"\bcloudflare\b"),
        (OpenAi, @"\b(openai|chatgpt|codex|responses api)\b"),
        (Learn, @"(\.net\b|\b(microsoft|windows|azure|powershell|dotnet|blazor|aspnet)\b|c#)"),
        (Exa, @"\b(search|lookup|look up|today|latest|current|recent|sources?|cite|verify|news|documentation)\b"),
        (Wikipedia, @"^\s*(who (is|was|were)|what (is|was|are|were)|when (did|was)|where (is|was))\s")
    ];

    private static string? PreferredUrl(string question)
    {
        foreach (var (url, pattern) in Routes)
        {
            if (Regex.IsMatch(question, pattern, MatchOptions))
                return url;
        }

        return null;
    }

    private static ResearchServer? SelectServer(ResearchServer[] servers, string preferred)
    {
        var exact = servers.FirstOrDefault(server => server.Url == preferred);

        if (exact is not null || preferred == Weather)
            return exact;

        // Never broadcast the same question to every enabled provider.
        return servers.FirstOrDefault(server => server.Url == Exa)
            ?? servers.FirstOrDefault(server => Servers.All(known => known.Url != server.Url))
            ?? (servers is [var only] && only.Url != Weather ? only : null);
    }

    private async Task<string> FetchAsync(ResearchServer server, string question, CancellationToken token)
    {
        var tools = await DiscoverAsync(server.Url, token);
        var allowed = tools.Where(tool => server.Tools.Contains(tool.Name)).ToArray();

        if (server.Url == Weather && allowed.Length == 2)
            return await WeatherLookup.FetchAsync(client, question, token);

        var tool = allowed.FirstOrDefault();

        if (server.Url == Weather || tool is null || QueryKey(tool.InputSchema, server.Url == Exa) is not { } key)
            throw new McpToolsUnavailableException();

        var query = SearchTerms(server.Url, question);
        var fields = new Dictionary<string, string> { [key] = query };

        if (server.Url == Exa && tool.InputSchema.GetProperty("properties").TryGetProperty("objective", out _))
            fields["objective"] = "Find authoritative primary sources answering the query. Include source URLs and publication dates.";

        var arguments = JsonSerializer.SerializeToElement(fields);
        return await client.CallAsync(server.Url, tool.Name, arguments, token);
    }

    private static string SearchTerms(string url, string question)
    {
        var prefix = url switch
        {
            Wikipedia => @"(?:search |look up )?wikipedia(?: for| about)?|who (?:is|was|were)|what (?:is|was|are|were)",
            Wikidata => @"(?:search |look up )?wikidata(?: for| about)?",
            Arxiv => @"(?:find |search )?(?:arxiv )?(?:(?:research |scientific )?papers? )?(?:on|about|for)",
            HackerNews => @"(?:search )?hacker\s*news(?: for| about| on)?",
            Exa => @"search (?:the )?web for|web search",
            _ => null
        };

        if (prefix is null)
            return question;

        var terms = Regex.Replace(question, $@"^\s*(?:{prefix})[\s:]+", "", MatchOptions).Trim().TrimEnd('?');
        return terms.Length > 0 ? terms : question;
    }

    private static ResearchResult WithSources(ResearchServer server, string text)
    {
        var context = text[..Math.Min(text.Length, 12000)];
        var footer = $"\n\n**MCP source** · {ResearchFailure.DisplayName(server)}";

        if (server.Url == Weather)
            footer += " · [Open-Meteo](https://open-meteo.com/)";
        else if (server.Url is Wikipedia or Wikidata)
            footer += WikiLinks(server.Url, text);
        else
            footer += SourceLinks(context);

        return new(context, footer);
    }

    // These servers return article and entity identifiers rather than source URLs.
    private static string WikiLinks(string url, string text)
    {
        try
        {
            using var document = JsonDocument.Parse(text);

            if (document.RootElement.ValueKind != JsonValueKind.Object ||
                !document.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
                return SourceLinks(text);

            var links = results.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.Object)
                .Select(item => WikiLink(url, item)).OfType<string>().Take(3);
            return string.Concat(links.Select((link, index) => $" · [Result {index + 1}]({link})"));
        }
        catch (JsonException)
        {
            return SourceLinks(text);
        }
    }

    private static string? WikiLink(string url, JsonElement item)
    {
        if (url == Wikipedia && item.TryGetProperty("pageid", out var page) &&
            page.ValueKind == JsonValueKind.Number && page.TryGetInt64(out var id) && id > 0)
            return $"https://en.wikipedia.org/?curid={id}";

        if (url == Wikidata && item.TryGetProperty("id", out var entity) && entity.ValueKind == JsonValueKind.String &&
            Regex.IsMatch(entity.GetString()!, @"\AQ[0-9]{1,20}\z"))
            return $"https://www.wikidata.org/wiki/{entity.GetString()}";

        return null;
    }

    private static string SourceLinks(string context)
    {
        var urls = Regex.Matches(context, @"https://[a-zA-Z0-9./_%#-]+", RegexOptions.CultureInvariant)
            .Select(match => match.Value.TrimEnd('.', ','))
            .Where(value => Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Host.Contains('.'))
            .Distinct().Take(3);
        return string.Concat(urls.Select((url, index) => $" · [{new Uri(url).Host} {index + 1}]({url})"));
    }
}
