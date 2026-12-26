namespace ClickBand.Api.Models;

/// <summary>
/// One client's account of when it played the first beat of a run. Every time is in the client's
/// own monotonic clock; the offsets are what the server needs to compare it with anyone else's.
/// </summary>
public record FirstClickReport
{
    public required string RunId { get; init; }

    /// <summary>When the first beat left this client's speakers, on its local clock.</summary>
    public required double FirstClickLocalMs { get; init; }

    /// <summary>Server time minus local time, measured over the hub.</summary>
    public required double ServerOffsetMs { get; init; }

    /// <summary>The room's clock reference, when a direct link to it beat the hub's round trip.</summary>
    public string? PeerConnectionId { get; init; }

    /// <summary>The reference's local time minus this client's local time.</summary>
    public double? PeerOffsetMs { get; init; }
}

public record AlignmentResult
{
    /// <summary>How far to move the click: positive is later, negative is earlier.</summary>
    public required double AdjustMs { get; init; }

    /// <summary>Server time minus local time, as used to work out the adjustment.</summary>
    public required double ClockOffsetMs { get; init; }

    /// <summary>Whether the comparison went over the direct link instead of the hub.</summary>
    public required bool ViaPeer { get; init; }
}
