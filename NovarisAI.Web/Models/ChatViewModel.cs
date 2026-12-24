using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using NovarisAI.BusinessLogic;
using NovarisAI.Core.Models;

namespace NovarisAI.Web.Models;

/// <summary>
/// Represents the view model for the Chat page, containing the prompt and response.
/// </summary>
public class ChatViewModel
{
    public int? ConversationId { get; set; }

    [BindNever]
    public IReadOnlyList<ConversationSummary> History { get; set; } = [];

    // The assistant determines the model even when an older client posts a model override.
    [BindNever]
    public ChatModelOption ActiveModel => ChatModelOptions.DefaultFor(PromptPreset);

    [Display(Name = "Assistant mode")]
    public NovarisAI.Core.Models.PromptPreset PromptPreset { get; set; } =
        NovarisAI.Core.Models.PromptPreset.General;

    public bool Reasoning { get; set; } = true;

    public bool? Think => ChatModelOptions.SupportsThinking(ActiveModel.Value) ? Reasoning : null;

    public int? PendingMessageId { get; set; }

    public string? Research { get; set; }

    [BindNever]
    public int RemainingAttachmentCharacters { get; set; } = AttachmentManager.TextBudget;

    [Display(Name="Ask Novaris AI")]
    public string? Prompt { get; set; }

    public List<IFormFile> Files { get; set; } = [];

    [BindNever]
    public List<ChatMessageViewModel> Messages { get; set; } = [];
}
