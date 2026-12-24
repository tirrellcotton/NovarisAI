using System.Text.Json;
using NovarisAI.Core.Interfaces;
using NovarisAI.Core.Models;

namespace NovarisAI.Services;

/// <summary>Discovers and calls tools over anonymous public HTTPS MCP endpoints.</summary>
public sealed class McpClient : IMcpClient
{
    private const int MaxToolPages = 4;
    private const int MaxTools = 200;

    /// <summary>Checks the endpoint URL format and any literal address. DNS results are checked when connecting.</summary>
    public static bool IsValidUrl(string url) => McpEndpoint.TryParse(url, out _);

    /// <summary>Lists the tools exposed by the endpoint.</summary>
    public async Task<IReadOnlyList<McpTool>> ListAsync(string url, CancellationToken cancellationToken)
    {
        using var timeout = CreateTimeout(cancellationToken);
        await using var session = new McpSession(GetEndpoint(url));
        await session.InitializeAsync(timeout.Token);
        return await ListToolsAsync(session, timeout.Token);
    }

    /// <summary>Calls a tool that the caller has authorized and returns its structured or text output.</summary>
    public async Task<string> CallAsync(string url, string tool, JsonElement arguments, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(tool) || tool.Length > 128 || arguments.ValueKind != JsonValueKind.Object)
        {
            throw new ArgumentException("An MCP tool name and object arguments are required.");
        }

        using var timeout = CreateTimeout(cancellationToken);
        await using var session = new McpSession(GetEndpoint(url));
        await session.InitializeAsync(timeout.Token);
        var result = await session.RequestAsync("tools/call", new { name = tool, arguments }, timeout.Token);
        return GetToolOutput(result);
    }

    private static async Task<IReadOnlyList<McpTool>> ListToolsAsync(McpSession session, CancellationToken cancellationToken)
    {
        var tools = new Dictionary<string, McpTool>(StringComparer.Ordinal);
        string? cursor = null;

        for (var page = 0; page < MaxToolPages; page++)
        {
            var result = await session.RequestAsync("tools/list", cursor is null ? null : new { cursor }, cancellationToken);
            AddTools(result, tools);
            cursor = ReadString(result, "nextCursor");

            if (cursor is null)
            {
                return tools.Values.ToArray();
            }

            if (cursor.Length is 0 or > 4096)
            {
                throw new InvalidDataException("The MCP tool listing returned an invalid cursor.");
            }
        }

        throw new InvalidDataException("The MCP tool listing exceeded the page limit.");
    }

    private static void AddTools(JsonElement result, Dictionary<string, McpTool> tools)
    {
        if (!result.TryGetProperty("tools", out var items) || items.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidDataException("The MCP tool listing did not contain an array of tools.");
        }

        if (items.GetArrayLength() + tools.Count > MaxTools)
        {
            throw new InvalidDataException("The MCP tool listing exceeded the tool limit.");
        }

        foreach (var item in items.EnumerateArray())
        {
            var tool = ReadTool(item);

            if (!tools.TryAdd(tool.Name, tool))
            {
                throw new InvalidDataException("The MCP tool listing contained duplicate tool names.");
            }
        }
    }

    private static McpTool ReadTool(JsonElement item)
    {
        var name = ReadString(item, "name");

        if (string.IsNullOrWhiteSpace(name) || name.Length > 128 ||
            !item.TryGetProperty("inputSchema", out var schema) || schema.ValueKind != JsonValueKind.Object)
        {
            throw new InvalidDataException("The MCP tool listing contained an invalid tool.");
        }

        var description = ReadString(item, "description") ?? string.Empty;
        var readOnly = item.TryGetProperty("annotations", out var annotations) &&
                       annotations.ValueKind == JsonValueKind.Object &&
                       annotations.TryGetProperty("readOnlyHint", out var readHint) &&
                       readHint.ValueKind == JsonValueKind.True &&
                       (!annotations.TryGetProperty("destructiveHint", out var destructiveHint) ||
                        destructiveHint.ValueKind == JsonValueKind.False);
        return new McpTool(name, description, schema, readOnly);
    }

    private static string GetToolOutput(JsonElement result)
    {
        if (result.TryGetProperty("isError", out var error) && error.ValueKind != JsonValueKind.False)
        {
            throw new InvalidDataException("The MCP tool returned an error.");
        }

        if (result.TryGetProperty("structuredContent", out var structured) && structured.ValueKind == JsonValueKind.Object)
        {
            return structured.GetRawText();
        }

        if (!result.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.Array)
        {
            return string.Empty;
        }

        return string.Join("\n", content.EnumerateArray()
            .Where(item => ReadString(item, "type") == "text")
            .Select(item => ReadString(item, "text"))
            .Where(text => text is not null));
    }

    private static string? ReadString(JsonElement value, string property) =>
        value.ValueKind == JsonValueKind.Object &&
        value.TryGetProperty(property, out var member) && member.ValueKind == JsonValueKind.String
            ? member.GetString()
            : null;

    private static Uri GetEndpoint(string url) => McpEndpoint.TryParse(url, out var endpoint)
        ? endpoint
        : throw new ArgumentException("An MCP endpoint must use a public HTTPS URL without credentials or a query string.", nameof(url));

    private static CancellationTokenSource CreateTimeout(CancellationToken cancellationToken)
    {
        var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        return timeout;
    }
}
