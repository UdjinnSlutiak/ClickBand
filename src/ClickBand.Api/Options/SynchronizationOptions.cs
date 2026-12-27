namespace ClickBand.Api.Options;

public sealed class SynchronizationOptions
{
    public int MaxDriftMs { get; set; } = 3;

    /// <summary>Ping samples per clock-synchronization burst. The client keeps the lowest-RTT sample.</summary>
    public int PingSampleSize { get; set; } = 5;

    public int LeadTimeMs { get; set; } = 1500;

    /// <summary>How long after the first beat every client reports it and is aligned, once per run.</summary>
    public int AlignAfterMs { get; set; } = 3000;

    /// <summary>
    /// Interval at which clients refresh their clock estimate while the metronome is stopped.
    /// Never applied to a running metronome.
    /// </summary>
    public int ResyncIntervalMs { get; set; } = 15000;
}
