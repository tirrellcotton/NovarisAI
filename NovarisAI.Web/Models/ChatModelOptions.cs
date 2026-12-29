using NovarisAI.Core.Models;
using NovarisAI.Services;

namespace NovarisAI.Web.Models;

public static class ChatModelOptions
{
    public static IReadOnlyList<ChatModelOption> All { get; } =
    [
        new(AssistantCatalog.Gemma, "Gemma 4 E2B", "General and analytical assistance",
            "General assistance, writing, analysis, and business tasks."),
        new(AssistantCatalog.Coder, "Qwen Coder 3B", "Development",
            "Coding help for implementation, reviews, architecture, debugging, and technical documentation."),
        new(AssistantCatalog.LargeCoder, "Qwen Coder 7B", "Advanced development",
            "Coding help for tests, architecture, databases, documentation, and debugging."),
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
