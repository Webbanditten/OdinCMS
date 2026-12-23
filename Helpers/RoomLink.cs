using KeplerCMS.Data.Models;

namespace KeplerCMS.Helpers
{
    /// <summary>
    /// Links into a room. There is one form, <c>/client?room=ID</c>, with the room's own id, for public and private
    /// rooms alike. site.js opens every such link: the hotel opens in the room, and a Habbo who is already in the hotel
    /// goes there at once.
    /// </summary>
    public static class RoomLink
    {
        /// <summary>
        /// The client numbers public rooms from 1000 (Odin's Room.getClientId). Only Forward and FromOldLink know this:
        /// everywhere else a room is its id.
        /// </summary>
        private const int PublicRoomOffset = 1000;

        public static string Url(int roomId) => $"/client?room={roomId}";

        /// <summary>
        /// The client's sw7 parameter that makes it enter the room after login, or null without a room.
        /// </summary>
        public static string Forward(Rooms room)
        {
            if (room == null) { return null; }
            return room.OwnerId == 0
                ? $"forward.type=1;forward.id={room.Id + PublicRoomOffset}"
                : $"forward.type=2;forward.id={room.Id}";
        }

        /// <summary>
        /// The room an old link meant: <c>/client?forwardId=1&amp;roomId=1001</c> for a public room (some were written
        /// without the 1000), <c>forwardId=2&amp;roomId=ID</c> for a private one.
        /// </summary>
        public static int FromOldLink(bool publicRoom, int roomId) =>
            publicRoom && roomId > PublicRoomOffset ? roomId - PublicRoomOffset : roomId;
    }
}
