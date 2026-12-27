namespace ClickBand.Api.Models;

public record ClockSyncResponse
{
    public required DateTimeOffset ServerTimestampUtc { get; init; }
    public required int MaxDriftMs { get; init; }

    /// <summary>Number of ping samples the client should take per synchronization burst.</summary>
    public required int PingSampleSize { get; init; }

    /// <summary>How often the client should re-estimate its clock offset while stopped, in milliseconds.</summary>
    public required int ResyncIntervalMs { get; init; }
}
