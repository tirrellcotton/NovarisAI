using System.Text.Json;

namespace NovarisAI.Core.Models;

public sealed record McpTool(string Name, string Description, JsonElement InputSchema, bool ReadOnly);
