using System.Diagnostics;
using System.Reflection;
using System.Text;
using NovarisAI.Core.Interfaces;
using UglyToad.PdfPig;
using UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor;

namespace NovarisAI.Services;

// Run the parser outside the web process. Never pass user paths or contents on the command line.
public static class PdfTextReader
{
    private const int TooLong = 3;

    private static ProcessStartInfo Worker()
    {
        var path = Environment.ProcessPath ?? throw new InvalidOperationException();
        var info = new ProcessStartInfo(path)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            StandardOutputEncoding = Encoding.UTF8,
            RedirectStandardError = true
        };

        if (Path.GetFileNameWithoutExtension(path).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
            info.ArgumentList.Add(Assembly.GetEntryAssembly()!.Location);
        info.ArgumentList.Add("--extract-pdf");
        info.Environment["DOTNET_GCHeapHardLimit"] = "10000000"; // 256 MiB, hexadecimal
        info.Environment["DOTNET_gcServer"] = "0";
        return info;
    }

    internal static async Task<string> ReadAsync(Stream input, CancellationToken cancellationToken)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        deadline.CancelAfter(TimeSpan.FromSeconds(15));
        using var child = Process.Start(Worker()) ?? throw new InvalidDataException();

        try
        {
            child.BeginErrorReadLine();
            await using (var pipe = child.StandardInput.BaseStream)
                await input.CopyToAsync(pipe, deadline.Token);
            var result = await child.StandardOutput.ReadToEndAsync(deadline.Token);
            await child.WaitForExitAsync(deadline.Token);
            return child.ExitCode switch
            {
                0 => result,
                TooLong => throw new InvalidDataException("Text limit exceeded."),
                _ => throw new InvalidDataException()
            };
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new AttachmentException("PDF processing timed out. Choose a smaller document.");
        }
        finally
        {
            if (!child.HasExited) child.Kill();
        }
    }

    public static int RunWorker()
    {
        try
        {
            using var input = new MemoryStream();
            Console.OpenStandardInput().CopyTo(input);

            if (!input.GetBuffer().AsSpan(0, (int)input.Length).StartsWith("%PDF-"u8)) return 2;

            input.Position = 0;
            using var pdf = PdfDocument.Open(input);

            if (pdf.IsEncrypted || pdf.NumberOfPages > 200) return 2;

            var text = new StringBuilder();

            foreach (var page in pdf.GetPages())
            {
                if (page.Letters.Count > 16_000) return TooLong;
                var line = ContentOrderTextExtractor.GetText(page, true);

                if (string.IsNullOrWhiteSpace(line)) continue;

                if (text.Length > 0) text.Append('\n');
                text.Append(line);

                if (text.Length > 16_000) return TooLong;
            }
            Console.OpenStandardOutput().Write(Encoding.UTF8.GetBytes(text.ToString()));
            return 0;
        }
        catch (Exception)
        {
            // Reject unreadable PDFs without exposing filenames or parser diagnostics.
            return 2;
        }
    }
}
