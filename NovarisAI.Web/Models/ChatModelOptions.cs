using NovarisAI.Core.Models;

namespace NovarisAI.Web.Models;

public static class ChatModelOptions
{
    private const string Gemma4 = "gemma4:e2b";
    public const string DefaultModel = Gemma4;

    private const string CodingModel = "qwen2.5-coder:7b";
    private const string ReasoningModel = "phi4";
    private const string MathModel = "phi4-mini-reasoning:3.8b";

    public static IReadOnlyList<ChatModelOption> All { get; } =
    [
        new(Gemma4, "Gemma 4 E2B", "General assistant",
            "Compact general-purpose assistant for explanations, drafting, summaries, and everyday questions."),
        new(CodingModel, "Qwen Coder 7B", "Fast coding",
            "Fast, lightweight coding help for quick snippets and straightforward programming tasks."),
        new("qwen2.5-coder:14b", "Qwen Coder 14B", "Main coding model",
            "Primary coding model for involved implementation, debugging, and code reasoning."),
        new(ReasoningModel, "Phi-4", "Technical reasoning",
            "Technical reasoning for analytical, math, logic, and technical problem-solving tasks."),
        new(MathModel, "Phi-4 mini Reasoning", "Math reasoning",
            "Lightweight 3.8B model designed for multi-step math and logic problems.")
    ];

    public static ChatModelOption DefaultFor(PromptPreset preset)
    {
        var value = preset switch
        {
            PromptPreset.General => DefaultModel,
            PromptPreset.Math => MathModel,
            PromptPreset.AnalyticalReasoning or PromptPreset.TechnicalProblemSolving => ReasoningModel,
            _ => CodingModel
        };

        return All.Single(model => model.Value == value);
    }

    // Only models whose Ollama thinking.values includes both true and false support this control.
    public static bool SupportsThinking(string model) => model == Gemma4;

    public static bool IsSupported(string? model)
    {
        return All.Any(option => option.Value.Equals(model, StringComparison.Ordinal));
    }
}
