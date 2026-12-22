using System.Buffers.Binary;
using System.ComponentModel;
using System.Net.Sockets;
using System.Runtime.InteropServices;

namespace NovarisAI.Launcher;

internal static class TcpListeners
{
    private const int OwnerPidListener = 3;
    private const int InsufficientBuffer = 122;

    [DllImport("iphlpapi.dll", ExactSpelling = true)]
    private static extern int GetExtendedTcpTable([Out] byte[]? table, ref int size, bool sort,
        AddressFamily family, int tableClass, int reserved);

    internal static HashSet<int> Owners(int port)
    {
        var owners = new HashSet<int>();
        ReadOwners(AddressFamily.InterNetwork, port, owners);

        if (Socket.OSSupportsIPv6) ReadOwners(AddressFamily.InterNetworkV6, port, owners);
        return owners;
    }

    private static void ReadOwners(AddressFamily family, int port, HashSet<int> owners)
    {
        var table = ReadTable(family);
        var count = BitConverter.ToInt32(table);
        // Windows MIB_TCPROW_OWNER_PID and MIB_TCP6ROW_OWNER_PID have a network-order
        // port and end with a native DWORD process ID. Reject mixed owners on localhost.
        var (stride, portOffset) = family == AddressFamily.InterNetwork ? (24, 8) : (56, 20);

        for (var i = 0; i < count; i++)
        {
            var row = table.AsSpan(sizeof(int) + i * stride, stride);

            if (BinaryPrimitives.ReadUInt16BigEndian(row[portOffset..]) == port)
                owners.Add(BitConverter.ToInt32(row[^sizeof(int)..]));
        }
    }

    private static byte[] ReadTable(AddressFamily family)
    {
        byte[]? table = null;
        var size = 0;

        // The listener count can grow between the size query and the read.
        for (var attempt = 0; attempt < 4; attempt++)
        {
            var result = GetExtendedTcpTable(table, ref size, false, family, OwnerPidListener, 0);

            if (result == 0 && table != null) return table;

            if (result != InsufficientBuffer) throw new Win32Exception(result);
            table = new byte[size];
        }
        throw new Win32Exception(InsufficientBuffer);
    }
}
