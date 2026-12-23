using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using KeplerCMS.Data;
using KeplerCMS.Data.Models;
using KeplerCMS.Filters;
using KeplerCMS.Models;
using KeplerCMS.Models.Enums;
using KeplerCMS.Services.Interfaces;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace KeplerCMS.Areas.Housekeeping
{
    /// <summary>
    /// Admin tools > Room editor: a public room as the hotel draws it, with its own furniture (public_items) and its bots
    /// (rooms_bots) to move, turn, add and remove (Views/RoomEditor, wwwroot/housekeeping/js/room-editor.js). The room, and
    /// every piece of furniture its files have pictures for, come from the renderer (shockwave-imager, POST /room with
    /// kit). Only where things stand is written, never the hotel's graphics files. Pieces whose place Odin's code or a
    /// game goes by are locked. Every save that changes furniture keeps the room as it was (cms_public_room_versions) and
    /// sends reload_public_room; one that only changes bots sends reset_bots.
    /// Furniture needs fuse_administrator_access, bots fuse_bots.
    /// </summary>
    [Area("Housekeeping")]
    [HousekeepingFilter(new[] { Fuse.fuse_administrator_access, Fuse.fuse_bots })]
    public class RoomEditorController : Controller
    {
        private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };
        private static readonly string[] Kinds = { "solid", "can_sit_on_top", "can_stand_on_top", "can_lay_on_top", "can_stack_on_top", "invisible", "extra_parameter", "mirrored" };
        private static readonly string[] PoolSprites = { "poolBooth", "poolEnter", "poolExit", "poolLift", "wsJoinQueue", "wsQueueTile", "wsTileStart" };

        private readonly DataContext _context;
        private readonly ICommandQueueService _commandQueue;
        private readonly IAuditLogService _audit;
        private readonly IConfiguration _configuration;
        private readonly ILogger<RoomEditorController> _logger;

        public RoomEditorController(DataContext context, ICommandQueueService commandQueue, IAuditLogService audit, IConfiguration configuration, ILogger<RoomEditorController> logger)
        {
            _context = context;
            _commandQueue = commandQueue;
            _audit = audit;
            _configuration = configuration;
            _logger = logger;
        }

        public class RoomCard
        {
            public int Id { get; set; }
            public string Name { get; set; }
            public int Furniture { get; set; }
            public string Bots { get; set; }
            public int Visitors { get; set; }
        }

        public class EditorView
        {
            public Rooms Room { get; set; }
            public List<Rooms> Rooms { get; set; }
            public int BotId { get; set; }
            public string Message { get; set; }
            public bool CanFurnish { get; set; }
            public bool CanBots { get; set; }
        }

        private bool Has(Fuse fuse) => (ViewData["user"] as Users)?.Fuses?.Any(f => f.FuseName == fuse.ToString()) == true;

        private Task<List<Rooms>> PublicRooms() => _context.Rooms.AsNoTracking().Where(r => r.OwnerId == 0).OrderBy(r => r.Name).ThenBy(r => r.Id).ToListAsync();
        private Task<Rooms> PublicRoom(int id) => _context.Rooms.AsNoTracking().FirstOrDefaultAsync(r => r.Id == id && r.OwnerId == 0);

        public async Task<IActionResult> Index()
        {
            var bots = (await _context.Bots.AsNoTracking().Select(b => new { b.RoomId, b.Name }).ToListAsync()).ToLookup(b => b.RoomId, b => b.Name);
            var furniture = await _context.PublicItems.GroupBy(p => p.RoomModel).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.Count);
            return View((await PublicRooms()).Select(r => new RoomCard
            {
                Id = r.Id, Name = r.Name, Visitors = r.VisitorsNow, Furniture = furniture.GetValueOrDefault(r.Model ?? ""), Bots = string.Join(", ", bots[r.Id]),
            }).ToList());
        }

        public async Task<IActionResult> Edit(int id, int bot = 0, string message = null)
        {
            var room = await PublicRoom(id);
            if (room == null) return RedirectToAction("Index");
            return View(new EditorView { Room = room, Rooms = await PublicRooms(), BotId = bot, Message = message, CanFurnish = Has(Fuse.fuse_administrator_access), CanBots = Has(Fuse.fuse_bots) });
        }

        // ----- the room as the editor needs it -----

        public class ItemView
        {
            public int Id { get; set; }
            public string Sprite { get; set; }
            public int X { get; set; }
            public int Y { get; set; }
            public double Z { get; set; }
            public int Rotation { get; set; }
            public double Top { get; set; }
            public int Length { get; set; }
            public int Width { get; set; }
            public string Behaviour { get; set; }
            /// <summary>Why it can't be changed here.</summary>
            public string Locked { get; set; }
        }

        private static ItemView View(PublicItem p) => new()
        {
            Id = p.Id, Sprite = p.Sprite ?? "", X = p.X, Y = p.Y, Z = p.Z, Rotation = p.Rotation, Top = p.TopHeight, Length = p.Length, Width = p.Width, Behaviour = p.Behaviour ?? "", Locked = Locked(p),
        };

        /// <summary>Pieces the hotel knows by their place: PoolHandler and the Wobble Squabble queue, the game tables' chairs
        /// (TicTacToeTrigger, ChessTrigger, ... getChairGroups), and ordinary furni the room's files have no picture of.</summary>
        private static string Locked(PublicItem p)
        {
            var sprite = p.Sprite ?? "";
            if (PoolSprites.Contains(sprite) || sprite.Contains("queue_tile2")) return "The pool works by its place";
            if (!string.IsNullOrEmpty(p.CurrentProgram) || !string.IsNullOrEmpty(p.TeleportTo) || !string.IsNullOrEmpty(p.SwimTo)) return "It takes whoever uses it somewhere: the hotel goes by its place";
            if (sprite == "gamehall_chair_wood" || (sprite == "gamehall_chair_green" && p.RoomModel is ("hallB" or "hallC" or "hallD")) || (sprite == "chess_king_chair" && p.RoomModel == "hallC"))
                return "A game's chair: the game goes by its place";
            if (Tokens(p.Behaviour).Contains("private_furniture")) return "An ordinary furni, not one of the room's own";
            return null;
        }

        private static string[] Tokens(string behaviour) => (behaviour ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        private static bool IsHidden(string sprite, string behaviour) => Tokens(behaviour).Contains("invisible") || Tokens(behaviour).Contains("private_furniture") || (sprite ?? "").Contains("queue_tile2");

        private static string[] Plan(RoomModel model) => (model.Heightmap ?? "").Replace("\r", "").Replace("\n", "|").Split('|', StringSplitOptions.RemoveEmptyEntries);

        /// <summary>The furniture and the bots' places as one hash: a save made from an older one is refused.</summary>
        private static string Stamp(IEnumerable<PublicItem> items, IEnumerable<Bots> bots) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            JsonSerializer.Serialize(items.OrderBy(i => i.Id)) + JsonSerializer.Serialize(bots.OrderBy(b => b.Id).Select(b => new { b.Id, b.X, b.Y, b.StartLook, b.Walkspace })))))[..16];

        public async Task<IActionResult> Data(int id)
        {
            var room = await PublicRoom(id);
            var model = room == null ? null : await _context.RoomModels.AsNoTracking().FirstOrDefaultAsync(m => m.ModelId == room.Model);
            if (model == null) return NotFound("No floor plan for this room");
            Response.Headers["Cache-Control"] = "no-store";
            return Json(await DataOf(room, model));
        }

        private async Task<object> DataOf(Rooms room, RoomModel model)
        {
            var all = await _context.PublicItems.AsNoTracking().OrderBy(p => p.Id).ToListAsync();
            var items = all.Where(p => p.RoomModel == room.Model).ToList();
            var bots = await _context.Bots.AsNoTracking().Where(b => b.RoomId == room.Id).OrderBy(b => b.Id).ToListAsync();
            // what a piece usually is: as in this room, else as in the others
            var usual = all.Where(p => !string.IsNullOrEmpty(p.Sprite) && Locked(p) == null).GroupBy(p => p.Sprite.ToLowerInvariant()).ToDictionary(g => g.Key, g =>
            {
                var here = g.Where(p => p.RoomModel == room.Model).ToList();
                var most = (here.Count > 0 ? here : g.ToList()).GroupBy(p => (Behaviour: string.Join(",", Tokens(p.Behaviour).Where(t => t != "mirrored")), p.Length, p.Width, p.TopHeight)).OrderByDescending(k => k.Count()).First().Key;
                var turned = g.Where(p => !Tokens(p.Behaviour).Contains("mirrored")).GroupBy(p => p.Rotation).OrderByDescending(k => k.Count()).FirstOrDefault()?.Key;
                return new { behaviour = most.Behaviour, length = most.Length, width = most.Width, top = most.TopHeight, rotation = turned };
            });
            var names = await _context.Rooms.AsNoTracking().Where(r => r.OwnerId == 0).ToDictionaryAsync(r => r.Id, r => r.Name);
            var walkways = (await _context.PublicRoomWalkways.AsNoTracking().Where(w => w.RoomId == room.Id).ToListAsync())
                .Select(w => new { to = names.GetValueOrDefault(w.ToId ?? 0) ?? "room " + w.ToId, tiles = Regex.Matches(w.CoordsMap ?? "", @"\d+,\d+").Select(m => m.Value).ToArray() });
            // where people from other rooms arrive
            var arrivals = (await _context.PublicRoomWalkways.AsNoTracking().Where(w => w.ToId == room.Id && w.DoorPosition != null).ToListAsync())
                .Select(w => new { from = names.GetValueOrDefault(w.RoomId ?? 0) ?? "room " + w.RoomId, tile = Regex.Match(w.DoorPosition, @"^\s*(\d+,\d+)").Groups[1].Value }).Where(w => w.tile.Length > 0).Distinct();
            var versions = await (from v in _context.PublicRoomVersions.AsNoTracking().Where(v => v.RoomModel == room.Model)
                                  join u in _context.Users on v.UserId equals u.Id into who
                                  from u in who.DefaultIfEmpty()
                                  orderby v.Id descending
                                  select new { v.Id, v.CreatedAt, v.Summary, User = u == null ? "?" : u.Username }).ToListAsync();
            return new
            {
                id = room.Id, name = room.Name, model = room.Model, modelName = model.ModelName, visitors = room.VisitorsNow, stamp = Stamp(items, bots),
                rows = Plan(model), door = new { x = model.DoorX, y = model.DoorY, z = model.DoorZ },
                items = items.Select(View), usual, walkways, arrivals,
                bots = bots.Select(b => new { b.Id, b.Name, b.Mission, b.X, b.Y, look = b.StartLook, walk = b.Walkspace }),
                versions = versions.Select(v => new { v.Id, at = v.CreatedAt.ToString("d MMM yyyy HH:mm", CultureInfo.InvariantCulture), v.Summary, v.User }),
            };
        }

        /// <summary>The room's furniture as it was before a save, to look at in the editor and save again.</summary>
        [HousekeepingFilter(Fuse.fuse_administrator_access)]
        public async Task<IActionResult> Version(int id)
        {
            var version = await _context.PublicRoomVersions.AsNoTracking().FirstOrDefaultAsync(v => v.Id == id);
            return version == null ? NotFound() : Json(JsonSerializer.Deserialize<List<PublicItem>>(version.Items).Select(View));
        }

        // ----- its pictures -----

        /// <summary>The room in parts, and every piece of furniture its files can draw (the renderer's /room with kit).</summary>
        public async Task<IActionResult> Kit(int id) => await Render(id, new { kit = true }, "application/json");

        /// <summary>The room as one small picture, for the list.</summary>
        public async Task<IActionResult> Thumb(int id) => await Render(id, new { flat = true }, "image/png");

        private async Task<IActionResult> Render(int id, object how, string type)
        {
            var room = await PublicRoom(id);
            var model = room == null ? null : await _context.RoomModels.AsNoTracking().FirstOrDefaultAsync(m => m.ModelId == room.Model);
            if (model == null || string.IsNullOrEmpty(room.Casts)) return NotFound();
            var body = await RenderRoom(room, model, how);
            if (body == null) return StatusCode(502, "The renderer couldn't draw this room");
            Response.Headers["Cache-Control"] = "private, max-age=300";
            return File(body, type);
        }

        private async Task<byte[]> RenderRoom(Rooms room, RoomModel model, object how)
        {
            var renderer = _configuration["keplercms:avatarRenderer:url"];
            if (string.IsNullOrEmpty(renderer)) return null;
            // what Odin sends the client as the room's furniture (Item.serialise): not the invisible pieces, nor the ones
            // that are ordinary furni; whole heights; a second number for extra_parameter
            var items = (await _context.PublicItems.AsNoTracking().Where(p => p.RoomModel == room.Model).OrderBy(p => p.Id).ToListAsync())
                .Where(p => !string.IsNullOrEmpty(p.Sprite) && !IsHidden(p.Sprite, p.Behaviour))
                .Select(p => new { sprite = p.Sprite, x = p.X, y = p.Y, z = (int)p.Z, rotation = p.Rotation, extra = Tokens(p.Behaviour).Contains("extra_parameter"), mirrored = Tokens(p.Behaviour).Contains("mirrored") });
            var ask = JsonSerializer.SerializeToNode(new { casts = room.Casts, layout = model.ModelName, items }).AsObject();
            foreach (var (key, value) in JsonSerializer.SerializeToNode(how).AsObject().ToList()) ask[key] = value.DeepClone();
            try
            {
                using var response = await Http.PostAsJsonAsync(renderer.TrimEnd('/') + "/room", ask);
                if (response.IsSuccessStatusCode) return await response.Content.ReadAsByteArrayAsync();
                _logger.LogWarning("The renderer answered {Status} for room {Room}", (int)response.StatusCode, room.Id);
            }
            catch (Exception e)
            {
                _logger.LogWarning("Renderer unreachable for a room: {Message}", e.Message);
            }
            return null;
        }

        // ----- saving -----

        public class BotEdit
        {
            public int Id { get; set; }
            public int X { get; set; }
            public int Y { get; set; }
            public string Look { get; set; }
            public string Walk { get; set; }
        }

        public class SaveRequest
        {
            public int RoomId { get; set; }
            public string Stamp { get; set; }
            /// <summary>All the room's furniture as it should be; null = unchanged. A piece with an id is that row.</summary>
            public List<ItemView> Items { get; set; }
            /// <summary>The bots that changed.</summary>
            public List<BotEdit> Bots { get; set; }
        }

        [HttpPost]
        public async Task<IActionResult> Save([FromBody] SaveRequest request)
        {
            // JSON only, and only from this site: a form on another site can't send either
            if (request == null) return BadRequest("Nothing to save.");
            if (request.Items != null && !Has(Fuse.fuse_administrator_access)) return StatusCode(403, "You can't change the furniture.");
            if (request.Bots?.Count > 0 && !Has(Fuse.fuse_bots)) return StatusCode(403, "You can't change the bots.");
            var room = await PublicRoom(request.RoomId);
            var model = room == null ? null : await _context.RoomModels.AsNoTracking().FirstOrDefaultAsync(m => m.ModelId == room.Model);
            if (model == null) return NotFound("No such public room.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            var rows = await _context.PublicItems.Where(p => p.RoomModel == room.Model).OrderBy(p => p.Id).ToListAsync();
            var bots = await _context.Bots.Where(b => b.RoomId == room.Id).ToListAsync();
            if (request.Stamp != Stamp(rows, bots)) return StatusCode(409, "Someone else changed this room since you opened it. Reload the page to see it as it is now.");

            var plan = Plan(model);
            var isFloor = new Func<int, int, bool>((x, y) => (x == model.DoorX && y == model.DoorY) || (y >= 0 && y < plan.Length && x >= 0 && x < plan[y].Length && char.IsAsciiDigit(plan[y][x])));
            var summary = "";
            if (request.Items != null)
            {
                var before = JsonSerializer.Serialize(rows);
                var (error, changes) = await Furnish(room, model, rows, request.Items, plan);
                if (error != null) return BadRequest(error);
                if (changes.Length > 0)
                {
                    _context.PublicRoomVersions.Add(new PublicRoomVersion { RoomModel = room.Model, UserId = int.Parse(User.Identity.Name), CreatedAt = DateTime.Now, Summary = changes, Items = before });
                    summary = changes;
                }
            }

            var moved = new List<string>();
            foreach (var edit in request.Bots ?? new())
            {
                var bot = bots.FirstOrDefault(b => b.Id == edit.Id);
                if (bot == null) return BadRequest("A bot isn't in this room any more: reload the page.");
                var walk = Regex.Replace((edit.Walk ?? "").Trim(), @"\s+", " ");
                if (!isFloor(edit.X, edit.Y)) return BadRequest(bot.Name + " stands where there is no floor.");
                if (!Regex.IsMatch(edit.Look ?? "", @"^[0-7],[0-7]$")) return BadRequest(bot.Name + "'s direction can't be read.");
                if (walk.Length > 0 && !Regex.IsMatch(walk, @"^\d+,\d+( \d+,\d+)*$")) return BadRequest(bot.Name + "'s walk area can't be read.");
                // Odin reads the walk area tile by tile and an empty one would stop it loading the bot: the start tile at least
                (bot.X, bot.Y, bot.StartLook, bot.Walkspace) = (edit.X, edit.Y, edit.Look, walk.Length > 0 ? walk : $"{edit.X},{edit.Y}");
                moved.Add(bot.Name);
            }

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            _context.ChangeTracker.Clear();

            if (summary.Length > 0 || moved.Count > 0)
            {
                await _audit.AddLog(AuditLogType.edit_public_room_furni, int.Parse(User.Identity.Name), "Room editor: " + room.Name,
                    string.Join(". ", new[] { summary, moved.Count > 0 ? "bots: " + string.Join(", ", moved) : "" }.Where(t => t.Length > 0)), 0, room.Id);
                _commandQueue.QueueCommand(summary.Length > 0 ? CommandQueueType.reload_public_room : CommandQueueType.reset_bots, new CommandTemplate { RoomId = room.Id });
            }
            return Json(await DataOf(room, model));
        }

        /// <summary>Make the room's rows what the editor sent: only rows that differ are written.</summary>
        private async Task<(string Error, string Changes)> Furnish(Rooms room, RoomModel model, List<PublicItem> rows, List<ItemView> wanted, string[] plan)
        {
            if (wanted.Count > 1000) return ("That is more furniture than a room can hold (1000 pieces).", "");
            var byId = rows.ToDictionary(r => r.Id);
            var kept = new HashSet<int>();
            var fresh = new List<ItemView>();
            int added = 0, changed = 0;
            foreach (var w in wanted)
            {
                var row = w.Id > 0 ? byId.GetValueOrDefault(w.Id) : null;
                if (row == null) { fresh.Add(w); continue; }
                if (!kept.Add(row.Id)) return ("A piece of furniture is there twice: reload the page.", "");
                if (row.X == w.X && row.Y == w.Y && row.Z == w.Z && row.Rotation == w.Rotation && row.TopHeight == w.Top && row.Length == w.Length && row.Width == w.Width && (row.Behaviour ?? "") == (w.Behaviour ?? "")) continue;
                if (Locked(row) is string why) return (row.Sprite + " can't be changed. " + why + ".", "");
                if (row.Sprite != w.Sprite) return ("A piece of furniture turned into another one: reload the page.", "");
                if (Bad(w, plan) is string wrong) return (wrong, "");
                (row.X, row.Y, row.Z, row.Rotation, row.TopHeight, row.Length, row.Width, row.Behaviour) = (w.X, w.Y, w.Z, w.Rotation, w.Top, w.Length, w.Width, w.Behaviour ?? "");
                changed++;
            }
            var gone = rows.Where(r => !kept.Contains(r.Id)).ToList();
            if (gone.FirstOrDefault(r => Locked(r) != null) is { } needed) return (needed.Sprite + " can't be removed. " + Locked(needed) + ".", "");

            if (fresh.Count > 0)
            {
                // the client can't draw a sprite the room's files don't have
                HashSet<string> drawable = null;
                var here = rows.Select(r => r.Sprite?.ToLowerInvariant()).ToHashSet();
                // pieces of an earlier version come back with their own number, so with their place in the drawing order
                var earlier = (await _context.PublicRoomVersions.AsNoTracking().Where(v => v.RoomModel == room.Model).OrderByDescending(v => v.Id).ToListAsync())
                    .SelectMany(v => JsonSerializer.Deserialize<List<PublicItem>>(v.Items)).GroupBy(p => p.Id).ToDictionary(g => g.Key, g => g.First());
                var ids = fresh.Select(f => f.Id).ToList();
                var taken = (await _context.PublicItems.AsNoTracking().Where(p => ids.Contains(p.Id)).Select(p => p.Id).ToListAsync()).ToHashSet();
                foreach (var w in fresh)
                {
                    if (!Regex.IsMatch(w.Sprite ?? "", @"^[A-Za-z0-9_][A-Za-z0-9_ .*-]{0,99}$")) return ("A piece of furniture has no proper name.", "");
                    if (Bad(w, plan) is string wrong) return (wrong, "");
                    var back = w.Id > 0 && earlier.TryGetValue(w.Id, out var old) && old.Sprite == w.Sprite ? old : null;
                    if (!IsHidden(w.Sprite, w.Behaviour) && back == null && !here.Contains(w.Sprite.ToLowerInvariant()))
                    {
                        drawable ??= await Drawable(room, model);
                        if (drawable == null) return ("The renderer can't be reached to check the new furniture. Try again in a moment.", "");
                        if (!drawable.Contains(w.Sprite.ToLowerInvariant())) return ("This room's files have no picture of " + w.Sprite + ".", "");
                    }
                    var row = new PublicItem { RoomModel = room.Model, Sprite = w.Sprite, X = w.X, Y = w.Y, Z = w.Z, Rotation = w.Rotation, TopHeight = w.Top, Length = w.Length, Width = w.Width, Behaviour = w.Behaviour ?? "" };
                    if (back != null)
                    {
                        (row.CurrentProgram, row.TeleportTo, row.SwimTo) = (back.CurrentProgram, back.TeleportTo, back.SwimTo);
                        if (taken.Add(w.Id)) row.Id = w.Id;
                    }
                    if (Locked(row) is string why && back == null) return (row.Sprite + " can't be added. " + why + ".", "");
                    _context.PublicItems.Add(row);
                    added++;
                }
            }
            _context.PublicItems.RemoveRange(gone);
            var parts = new[] { added > 0 ? added + " added" : "", changed > 0 ? changed + " changed" : "", gone.Count > 0 ? gone.Count + " removed" : "" };
            return (null, string.Join(", ", parts.Where(p => p.Length > 0)));
        }

        private async Task<HashSet<string>> Drawable(Rooms room, RoomModel model)
        {
            var kit = await RenderRoom(room, model, new { kit = true });
            if (kit == null) return null;
            using var json = JsonDocument.Parse(kit);
            return json.RootElement.GetProperty("furniture").EnumerateArray().Select(f => f.GetProperty("sprite").GetString().ToLowerInvariant()).ToHashSet();
        }

        /// <summary>What Odin or the client couldn't take: an unknown behaviour stops Odin loading the room.</summary>
        private static string Bad(ItemView w, string[] plan)
        {
            if (w.X < 0 || w.Y < 0 || w.Y >= plan.Length || w.X >= plan[0].Length) return w.Sprite + " stands outside the room.";
            if (!(w.Z >= -10 && w.Z <= 100)) return w.Sprite + "'s height must be between -10 and 100.";
            if (w.Rotation < 0 || w.Rotation > 7) return w.Sprite + "'s direction must be 0 to 7.";
            if (w.Length < 1 || w.Length > 30 || w.Width < 1 || w.Width > 30) return w.Sprite + "'s size must be 1 to 30 tiles.";
            if (!(w.Top >= 0 && w.Top <= 20)) return w.Sprite + "'s seat height must be 0 to 20.";
            if (Tokens(w.Behaviour).Contains("mirrored") && Tokens(w.Behaviour).Contains("extra_parameter")) return w.Sprite + " can't be mirrored: its rotation is its width.";
            return Tokens(w.Behaviour).All(Kinds.Contains) && (w.Behaviour ?? "") == string.Join(",", Tokens(w.Behaviour)) ? null : w.Sprite + " is something the hotel doesn't know.";
        }
    }
}
