# Novaris AI

Novaris AI is a local-first AI workspace built with ASP.NET Core MVC and [Ollama](https://ollama.com/). It provides a polished chat interface for coding, technical reasoning, analysis, documentation, and general-purpose assistance without sending prompts to a hosted AI provider.

The app uses the Novaris Software Style, with the circular network logo, Aurelius Light and Orbital Dark themes, and locally served Space Grotesk, Inter, and JetBrains Mono fonts.

## Features

- Runs against local Ollama models.
- Streams responses into the chat interface.
- Persists conversations and messages in a local SQLite database.
- Renders model responses as sanitized Markdown with syntax highlighting.
- Shows the default model for each assistant mode and lets you override it.
- Follows the system color theme until the user chooses a theme, then remembers that choice in browser storage.
- Uses a responsive ASP.NET Core MVC interface.

## Hybrid workspace

Chat opens with a searchable sidebar of saved conversations, grouped by date. The first 80 characters of the first user prompt form the searchable title. Use **New chat** to start a separate conversation. Hover over a saved chat or focus it with the keyboard to reveal its **Delete chat** button on the right. On touchscreens the button stays visible. Selecting **Delete chat** permanently deletes that chat without asking for confirmation. Deleting another chat keeps your current conversation and draft open. The header trash button clears the current conversation.

Hover over a layout button or press **Tab** to focus it and see a tooltip. Press **Escape** to dismiss the tooltip.

### Chat

Choose an assistant mode in the composer. Its default model appears in parentheses and is selected in the header. New chats start in **General** with **Gemma 4 E2B**.

If a saved chat ends with an unanswered prompt, reopen it and leave the composer empty. Click **Send** or press **Enter** with **Enter to send** enabled to retry without duplicating the prompt. Typing a new prompt sends it instead.

Select **Review code**, **Plan a project**, or **Write docs** to replace the current draft and select the matching mode and default model. Clicking the same starter again resets the draft. You can edit the prompt before sending it.

![Chat in Aurelius Light with the Chat tooltip, General mode and Gemma 4 E2B selected](Documentation/screenshots/chat-general.png)

### Split View

Split View follows the latest completed reply. Select **Open in workspace** on a particular reply to keep it in view during follow-up questions.

Here, **Code Review** has selected **Qwen Coder 7B**. The model comparison stays open on the right while the conversation continues on the left. On screens up to 900 px wide, use the header to switch between the conversation and the response.

![Split View in Orbital Dark with its tooltip, Code Review mode and a pinned comparison chart](Documentation/screenshots/split-code-review.png)

### Workspace

Use **Workspace** to read the selected response at full width. Press **Escape** to return to Chat once any tooltip is dismissed.

![Workspace in Aurelius Light with its tooltip and the same comparison chart expanded to full width](Documentation/screenshots/workspace.png)

The workspace displays sanitized Markdown and supports copying or inspecting the source. **Show chart** is available for simple two-column tables with 2–20 rows of nonnegative quantities in the same unit and at least one positive value. **Show table** restores the original data.

## Supported models

The model selector currently supports these Ollama model tags. Install the models you plan to use before starting a conversation.

| Model | Ollama tag | Best for |
| --- | --- | --- |
| Qwen Coder 7B | `qwen2.5-coder:7b` | Fast, lightweight coding questions and snippets. |
| Qwen Coder 14B | `qwen2.5-coder:14b` | More involved implementation, debugging, and code reasoning. |
| Gemma 4 E2B | `gemma4:e2b` | Everyday questions, explanations, drafting, and summaries. Default for General mode. |
| Phi-4 | `phi4` | Math, analysis, logic, and technical problem solving. |
| Phi-4 mini Reasoning | `phi4-mini-reasoning:3.8b` | Lightweight reasoning for multi-step math and logic problems. |

### Reasoning

**Gemma 4 E2B** has a **Reasoning** checkbox beside **Enter to send**. It starts checked. Leave it on for complex questions or turn it off to skip the extra thinking step. Hover over the label or focus the checkbox for an explanation. The setting lasts until you reload or open another chat.

Among the supported models, only Gemma 4 E2B offers an [Ollama thinking switch](https://docs.ollama.com/capabilities/thinking). The Phi-4 and Qwen models omit this control, including Phi-4 mini Reasoning.

![Reasoning enabled for Gemma 4 E2B with its tooltip in Orbital Dark](Documentation/screenshots/reasoning.png)

## Assistant modes

Assistant modes add a focused system prompt to the selected model. The mode picker shows each default in parentheses. Switching modes selects that model automatically. You can override it in the header until you switch modes again.

| Assistant mode | Default model |
| --- | --- |
| General | Gemma 4 E2B |
| .NET Developer, Front End Developer, Python Developer, Code Review, Unit Tests, Software Architecture, Databases, Documentation | Qwen Coder 7B |
| Math | Phi-4 mini Reasoning |
| Analytical Reasoning, Technical Problem Solving | Phi-4 |

## Prerequisites

- [.NET 10 SDK](https://dotnet.microsoft.com/download)
- [Ollama](https://ollama.com/) running locally

## Getting started

1. Clone the repository and enter the project folder.

   ```bash
   git clone <your-repository-url>
   cd NovarisAI
   ```

2. Start Ollama. The desktop app normally starts its local server automatically. To confirm that it is available, run:

   ```bash
   ollama list
   ```

3. Download one or more supported models. For example:

   ```bash
   ollama pull qwen2.5-coder:7b
   ollama pull qwen2.5-coder:14b
   ollama pull gemma4:e2b
   ollama pull phi4
   ollama pull phi4-mini-reasoning:3.8b
   ```

4. Restore and run the web application:

   ```bash
   dotnet restore
   dotnet run --project NovarisAI.Web
   ```

5. Open the HTTPS URL shown in the console, choose an assistant mode, and check that the selected model is installed.

## Configuration

Ollama connection settings live in [`NovarisAI.Web/appsettings.json`](NovarisAI.Web/appsettings.json):

```json
"Ollama": {
  "BaseUrl": "http://localhost:11434",
  "Model": "qwen2.5-coder:7b"
}
```

`BaseUrl` is used to reach the local Ollama server. The app validates selections against its supported model list, so the selected model must also be installed in Ollama.

## Project structure

```text
NovarisAI.Core/       Shared models, configuration, and interfaces
NovarisAI.Services/   Ollama client and assistant-mode prompts
NovarisAI.Web/        ASP.NET Core MVC application, UI, SQLite data access
Documentation/        Project notes and setup guide
```

At startup, the web app creates its SQLite database automatically at `NovarisAI.Web/Data/novaris.db`. This data stays on the local machine and is excluded from source control.

## Development

The shared [Novaris theme tokens and SVG assets](NovarisAI.Web/wwwroot/novaris) come from the Novaris UI Starter Kit v1.0. Use those tokens in site components and verify visual changes in both themes at desktop and mobile sizes.

Build the full solution:

```bash
dotnet build NovarisAI.sln
```

Run the TypeScript check and client tests from `NovarisAI.Web` with the project's development dependencies available.

```bash
npm run typecheck
npm run test:client
```

After building, run `node NovarisAI.Web/tests/workspace.playwright.cjs` from the repository root. The smoke test uses an existing Playwright installation and Chromium. Set `PLAYWRIGHT_MODULE` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if they are outside the default search paths. Set `NOVARIS_VERIFY_ASSEMBLY` for a custom web DLL location. The test launches the MVC app with a temporary SQLite database via `Novaris__DataDirectory`, simulates Ollama on loopback and saves screenshots under `.artifacts/HybridQA`.

Run the application with hot reload:

```bash
dotnet watch --project NovarisAI.Web
```

## Notes

- Novaris AI sends prompts and conversation context to the configured Ollama endpoint. With the default configuration, this is `localhost`.
- Model availability, response quality, and speed depend on the models installed locally and the machine's available CPU, memory, and GPU resources.
- The application sanitizes rendered Markdown, but model output should still be reviewed before use in production code or operational decisions.

## License

No license has been specified for this repository. Add a license file before distributing or reusing the project outside your organization.
