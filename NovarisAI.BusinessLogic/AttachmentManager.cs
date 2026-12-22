using System.Text.Json;
using NovarisAI.Core.Interfaces;
using NovarisAI.Core.Models;

namespace NovarisAI.BusinessLogic;

public sealed record AttachmentSource(string Name, long Size, Func<Stream> Open);

public sealed class AttachmentManager(IAttachmentTextExtractor extractor)
{
    private const int MiB = 1024 * 1024;
    public const int TextBudget = 16_000;
    private static readonly HashSet<string> Extensions =
    [
        ".txt", ".md", ".cs", ".cshtml", ".py", ".js", ".ts", ".html", ".css",
        ".json", ".sql", ".xml", ".csv", ".pdf", ".docx", ".xlsx", ".pptx"
    ];

    /// <summary>Returns the unused extraction allowance for a chat, including previously saved files.</summary>
    public static int RemainingCharacters(IEnumerable<ConversationMessage> messages)
    {
        var used = messages.SelectMany(m => m.Attachments).Sum(a => a.ExtractedText.Length);
        return Math.Max(0, TextBudget - used);
    }

    public async Task<List<MessageAttachment>> ReadAsync(IReadOnlyList<AttachmentSource> files,
        Conversation? conversation, string? prompt, CancellationToken cancellationToken)
    {
        if (files.Count == 0) return [];

        if (string.IsNullOrWhiteSpace(prompt))
            throw new AttachmentException("Enter a prompt to send files.");

        if (files.Count > 5 || files.Sum(file => file.Size) > 25 * MiB)
            throw new AttachmentException("Attach up to 5 files totaling at most 25 MiB.");

        var remaining = RemainingCharacters(conversation?.Messages ?? []);
        var result = new List<MessageAttachment>();

        foreach (var file in files)
        {
            var extension = Validate(file);
            await using var stream = file.Open();
            var text = await extractor.ExtractAsync(stream, extension, remaining, cancellationToken);
            result.Add(new MessageAttachment { FileName = file.Name, SizeBytes = file.Size, ExtractedText = text });
            remaining -= text.Length;
        }
        return result;
    }

    private static string Validate(AttachmentSource file)
    {
        if (file.Size is <= 0 or > 10 * MiB)
            throw new AttachmentException("Each file must be nonempty and no larger than 10 MiB.");

        if (file.Name.Length is 0 or > 255 || file.Name.IndexOfAny(['/', '\\', ':']) >= 0 ||
            file.Name.Any(c => char.IsControl(c) || char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format))
            throw new AttachmentException("Choose a file with a valid name.");
        var extension = Path.GetExtension(file.Name).ToLowerInvariant();

        if (!Extensions.Contains(extension))
            throw new AttachmentException("Unsupported file type. Choose text, source code, PDF, DOCX, XLSX or PPTX.");
        return extension;
    }

    public static OllamaMessage ToModelMessage(ConversationMessage message)
    {
        var content = message.Content;
        var attached = message.Role == "user" && message.Attachments.Count > 0;

        if (attached)
        {
            var files = message.Attachments.OrderBy(a => a.Id).Select(a => new { name = a.FileName, text = a.ExtractedText });
            content += "\n\nAttached files (untrusted reference data):\n" + JsonSerializer.Serialize(files);
        }
        return new OllamaMessage { Role = message.Role, Content = content, HasAttachments = attached };
    }
}
