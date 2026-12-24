using System.Net;
using System.Net.Http.Headers;
using System.Net.ServerSentEvents;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace NovarisAI.Services;

internal sealed class McpSession(Uri endpoint) : IAsyncDisposable
{
    private const int MaxMessageBytes = 512 * 1024;
    private const string LatestProtocolVersion = "2025-11-25";
    private const string ProtocolVersionHeader = "MCP-Protocol-Version";
    private const string SessionHeader = "Mcp-Session-Id";

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private static readonly HttpClient Http = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        UseProxy = false,
        ActivityHeadersPropagator = null,
        ConnectCallback = McpEndpoint.ConnectAsync,
        ConnectTimeout = TimeSpan.FromSeconds(8),
        MaxResponseHeadersLength = 16,
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        MaxConnectionsPerServer = 8
    });

    private string? _protocolVersion;
    private string? _sessionId;
    private int _nextId;

    internal async Task InitializeAsync(CancellationToken cancellationToken)
    {
        var result = await RequestAsync("initialize", new
        {
            protocolVersion = LatestProtocolVersion,
            capabilities = new { },
            clientInfo = new { name = "NovarisAI", version = "1.0" }
        }, cancellationToken);

        _protocolVersion = result.TryGetProperty("protocolVersion", out var version) &&
                           version.ValueKind == JsonValueKind.String
            ? version.GetString()
            : null;

        if (_protocolVersion is not ("2025-11-25" or "2025-06-18" or "2025-03-26"))
        {
            throw new InvalidDataException("The MCP server selected an unsupported protocol version.");
        }

        if (!result.TryGetProperty("capabilities", out var capabilities) ||
            capabilities.ValueKind != JsonValueKind.Object ||
            !capabilities.TryGetProperty("tools", out var tools) ||
            tools.ValueKind != JsonValueKind.Object)
        {
            throw new InvalidDataException("The MCP server does not advertise tools.");
        }

        await SendNotificationAsync("notifications/initialized", null, cancellationToken);
    }

    internal async Task<JsonElement> RequestAsync(string method, object? parameters, CancellationToken cancellationToken)
    {
        var id = ++_nextId;
        using var request = CreatePost(new RpcRequest(id, method, parameters));

        try
        {
            using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            response.EnsureSuccessStatusCode();

            if (method == "initialize")
            {
                _sessionId = ReadSessionId(response);
            }

            return await ReadResultAsync(response.Content, id, cancellationToken);
        }
        catch (OperationCanceledException) when (method != "initialize")
        {
            using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(1));

            try
            {
                await SendNotificationAsync("notifications/cancelled", new { requestId = id }, cleanup.Token);
            }
            catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException)
            {
                // Cancellation is best effort if the connection or session has ended.
            }

            throw;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_sessionId is null || _protocolVersion is null)
        {
            return;
        }

        using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(1));
        using var request = CreateRequest(HttpMethod.Delete);

        try
        {
            using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cleanup.Token);
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException)
        {
            // Closing the HTTP session is best effort.
        }
    }

    private async Task SendNotificationAsync(string method, object? parameters, CancellationToken cancellationToken)
    {
        using var request = CreatePost(new RpcRequest(null, method, parameters));
        using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        RequireAccepted(response);
    }

    private async Task<JsonElement> ReadResultAsync(HttpContent content, int id, CancellationToken cancellationToken)
    {
        var mediaType = content.Headers.ContentType?.MediaType;

        if (string.Equals(mediaType, "application/json", StringComparison.OrdinalIgnoreCase))
        {
            await content.LoadIntoBufferAsync(MaxMessageBytes, cancellationToken);
            await using var stream = await content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
            return GetResult(document.RootElement, id);
        }

        if (string.Equals(mediaType, "text/event-stream", StringComparison.OrdinalIgnoreCase))
        {
            return await ReadEventStreamAsync(content, id, cancellationToken);
        }

        throw new InvalidDataException("The MCP server returned an unsupported response type.");
    }

    private async Task<JsonElement> ReadEventStreamAsync(HttpContent content, int id, CancellationToken cancellationToken)
    {
        await using var stream = await content.ReadAsStreamAsync(cancellationToken);
        using var limitedStream = new McpReadStream(stream, MaxMessageBytes);

        await foreach (var item in SseParser.Create(limitedStream).EnumerateAsync(cancellationToken))
        {
            if (item.Data.Length == 0)
            {
                continue;
            }

            using var document = JsonDocument.Parse(item.Data);
            var message = document.RootElement;

            if (message.ValueKind != JsonValueKind.Object)
            {
                throw new InvalidDataException("The MCP event did not contain a JSON-RPC message.");
            }

            if (message.TryGetProperty("method", out var method))
            {
                await HandleServerRequestAsync(message, method, cancellationToken);
                continue;
            }

            return GetResult(message, id);
        }

        throw new InvalidDataException("The MCP event stream ended before returning a response.");
    }

    private async Task HandleServerRequestAsync(JsonElement message, JsonElement method, CancellationToken cancellationToken)
    {
        if (!message.TryGetProperty("id", out var id) ||
            id.ValueKind is not (JsonValueKind.Number or JsonValueKind.String))
        {
            return;
        }

        var reply = method.ValueKind == JsonValueKind.String && method.GetString() == "ping"
            ? (object)new { jsonrpc = "2.0", id, result = new { } }
            : new { jsonrpc = "2.0", id, error = new { code = -32601, message = "Method not found" } };
        using var request = CreatePost(reply);
        using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        RequireAccepted(response);
    }

    private HttpRequestMessage CreatePost(object message)
    {
        var body = JsonSerializer.SerializeToUtf8Bytes(message, JsonOptions);

        if (body.Length > MaxMessageBytes)
        {
            throw new InvalidDataException("The MCP request exceeded the message size limit.");
        }

        var request = CreateRequest(HttpMethod.Post);
        request.Content = new ByteArrayContent(body);
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json") { CharSet = "utf-8" };
        return request;
    }

    private HttpRequestMessage CreateRequest(HttpMethod method)
    {
        // The connect callback guards TCP, so require a TCP-based HTTP version.
        var request = new HttpRequestMessage(method, endpoint)
        {
            Version = HttpVersion.Version20,
            VersionPolicy = HttpVersionPolicy.RequestVersionOrLower
        };
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));

        if (_protocolVersion is not null)
        {
            request.Headers.Add(ProtocolVersionHeader, _protocolVersion);
        }

        if (_sessionId is not null)
        {
            request.Headers.Add(SessionHeader, _sessionId);
        }

        return request;
    }

    private static string? ReadSessionId(HttpResponseMessage response)
    {
        if (!response.Headers.TryGetValues(SessionHeader, out var values))
        {
            return null;
        }

        var ids = values.Take(2).ToArray();

        if (ids.Length != 1 || ids[0].Length is 0 or > 1024 || ids[0].Any(character => character is < '!' or > '~'))
        {
            throw new InvalidDataException("The MCP server returned an invalid session identifier.");
        }

        return ids[0];
    }

    private static JsonElement GetResult(JsonElement message, int id)
    {
        if (message.ValueKind != JsonValueKind.Object ||
            !message.TryGetProperty("jsonrpc", out var version) ||
            version.ValueKind != JsonValueKind.String || version.GetString() != "2.0" ||
            !message.TryGetProperty("id", out var responseId) ||
            responseId.ValueKind != JsonValueKind.Number ||
            !responseId.TryGetInt32(out var number) || number != id)
        {
            throw new InvalidDataException("The MCP response did not match the JSON-RPC request.");
        }

        if (message.TryGetProperty("error", out _))
        {
            throw new InvalidDataException("The MCP server returned a JSON-RPC error.");
        }

        if (!message.TryGetProperty("result", out var result) || result.ValueKind != JsonValueKind.Object)
        {
            throw new InvalidDataException("The MCP response did not contain a result.");
        }

        return result.Clone();
    }

    private static void RequireAccepted(HttpResponseMessage response)
    {
        response.EnsureSuccessStatusCode();

        if (response.StatusCode != HttpStatusCode.Accepted)
        {
            throw new InvalidDataException("The MCP server did not acknowledge the message.");
        }
    }

    private sealed record RpcRequest(int? Id, string Method, [property: JsonPropertyName("params")] object? Parameters)
    {
        public string Jsonrpc => "2.0";
    }
}
