namespace NovarisAI.Core.Models;

/// <summary>Validated file metadata and text captured when the user sent the message.</summary>
public sealed class MessageAttachment
{
    public int Id { get; set; }

    public int ConversationMessageId { get; set; }

    public string FileName { get; set; } = string.Empty;

    public long SizeBytes { get; set; }

    public string ExtractedText { get; set; } = string.Empty;
}
