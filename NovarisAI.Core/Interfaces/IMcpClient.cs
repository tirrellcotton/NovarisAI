using System.Text.Json;
using NovarisAI.Core.Models;

namespace NovarisAI.Core.Interfaces;

public interface IMcpClient
{
    Task<IReadOnlyList<McpTool>> ListAsync(string url, CancellationToken cancellationToken);
    Task<string> CallAsync(string url, string tool, JsonElement arguments, CancellationToken cancellationToken);
}
