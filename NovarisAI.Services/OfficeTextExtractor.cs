using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace NovarisAI.Services;

/// <summary>Extracts text and cached cell values without executing document logic.</summary>
public static class OfficeTextExtractor
{
    private static readonly XNamespace Word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static readonly XNamespace Excel = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static readonly XNamespace PowerPoint = "http://schemas.openxmlformats.org/presentationml/2006/main";
    private static readonly XNamespace Drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
    private static readonly XNamespace Links = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

    public static string Extract(Stream stream, string extension, int maxCharacters, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        try
        {
            using var archive = new ZipArchive(stream, ZipArchiveMode.Read, leaveOpen: true);
            var package = new OfficePackage(archive, cancellationToken);
            var lines = extension switch
            {
                ".docx" => Document(package),
                ".xlsx" => Workbook(package, maxCharacters),
                ".pptx" => Presentation(package),
                _ => throw new InvalidDataException()
            };
            return Collect(lines, maxCharacters, cancellationToken);
        }
        catch (Exception ex) when (ex is XmlException or IOException or NotSupportedException or ArgumentException)
        {
            throw new InvalidDataException("Invalid Office document.", ex);
        }
    }

    private static string Collect(IEnumerable<string> lines, int limit, CancellationToken token)
    {
        var text = new StringBuilder();

        foreach (var line in lines)
        {
            token.ThrowIfCancellationRequested();

            if (string.IsNullOrWhiteSpace(line)) continue;

            if (line.Length > limit - text.Length - (text.Length > 0 ? 1 : 0))
                throw new InvalidDataException("Text limit exceeded.");

            if (text.Length > 0) text.Append('\n');
            text.Append(line);
        }
        return text.ToString();
    }

    private static IEnumerable<string> Document(OfficePackage package)
    {
        package.Validate("word/document.xml", "wordprocessingml.document");
        var document = package.Read("word/document.xml", Word + "document");
        var body = document.Element(Word + "body") ?? throw new InvalidDataException();
        return Paragraphs(body, Word);
    }

    private static IEnumerable<string> Paragraphs(XElement root, XNamespace ns)
    {
        foreach (var paragraph in root.Descendants(ns + "p"))
        {
            var line = new StringBuilder();

            foreach (var node in paragraph.Descendants())
            {
                if (node.Name == ns + "t") line.Append(node.Value);
                else if (node.Name == ns + "tab") line.Append('\t');
                else if (node.Name == ns + "br") line.Append('\n');
            }
            yield return line.ToString();
        }
    }

    private static string Target(XElement part, Dictionary<string, string> targets)
    {
        var id = (string?)part.Attribute(Links + "id") ?? throw new InvalidDataException();
        return targets.TryGetValue(id, out var path) ? path : throw new InvalidDataException();
    }

    private static IEnumerable<string> Presentation(OfficePackage package)
    {
        package.Validate("ppt/presentation.xml", "presentationml.presentation");
        var root = package.Read("ppt/presentation.xml", PowerPoint + "presentation");
        var targets = package.Targets("ppt", "presentation.xml", "slide");
        var index = 0;

        foreach (var part in root.Descendants(PowerPoint + "sldId"))
        {
            index++;
            var slide = package.Read(Target(part, targets), PowerPoint + "sld");
            var first = true;

            foreach (var line in Paragraphs(slide, Drawing))
            {
                if (string.IsNullOrWhiteSpace(line)) continue;

                if (first) yield return $"Slide {index}";
                first = false;
                yield return line;
            }
        }
    }

    private static IEnumerable<string> Workbook(OfficePackage package, int limit)
    {
        package.Validate("xl/workbook.xml", "spreadsheetml.sheet");
        var root = package.Read("xl/workbook.xml", Excel + "workbook");
        var targets = package.Targets("xl", "workbook.xml", "worksheet");
        var strings = SharedStrings(package);

        foreach (var part in root.Descendants(Excel + "sheet"))
        {
            var name = (string?)part.Attribute("name") ?? throw new InvalidDataException();
            var sheet = package.Read(Target(part, targets), Excel + "worksheet");
            var first = true;

            foreach (var row in sheet.Descendants(Excel + "row"))
            {
                var line = RowText(row, strings, limit);
                limit -= line.Length;

                if (string.IsNullOrWhiteSpace(line)) continue;

                if (first) yield return $"Sheet: {name}";
                first = false;
                yield return line;
            }
        }
    }

    // A small worksheet can repeat a large shared string many times in one row.
    private static string RowText(XElement row, string[] strings, int limit)
    {
        var line = new StringBuilder();
        var previousColumn = 0;

        foreach (var cell in row.Elements(Excel + "c"))
        {
            var value = CellText(cell, strings);
            var column = ColumnNumber((string?)cell.Attribute("r"), previousColumn);
            var tabs = column - Math.Max(1, previousColumn);

            if (value.Length > limit - line.Length - tabs) throw new InvalidDataException("Text limit exceeded.");
            previousColumn = column;
            line.Append('\t', tabs);
            line.Append(value);
        }
        return line.ToString();
    }

    // Preserve blank columns omitted from the XML so a value stays under its header.
    private static int ColumnNumber(string? reference, int previous)
    {
        if (reference is null) return previous + 1;
        var column = 0;

        foreach (var ch in reference)
        {
            if (ch is < 'A' or > 'Z') break;
            column = column * 26 + ch - 'A' + 1;

            if (column > 16384) throw new InvalidDataException();
        }
        return column > previous ? column : throw new InvalidDataException();
    }

    private static string[] SharedStrings(OfficePackage package)
    {
        const string path = "xl/sharedStrings.xml";

        if (!package.Contains(path)) return [];
        var table = package.Read(path, Excel + "sst");
        return table.Elements(Excel + "si").Select(RichText).ToArray();
    }

    private static string RichText(XElement element) =>
        string.Concat(element.Descendants(Excel + "t").Select(node => node.Value));

    private static string CellText(XElement cell, string[] strings)
    {
        var type = (string?)cell.Attribute("t");
        var value = cell.Element(Excel + "v")?.Value ?? "";

        if (type == "inlineStr") return RichText(cell);

        if (type != "s") return value;

        if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var index) || index >= strings.Length)
            throw new InvalidDataException();
        return strings[index];
    }
}
