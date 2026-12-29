using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using System.Text.RegularExpressions;
using NovarisAI.Core.Models;

namespace NovarisAI.BusinessLogic;

/// <summary>Maps provider failures to safe guidance shared by connection tests and saved replies.</summary>
public static class ResearchFailure
{
    public const string MissingTools = "A required read-only tool is unavailable. Check the server and tool permissions in MCP servers.";
    private const string Timeout = "The request timed out. Retry or choose another provider.";
    private const string Connection = "Could not connect. Check your internet connection and the server address.";
    private const string InvalidAddress = "Use a public HTTPS server URL without credentials or query parameters.";

    // Exception messages and response bodies may contain private queries or endpoint details.
    public static string Describe(Exception error) => error switch
    {
        McpToolsUnavailableException => MissingTools,
        OperationCanceledException or TimeoutException => Timeout,
        HttpRequestException http => DescribeHttp(http.StatusCode),
        SocketException => Connection,
        InvalidDataException or JsonException => "The server returned an unsupported MCP response. Test the connection or choose another provider.",
        ArgumentException => InvalidAddress,
        _ => "The lookup failed. Test the connection in MCP servers or try again later."
    };

    private static string DescribeHttp(HttpStatusCode? status) => status switch
    {
        HttpStatusCode.TooManyRequests => "Rate limit reached (HTTP 429). Try again later or choose another provider.",
        HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden =>
            $"Access denied (HTTP {(int)status}). Choose a server that allows requests without sign-in.",
        HttpStatusCode.RequestTimeout or HttpStatusCode.GatewayTimeout => Timeout,
        HttpStatusCode.NotFound => "The MCP endpoint was not found. Check the server address.",
        >= HttpStatusCode.InternalServerError => "The service is unavailable. Try again later.",
        null => Connection,
        _ => "The MCP request failed. Check the endpoint and try again."
    };

    internal static string DisplayName(ResearchServer server)
    {
        var known = ResearchCatalog.Servers.FirstOrDefault(item => item.Url == server.Url);

        if (known is not null)
            return known.Name;

        var name = Regex.Replace(server.Name, @"[^\p{L}\p{N} .·-]", "").Trim();
        return name.Length > 0 ? name : "Custom MCP server";
    }

    internal static ResearchResult LocalAnswer(ResearchServer server, string reason) =>
        new("", $"\n\n> **Local answer** · {DisplayName(server)} — {reason}");
}
