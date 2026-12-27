namespace ClickBand.Api.Models;

public record RoomState
{
    public string RoomId { get; init; } = string.Empty;
    public int TempoBpm { get; init; } = 120;
    public string TimeSignature { get; init; } = "4/4";
    public RoomMetronomeStatus Status { get; init; } = RoomMetronomeStatus.Stopped;
    public DateTimeOffset CreatedAt { get; init; } = DateTimeOffset.UtcNow;
    public DateTimeOffset LastUpdatedAt { get; init; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? LastServerBeatTimestamp { get; init; }
    public DateTimeOffset? ScheduledStartAt { get; init; }

    /// <summary>
    /// Tempo and signature the current run was started with. The dials may be changed while it
    /// plays without affecting it, so a late joiner has to be given these and not the dials.
    /// </summary>
    public int? RunningTempoBpm { get; init; }
    public string? RunningTimeSignature { get; init; }

    public string? CreatedBy { get; init; }

    /// <summary>Preset slot currently driving the room, or null when the tempo was set by hand.</summary>
    public int? ActivePresetSlot { get; init; }
    public double BeatIntervalMs => 60000d / Math.Max(1, TempoBpm);
}
