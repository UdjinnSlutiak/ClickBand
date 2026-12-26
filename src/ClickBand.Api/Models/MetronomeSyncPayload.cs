namespace ClickBand.Api.Models;

public record MetronomeSyncPayload
{
    public required string RoomId { get; init; }
    public required int TempoBpm { get; init; }
    public required double BeatIntervalMs { get; init; }
    public required DateTimeOffset ServerTimestampUtc { get; init; }
    public required DateTimeOffset StartAtUtc { get; init; }

    /// <summary>Identifies this run in the first-click report.</summary>
    public string RunId { get; init; } = string.Empty;

    /// <summary>How long after the first beat clients report it and get aligned.</summary>
    public required int AlignAfterMs { get; init; }

    public string TimeSignature { get; init; } = "4/4";
}
