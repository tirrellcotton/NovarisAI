using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc.ModelBinding;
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

    [Required]
    [Display(Name = "Model")]
    public string SelectedModel { get; set; } = ChatModelOptions.DefaultModel;

    [Display(Name = "Assistant mode")]
    public NovarisAI.Core.Models.PromptPreset PromptPreset { get; set; } =
        NovarisAI.Core.Models.PromptPreset.General;

    public bool Reasoning { get; set; } = true;

    public bool? Think => ChatModelOptions.SupportsThinking(SelectedModel) ? Reasoning : null;

    public int? PendingMessageId { get; set; }

    [Display(Name="Ask Novaris AI")]
    public string? Prompt { get; set; }

    public List<ChatMessageViewModel> Messages { get; set; } = [];
}
