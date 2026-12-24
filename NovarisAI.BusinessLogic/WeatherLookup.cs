using System.Text.Json;
using System.Text.RegularExpressions;
using NovarisAI.Core.Interfaces;
using static NovarisAI.BusinessLogic.ResearchCatalog;

namespace NovarisAI.BusinessLogic;

internal static class WeatherLookup
{
    private static readonly Regex Place = new(
        @"^(?<city>[\p{L}\p{M}\d .,'’-]{2,80}?)(?:\s+(?:today|tomorrow|this|next|tonight|right now|on|now|weather|forecast|please)\b|[?!]|$)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);

    internal static async Task<string> FetchAsync(IMcpClient client, string question, CancellationToken token)
    {
        var place = Location(question);

        if (string.IsNullOrWhiteSpace(place))
            return "";

        var lookup = JsonSerializer.SerializeToElement(new { name = place, count = 1 });
        var result = await client.CallAsync(Weather, Geocode, lookup, token);
        using var document = JsonDocument.Parse(result);
        var location = FindLocation(document.RootElement);

        if (location is not { } city)
            return "";

        var request = JsonSerializer.SerializeToElement(new
        {
            latitude = city.GetProperty("latitude").GetDouble(),
            longitude = city.GetProperty("longitude").GetDouble(),
            current_variables = new[] { "temperature_2m", "weather_code", "wind_speed_10m", "relative_humidity_2m" },
            daily_variables = new[] { "temperature_2m_max", "temperature_2m_min", "precipitation_probability_max", "weather_code" },
            forecast_days = 7,
            timezone = "auto"
        });
        var forecast = await client.CallAsync(Weather, Forecast, request, token);
        return string.IsNullOrWhiteSpace(forecast) ? "" : $"{city.GetRawText()}\n{forecast}";
    }

    private static string Location(string question)
    {
        var prefix = Regex.Match(question, @"\b(in|for|at|near)\s+", RegexOptions.IgnoreCase);
        var text = prefix.Success ? question[(prefix.Index + prefix.Length)..] : question;
        return Place.Match(text).Groups["city"].Value.Trim(' ', '.', ',');
    }

    private static JsonElement? FindLocation(JsonElement node)
    {
        if (node.ValueKind == JsonValueKind.Array)
            return node.EnumerateArray().Select(FindLocation).FirstOrDefault(city => city.HasValue);

        if (node.ValueKind != JsonValueKind.Object)
            return null;

        if (node.TryGetProperty("latitude", out _) && node.TryGetProperty("longitude", out _))
            return node;

        return node.EnumerateObject().Select(field => FindLocation(field.Value)).FirstOrDefault(city => city.HasValue);
    }
}
