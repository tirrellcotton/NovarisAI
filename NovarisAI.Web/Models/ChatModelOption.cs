namespace NovarisAI.Web.Models;

public sealed record ChatModelOption(string Value, string Name, string Summary, string Description)
{
    public string Label => $"{Name} — {Summary}";
}
