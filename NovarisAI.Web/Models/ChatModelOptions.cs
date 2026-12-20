using NovarisAI.Core.Models;
using NovarisAI.Services;

namespace NovarisAI.Web.Models;

public static class ChatModelOptions
{
    public static IReadOnlyList<ChatModelOption> All { get; } =
    [
        new(AssistantCatalog.Gemma, "Gemma 4 E2B", "General assistant",
            "Compact general-purpose assistant for explanations, drafting, summaries, and everyday questions."),
        new(AssistantCatalog.Coder, "Qwen Coder 7B", "Fast coding",
            "Fast, lightweight coding help for quick snippets and straightforward programming tasks."),
        new(AssistantCatalog.LargeCoder, "Qwen Coder 14B", "Main coding model",
            "Primary coding model for involved implementation, debugging, and code reasoning."),
        new(AssistantCatalog.Phi, "Phi-4", "Technical reasoning",
            "Technical reasoning for analytical, math, logic, and technical problem-solving tasks."),
        new(AssistantCatalog.Math, "Phi-4 mini Reasoning", "Math reasoning",
            "Lightweight 3.8B model designed for multi-step math and logic problems.")
    ];

    public static ChatModelOption DefaultFor(PromptPreset preset)
    {
        var assignedModel = AssistantCatalog.Get(preset).Model;
        return All.Single(model => model.Value == assignedModel);
    }

    // Only models whose Ollama thinking.values includes both true and false support this control.
    public static bool SupportsThinking(string model) => model == AssistantCatalog.Gemma;
}
