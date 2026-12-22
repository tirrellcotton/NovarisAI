using System.Diagnostics;
using System.Text.Json;

namespace NovarisAI.Launcher;

internal static class Program
{
    private static readonly string WebPath = Path.Combine(AppContext.BaseDirectory, "NovarisAI.Web.exe");
    private static readonly string Local = Environment.GetEnvironmentVariable("LOCALAPPDATA")
        ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    private static readonly string Home = Path.Combine(Local, "NovarisAI");
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(6)
    };

    private static async Task<int> Main(string[] args)
    {
        try
        {
            Directory.CreateDirectory(Home);
            using var deployment = args.Length == 0
                ? File.Open(Path.Combine(Local, "NovarisAI.deployment.lock"), FileMode.OpenOrCreate, FileAccess.Read, FileShare.Read)
                : null;
            using var lifecycle = await AcquireLifecycleAsync();

            if (args is ["--stop"]) return Stop();

            if (args is not ([] or ["--check"])) return 2;

            var port = Environment.GetEnvironmentVariable("NOVARIS_LAUNCHER_PORT") ?? "5118";

            if (!ushort.TryParse(port, out var number) || number == 0) return 2;

            var web = new Uri($"http://localhost:{number}/");
            var ollama = LoadConfig();
            await EnsureOllamaAsync(ollama);
            return await LaunchAsync(web, ollama, args.Length == 1);
        }
        catch (Exception)
        {
            Log("Startup failed. Check the installation, user configuration and local permissions.");
            return 1;
        }
    }

    private static async Task<FileStream> AcquireLifecycleAsync()
    {
        var timer = Stopwatch.StartNew();

        while (true)
        {
            try
            {
                return File.Open(Path.Combine(Home, "launcher.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            }
            catch (IOException ex) when ((ex.HResult & 0xffff) == 32 && timer.Elapsed < TimeSpan.FromSeconds(75))
            {
                await Task.Delay(200);
            }
        }
    }

    private static Uri LoadConfig()
    {
        var directory = Directory.CreateDirectory(Path.Combine(Home, "Config"));
        var path = Path.Combine(directory.FullName, "appsettings.json");

        if (!File.Exists(path))
            File.WriteAllText(path, """{ "Ollama": { "BaseUrl": "http://127.0.0.1:11434" } }""");

        using var config = JsonDocument.Parse(File.ReadAllText(path));
        var value = config.RootElement.GetProperty("Ollama").GetProperty("BaseUrl").GetString();

        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")
            || !uri.IsLoopback || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0)
            throw new InvalidDataException();

        return uri;
    }

    private static async Task EnsureOllamaAsync(Uri endpoint)
    {
        var version = new Uri(endpoint, "api/version");

        if (await ReadyAsync(version, "\"version\"")) return;

        var exe = Path.Combine(Local, "Programs", "Ollama", "ollama.exe");

        if (endpoint.Port == 11434 && File.Exists(exe))
        {
            try
            {
                using var process = Process.Start(Hidden(exe, "serve"));

                if (await WaitReadyAsync(version, "\"version\"", TimeSpan.FromSeconds(15))) return;
            }
            catch (System.ComponentModel.Win32Exception)
            {
                Log("Could not start Ollama.");
            }
        }
        Log("Ollama unavailable. Chat will open but replies require Ollama.");
    }

    private static async Task<int> LaunchAsync(Uri web, Uri ollama, bool check)
    {
        var owners = TcpListeners.Owners(web.Port);
        var occupied = owners.Count > 0;

        if (occupied && !IsInstalledListener(owners))
        {
            Log("The web port is already in use by another application.");
            return 1;
        }

        using var started = occupied ? null : StartWeb(web, ollama);
        var ready = false;

        try
        {
            ready = await WaitReadyAsync(web, "<title>Chat workspace · Novaris AI</title>", TimeSpan.FromSeconds(30))
                    && IsInstalledListener(TcpListeners.Owners(web.Port), started?.Id);

            if (!ready)
            {
                Log("The installed web application failed its startup check.");
                return 1;
            }

            Log(occupied ? "Reused the running application." : "Application started.");

            if (!check) Process.Start(new ProcessStartInfo(web.AbsoluteUri) { UseShellExecute = true })?.Dispose();
            return 0;
        }
        finally
        {
            if (started is not null && (check || !ready)) StopProcess(started);
        }
    }

    private static Process StartWeb(Uri web, Uri ollama)
    {
        var info = Hidden(WebPath, "--urls", web.GetLeftPart(UriPartial.Authority),
            "--contentRoot", AppContext.BaseDirectory);
        info.Environment["Novaris__DataDirectory"] = Path.Combine(Home, "Data");
        info.Environment["Ollama__BaseUrl"] = ollama.AbsoluteUri;
        return Process.Start(info) ?? throw new InvalidOperationException();
    }

    private static ProcessStartInfo Hidden(string file, params string[] arguments) =>
        new(file, arguments)
        {
            CreateNoWindow = true,
            UseShellExecute = false,
            WorkingDirectory = AppContext.BaseDirectory
        };

    private static async Task<bool> WaitReadyAsync(Uri url, string marker, TimeSpan timeout)
    {
        var timer = Stopwatch.StartNew();

        while (timer.Elapsed < timeout)
        {
            if (await ReadyAsync(url, marker)) return true;
            await Task.Delay(300);
        }
        return false;
    }

    private static async Task<bool> ReadyAsync(Uri url, string marker)
    {
        try
        {
            var content = await Client.GetStringAsync(url);
            return content.Contains(marker, StringComparison.Ordinal);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return false;
        }
    }

    private static bool IsInstalledListener(HashSet<int> owners, int? expected = null) =>
        owners.Count == 1 && InstalledServers().Any(process =>
            owners.Contains(process.Id) && (expected is null || expected == process.Id));

    private static IEnumerable<Process> InstalledServers()
    {
        foreach (var process in Process.GetProcessesByName("NovarisAI.Web"))
        {
            using (process)
            {
                if (IsInstalled(process)) yield return process;
            }
        }
    }

    private static bool IsInstalled(Process process)
    {
        try
        {
            return string.Equals(process.MainModule?.FileName, WebPath, StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return false;
        }
    }

    private static int Stop()
    {
        foreach (var process in InstalledServers()) StopProcess(process);
        Log("Application stopped.");
        return 0;
    }

    private static void StopProcess(Process process)
    {
        if (process.HasExited) return;
        process.Kill();

        if (!process.WaitForExit(5000)) throw new TimeoutException();
    }

    private static void Log(string status)
    {
        try
        {
            var logs = Directory.CreateDirectory(Path.Combine(Home, "Logs"));
            File.AppendAllText(Path.Combine(logs.FullName, "launcher.log"),
                $"{DateTimeOffset.Now:O} {status}{Environment.NewLine}");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // A read-only log must not prevent startup or cleanup.
        }
    }
}
