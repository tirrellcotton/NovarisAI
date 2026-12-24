using System.Net;
using System.Net.Sockets;

namespace NovarisAI.Services;

internal static class McpEndpoint
{
    private static readonly IPNetwork[] SpecialNetworks =
    [
        IPNetwork.Parse("0.0.0.0/8"),
        IPNetwork.Parse("10.0.0.0/8"),
        IPNetwork.Parse("100.64.0.0/10"),
        IPNetwork.Parse("127.0.0.0/8"),
        IPNetwork.Parse("168.63.129.16/32"), // Azure platform virtual IP
        IPNetwork.Parse("169.254.0.0/16"),
        IPNetwork.Parse("172.16.0.0/12"),
        IPNetwork.Parse("192.0.0.0/24"),
        IPNetwork.Parse("192.0.2.0/24"),
        IPNetwork.Parse("192.31.196.0/24"),
        IPNetwork.Parse("192.52.193.0/24"),
        IPNetwork.Parse("192.88.99.0/24"),
        IPNetwork.Parse("192.168.0.0/16"),
        IPNetwork.Parse("192.175.48.0/24"),
        IPNetwork.Parse("198.18.0.0/15"),
        IPNetwork.Parse("198.51.100.0/24"),
        IPNetwork.Parse("203.0.113.0/24"),
        IPNetwork.Parse("224.0.0.0/3"),
        IPNetwork.Parse("2001::/23"),
        IPNetwork.Parse("2001:db8::/32"),
        IPNetwork.Parse("2002::/16"),
        IPNetwork.Parse("2620:4f:8000::/48"),
        IPNetwork.Parse("3fff::/20")
    ];

    private static readonly IPNetwork GlobalIpv6 = IPNetwork.Parse("2000::/3");

    internal static bool TryParse(string url, out Uri endpoint)
    {
        endpoint = null!;

        if (string.IsNullOrWhiteSpace(url) || url.Length > 2048 ||
            url.Any(char.IsWhiteSpace) || url.Any(char.IsControl) ||
            url.Contains('\\') || url.Contains('#') || url.Contains('?') ||
            !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
            !Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            !uri.IsWellFormedOriginalString() || uri.UserInfo.Length != 0 || uri.Port == 0 ||
            HasUserInfo(url) ||
            !IsPublicHost(uri))
        {
            return false;
        }

        endpoint = uri;
        return true;
    }

    private static bool HasUserInfo(string url)
    {
        var authority = url.AsSpan("https://".Length);
        var end = authority.IndexOf('/');
        return (end < 0 ? authority : authority[..end]).Contains('@');
    }

    internal static async ValueTask<Stream> ConnectAsync(
        SocketsHttpConnectionContext context,
        CancellationToken cancellationToken)
    {
        var endpoint = context.DnsEndPoint;
        IPAddress[] addresses = IPAddress.TryParse(endpoint.Host, out var literal)
            ? [literal]
            : await Dns.GetHostAddressesAsync(endpoint.Host, cancellationToken);

        if (addresses.Length == 0 || addresses.Any(address => !IsPublicAddress(address)))
        {
            throw new HttpRequestException("The MCP endpoint must resolve only to public addresses.");
        }

        // Connect by address so resolution cannot change between validation and connection.
        foreach (var address in addresses)
        {
            var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);

            try
            {
                await socket.ConnectAsync(new IPEndPoint(address, endpoint.Port), cancellationToken);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (SocketException)
            {
                socket.Dispose();
                cancellationToken.ThrowIfCancellationRequested();
            }
            catch
            {
                socket.Dispose();
                throw;
            }
        }

        throw new HttpRequestException("The MCP endpoint could not be reached.");
    }

    private static bool IsPublicHost(Uri uri)
    {
        if (uri.HostNameType is UriHostNameType.IPv4 or UriHostNameType.IPv6)
        {
            return !uri.DnsSafeHost.Contains('%') &&
                   IPAddress.TryParse(uri.DnsSafeHost, out var address) &&
                   IsPublicAddress(address);
        }

        var host = uri.IdnHost.TrimEnd('.');
        return uri.HostNameType == UriHostNameType.Dns &&
               host.Contains('.') &&
               !host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase) &&
               !host.EndsWith(".local", StringComparison.OrdinalIgnoreCase) &&
               !host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase) &&
               !host.EndsWith(".home.arpa", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsPublicAddress(IPAddress address)
    {
        if (address.AddressFamily == AddressFamily.InterNetworkV6 &&
            (address.ScopeId != 0 || !GlobalIpv6.Contains(address)))
        {
            return false;
        }

        return !SpecialNetworks.Any(network => network.Contains(address));
    }
}
