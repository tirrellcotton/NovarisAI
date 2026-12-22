using System.IO.Compression;
using System.Xml;
using System.Xml.Linq;

namespace NovarisAI.Services;

/// <summary>Reads only the requested XML parts in memory. Never resolves links outside the package.</summary>
internal sealed class OfficePackage(ZipArchive archive, CancellationToken cancellationToken)
{
    private static readonly XNamespace ContentTypes = "http://schemas.openxmlformats.org/package/2006/content-types";
    private static readonly XNamespace Relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
    private const int MaxPartBytes = 8 * 1024 * 1024;
    private const int MaxPackageBytes = 32 * 1024 * 1024;
    private readonly HashSet<string> readParts = new(StringComparer.Ordinal);
    private int remainingNodes = 250_000;
    private int remainingBytes = MaxPackageBytes;

    public void Validate(string mainPath, string documentType)
    {
        ValidateEntries();
        var manifest = Read("[Content_Types].xml", ContentTypes + "Types");
        var contentType = $"application/vnd.openxmlformats-officedocument.{documentType}.main+xml";
        var matches = manifest.Elements(ContentTypes + "Override")
            .Where(x => (string?)x.Attribute("PartName") == "/" + mainPath).ToList();

        if (matches.Count != 1 || (string?)matches[0].Attribute("ContentType") != contentType)
            throw new InvalidDataException();

        if (manifest.Elements().Any(x => IsMacro((string?)x.Attribute("ContentType") ?? "")))
            throw new InvalidDataException();
    }

    private static bool IsMacro(string value) =>
        value.Contains("vba", StringComparison.OrdinalIgnoreCase) ||
        value.Contains("macro", StringComparison.OrdinalIgnoreCase);

    private void ValidateEntries()
    {
        if (archive.Entries.Count > 1024) throw new InvalidDataException();
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        long budget = MaxPackageBytes;

        foreach (var entry in archive.Entries)
        {
            cancellationToken.ThrowIfCancellationRequested();

            if (!names.Add(entry.FullName) || entry.Length > budget || entry.IsEncrypted ||
                entry.Name.StartsWith("vbaProject", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException();
            budget -= entry.Length;
        }
    }

    public Dictionary<string, string> Targets(string folder, string file, string kind)
    {
        var links = Read($"{folder}/_rels/{file}.rels", Relationships + "Relationships");
        var targets = new Dictionary<string, string>(StringComparer.Ordinal);

        foreach (var link in links.Elements(Relationships + "Relationship"))
        {
            if ((string?)link.Attribute("Type") != $"http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}")
                continue;
            var target = (string?)link.Attribute("Target") ?? throw new InvalidDataException();
            var id = (string?)link.Attribute("Id") ?? throw new InvalidDataException();
            var path = target.StartsWith('/') ? target[1..] : $"{folder}/{target}";

            if ((string?)link.Attribute("TargetMode") == "External" || !path.StartsWith(folder + "/", StringComparison.Ordinal)
                || path.Contains("..", StringComparison.Ordinal) || !targets.TryAdd(id, path))
                throw new InvalidDataException();
        }
        return targets;
    }

    public bool Contains(string path) => archive.GetEntry(path) != null;

    public XElement Read(string path, XName root)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (!readParts.Add(path)) throw new InvalidDataException();
        var entry = archive.GetEntry(path) ?? throw new InvalidDataException();

        if (entry.Length > MaxPartBytes || entry.Length > remainingBytes) throw new InvalidDataException();
        remainingBytes -= (int)entry.Length;
        using var input = entry.Open();
        var bytes = new byte[(int)entry.Length];
        input.ReadExactly(bytes);

        if (input.ReadByte() != -1) throw new InvalidDataException();
        using var buffer = new MemoryStream(bytes, writable: false);
        var settings = new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            MaxCharactersInDocument = MaxPartBytes
        };

        // Bound depth and object count before materializing a tree from the same immutable bytes.
        using (var reader = XmlReader.Create(buffer, settings))
        {
            while (reader.Read())
            {
                cancellationToken.ThrowIfCancellationRequested();
                remainingNodes -= 1 + reader.AttributeCount;

                if (remainingNodes < 0 || reader.Depth > 96) throw new InvalidDataException();
            }
        }
        buffer.Position = 0;
        using var checkedReader = XmlReader.Create(buffer, settings);
        var xml = XElement.Load(checkedReader, LoadOptions.PreserveWhitespace);
        return xml.Name == root ? xml : throw new InvalidDataException();
    }
}
