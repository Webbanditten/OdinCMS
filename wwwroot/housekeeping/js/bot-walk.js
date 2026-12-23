// Where a bot can stand and walk in a public room, by Odin's own rules (Pathfinder.isValidStep, RoomTile, AffectedTile,
// Item.isWalkable), for the bot editor's Place tab. BotWalk(json) takes BotsController.Map's answer:
// { modelName, rows, door: { x, y, z }, furni: [{ x, y, z, sprite, behaviour, length, width, rotation, top }] }.
//   - A digit in the floor plan is floor at that height; the door tile is floor at door_z; anything else is no floor.
//   - A piece of furniture covers length x width tiles (turned round at rotation 0 and 4). The tile belongs to its
//     highest piece, and one lower than the floor doesn't count. Only seats, beds and pieces to stand on can be
//     entered; everything else blocks, whether or not it says "solid".
//   - Eight directions. Diagonally at least one of the two tiles beside the step must be free (not on the sun deck).
//   - A step goes up 1.5 at most and down 100 (2.9 in the pool rooms).
//   - A seat can be walked to, and left by whoever started on it, but not walked through.
//   - The pools' ladders need swimwear, which no bot has.
(function (root) {
    'use strict';
    var MAX_UP = 1.5, MAX_DOWN = 100, MAX_DOWN_POOL = 2.9;
    var STEPS = [[0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, 1], [1, 1], [-1, -1]];
    var key = function (x, y) { return x + ',' + y; };

    function BotWalk(json) {
        var name = json.modelName || '', door = json.door || { x: -1, y: -1, z: 0 };
        var pool = name.indexOf('pool_') === 0 || name === 'md_a', deck = name.indexOf('sun_terrace') === 0;
        var maxDown = pool ? MAX_DOWN_POOL : MAX_DOWN;
        var tiles = {}, list = [], cols = json.rows.length ? json.rows[0].length : 0;
        json.rows.forEach(function (row, y) {
            for (var x = 0; x < cols; x++) {
                var c = row.charAt(x), isDoor = x === door.x && y === door.y;
                if (!isDoor && !/^[0-9]$/.test(c)) continue;
                var floor = isDoor ? +door.z || 0 : +c;
                list.push(tiles[key(x, y)] = { x: x, y: y, floor: floor, height: floor, item: null, door: isDoor });
            }
        });
        json.furni.forEach(function (f) {
            if (!tiles[key(f.x, f.y)]) return;
            var turned = f.rotation === 0 || f.rotation === 4; // Odin lays length along x at 0 and 4, width at 2 and 6
            var w = turned ? f.length : f.width, l = turned ? f.width : f.length;
            var total = f.z + (f.top < 0 ? 0.001 : f.top);
            for (var x = f.x; x < f.x + w; x++) for (var y = f.y; y < f.y + l; y++) {
                var t = tiles[key(x, y)];
                if (t && total >= t.height) { t.height = total; t.item = f; }
            }
        });
        var has = function (t, what) { return !!t.item && (',' + (t.item.behaviour || '') + ',').indexOf(',' + what + ',') >= 0; };
        list.forEach(function (t) {
            var sprite = t.item ? t.item.sprite : '';
            t.seat = has(t, 'can_sit_on_top') || has(t, 'can_lay_on_top');
            t.water = sprite === 'poolEnter' || sprite === 'poolExit';
            t.gate = sprite === 'poolLift' || sprite === 'poolBooth';
            t.level = sprite === 'wsJoinQueue' || sprite === 'wsQueueTile' || sprite === 'poolLift' || has(t, 'teleporter') || (sprite === 'queue_tile2' && name === 'pool_b');
            t.free = !t.item || (!t.gate && (t.seat || has(t, 'can_stand_on_top')));
            // where whoever is on it stands: on the furniture, but at the floor of a seat (the client lifts a sitter)
            t.h = t.seat ? t.height - Math.max(0.001, t.item.top) : t.height;
        });

        function tile(x, y) { return tiles[key(x, y)] || null; }
        /** One step from a to b; start: a is where the walk begins. */
        function step(a, b, start) {
            if (!b.free || (!a.free && !start) || a.water || b.water) return false;
            if (!a.level && !b.level && (b.h - a.h > MAX_UP || a.h - b.h > maxDown)) return false;
            if (!deck && a.x !== b.x && a.y !== b.y) {
                var p = tile(a.x, b.y), q = tile(b.x, a.y);
                if (!(p && p.free && !p.seat) && !(q && q.free && !q.seat)) return false;
            }
            return start || b.door || !a.item || has(a, 'can_stand_on_top');
        }
        function around(t, each) {
            STEPS.forEach(function (d) { var n = tile(t.x + d[0], t.y + d[1]); if (n) each(n); });
        }
        /** Every tile it can walk to from (x, y) in at most n steps, with the number of steps: { "x,y": steps }. */
        function reach(x, y, n) {
            var out = {}, first = tile(x, y);
            if (!first) return out;
            var queue = [first];
            out[key(x, y)] = 0;
            while (queue.length) {
                var t = queue.shift(), steps = out[key(t.x, t.y)];
                if (n !== undefined && steps >= n) continue;
                around(t, function (b) {
                    var k = key(b.x, b.y);
                    if (k in out || !step(t, b, t === first)) return;
                    out[k] = steps + 1;
                    queue.push(b);
                });
            }
            return out;
        }
        /** Every tile (x, y) can be walked to from. */
        function from(x, y) {
            var out = {}, last = tile(x, y);
            if (!last) return out;
            var queue = [last];
            out[key(x, y)] = true;
            while (queue.length) {
                var b = queue.shift();
                around(b, function (a) {
                    var k = key(a.x, a.y);
                    if (out[k]) return;
                    if (step(a, b, false)) { out[k] = true; queue.push(a); }
                    else if (a.free && step(a, b, true)) out[k] = true; // only when the walk starts there (a seat)
                });
            }
            return out;
        }
        /** The way the hotel takes someone from (x0, y0) to (x1, y1): the tiles in order, none when there is no way
         *  (Pathfinder.makePath: it searches back from the goal). busy(tile): someone else stands there. */
        function path(x0, y0, x1, y1, busy) {
            var me = tile(x0, y0), goal = tile(x1, y1), nodes = {}, open = [];
            if (!me || !goal || me === goal || (busy && busy(goal))) return [];
            var node = function (t) { var k = key(t.x, t.y); return nodes[k] || (nodes[k] = { t: t, cost: Infinity, next: null, open: false, closed: false }); };
            var first = node(goal);
            first.cost = 0;
            open.push(first);
            while (open.length) {
                var at = open.shift();
                at.closed = true;
                for (var i = 0; i < STEPS.length; i++) {
                    var t = tile(at.t.x + STEPS[i][0], at.t.y + STEPS[i][1]), last = t === me;
                    if (!t || (busy && !last && busy(t)) || !step(t, at.t, last)) continue;
                    var n = node(t);
                    if (n.closed) continue;
                    var cost = at.cost + (at.t.x !== t.x ? 2 : 0) + (at.t.y !== t.y ? 2 : 0) + Math.floor(Math.sqrt((t.x - me.x) * (t.x - me.x) + (t.y - me.y) * (t.y - me.y)));
                    if (cost < n.cost) { n.cost = cost; n.next = at; }
                    if (n.open) continue;
                    if (last) {
                        var way = [];
                        for (n = at; n; n = n.next) way.push(n.t);
                        return way;
                    }
                    n.open = true;
                    open.push(n);
                }
            }
            return [];
        }
        list.sort(function (a, b) { return (a.x + a.y) - (b.x + b.y) || a.x - b.x; }); // back to front, as the client stacks them
        return { tiles: list, tile: tile, step: step, reach: reach, from: from, path: path, door: tile(door.x, door.y), cols: cols, rows: json.rows.length, key: key };
    }
    BotWalk.key = key;
    if (typeof module !== 'undefined' && module.exports) module.exports = BotWalk; else root.BotWalk = BotWalk;
})(this);
