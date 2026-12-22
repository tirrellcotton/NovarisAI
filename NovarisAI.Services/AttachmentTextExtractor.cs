using System.Text;
using NovarisAI.Core.Interfaces;

namespace NovarisAI.Services;

public sealed class AttachmentTextExtractor : IAttachmentTextExtractor
{
    private const string Limit = "Files in this chat exceed 16,000 extracted characters. Choose a smaller excerpt or start a new chat.";
    private static readonly SemaphoreSlim Reader = new(1, 1);

    public async Task<string> ExtractAsync(Stream input, string extension, int remaining, CancellationToken cancellationToken)
    {
        if (remaining <= 0) throw new AttachmentException(Limit);
        await Reader.WaitAsync(cancellationToken);

        try
        {
            var text = extension switch
            {
                ".pdf" => await PdfTextReader.ReadAsync(input, cancellationToken),
                ".docx" or ".pptx" or ".xlsx" => OfficeTextExtractor.Extract(input, extension, remaining, cancellationToken),
                _ => await ReadTextAsync(input, remaining, cancellationToken)
            };

            if (text.Length > remaining) throw new AttachmentException(Limit);

            if (string.IsNullOrWhiteSpace(text))
                throw new AttachmentException("No readable text found. Scans and image-only documents are unsupported.");

            if (text.Any(c => char.IsControl(c) && c is not ('\t' or '\n' or '\r' or '\f')))
                throw new AttachmentException("Binary files are unsupported. Use UTF-8 text.");
            return text;
        }
        catch (InvalidDataException ex) when (ex.Message == "Text limit exceeded.")
        {
            throw new AttachmentException(Limit);
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException or DecoderFallbackException)
        {
            throw new AttachmentException("Unable to read file. Choose UTF-8 text or a valid, unencrypted document.");
        }
        finally
        {
            Reader.Release();
        }
    }

    private static async Task<string> ReadTextAsync(Stream input, int remaining, CancellationToken token)
    {
        using var reader = new StreamReader(input, new UTF8Encoding(false, true),
            detectEncodingFromByteOrderMarks: false, leaveOpen: true);
        var buffer = new char[remaining + 2];
        var count = await reader.ReadBlockAsync(buffer.AsMemory(), token);
        var offset = buffer[0] == '\uFEFF' ? 1 : 0;
        return new string(buffer, offset, count - offset);
    }
}
