using System.Collections.Concurrent;
using System.Globalization;
using ClickBand.Api.Models;

namespace ClickBand.Api.Services;

/// <summary>
/// Works out the single correction each client applies shortly after the metronome starts, and
/// picks the member whose clock the others measure themselves against over the local network.
///
/// In-process on purpose, like the hub's own connection table: all of it is keyed by live
/// connections and is meaningless once they are gone.
/// </summary>
public interface IMetronomeAligner
{
    /// <summary>Adds a connection and returns the room's clock reference.</summary>
    string Join(string roomId, string connectionId);

    /// <summary>Removes a connection. Returns the new reference if it changed, otherwise null.</summary>
    string? Leave(string roomId, string connectionId);

    /// <summary>
    /// Opens a run and returns the id clients must quote when they report. Asking again for the
    /// run already playing changes nothing, so it also serves someone joining halfway through.
    /// </summary>
    string BeginRun(string roomId, DateTimeOffset startAt);

    void EndRun(string roomId);

    /// <summary>Returns null when the report belongs to a run that is no longer playing.</summary>
    Task<AlignmentResult?> AlignAsync(
        string roomId, string connectionId, FirstClickReport report, CancellationToken cancellationToken);
}

public sealed class MetronomeAligner : IMetronomeAligner
{
    /// <summary>How long a report may wait for the reference's own report to arrive.</summary>
    private static readonly TimeSpan ReferenceTimeout = TimeSpan.FromSeconds(1);

    private readonly object _gate = new();
    private readonly Dictionary<string, Room> _rooms = new();

    public string Join(string roomId, string connectionId)
    {
        lock (_gate)
        {
            if (!_rooms.TryGetValue(roomId, out var room))
            {
                _rooms[roomId] = room = new Room();
            }
            if (!room.Members.Contains(connectionId))
            {
                room.Members.Add(connectionId);
            }
            // The longest-connected member, so the reference moves as rarely as possible.
            return room.Members[0];
        }
    }

    public string? Leave(string roomId, string connectionId)
    {
        lock (_gate)
        {
            if (!_rooms.TryGetValue(roomId, out var room))
            {
                return null;
            }

            var wasReference = room.Members.Count > 0 && room.Members[0] == connectionId;
            room.Members.Remove(connectionId);
            if (room.Members.Count == 0)
            {
                _rooms.Remove(roomId);
                return null;
            }
            return wasReference ? room.Members[0] : null;
        }
    }

    public string BeginRun(string roomId, DateTimeOffset startAt)
    {
        // Whole milliseconds, because that is what a browser keeps when it parses the timestamp.
        // The start also names the run, so its id outlives this process and an emptied room.
        var startAtMs = startAt.ToUnixTimeMilliseconds();
        var run = new Run(startAtMs.ToString(CultureInfo.InvariantCulture), startAtMs);
        lock (_gate)
        {
            if (_rooms.TryGetValue(roomId, out var room) && room.Run?.Id != run.Id)
            {
                room.Run = run;
            }
        }
        return run.Id;
    }

    public void EndRun(string roomId)
    {
        lock (_gate)
        {
            if (_rooms.TryGetValue(roomId, out var room))
            {
                room.Run = null;
            }
        }
    }

    public async Task<AlignmentResult?> AlignAsync(
        string roomId, string connectionId, FirstClickReport report, CancellationToken cancellationToken)
    {
        Run? run;
        bool isReference;
        bool peerIsMember;
        lock (_gate)
        {
            if (!_rooms.TryGetValue(roomId, out var room))
            {
                return null;
            }
            run = room.Run;
            isReference = room.Members.Count > 0 && room.Members[0] == connectionId;
            peerIsMember = report.PeerConnectionId is { } peer &&
                           peer != connectionId &&
                           room.Members.Contains(peer);
        }

        if (run is null || run.Id != report.RunId)
        {
            return null;
        }

        var published = run.OffsetOf(connectionId);
        published.TrySetResult(report.ServerOffsetMs);

        // The reference sticks to the first offset it published: others are already aligned to it.
        var clockOffset = isReference ? await published.Task : report.ServerOffsetMs;
        var viaPeer = false;

        if (!isReference && peerIsMember && report.PeerOffsetMs is { } peerOffset)
        {
            try
            {
                // Going through the reference makes its hub error common to everyone on the link,
                // and an error everybody shares is one nobody can hear.
                var referenceOffset = await run.OffsetOf(report.PeerConnectionId!).Task
                    .WaitAsync(ReferenceTimeout, cancellationToken);
                clockOffset = peerOffset + referenceOffset;
                viaPeer = true;
            }
            catch (TimeoutException)
            {
                // The reference never reported; the hub measurement still stands on its own.
            }
        }

        return new AlignmentResult
        {
            AdjustMs = run.StartAtMs - (report.FirstClickLocalMs + clockOffset),
            ClockOffsetMs = clockOffset,
            ViaPeer = viaPeer
        };
    }

    private sealed class Room
    {
        /// <summary>Connection ids in the order they joined.</summary>
        public List<string> Members { get; } = new();
        public Run? Run { get; set; }
    }

    private sealed record Run(string Id, long StartAtMs)
    {
        private readonly ConcurrentDictionary<string, TaskCompletionSource<double>> _offsets = new();

        public TaskCompletionSource<double> OffsetOf(string connectionId) =>
            _offsets.GetOrAdd(
                connectionId,
                _ => new TaskCompletionSource<double>(TaskCreationOptions.RunContinuationsAsynchronously));
    }
}
