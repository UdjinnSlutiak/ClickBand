namespace ClickBand.Api.Models;

/// <summary>A stored tempo + time signature that any client in the room can recall.</summary>
public record RoomPreset
{
    public required int Slot { get; init; }
    public required int TempoBpm { get; init; }
    public required int Numerator { get; init; }
    public required int Denominator { get; init; }
}
