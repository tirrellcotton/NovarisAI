namespace NovarisAI.Web.Models;

public static class ChatModelOptions
{
    public const string DefaultModel = "gemma4:e2b";

    public static IReadOnlyList<ChatModelOption> All { get; } =
    [
        new(DefaultModel, "Gemma 4 E2B", "General assistant",
            "Compact general-purpose assistant for explanations, drafting, summaries, and everyday questions."),
        new("qwen2.5-coder:7b", "Qwen Coder 7B", "Fast coding",
            "Fast, lightweight coding help for quick snippets and straightforward programming tasks."),
        new("qwen2.5-coder:14b", "Qwen Coder 14B", "Main coding model",
            "Primary coding model for involved implementation, debugging, and code reasoning."),
        new("phi4", "Phi-4", "Technical reasoning",
            "Technical reasoning for analytical, math, logic, and technical problem-solving tasks."),
        new("phi4-mini-reasoning:3.8b", "Phi-4 mini Reasoning", "Math reasoning",
            "Lightweight 3.8B model designed for multi-step math and logic problems.")
    ];

    public static bool IsSupported(string? model)
    {
        return All.Any(option => option.Value.Equals(model, StringComparison.Ordinal));
    }
}
