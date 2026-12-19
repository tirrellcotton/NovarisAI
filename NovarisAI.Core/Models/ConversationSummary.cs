namespace NovarisAI.Core.Models;

/// <summary>Sidebar projection of a saved conversation without its full transcript.</summary>
public sealed record ConversationSummary(int Id, string Title, DateTime UpdatedUtc);
