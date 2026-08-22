namespace ClickBand.Api.Options;

public sealed class SynchronizationOptions
{
    public int MaxDriftMs { get; set; } = 3;

    /// <summary>Ping samples per clock-synchronization burst. The client keeps the lowest-RTT sample.</summary>
    public int PingSampleSize { get; set; } = 5;

    public int LeadTimeMs { get; set; } = 1500;

    /// <summary>Interval at which clients re-run a synchronization burst to correct clock drift.</summary>
    public int ResyncIntervalMs { get; set; } = 15000;
}
