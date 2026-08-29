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

    private readonly IRoomService _roomService;
    private readonly ISyncPayloadFactory _syncPayloadFactory;
    private readonly SynchronizationOptions _syncOptions;
    private readonly ILogger<RoomsHub> _logger;
    private readonly IRoomLinkBuilder _linkBuilder;

    public RoomsHub(
        IRoomService roomService,
        ISyncPayloadFactory syncPayloadFactory,
        IOptions<SynchronizationOptions> syncOptions,
        IRoomLinkBuilder linkBuilder,
        ILogger<RoomsHub> logger)
    {
        _roomService = roomService;
        _syncPayloadFactory = syncPayloadFactory;
        _syncOptions = syncOptions.Value;
        _linkBuilder = linkBuilder;
        _logger = logger;
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (Connections.TryRemove(Context.ConnectionId, out var info))
        {
            await _roomService.RemoveParticipantAsync(info.RoomId, info.ClientId, Context.ConnectionAborted);
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, RoomGroup(info.RoomId));
            await Clients.Group(RoomGroup(info.RoomId))
                .SendAsync("ParticipantLeft", info.ClientId);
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

        await Clients.Caller.SendAsync("RoomSnapshot", new
        {
            room = room.State,
            participants = room.Participants,
            presets = room.Presets.Select(ToDto),
            inviteUrl = _linkBuilder.BuildRoomUrl(room.State.RoomId)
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
        await Clients.Group(RoomGroup(roomId)).SendAsync("MetronomeStop", state);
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

    private static string RoomGroup(string roomId) => $"room:{roomId}";
}
