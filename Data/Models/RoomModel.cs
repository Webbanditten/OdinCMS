using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace KeplerCMS.Data.Models
{
    /// <summary>A room layout (Odin's rooms_models, read only here): the floor plan rows split by "|", x = no floor, a digit
    /// = the floor's height; the door tile.</summary>
    [Table("rooms_models")]
    public class RoomModel
    {
        [Key][Column("id")] public int Id { get; set; }
        [Column("model_id")] public string ModelId { get; set; }
        /// <summary>The client's name for the layout (&lt;name&gt;.room in the room's cast); Odin's pool rules go by it too.</summary>
        [Column("model_name")] public string ModelName { get; set; }
        [Column("door_x")] public int DoorX { get; set; }
        [Column("door_y")] public int DoorY { get; set; }
        [Column("door_z")] public double DoorZ { get; set; }
        [Column("heightmap")] public string Heightmap { get; set; }
    }

    /// <summary>A public room's own furniture (Odin's public_items): what stands on which tile. Housekeeping > Room editor
    /// changes it; Odin reads it when the room loads and on reload_public_room.</summary>
    [Table("public_items")]
    public class PublicItem
    {
        [Key][Column("id")] public int Id { get; set; }
        [Column("room_model")] public string RoomModel { get; set; }
        [Column("sprite")] public string Sprite { get; set; }
        [Column("x")] public int X { get; set; }
        [Column("y")] public int Y { get; set; }
        [Column("z")] public double Z { get; set; }
        [Column("rotation")] public int Rotation { get; set; }
        [Column("length")] public int Length { get; set; }
        [Column("width")] public int Width { get; set; }
        [Column("top_height")] public double TopHeight { get; set; }
        [Column("behaviour")] public string Behaviour { get; set; }
        /// <summary>The pools' lifts, booths and ladders: what they show and where they take whoever uses them. Never edited here.</summary>
        [Column("current_program")] public string CurrentProgram { get; set; }
        [Column("teleport_to")] public string TeleportTo { get; set; }
        [Column("swim_to")] public string SwimTo { get; set; }
    }

    /// <summary>A public room's furniture as it was before somebody saved it in the room editor (items = its public_items rows as JSON).</summary>
    [Table("cms_public_room_versions")]
    public class PublicRoomVersion
    {
        [Key][Column("id")] public int Id { get; set; }
        [Column("room_model")] public string RoomModel { get; set; }
        [Column("user_id")] public int UserId { get; set; }
        [Column("created_at")] public System.DateTime CreatedAt { get; set; }
        /// <summary>What the save that replaced it changed.</summary>
        [Column("summary")] public string Summary { get; set; }
        [Column("items")] public string Items { get; set; }
    }
}
