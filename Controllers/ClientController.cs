using Microsoft.AspNetCore.Mvc;
using KeplerCMS.Filters;
using KeplerCMS.Helpers;
using KeplerCMS.Services.Interfaces;
using Microsoft.Extensions.Configuration;
using System.Threading.Tasks;

namespace KeplerCMS.Controllers
{
    [MaintenanceFilter]
    public class ClientController : Controller
    {
        private readonly IUserService _userService;
        private readonly IRoomService _roomService;
        private readonly IConfiguration _configuration;

        public ClientController(IUserService userService, IRoomService roomService, IConfiguration configuration)
        {
            _userService = userService;
            _roomService = roomService;
            _configuration = configuration;
        }

        /// <summary>
        /// The hotel; <paramref name="room"/> is the room to enter (RoomLink). forwardId and roomId are the links of
        /// before December 2026, which still work.
        /// </summary>
        [LoggedInFilter]
        public async Task<IActionResult> Index(int room = 0, int forwardId = 0, int roomId = 0)
        {
            if (room == 0 && forwardId != 0 && roomId != 0)
            {
                return RedirectToAction(nameof(Index), new { room = RoomLink.FromOldLink(forwardId == 1, roomId) });
            }

            var userWithSSO = await _userService.GenerateSSO(int.Parse(User.Identity.Name));
            ViewData["sso"] = userWithSSO.SSOTicket;
            await SetRoom(room);
            return View();
        }

        private async Task SetRoom(int room)
        {
            ViewData["room"] = room;
            ViewData["forward"] = room > 0 ? RoomLink.Forward(await _roomService.GetRoom(room)) : null;
        }

        /// <summary>
        /// The browser client: the same Habbo DCR and sw* params, run by DirPlayer (WASM) instead of the
        /// Shockwave plugin, talking to Odin's WebSocket listener. Needs keplercms:webclient:polyfill and
        /// :gameSocket; without them it falls back to the Shockwave client page.
        /// </summary>
        [LoggedInFilter]
        public async Task<IActionResult> Web(int room = 0, int forwardId = 0, int roomId = 0)
        {
            if (room == 0 && forwardId != 0 && roomId != 0)
            {
                room = RoomLink.FromOldLink(forwardId == 1, roomId);
            }

            var webClient = _configuration.GetSection("keplercms:webclient");
            if (string.IsNullOrEmpty(webClient["polyfill"]) || string.IsNullOrEmpty(webClient["gameSocket"]))
            {
                return RedirectToAction(nameof(Index), new { room });
            }

            var host = Request.Host.Host;
            if (host != "localhost" && host != "127.0.0.1")
            {
                // The external variables use http:// asset URLs and DirPlayer loads them with fetch(), which
                // browsers block on an https page instead of upgrading. This makes the browser upgrade every
                // http subresource, fetch and ws:// request to https/wss.
                Response.Headers["Content-Security-Policy"] = "upgrade-insecure-requests";
            }

            var userWithSSO = await _userService.GenerateSSO(int.Parse(User.Identity.Name));
            ViewData["sso"] = userWithSSO.SSOTicket;
            await SetRoom(room);
            return View();
        }
    }
}
