using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using NovarisAI.DataAccess.Contexts;

namespace NovarisAI.Web.Services;

internal static class DatabaseMaintenance
{
    // EnsureCreated only initializes empty databases. Upgrade existing profiles
    // additively so older builds can still read their conversations after rollback.
    internal static Task EnsureAttachmentSchemaAsync(this NovarisDbContext context) =>
        context.Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS MessageAttachments (
                Id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                ConversationMessageId INTEGER NOT NULL REFERENCES ConversationMessages(Id) ON DELETE CASCADE,
                FileName TEXT NOT NULL,
                SizeBytes INTEGER NOT NULL,
                ExtractedText TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS IX_MessageAttachments_ConversationMessageId
                ON MessageAttachments (ConversationMessageId);
            """);

    public static int Run(string[] args)
    {
        try
        {
            switch (args)
            {
                case ["--backup-db", var source, var destination]:
                    Backup(Path.GetFullPath(source), Path.GetFullPath(destination));
                    Console.WriteLine("Backup complete. Integrity and row counts verified.");
                    return 0;
                case ["--verify-db", var file]:
                    using (var database = Open(Path.GetFullPath(file), SqliteOpenMode.ReadOnly))
                        VerifyIntegrity(database);
                    Console.WriteLine("Database integrity verified.");
                    return 0;
                default:
                    Console.Error.WriteLine("Usage: --backup-db <source> <destination> or --verify-db <file>");
                    return 2;
            }
        }
        catch (Exception)
        {
            // SQLite errors may contain paths or private database values.
            Console.Error.WriteLine("Database maintenance failed. Check paths, access, and database integrity.");
            return 1;
        }
    }

    private static void Backup(string source, string destination)
    {
        // Never attach a new snapshot to another database's recovery files.
        if (File.Exists(destination) || File.Exists(destination + "-wal") ||
            File.Exists(destination + "-shm") || File.Exists(destination + "-journal"))
            throw new IOException();

        var temporary = Path.Combine(Path.GetDirectoryName(destination)!, Path.GetRandomFileName());
        File.Open(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None).Dispose();

        try
        {
            CreateSnapshot(source, temporary);
            File.Move(temporary, destination, overwrite: false);
        }
        catch
        {
            File.Delete(temporary);
            throw;
        }
    }

    private static void CreateSnapshot(string source, string temporary)
    {
        using var database = Open(source, SqliteOpenMode.ReadOnly);
        using var snapshot = Open(temporary, SqliteOpenMode.ReadWrite);

        // The first SELECT pins a consistent read view including committed WAL frames.
        using var transaction = database.BeginTransaction(deferred: true);
        var expected = ReadCounts(database, transaction);
        database.BackupDatabase(snapshot);
        transaction.Commit();

        // Publish a self-contained file even if the source database uses WAL.
        using var journal = snapshot.CreateCommand();
        journal.CommandText = "PRAGMA journal_mode=DELETE";

        if (!string.Equals(journal.ExecuteScalar() as string, "delete", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException();

        VerifyIntegrity(snapshot);

        if (ReadCounts(snapshot) != expected)
            throw new InvalidDataException();
    }

    private static (long Conversations, long Messages, long? Attachments) ReadCounts(
        SqliteConnection database, SqliteTransaction? transaction = null)
    {
        using var command = database.CreateCommand();
        command.Transaction = transaction;
        // Older databases are backed up before the first launch upgrades their schema.
        command.CommandText = "SELECT 1 FROM sqlite_master WHERE type='table' AND name='MessageAttachments'";
        long? attachments = null;

        if (command.ExecuteScalar() is not null)
        {
            command.CommandText = "SELECT COUNT(*) FROM MessageAttachments";
            attachments = (long)command.ExecuteScalar()!;
        }

        command.CommandText = """
            SELECT (SELECT COUNT(*) FROM Conversations),
                   (SELECT COUNT(*) FROM ConversationMessages)
            """;
        using var reader = command.ExecuteReader();

        if (!reader.Read())
            throw new InvalidDataException();

        return (reader.GetInt64(0), reader.GetInt64(1), attachments);
    }

    private static void VerifyIntegrity(SqliteConnection database)
    {
        using var command = database.CreateCommand();
        command.CommandText = "PRAGMA integrity_check";

        if (command.ExecuteScalar() as string != "ok")
            throw new InvalidDataException();
    }

    private static SqliteConnection Open(string path, SqliteOpenMode mode)
    {
        var options = new SqliteConnectionStringBuilder { DataSource = path, Mode = mode, Pooling = false };
        var connection = new SqliteConnection(options.ConnectionString);

        try
        {
            connection.Open();
            return connection;
        }
        catch
        {
            connection.Dispose();
            throw;
        }
    }
}
