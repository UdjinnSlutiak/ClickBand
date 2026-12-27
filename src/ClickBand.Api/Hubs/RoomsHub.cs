using System.Collections.Concurrent;
using System.Linq;
using ClickBand.Api.Dtos;
using ClickBand.Api.Models;
using ClickBand.Api.Options;
using ClickBand.Api.Services;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;

namespace ClickBand.Api.Hubs;

public sealed class RoomsHub : Hub
{
    private static readonly ConcurrentDictionary<string, (string RoomId, string ClientId)> Connections = new();

    /// <summary>
    /// Who is streaming audio into each room, at most one at a time. This is deliberately
    /// in-process rather than in Redis: it is only meaningful while the connection is alive,
    /// and it dies with the server that holds the connection anyway.
    /// </summary>
    private static readonly ConcurrentDictionary<string, (string ConnectionId, string ClientId)> Broadcasters = new();

    private readonly IRoomService _roomService;
    private readonly ISyncPayloadFactory _syncPayloadFactory;
    private readonly SynchronizationOptions _syncOptions;
    private readonly ILogger<RoomsHub> _logger;
    private readonly IRoomLinkBuilder _linkBuilder;
    private readonly IMetronomeAligner _aligner;

    public RoomsHub(
        IRoomService roomService,
        ISyncPayloadFactory syncPayloadFactory,
        IOptions<SynchronizationOptions> syncOptions,
        IRoomLinkBuilder linkBuilder,
        IMetronomeAligner aligner,
        ILogger<RoomsHub> logger)
    {
        _roomService = roomService;
        _syncPayloadFactory = syncPayloadFactory;
        _syncOptions = syncOptions.Value;
        _linkBuilder = linkBuilder;
        _aligner = aligner;
        _logger = logger;
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (Connections.TryRemove(Context.ConnectionId, out var info))
        {
            await ReleaseBroadcastAsync(info.RoomId);
            await ReleaseClockAsync(info.RoomId);
            // A dropped connection can time out after its client is already back on a new one.
            if (!Connections.Values.Contains(info))
            {
                await _roomService.RemoveParticipantAsync(info.RoomId, info.ClientId, CancellationToken.None);
                await Clients.Group(RoomGroup(info.RoomId))
                    .SendAsync("ParticipantLeft", info.ClientId);
            }
        }

        await base.OnDisconnectedAsync(exception);
    }

    public async Task JoinRoom(string roomId, ClientJoinRequest joinRequest)
    {
        var participant = new RoomParticipant
        {
            RoomId = roomId,
            ClientId = joinRequest.ClientId,
            DisplayName = string.IsNullOrWhiteSpace(joinRequest.DisplayName) ? "Guest" : joinRequest.DisplayName,
            Capabilities = joinRequest.Capabilities?.Metadata
        };

        RoomParticipant savedParticipant;
        try
        {
            savedParticipant = await _roomService.UpsertParticipantAsync(roomId, participant, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            _logger.LogWarning(ex, "Join room {RoomId} failed", roomId);
            throw new HubException(ex.Message);
        }
        Connections[Context.ConnectionId] = (roomId, savedParticipant.ClientId);
        await Groups.AddToGroupAsync(Context.ConnectionId, RoomGroup(roomId));

        var room = await _roomService.GetRoomAsync(roomId, Context.ConnectionAborted)
                   ?? throw new HubException("Room not found");

        var clockReference = _aligner.Join(roomId, Context.ConnectionId);

        // Someone arriving mid-run falls into the grid the others are already playing.
        MetronomeSyncPayload? activeRun = null;
        if (room.State is { Status: RoomMetronomeStatus.Running, ScheduledStartAt: not null })
        {
            activeRun = _syncPayloadFactory.Create(room.State);
            activeRun = activeRun with { RunId = _aligner.BeginRun(roomId, activeRun.StartAtUtc) };
        }

        await Clients.Caller.SendAsync("RoomSnapshot", new
        {
            room = room.State,
            participants = room.Participants,
            presets = room.Presets.Select(ToDto),
            inviteUrl = _linkBuilder.BuildRoomUrl(room.State.RoomId),
            broadcasterClientId = Broadcasters.TryGetValue(roomId, out var live) ? live.ClientId : null,
            clockReferenceConnectionId = clockReference,
            activeRun
        });

        await Clients.OthersInGroup(RoomGroup(roomId))
            .SendAsync("ParticipantJoined", new ParticipantDto(savedParticipant.ClientId, savedParticipant.DisplayName, savedParticipant.JoinedAt)
            {
                InstrumentId = savedParticipant.Capabilities is not null &&
                               savedParticipant.Capabilities.TryGetValue("instrument", out var instrument)
                    ? instrument
                    : null
            });

        _logger.LogInformation("Client {ClientId} joined room {RoomId}", savedParticipant.ClientId, roomId);
    }

    public async Task LeaveRoom(string roomId)
    {
        if (Connections.TryRemove(Context.ConnectionId, out var info))
        {
            await ReleaseBroadcastAsync(info.RoomId);
            await ReleaseClockAsync(info.RoomId);
            await _roomService.RemoveParticipantAsync(info.RoomId, info.ClientId, Context.ConnectionAborted);
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, RoomGroup(info.RoomId));

            await Clients.Group(RoomGroup(info.RoomId))
                .SendAsync("ParticipantLeft", info.ClientId);
        }
    }

    public async Task RequestMetronomeStart(string roomId)
    {
        RoomState state;
        try
        {
            state = await _roomService.ScheduleMetronomeStartAsync(roomId, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            throw new HubException(ex.Message);
        }
        var payload = _syncPayloadFactory.Create(state);
        payload = payload with { RunId = _aligner.BeginRun(roomId, payload.StartAtUtc) };
        await Clients.Group(RoomGroup(roomId)).SendAsync("MetronomeStart", payload);
    }

    public async Task RequestMetronomeStop(string roomId)
    {
        RoomState state;
        try
        {
            state = await _roomService.StopMetronomeAsync(roomId, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            throw new HubException(ex.Message);
        }
        _aligner.EndRun(roomId);
        await Clients.Group(RoomGroup(roomId)).SendAsync("MetronomeStop", state);
    }

    /// <summary>
    /// Takes the moment a client played its first click and answers with how far that client has
    /// to move to land on the room's grid. Asked once per run; nothing is corrected after it.
    /// </summary>
    public async Task<AlignmentResult?> ReportFirstClick(string roomId, FirstClickReport report)
    {
        var info = RequireMembership(roomId);
        var result = await _aligner.AlignAsync(roomId, Context.ConnectionId, report, Context.ConnectionAborted);
        if (result is not null)
        {
            _logger.LogInformation(
                "Client {ClientId} in room {RoomId} aligned by {AdjustMs:F2} ms (direct link: {ViaPeer})",
                info.ClientId, roomId, result.AdjustMs, result.ViaPeer);
        }
        return result;
    }

    public async Task RequestTempoChange(string roomId, int tempoBpm)
    {
        RoomState state;
        try
        {
            state = await _roomService.ChangeTempoAsync(roomId, tempoBpm, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            throw new HubException(ex.Message);
        }
        await Clients.Group(RoomGroup(roomId)).SendAsync("TempoChanged", state);
    }

    public async Task RequestTimeSignatureChange(string roomId, string timeSignature)
    {
        RoomState state;
        try
        {
            state = await _roomService.ChangeTimeSignatureAsync(roomId, timeSignature, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            throw new HubException(ex.Message);
        }
        await Clients.Group(RoomGroup(roomId)).SendAsync("TimeSignatureChanged", state);
    }

    public async Task SetInstrument(string instrumentId, string displayName)
    {
        if (!Connections.TryGetValue(Context.ConnectionId, out var info))
        {
            throw new HubException("Client not joined to a room");
        }

        RoomParticipant participant;
        try
        {
            participant = await _roomService.UpdateParticipantInstrumentAsync(info.RoomId, info.ClientId, instrumentId, displayName, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            throw new HubException(ex.Message);
        }

        await Clients.Group(RoomGroup(info.RoomId)).SendAsync("ParticipantUpdated", new ParticipantDto(participant.ClientId, participant.DisplayName, participant.JoinedAt)
        {
            InstrumentId = instrumentId
        });
    }

    /// <summary>Engages a preset room-wide, or releases it when slot is null.</summary>
    public async Task ActivatePreset(string roomId, int? slot)
    {
        RoomState state;
        try
        {
            state = await _roomService.ActivatePresetAsync(roomId, slot, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            throw new HubException(ex.Message);
        }

        await Clients.Group(RoomGroup(roomId)).SendAsync("PresetActivated", state);
    }

    /// <summary>Stores a preset for the room; every client in it gets the update.</summary>
    public async Task SavePreset(string roomId, int slot, int tempoBpm, int numerator, int denominator)
    {
        RoomPreset preset;
        try
        {
            preset = await _roomService.SetPresetAsync(
                roomId, slot, tempoBpm, numerator, denominator, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            throw new HubException(ex.Message);
        }

        await Clients.Group(RoomGroup(roomId)).SendAsync("PresetSaved", ToDto(preset));
    }

    /// <summary>Empties a preset slot for the room; every client in it gets the update.</summary>
    public async Task ClearPreset(string roomId, int slot)
    {
        RoomState state;
        try
        {
            state = await _roomService.ClearPresetAsync(roomId, slot, Context.ConnectionAborted);
        }
        catch (InvalidOperationException ex)
        {
            throw new HubException(ex.Message);
        }

        await Clients.Group(RoomGroup(roomId)).SendAsync("PresetCleared", slot);
        // A cleared slot may have been the one driving the room, so the released state follows it.
        await Clients.Group(RoomGroup(roomId)).SendAsync("PresetActivated", state);
    }

    private static PresetDto ToDto(RoomPreset preset) =>
        new(preset.Slot, preset.TempoBpm, preset.Numerator, preset.Denominator);

    /// <summary>
    /// Answers a clock-synchronization ping. The reply is built and returned without awaiting any I/O:
    /// every millisecond spent here lands in the client's round-trip measurement and corrupts its
    /// offset estimate, so the diagnostic Redis write is deliberately fire-and-forget.
    /// </summary>
    public ClockSyncResponse PingServer(string roomId, string clientId, long clientSentTimestampMs)
    {
        var serverTime = DateTimeOffset.UtcNow;

        var response = new ClockSyncResponse
        {
            ServerTimestampUtc = serverTime,
            MaxDriftMs = _syncOptions.MaxDriftMs,
            PingSampleSize = _syncOptions.PingSampleSize,
            ResyncIntervalMs = _syncOptions.ResyncIntervalMs
        };

        RecordClientOffsetInBackground(roomId, clientId, serverTime.ToUnixTimeMilliseconds() - clientSentTimestampMs);

        return response;
    }

    private void RecordClientOffsetInBackground(string roomId, string clientId, double offsetMs)
    {
        try
        {
            // Not tied to Context.ConnectionAborted: the write outlives the invocation on purpose.
            var write = _roomService.RecordClientOffsetAsync(roomId, clientId, offsetMs, CancellationToken.None);
            if (!write.IsCompletedSuccessfully)
            {
                _ = write.ContinueWith(
                    task => _logger.LogDebug(task.Exception, "Failed to persist clock offset for client {ClientId}", clientId),
                    CancellationToken.None,
                    TaskContinuationOptions.OnlyOnFaulted,
                    TaskScheduler.Default);
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Failed to persist clock offset for client {ClientId}", clientId);
        }
    }

    /* --- Audio broadcast -------------------------------------------------------
       The media itself never touches the server: this is WebRTC signalling only, so a
       listener's audio path is one direct hop from the machine holding the mixer. The hub
       relays offers, answers and ICE candidates, addressed by connection id, and refuses to
       carry anything between two connections that are not in the same room.
       ---------------------------------------------------------------------------- */

    /// <summary>Claims the room's single broadcast slot for the calling connection.</summary>
    public async Task StartBroadcast(string roomId)
    {
        var info = RequireMembership(roomId);

        var claimed = Broadcasters.GetOrAdd(roomId, (Context.ConnectionId, info.ClientId));
        if (claimed.ConnectionId != Context.ConnectionId)
        {
            throw new HubException("Someone else is already streaming into this room.");
        }

        await Clients.Group(RoomGroup(roomId)).SendAsync("BroadcastStarted", info.ClientId);
        _logger.LogInformation("Client {ClientId} started broadcasting into room {RoomId}", info.ClientId, roomId);
    }

    public async Task StopBroadcast(string roomId)
    {
        RequireMembership(roomId);
        await ReleaseBroadcastAsync(roomId);
    }

    /// <summary>
    /// Asks the broadcaster to open a peer connection to the caller. Listeners pull rather than
    /// the broadcaster pushing, so a client that joins late — or reconnects — gets a stream
    /// without the broadcaster having to track the roster.
    /// </summary>
    public async Task RequestBroadcastStream(string roomId)
    {
        RequireMembership(roomId);

        if (!Broadcasters.TryGetValue(roomId, out var broadcaster))
        {
            throw new HubException("Nobody is streaming into this room.");
        }
        if (broadcaster.ConnectionId == Context.ConnectionId)
        {
            return;
        }

        await Clients.Client(broadcaster.ConnectionId)
            .SendAsync("ListenerWaiting", Context.ConnectionId);
    }

    /// <summary>Relays one opaque SDP or ICE payload to a peer in the same room.</summary>
    public async Task SendSignal(string roomId, string targetConnectionId, string payload)
    {
        var info = RequireMembership(roomId);

        if (!Connections.TryGetValue(targetConnectionId, out var target) || target.RoomId != info.RoomId)
        {
            throw new HubException("Signal target is not in this room.");
        }

        await Clients.Client(targetConnectionId)
            .SendAsync("Signal", Context.ConnectionId, payload);
    }

    private (string RoomId, string ClientId) RequireMembership(string roomId)
    {
        if (!Connections.TryGetValue(Context.ConnectionId, out var info) || info.RoomId != roomId)
        {
            throw new HubException("Join the room first.");
        }
        return info;
    }

    /// <summary>Drops the caller's broadcast, if it holds one, and tells the room.</summary>
    private async Task ReleaseBroadcastAsync(string roomId)
    {
        if (!Broadcasters.TryGetValue(roomId, out var broadcaster) ||
            broadcaster.ConnectionId != Context.ConnectionId)
        {
            return;
        }

        // Compare-and-remove, so a reclaim that raced us is not thrown away.
        if (!Broadcasters.TryRemove(new KeyValuePair<string, (string, string)>(roomId, broadcaster)))
        {
            return;
        }

        await Clients.Group(RoomGroup(roomId)).SendAsync("BroadcastStopped", broadcaster.ClientId);
        _logger.LogInformation("Broadcast into room {RoomId} ended", roomId);
    }

    /// <summary>Drops the caller from the alignment roster and announces a new clock reference if needed.</summary>
    private async Task ReleaseClockAsync(string roomId)
    {
        if (_aligner.Leave(roomId, Context.ConnectionId) is { } reference)
        {
            await Clients.OthersInGroup(RoomGroup(roomId)).SendAsync("ClockReferenceChanged", reference);
        }
    }

    private static string RoomGroup(string roomId) => $"room:{roomId}";
}
