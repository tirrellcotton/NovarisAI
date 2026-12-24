using Microsoft.EntityFrameworkCore;
using NovarisAI.BusinessLogic;
using NovarisAI.Core.Configuration;
using NovarisAI.Core.Interfaces;
using NovarisAI.DataAccess.Contexts;
using NovarisAI.Services;
using NovarisAI.Web.Services;

if (args is ["--extract-pdf"])
{
    Environment.ExitCode = PdfTextReader.RunWorker();
    return;
}

if (args is ["--backup-db" or "--verify-db", ..])
{
    Environment.ExitCode = DatabaseMaintenance.Run(args);
    return;
}

var builder = WebApplication.CreateBuilder(args);

// Add services to the container.
builder.Services.AddHttpClient<IOllamaService, OllamaService>(client =>
{
    client.BaseAddress = new Uri("http://localhost:11434");
    client.Timeout = TimeSpan.FromMinutes(5);
});

builder.Services.AddControllersWithViews();
builder.Services.AddSingleton<IMarkdownRenderer, MarkdownRenderer>();
builder.Services.AddScoped<IConversationManager, ConversationManager>();
builder.Services.AddScoped<AttachmentManager>();
builder.Services.AddSingleton<IMcpClient, McpClient>();
builder.Services.AddScoped<ResearchService>();
builder.Services.AddSingleton<IAttachmentTextExtractor, AttachmentTextExtractor>();

builder.Services.Configure<OllamaOptions>(
    builder.Configuration.GetSection(OllamaOptions.SectionName));

var dataDirectory = builder.Configuration["Novaris:DataDirectory"]
    ?? Path.Combine(builder.Environment.ContentRootPath, "Data");
Directory.CreateDirectory(dataDirectory);

var connection = new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder
{
    DataSource = Path.Combine(dataDirectory, "novaris.db"),
    ForeignKeys = true
};
builder.Services.AddDbContext<NovarisDbContext>(options => options.UseSqlite(connection.ToString()));

builder.Services.AddHttpClient<IOllamaService, OllamaService>((serviceProvider, client) =>
{
    var configuration =
        serviceProvider.GetRequiredService<IConfiguration>();

    var baseUrl =
        configuration["Ollama:BaseUrl"]
        ?? "http://localhost:11434";

    client.BaseAddress = new Uri(baseUrl);
    client.Timeout = TimeSpan.FromMinutes(5);
});


var app = builder.Build();

using (var scope = app.Services.CreateScope())
{
    var database = scope.ServiceProvider.GetRequiredService<NovarisDbContext>();
    await database.Database.EnsureCreatedAsync();
    await database.EnsureAttachmentSchemaAsync();
}

// Configure the HTTP request pipeline.
if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Home/Error");
    // The default HSTS value is 30 days. You may want to change this for production scenarios, see https://aka.ms/aspnetcore-hsts.
    app.UseHsts();
}

app.UseHttpsRedirection();
app.UseRouting();

app.UseAuthorization();

app.MapStaticAssets();

app.MapControllerRoute(
        name: "default",
        pattern: "{controller=Home}/{action=Index}/{id?}")
    .WithStaticAssets();


app.Run();
