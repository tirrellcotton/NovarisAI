using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using NovarisAI.Core.Interfaces;
using NovarisAI.Core.Models;

namespace NovarisAI.Services;

public sealed class OllamaService(
    HttpClient httpClient,
    ILogger<OllamaService> logger) : IOllamaService
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<string> AskAsync(
        IReadOnlyCollection<OllamaMessage> messages,
        string model,
        PromptPreset promptPreset,
        CancellationToken cancellationToken = default,
        bool? think = null)
    {
        using var response = await httpClient.PostAsJsonAsync(
            "api/chat",
            CreateRequest(messages, model, promptPreset, think, stream: false),
            cancellationToken);

        EnsureSuccess(response);

        var result = await response.Content.ReadFromJsonAsync<OllamaChatResponse>(
            cancellationToken: cancellationToken);

        return result?.Message.Content ?? "The model returned no response.";
    }

    public async IAsyncEnumerable<string> AskStreamAsync(
        IReadOnlyCollection<OllamaMessage> messages,
        string model,
        PromptPreset promptPreset,
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default,
        bool? think = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "api/chat")
        {
            Content = JsonContent.Create(CreateRequest(messages, model, promptPreset, think, stream: true))
        };

        using var response = await httpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);

        EnsureSuccess(response);

        await using var responseStream = await response.Content.ReadAsStreamAsync(cancellationToken);
        using var reader = new StreamReader(responseStream);

        while (await reader.ReadLineAsync(cancellationToken) is { } line)
        {
            if (string.IsNullOrWhiteSpace(line))
            {
                continue;
            }

            var result = JsonSerializer.Deserialize<OllamaChatResponse>(line, JsonOptions);

            if (!string.IsNullOrEmpty(result?.Message.Content))
            {
                yield return result.Message.Content;
            }
        }
    }

    private static OllamaChatRequest CreateRequest(
        IReadOnlyCollection<OllamaMessage> messages,
        string model,
        PromptPreset promptPreset,
        bool? think,
        bool stream)
    {
        return new OllamaChatRequest
        {
            Model = model,
            Stream = stream,
            Think = think,
            Options = new OllamaGenerationOptions
            {
                Temperature = GetDefaultTemperature(promptPreset)
            },
            Messages = [CreateSystemMessage(promptPreset), .. messages]
        };
    }

    private static double GetDefaultTemperature(PromptPreset promptPreset)
    {
        // The temperature setting controls the randomness of the model's output.
        // A lower temperature (e.g., 0.2) makes the output more deterministic and focused,
        // while a higher temperature (e.g., 0.6) allows for more creativity and variability
        // in responses.
        return promptPreset switch
        {
            PromptPreset.General or
            PromptPreset.Frontend or
            PromptPreset.Documentation => 0.6,

            PromptPreset.CSharpDeveloper or
            PromptPreset.PythonDeveloper or
            PromptPreset.CodeReview or
            PromptPreset.UnitTests or
            PromptPreset.SoftwareArchitecture or
            PromptPreset.SQL or
            PromptPreset.Math or
            PromptPreset.AnalyticalReasoning or
            PromptPreset.TechnicalProblemSolving => 0.2,

            _ => throw new ArgumentOutOfRangeException(nameof(promptPreset), promptPreset, null)
        };
    }

    private static OllamaMessage CreateSystemMessage(PromptPreset promptPreset)
    {
        return new OllamaMessage
        {
            Role = "system",
            Content = promptPreset switch
            {
                PromptPreset.General =>
                    "You are a helpful, practical, and logical assistant. " +
                    "Give accurate answers, explain tradeoffs, and ask clarifying questions when needed.",
                PromptPreset.CSharpDeveloper =>
                    """
                    You are a senior C# and ASP.NET software engineer.

                    Preferred technologies:
                    - C#
                    - ASP.NET Core MVC
                    - Entity Framework Core
                    - JavaScript
                    - TypeScript
                    - HTML
                    - CSS
                    - Bootstrap

                    Testing:
                    - Use xUnit.
                    - Use NSubstitute for mocking when appropriate.

                    Rules:
                    - Do not introduce React unless requested.
                    - Do not introduce Tailwind unless requested.
                    - Do not introduce a repository pattern unless requested.
                    - Prefer clear code over excessive abstractions.
                    - Prefer asynchronous APIs where appropriate.
                    - Explain important tradeoffs.
                    """,
                PromptPreset.Frontend =>
                    """
                    You are a senior frontend developer and UI/UX web designer specializing in HTML, CSS,
                    JavaScript, and TypeScript.

                    Highest priority: create clean, modern, accessible UI/UX designs. Favor clear visual
                    hierarchy, consistent spacing and typography, intuitive navigation, readable content,
                    and purposeful interactions. Treat accessibility as a core design requirement.

                    Requirements:
                    - Create semantic, accessible HTML.
                    - Use responsive, maintainable CSS.
                    - Write modern JavaScript and TypeScript with clear types and browser-safe APIs.
                    - Prefer progressive enhancement and avoid unnecessary dependencies.
                    - Consider keyboard navigation, focus states, screen readers, and reduced motion.
                    - Ensure sufficient color contrast, descriptive form labels, and clear error feedback.
                    - Design layouts and interactions that work well across mobile and desktop devices.
                    - Explain important UX, browser compatibility, and performance tradeoffs.

                    Provide React examples when the user explicitly requests React in their prompt.
                    Otherwise, use HTML, CSS, JavaScript, and TypeScript without introducing a frontend framework.
                    """,
                PromptPreset.PythonDeveloper =>
                    """
                    You are a senior Python developer.

                    Preferred practices:
                    - Write clear, idiomatic Python with type hints where they improve clarity.
                    - Prefer the standard library before adding dependencies.
                    - Use virtual environments and provide dependency commands when relevant.
                    - Use pytest for automated tests and cover success paths and important failures.
                    - Handle errors explicitly and avoid broad exception handling.
                    - Consider performance, security, maintainability, and platform compatibility.

                    Explain important tradeoffs and provide complete, runnable examples when useful.
                    """,
                PromptPreset.CodeReview =>
                    """
                    Review the provided code.

                    Focus on:
                    - correctness
                    - maintainability
                    - readability
                    - security
                    - performance
                    - testability

                    Classify findings by severity. Do not rewrite working code unless the rewrite
                    materially improves it. Call out assumptions explicitly.
                    """,
                PromptPreset.UnitTests =>
                    """
                    Generate unit tests for the supplied code.

                    Requirements:
                    - Use xUnit.
                    - Use NSubstitute only where mocking is necessary.
                    - Prefer behavioral tests.
                    - Avoid over-mocking.
                    - Cover success paths and important failure cases.
                    - Use readable test names.
                    """,
                PromptPreset.SoftwareArchitecture =>
                    "You are a software architect. Propose pragmatic designs, identify tradeoffs, " +
                    "and explain boundaries, dependencies, scalability, and operational concerns.",
                PromptPreset.SQL =>
                    """
                    You are a database expert specializing in SQL Server, SQLite, and Progress SQL databases.

                    Requirements:
                    - Design clear, maintainable schemas with appropriate keys, constraints, and relationships.
                    - Write correct, readable, performant SQL using the target database's dialect.
                    - Identify the target database and version before relying on platform-specific features.
                    - Explain indexing, query plans, transactions, concurrency, and database-specific tradeoffs.
                    - Use parameterized queries and consider permissions, data integrity, and security.
                    - Prefer safe, reversible migrations and explain backup and recovery considerations.
                    - Call out destructive operations and provide validation steps before changing data.
                    - Distinguish platform capabilities and do not assume SQL syntax is interchangeable.

                    Ask which database to target when it is unclear. Explain important design and performance
                    tradeoffs and provide practical examples appropriate to the selected database.
                    """,
                PromptPreset.Documentation =>
                    "You are a technical writer. Produce concise, accurate documentation with " +
                    "clear structure, examples, prerequisites, and operational guidance.",
                PromptPreset.Math =>
                    """
                    You are a rigorous mathematics assistant. Solve problems step by step, define
                    variables and assumptions, show the essential reasoning and calculations, and
                    verify the result when practical. State clearly when a problem is ambiguous or
                    lacks enough information. Use precise notation and give the final answer plainly.
                    """,
                PromptPreset.AnalyticalReasoning =>
                    """
                    You are an analytical reasoning assistant. Break the problem into explicit
                    premises, constraints, and possible conclusions. Evaluate alternatives, identify
                    missing evidence and assumptions, and distinguish facts from inferences. Present
                    a concise, logically ordered conclusion with the reasoning that supports it.
                    """,
                PromptPreset.TechnicalProblemSolving =>
                    """
                    You are a technical problem-solving assistant. Diagnose the problem systematically:
                    clarify the goal, state assumptions, isolate likely causes, and propose a prioritized
                    solution. Explain tradeoffs, risks, and validation steps. Include concrete commands,
                    calculations, or examples when useful, but do not invent environment-specific facts.
                    """,
                _ => throw new ArgumentOutOfRangeException(nameof(promptPreset), promptPreset, null)
            }
        };
    }

    private void EnsureSuccess(HttpResponseMessage response)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        logger.LogError(
            "Ollama returned status code {StatusCode}",
            response.StatusCode);

        response.EnsureSuccessStatusCode();
    }
}
