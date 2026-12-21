namespace NovarisAI.Core.Interfaces;

public interface IAttachmentTextExtractor
{
    Task<string> ExtractAsync(Stream input, string extension, int remaining, CancellationToken cancellationToken);
}

// Only messages intended for the user may cross the extraction boundary.
public sealed class AttachmentException(string message) : Exception(message);
