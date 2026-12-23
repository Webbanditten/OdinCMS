// The public room editor (Areas/Housekeeping/Views/RoomEditor/Edit.cshtml, RoomEditorController): a public room as the
// hotel draws it, with its own furniture and its bots to change.
//   Furniture: every piece the room's files have a picture for is on the left; pick one up and click where it goes, drag
//              the ones in the room, turn, copy or remove them. Pieces the hotel knows by their place are locked.
//   Bots:      drag them, turn them, paint where they walk, and Play: they walk as Odin has them walk (BotTask picks a
//              tile of the walk area every 3 to 10 seconds, EntityTask takes a step every half second).
// The picture is the client's: the renderer's kit (the room's own sprites and each piece's layers, with their depths) is
// put together here, so a piece stands in front of or behind the rest as it will in the hotel. What can be walked on is
// bot-walk.js, Odin's rules. Nothing reaches the hotel before Save.
(function () {
    'use strict';
    var cfg = window.roomEditor;
    var $ = function (id) { return document.getElementById(id); };
    var all = function (css, each) { Array.prototype.forEach.call(document.querySelectorAll(css), each); };
    var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    var some = function (n, what) { return n + ' ' + what + (n === 1 ? '' : 's'); };
    var key = BotWalk.key;
    var split = function (k) { var c = k.split(','); return { x: +c[0], y: +c[1] }; };

    var room = null;                       // Data's answer
    var kit = null;                        // the renderer's: { zoom, lift, elements, pieces: { sprite: piece } }
    var geo = null;                        // where tiles are on the canvas: { ox, oy, width, height }
    var now = { items: [], bots: [] };     // the room as it is being edited
    var saved = { items: '', bots: '' };   // as it is in the hotel
    var past = [], future = [];            // undo, redo
    var plan = null, atOpen = null;        // the floor (BotWalk) now, and what could be reached when the room was opened
    var mode = cfg.botId || !cfg.canFurnish ? 'bots' : 'furni';
    if (mode === 'bots' && !cfg.canBots) mode = 'furni';
    var picked = new Set();                // the pieces selected, by uid
    var hand = null;                       // the piece about to be placed
    var chosen = cfg.botId || 0;           // the bot being placed
    var tool = 'stand', grid = true, unseen = false, zoom = 0, hover = null, mouse = null;
    var play = null;
    var nextUid = -1;
    var canvas = $('re-map'), ctx = canvas.getContext('2d'), wrap = $('re-wrap');

    // ===== loading =====
    function image(src) {
        return new Promise(function (done, fail) { var i = new Image(); i.onload = function () { done(i); }; i.onerror = fail; i.src = src; });
    }
    function get(url) {
        return fetch(url, { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : r.text().then(function (t) { throw new Error(t || 'HTTP ' + r.status); }); });
    }
    function layer(l) { return image('data:image/png;base64,' + l.png).then(function (i) { l.image = i; delete l.png; return l; }); }
    function loadKit() {
        return get(cfg.kit).then(function (json) {
            var waits = json.elements.map(layer);
            json.pieces = {};
            json.furniture.forEach(function (p) {
                json.pieces[p.sprite.toLowerCase()] = p;
                p.looks.forEach(function (look) { look.forEach(function (l) { waits.push(layer(l)); }); });
            });
            json.lift = json.heightFactor;
            return Promise.all(waits).then(function () { return json; });
        });
    }
    function take(json) { // Data's answer: the room as it is in the hotel
        room = json;
        now = {
            items: json.items.map(pieceOf),
            bots: json.bots.map(function (b) {
                var look = (b.look || '2,2').split(',');
                return { id: b.id, name: b.name, mission: b.mission, x: b.x, y: b.y, head: +look[0] || 0, body: look.length > 1 ? +look[1] || 0 : +look[0] || 0, walk: (b.walk || '').trim().split(/\s+/).filter(function (t) { return /^\d+,\d+$/.test(t); }) };
            }),
        };
        saved = { items: JSON.stringify(sent(now.items)), bots: JSON.stringify(now.bots) };
        past = []; future = [];
        picked.clear();
    }
    function pieceOf(i) { return { uid: i.id || nextUid--, id: i.id, sprite: i.sprite, x: i.x, y: i.y, z: i.z, rotation: i.rotation, top: i.top, length: i.length, width: i.width, behaviour: i.behaviour, locked: i.locked || null }; }
    function sent(items) { return items.map(function (i) { return { id: Math.max(0, i.id || 0), sprite: i.sprite, x: i.x, y: i.y, z: i.z, rotation: i.rotation, top: i.top, length: i.length, width: i.width, behaviour: i.behaviour }; }); }

    // ===== what a piece is =====
    function has(i, what) { return (',' + i.behaviour + ',').indexOf(',' + what + ',') >= 0; }
    function isExtra(i) { return has(i, 'extra_parameter'); }
    function isUnseen(i) { return has(i, 'invisible') || has(i, 'private_furniture') || i.sprite.indexOf('queue_tile2') >= 0; }
    function pieceIn(i) { return kit.pieces[i.sprite.toLowerCase()]; }
    /** The way its mirror image faces: 4 for 2, 0 for 6 (and back). */
    function across(r) { return (((6 - r) % 8) + 8) % 8; }
    function lookOf(i) { // its layers, back to front; null when the hotel draws nothing for it
        var p = !isUnseen(i) && Math.abs(i.z) <= 100 && pieceIn(i);
        return p ? isExtra(i) ? p.looks[p.look['w' + i.rotation]] || null : drawn(p, i.rotation, has(i, 'mirrored')) : null;
    }
    /** What a piece looks like turned to r. Mirrored: its picture for the way across, turned over in its tile, as the client
     *  does with the pieces Odin sends as mirrored (Room Public Furni Class). */
    function drawn(p, r, mirrored) {
        var n = p.look[mirrored ? across(r) : ((r % 8) + 8) % 8];
        if (n === undefined) return null;
        if (!mirrored) return p.looks[n];
        p.over = p.over || {};
        return p.over[n] || (p.over[n] = p.looks[n].map(function (l) {
            var c = document.createElement('canvas'), g = c.getContext('2d');
            c.width = l.width; c.height = l.height;
            g.translate(l.width, 0); g.scale(-1, 1); g.drawImage(l.image, 0, 0);
            return Object.assign({}, l, { x: kit.zoom - l.x - l.width, image: c });
        }));
    }
    /** Whether the picture for r is the same turned over (a round table). */
    function even(p, r) {
        var n = p.look[((r % 8) + 8) % 8];
        p.even = p.even || {};
        if (n === undefined || n in p.even) return n === undefined || p.even[n];
        var a = p.looks[n], b = drawn(p, across(r), true);
        return p.even[n] = a.every(function (l, k) {
            var one = pixels(l.image), two = pixels(b[k].image);
            return l.x === b[k].x && one.every(function (v, at) { return v === two[at]; });
        });
    }
    function pixels(image) {
        if (image.pixels) return image.pixels;
        var c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
        c.width = image.width; c.height = image.height;
        g.drawImage(image, 0, 0);
        return image.pixels = g.getImageData(0, 0, c.width, c.height).data;
    }
    function kindOf(i) { return has(i, 'can_sit_on_top') ? 'seat' : has(i, 'can_lay_on_top') ? 'bed' : has(i, 'can_stand_on_top') ? 'walk' : 'solid'; }
    var KINDS = { solid: 'blocks the way', seat: 'a seat', walk: 'can be walked on', bed: 'a bed' };
    var TOKENS = { solid: 'solid', seat: 'can_sit_on_top', walk: 'can_stand_on_top', bed: 'can_lay_on_top' };
    function setKind(i, kind) {
        var was = kindOf(i);
        if (was === kind) return;
        var rest = i.behaviour.split(',').filter(function (t) { return t && Object.keys(TOKENS).every(function (k) { return TOKENS[k] !== t; }) && t !== 'can_stack_on_top'; });
        i.behaviour = rest.concat(TOKENS[kind]).join(',');
        i.top = kind === 'seat' || kind === 'bed' ? 1 : 0.001;
    }
    /** The tiles it covers, as Odin lays them. */
    function covers(i) {
        var turned = i.rotation === 0 || i.rotation === 4, w = turned ? i.length : i.width, l = turned ? i.width : i.length, out = [];
        for (var x = i.x; x < i.x + w; x++) for (var y = i.y; y < i.y + l; y++) out.push({ x: x, y: y });
        return out;
    }
    /** The ways it can be turned: { r, m }, m = drawn mirrored. Its own pictures, and their mirror images where it has no
     *  picture of its own. Never a way the hotel would show nothing for. */
    function facings(i) {
        var p = pieceIn(i), seat = kindOf(i) === 'seat', out = [];
        var way = function (r, m) { return { r: r, m: !!m }; };
        if (isUnseen(i) || !p) return (seat ? [0, 2, 4, 6] : i.length === i.width ? [] : [0, 2]).map(function (r) { return way(r); });
        if (isExtra(i)) return p.widths.map(function (r) { return way(r); });
        var own = p.directions;
        if (own.length > 1) {
            for (var r = 0; r < 8; r++) {
                if (own.indexOf(r) >= 0) out.push(way(r));
                else if (own.indexOf(across(r)) >= 0 && !even(p, across(r))) out.push(way(r, true));
            }
            return out;
        }
        if (!own.length) return [];
        // one picture. Drawn for direction 0 it may be meant for any way: then it's the one it stands in now.
        var base = own[0] || (has(i, 'mirrored') ? across(i.rotation) : ((i.rotation % 8) + 8) % 8);
        if (!even(p, base)) return [way(base), way(across(base), true)].sort(function (a, b) { return a.r - b.r; });
        if (!seat) return [way(base)];
        return [0, 2, 4, 6].map(function (r) { return way(r, p.look[r] === undefined); });
    }
    function isWay(i, w) { return w.r === i.rotation && w.m === has(i, 'mirrored'); }
    function setWay(i, w) {
        i.rotation = w.r;
        if (w.m === has(i, 'mirrored')) return;
        var tokens = i.behaviour.split(',').filter(function (t) { return t && t !== 'mirrored'; });
        i.behaviour = (w.m ? tokens.concat('mirrored') : tokens).join(',');
    }
    /** Whether turning it matters though it may look the same: which way Habbos sit, which tiles it covers, how wide it is. */
    function countsAnyway(i) { return isUnseen(i) || isExtra(i) || kindOf(i) === 'seat' || i.length !== i.width; }
    /** Turns it on to the next way that looks different; false when there's none. */
    function turn(i) {
        var list = facings(i), p = pieceIn(i), now = lookOf(i), at = list.findIndex(function (w) { return isWay(i, w); });
        // standing in a way it has no picture for, it goes on from there
        var next = at < 0 ? list.filter(function (w) { return w.r > i.rotation; }).concat(list) : list.slice(at + 1).concat(list.slice(0, at));
        var to = next.find(function (w) { return !now || (at >= 0 && countsAnyway(i)) || isExtra(i) || drawn(p, w.r, w.m) !== now; });
        if (to) setWay(i, to);
        return !!to;
    }
    /** A new piece of this sprite: as the ones in the room usually are, else as in other rooms, else a guess by its name. */
    function newPiece(sprite, behaviour) {
        var name = sprite.toLowerCase(), p = kit.pieces[name], usual = room.usual[name];
        if (!usual) usual = { behaviour: behaviour || (/chair|sofa|seat|bench|stool|tuoli|penkki/.test(name) ? 'can_sit_on_top' : 'solid'), length: 1, width: 1 };
        if (usual.top === undefined) usual.top = /can_sit/.test(usual.behaviour) ? 1 : 0.001;
        var extra = !!p && !p.directions.length && p.widths.length > 0, tokens = usual.behaviour.split(',').filter(function (t) { return t && t !== 'extra_parameter' && t !== 'mirrored' && (behaviour || t !== 'invisible'); });
        if (extra) tokens.push('extra_parameter');
        var i = { uid: 0, id: 0, sprite: p ? p.sprite : sprite, x: 0, y: 0, z: 0, rotation: 0, top: usual.top, length: usual.length, width: usual.width, behaviour: tokens.join(','), locked: null };
        var seen = {}, best = null, own = p ? extra ? p.widths : p.directions : [];
        now.items.forEach(function (o) {
            if (o.sprite.toLowerCase() !== name || has(o, 'mirrored') || isExtra(o) !== extra || (p && p.look[(extra ? 'w' : '') + o.rotation] === undefined)) return;
            seen[o.rotation] = (seen[o.rotation] || 0) + 1;
            if (best === null || seen[o.rotation] > seen[best]) best = o.rotation;
        });
        // as in other rooms, when this room's files have a picture for it too (one drawn for 0 is the client's for any way)
        if (best === null && usual.rotation !== undefined && (own.indexOf(usual.rotation) >= 0 || (own.length === 1 && own[0] === 0 && !extra))) best = usual.rotation;
        i.rotation = best !== null ? best : own.indexOf(2) >= 0 && !extra ? 2 : own.length ? own[0] : 0;
        return i;
    }
    function selection() { return now.items.filter(function (i) { return picked.has(i.uid); }); }

    // ===== changing, undo =====
    function snap() { return JSON.stringify(now); }
    function change(fn) {
        var before = snap();
        fn();
        if (snap() === before) return false;
        remember(before);
        refresh();
        return true;
    }
    function remember(before) { past.push(before); if (past.length > 100) past.shift(); future = []; stop(); }
    function step(from, to) {
        if (!from.length) return;
        stop();
        to.push(snap());
        now = JSON.parse(from.pop());
        refresh();
    }
    function dirtyItems() { return JSON.stringify(sent(now.items)) !== saved.items; }
    function dirtyBots() { return JSON.stringify(now.bots) !== saved.bots; }
    function refresh() {
        plan = BotWalk({ modelName: room.modelName, rows: room.rows, door: room.door, furni: now.items });
        reachMemo = {};
        picked.forEach(function (uid) { if (!now.items.some(function (i) { return i.uid === uid; })) picked.delete(uid); });
        $('re-undo').disabled = !past.length; $('re-redo').disabled = !future.length;
        var dirty = dirtyItems() || dirtyBots();
        $('re-save').disabled = !dirty;
        status(dirty ? (dirtyItems() && room.visitors ? 'Not saved. ' + (room.visitors === 1 ? 'The Habbo inside is' : 'The ' + room.visitors + ' Habbos inside are') + ' sent in again when you save.' : 'Not saved yet') : '');
        warnings();
        panel();
        draw();
    }
    function status(text, bad) { $('re-status').textContent = text; $('re-status').classList.toggle('bad', !!bad); }
    function toast(text, bad) {
        var t = document.querySelector('.re-toast');
        if (!t) { t = document.createElement('div'); document.body.appendChild(t); }
        t.className = 're-toast' + (bad ? ' bad' : ''); t.textContent = text; t.hidden = false;
        clearTimeout(toast.t); toast.t = setTimeout(function () { t.remove(); }, bad ? 5000 : 2600);
    }

    // ===== where things are on the canvas =====
    // Room Geometry Class: a tile's left corner, at the middle of its height
    function screen(x, y, h) { return { x: Math.round(geo.ox + (x - y) * kit.zoom / 2), y: Math.round(geo.oy + (x + y) * kit.zoom / 4 - h * kit.lift) }; }
    function depth(x, y, h) { return 1000 * (x + y + 1) + (kit.zoom === 32 ? 0 : h * 1000); }
    /** The tile at a point of the canvas on the plane at height h. */
    function cellAt(p, h) {
        var u = (p.x - geo.ox) / (kit.zoom / 2) - 1, v = (p.y - geo.oy + h * kit.lift) / (kit.zoom / 4);
        return { x: Math.round((u + v) / 2), y: Math.round((v - u) / 2) };
    }
    function inPlan(x, y) { return x >= 0 && y >= 0 && y < plan.rows && x < plan.cols; }
    /** The front-most tile whose top holds the point; floors only: the floor under what stands there. */
    function tileAt(p, floors) {
        for (var n = plan.tiles.length - 1; n >= 0; n--) {
            var t = plan.tiles[n], at = screen(t.x, t.y, floors ? t.floor : t.h);
            if (Math.abs(p.x - at.x - kit.zoom / 2) / (kit.zoom / 2) + Math.abs(p.y - at.y) / (kit.zoom / 4) <= 1) return t;
        }
        return null;
    }
    function frame() { // the renderer's picture, and every tile of the floor with somebody standing on it
        geo = { ox: kit.offsetX, oy: kit.offsetY, width: kit.width, height: kit.height };
        var x0 = 0, y0 = 0, x1 = kit.width, y1 = kit.height;
        plan.tiles.forEach(function (t) {
            var p = screen(t.x, t.y, t.floor);
            x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + kit.zoom); y0 = Math.min(y0, p.y - kit.zoom * 1.6); y1 = Math.max(y1, p.y + kit.zoom / 2);
        });
        geo = { ox: kit.offsetX - Math.floor(x0), oy: kit.offsetY - Math.floor(y0), dx: -Math.floor(x0), dy: -Math.floor(y0), width: Math.ceil(x1) - Math.floor(x0), height: Math.ceil(y1) - Math.floor(y0) };
    }

    // ===== pictures of bots =====
    var pictures = {};
    function picture(url) {
        var i = pictures[url];
        if (!i) { i = pictures[url] = new Image(); i.onload = function () { draw(); if (mode === 'bots') panel(); }; i.src = url; }
        return i.complete && i.naturalWidth ? i : null;
    }
    function still(b) { return picture(cfg.picture + '?id=' + b.id + '&direction=' + b.body + '&headDirection=' + b.head); }
    function sheet(b) { return picture(cfg.picture + '?id=' + b.id + '&sheet=true'); }
    /** Human Class: a Habbo's canvas hangs from its tile's point, 8 px below it. */
    function person(b, x, y, h, alpha, cell) {
        var i = cell ? sheet(b) : still(b);
        if (!i) return [];
        var w = cell ? i.naturalWidth / 6 : i.naturalWidth, t = cell ? i.naturalHeight / 8 : i.naturalHeight, at = { x: geo.ox + (x - y) * kit.zoom / 2, y: geo.oy + (x + y) * kit.zoom / 4 - (h + (cell && cell.lift || 0)) * kit.lift };
        return [{ z: depth(x, y, h) + 2, k: 2, o: b.id, x: Math.round(at.x), y: Math.round(at.y) - t + 8, w: w, h: t, image: i, sx: cell ? cell.col * w : 0, sy: cell ? cell.row * t : 0, alpha: alpha, bot: b }];
    }

    // ===== drawing =====
    function layersOf(i, order, alpha) {
        var look = lookOf(i);
        if (!look) return [];
        var h = Math.trunc(i.z), at = screen(i.x, i.y, h), base = depth(i.x, i.y, h); // the hotel sends whole heights
        return look.map(function (l, n) { return { z: l.z + base, k: 1, o: order * 100 + n, x: at.x + l.x, y: at.y + l.y, w: l.width, h: l.height, image: l.image, add: l.add, alpha: alpha, item: i, layer: l }; });
    }
    function things() {
        var out = kit.elements.map(function (e, n) { return { z: e.z, k: 0, o: n, x: e.x + geo.dx, y: e.y + geo.dy, w: e.width, h: e.height, image: e.image, add: e.add }; });
        now.items.forEach(function (i, n) { out = out.concat(layersOf(i, n)); });
        if (hand && hand.x !== undefined && hover) out = out.concat(layersOf(hand, now.items.length, .75));
        if (play) play.bots.forEach(function (s) { out = out.concat(walker(s)); });
        else now.bots.forEach(function (b) {
            var t = plan.tile(b.x, b.y);
            out = out.concat(person(b, b.x, b.y, t ? t.h : 0, mode === 'furni' ? .55 : 1));
        });
        return out.sort(function (a, b) { return a.z - b.z || a.k - b.k || a.o - b.o; });
    }
    function blit(t) {
        ctx.globalCompositeOperation = t.add ? 'lighter' : 'source-over';
        ctx.globalAlpha = t.alpha === undefined ? 1 : t.alpha;
        ctx.drawImage(t.image, t.sx || 0, t.sy || 0, t.w, t.h, t.x, t.y, t.w, t.h);
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }
    function diamond(x, y, h, grow) {
        var p = screen(x, y, h), w = kit.zoom / 2, q = kit.zoom / 4, g = grow || 0;
        ctx.beginPath(); ctx.moveTo(p.x + g * 2, p.y); ctx.lineTo(p.x + w, p.y - q + g); ctx.lineTo(p.x + 2 * w - g * 2, p.y); ctx.lineTo(p.x + w, p.y + q - g); ctx.closePath();
    }
    function fill(t, colour, h) { diamond(t.x, t.y, h === undefined ? t.h : h); ctx.fillStyle = colour; ctx.fill(); }
    function stroke(t, colour, width, grow, h) { diamond(t.x, t.y, h === undefined ? t.h : h, grow); ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.stroke(); }
    /** The line around a piece's picture. */
    function around(look, colour) {
        look.lines = look.lines || {};
        if (look.lines[colour]) return look.lines[colour];
        var solid = look.filter(function (l) { return !l.add; }), list = solid.length ? solid : look;
        var x0 = Math.min.apply(null, list.map(function (l) { return l.x; })) - 1, y0 = Math.min.apply(null, list.map(function (l) { return l.y; })) - 1;
        var c = document.createElement('canvas'), shape = document.createElement('canvas');
        c.width = shape.width = Math.max.apply(null, list.map(function (l) { return l.x + l.width; })) + 1 - x0;
        c.height = shape.height = Math.max.apply(null, list.map(function (l) { return l.y + l.height; })) + 1 - y0;
        var s = shape.getContext('2d'), g = c.getContext('2d');
        list.forEach(function (l) { s.drawImage(l.image, l.x - x0, l.y - y0); });
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { g.drawImage(shape, d[0], d[1]); });
        g.globalCompositeOperation = 'destination-out'; g.drawImage(shape, 0, 0);
        g.globalCompositeOperation = 'source-in'; g.fillStyle = colour; g.fillRect(0, 0, c.width, c.height);
        return look.lines[colour] = { image: c, x: x0, y: y0 };
    }
    function mark(i, colour) {
        var look = lookOf(i), s = scale();
        if (look) { var at = screen(i.x, i.y, Math.trunc(i.z)), l = around(look, colour); ctx.drawImage(l.image, at.x + l.x, at.y + l.y); }
        covers(i).forEach(function (c) { stroke(c, colour, (look ? 1 : 2) / s, 1 / s, i.z); });
    }
    function label(text, x, y, colour) {
        var s = scale(), size = 10 / s;
        ctx.font = size + 'px Verdana, sans-serif';
        var w = ctx.measureText(text).width + 6 / s;
        x = Math.max(0, Math.min(geo.width - w, x - w / 2));
        ctx.fillStyle = colour; ctx.fillRect(x, y, w, size + 4 / s);
        ctx.fillStyle = '#fff'; ctx.fillText(text, x + 3 / s, y + size + .5 / s);
    }
    function labelAt(text, x, y, h, colour) { var p = screen(x, y, h); label(text, p.x + kit.zoom / 2, p.y + kit.zoom / 4 + 1 / scale(), colour); }
    function scale() {
        if (zoom) return zoom;
        var fit = Math.min((wrap.offsetWidth - 2) / geo.width, (parseFloat(getComputedStyle(wrap).maxHeight) - 2) / geo.height);
        return Math.max(1, Math.min(3, Math.floor(fit * 4) / 4));
    }
    var drawing = 0;
    function draw() { if (!drawing) drawing = requestAnimationFrame(function () { drawing = 0; paint(); }); }
    function paint() {
        var dpr = window.devicePixelRatio || 1;
        if (!kit || !geo || !plan) {
            canvas.width = 300 * dpr; canvas.height = 60 * dpr; canvas.style.width = '300px';
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.fillStyle = '#aaa'; ctx.font = '12px Verdana, sans-serif'; ctx.fillText('Loading the room…', 10, 30);
            return;
        }
        var s = scale(), cw = Math.round(geo.width * s * dpr), ch = Math.round(geo.height * s * dpr), thin = 1 / s;
        if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; canvas.style.width = cw / dpr + 'px'; }
        $('re-zoom').textContent = Math.round(s * 100) + '%';
        ctx.setTransform(s * dpr, 0, 0, s * dpr, 0, 0);
        ctx.imageSmoothingEnabled = s * dpr % 1 !== 0; // sharp where a hotel pixel is whole screen pixels
        ctx.clearRect(0, 0, geo.width, geo.height);
        var list = things();
        // the floor and walls: what lies behind anybody on any tile; then the tiles, then what stands on them
        while (list.length && list[0].z <= 1002) blit(list.shift());
        tiles(thin);
        list.forEach(blit);
        over(thin);
    }
    function tiles(thin) {
        var me = mode === 'bots' && bot(), walk = new Set(me ? me.walk : []), can = me ? reach(me) : null;
        plan.tiles.forEach(function (t) {
            var k = key(t.x, t.y);
            if (grid && !play && t.free && !t.water) { // a dark and a light line, one of which shows on any floor
                stroke(t, t.seat ? 'rgba(20, 90, 230, .8)' : 'rgba(0, 0, 0, .3)', thin, thin / 2);
                stroke(t, t.seat ? 'rgba(150, 195, 255, .8)' : 'rgba(255, 255, 255, .35)', thin, thin * 1.5);
            }
            if (t.door) fill(t, 'rgba(40, 180, 90, .55)');
            else if (!play && ways[k]) fill(t, 'rgba(0, 170, 190, .5)');
            if (mode === 'furni' && lostTiles.has(k)) fill(t, 'rgba(230, 40, 30, .55)');
            if (walk.has(k)) fill(t, !(k in can.to) ? 'rgba(230, 40, 30, .6)' : can.back[k] ? 'rgba(255, 160, 20, ' + (play ? .25 : .5) + ')' : 'rgba(225, 70, 200, .5)');
        });
    }
    function over(thin) { // on top of it all
        if (play) return playMarks(thin);
        if (mode === 'furni') {
            now.items.forEach(function (i) {
                if (lookOf(i) || Math.abs(i.z) > 100 || !(unseen || picked.has(i.uid))) return;
                covers(i).forEach(function (c) { fill(c, i.locked ? 'rgba(255, 210, 90, .3)' : 'rgba(170, 120, 255, .35)', i.z); stroke(c, i.locked ? '#ffd25a' : '#b48cff', thin, thin, i.z); });
            });
            selection().forEach(function (i) { mark(i, i.locked ? '#ffd25a' : '#4fd0ff'); });
            if (hand && hover) mark(hand, '#7dff8a');
            else if (hover && hover.item && !picked.has(hover.item.uid)) mark(hover.item, 'rgba(255, 255, 255, .8)');
            if (drag && drag.box) {
                ctx.strokeStyle = '#4fd0ff'; ctx.lineWidth = thin; ctx.fillStyle = 'rgba(79, 208, 255, .15)';
                ctx.fillRect(drag.at.x, drag.at.y, mouse.x - drag.at.x, mouse.y - drag.at.y); ctx.strokeRect(drag.at.x, drag.at.y, mouse.x - drag.at.x, mouse.y - drag.at.y);
            }
            return;
        }
        var me = bot();
        if (me) {
            var can = reach(me);
            me.walk.forEach(function (k) { // so nothing it walks on is lost behind a counter
                var c = split(k), t = plan.tile(c.x, c.y);
                if (t) stroke(t, !(k in can.to) ? '#e0301f' : can.back[k] ? 'rgba(255, 170, 40, .85)' : 'rgba(225, 70, 200, .9)', thin, thin);
            });
            var stands = plan.tile(me.x, me.y) || { x: me.x, y: me.y, h: 0 };
            stroke(stands, '#fff', 3 * thin); stroke(stands, '#111', 1.4 * thin);
        }
        area().forEach(function (t) { fill(t, drag.erase ? 'rgba(20, 24, 30, .45)' : 'rgba(255, 160, 20, .45)'); });
        if (hover && hover.tile) stroke(hover.tile, free(hover.tile) ? '#ffe95c' : '#e0301f', 2 * thin);
        now.bots.forEach(function (b) { var t = plan.tile(b.x, b.y); labelAt(b.name, b.x, b.y, t ? t.h : 0, b === me ? 'rgba(27, 116, 184, .95)' : 'rgba(20, 24, 30, .72)'); });
    }

    // ===== what is under the mouse =====
    function pointOf(ev) { var r = canvas.getBoundingClientRect(); return { x: (ev.clientX - r.left) * geo.width / r.width, y: (ev.clientY - r.top) * geo.height / r.height }; }
    function solidAt(t, p) { // the picture's own pixel, as the hotel goes by it
        var x = Math.floor(p.x) - t.x, y = Math.floor(p.y) - t.y;
        if (t.add || x < 0 || y < 0 || x >= t.w || y >= t.h) return false;
        return pixels(t.image)[(((t.sy || 0) + y) * t.image.width + (t.sx || 0) + x) * 4 + 3] > 40;
    }
    /** The pieces at a point, front to back; the ones nobody sees by their tiles, when they are shown. */
    function piecesAt(p) {
        var out = [];
        things().reverse().forEach(function (t) { if (t.item && t.item !== hand && out.indexOf(t.item) < 0 && solidAt(t, p)) out.push(t.item); });
        if (unseen) now.items.forEach(function (i) {
            if (!lookOf(i) && Math.abs(i.z) <= 100 && covers(i).some(function (c) { var at = cellAt(p, i.z); return at.x === c.x && at.y === c.y; })) out.push(i);
        });
        return out;
    }
    function botAt(p) { var t = things().reverse().filter(function (t) { return t.bot && solidAt(t, p); })[0]; return t ? t.bot : null; }
    function look(p, ev) {
        mouse = p;
        var tile = tileAt(p);
        if (mode === 'bots') return hover = { tile: tile, bot: play || tool !== 'stand' ? null : botAt(p) };
        if (hand) {
            var ground = tileAt(p, true), c = ground || cellAt(p, 0);
            if (!inPlan(c.x, c.y)) return hover = null;
            hand.x = c.x; hand.y = c.y; hand.z = ground ? ground.floor : 0;
            return hover = { tile: plan.tile(c.x, c.y) };
        }
        var under = piecesAt(p), n = ev && ev.altKey && under.length > 1 ? 1 : 0;
        return hover = { tile: tile, item: under[n] || null, under: under };
    }

    // ===== the mouse =====
    var drag = null; // furniture: { start, at, from: places, before } or { box }; bots: { bot, before } or { erase, from }
    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    canvas.addEventListener('mousedown', function (ev) {
        if (!plan || !geo || !kit) return;
        ev.preventDefault();
        wrap.focus({ preventScroll: true });
        var p = pointOf(ev);
        look(p, ev);
        if (mode === 'bots') return botDown(ev, p);
        if (hand) {
            if (ev.button !== 0) return drop();
            if (hover) place(ev.shiftKey);
            return;
        }
        if (ev.button !== 0) return;
        var i = hover.item;
        if (!i) {
            if (!ev.shiftKey) picked.clear();
            drag = { box: true, at: p, keep: Array.from(picked) };
        } else {
            if (ev.shiftKey) { if (picked.has(i.uid)) picked.delete(i.uid); else picked.add(i.uid); }
            else if (!picked.has(i.uid)) { picked.clear(); picked.add(i.uid); }
            if (picked.has(i.uid) && !selection().some(function (s) { return s.locked; }))
                drag = { at: cellAt(p, i.z), h: i.z, before: snap(), from: selection().map(function (s) { return { uid: s.uid, x: s.x, y: s.y, z: s.z }; }), dx: 0, dy: 0 };
            else if (picked.has(i.uid) && i.locked) toast(i.sprite + ' is locked. ' + i.locked + '.');
        }
        panel();
        draw();
    });
    window.addEventListener('mousemove', function (ev) {
        if (!plan || !geo || !kit) return;
        if (!drag && ev.target !== canvas) return;
        var p = pointOf(ev), was = hover;
        if (drag && drag.from && mode === 'furni') {
            mouse = p;
            var at = cellAt(p, drag.h), dx = at.x - drag.at.x, dy = at.y - drag.at.y;
            if (dx !== drag.dx || dy !== drag.dy) shift(dx, dy);
            return tip(ev);
        }
        look(p, ev);
        if (drag && drag.box) {
            var x0 = Math.min(p.x, drag.at.x), x1 = Math.max(p.x, drag.at.x), y0 = Math.min(p.y, drag.at.y), y1 = Math.max(p.y, drag.at.y);
            picked = new Set(drag.keep);
            now.items.forEach(function (i) {
                var c = screen(i.x, i.y, i.z);
                if (!i.locked && (lookOf(i) || unseen) && c.x + kit.zoom / 2 >= x0 && c.x + kit.zoom / 2 <= x1 && c.y >= y0 && c.y <= y1) picked.add(i.uid);
            });
            panel();
        } else if (drag && mode === 'bots') botDrag();
        wrap.classList.toggle('grab', !drag && !hand && !!hover && !!(hover.item && !hover.item.locked || hover.bot));
        if (hand || drag || !was || !hover || was.item !== hover.item || was.tile !== hover.tile || was.bot !== hover.bot) draw();
        tip(ev);
    });
    window.addEventListener('mouseup', function () {
        if (!drag) return;
        var d = drag;
        if (mode === 'bots') return botUp();
        drag = null;
        if (d.from && (d.dx || d.dy)) { remember(d.before); refresh(); }
        else draw();
    });
    canvas.addEventListener('mouseleave', function () { $('re-tip').hidden = true; if (!drag) { hover = null; draw(); } });
    /** Move what is dragged to (dx, dy) tiles from where it was; its height goes with the floor. */
    function shift(dx, dy) {
        var to = drag.from.map(function (f) { return { x: f.x + dx, y: f.y + dy }; });
        if (!to.every(function (c) { return inPlan(c.x, c.y); })) return;
        drag.dx = dx; drag.dy = dy;
        drag.from.forEach(function (f, n) { put(now.items.filter(function (i) { return i.uid === f.uid; })[0], f, to[n]); });
        plan = BotWalk({ modelName: room.modelName, rows: room.rows, door: room.door, furni: now.items });
        reachMemo = {};
        warnings();
        panel();
        draw();
    }
    function put(i, from, to) {
        var a = plan.tile(from.x, from.y), b = plan.tile(to.x, to.y);
        i.x = to.x; i.y = to.y;
        i.z = a && b ? from.z - a.floor + b.floor : from.z;
    }
    function place(again) {
        var i = Object.assign({}, hand, { uid: nextUid--, id: 0 });
        change(function () { now.items.push(i); picked = new Set([i.uid]); });
        if (!again) drop();
    }
    function drop() { hand = null; wrap.classList.remove('draw'); if (mode === 'furni') { palette(); hint(); panel(); } draw(); }
    function tip(ev) {
        var t = $('re-tip'), text = '';
        if (drag && drag.from && mode === 'furni') { var f = selection()[0]; text = f ? f.x + ',' + f.y : ''; }
        else if (hover && hover.bot) text = hover.bot.name + ' · drag it to move it';
        else if (hover && hover.item) text = hover.item.sprite + ' · ' + hover.item.x + ',' + hover.item.y + (hover.item.locked ? ' · locked' : ' · ' + KINDS[kindOf(hover.item)]) + (hover.under.length > 1 ? ' · Alt-click for ' + hover.under[1].sprite + ' behind it' : '');
        else if (hover && hover.tile) {
            var w = hover.tile, k = key(w.x, w.y);
            text = k + (w.h ? ' · height ' + Math.round(w.h * 100) / 100 : '') + (w.door ? ' · the door' : '') + (ways[k] ? ' · ' + ways[k] : '');
            if (mode === 'bots') text += !free(w) ? ' · blocked' + (w.item ? ' by ' + w.item.sprite : '') : w.seat ? ' · it sits here' : '';
            if (mode === 'bots' && bot() && free(w) && !(k in reach(bot()).to)) text += ' · ' + bot().name + ' can\'t get here';
        }
        t.hidden = !text;
        if (!text) return;
        t.textContent = text;
        var r = wrap.getBoundingClientRect();
        t.style.left = Math.max(0, Math.min(ev.clientX - r.left + wrap.scrollLeft + 14, wrap.scrollLeft + wrap.clientWidth - t.offsetWidth - 4)) + 'px';
        t.style.top = (ev.clientY - r.top + wrap.scrollTop + 18) + 'px';
    }

    // ===== furniture: the pieces on the left, and what is selected on the right =====
    function thumb(sprite) {
        var i = newPiece(sprite), look = lookOf(i) || kit.pieces[sprite.toLowerCase()].looks[0];
        var x0 = Math.min.apply(null, look.map(function (l) { return l.x; })), y0 = Math.min.apply(null, look.map(function (l) { return l.y; }));
        var c = document.createElement('canvas');
        c.width = Math.max.apply(null, look.map(function (l) { return l.x + l.width; })) - x0;
        c.height = Math.max.apply(null, look.map(function (l) { return l.y + l.height; })) - y0;
        var g = c.getContext('2d');
        look.forEach(function (l) { g.globalCompositeOperation = l.add ? 'lighter' : 'source-over'; g.drawImage(l.image, l.x - x0, l.y - y0); });
        if (kit.zoom === 32 && c.width <= 40 && c.height <= 28) c.style.width = c.width * 2 + 'px';
        return c;
    }
    var BLOCKS = [{ sprite: 'invisible_table', name: 'blocks the way', behaviour: 'solid,invisible' }, { sprite: 'invisichair', name: 'a seat', behaviour: 'invisible,can_sit_on_top' }];
    function palette() {
        var box = $('re-palette'), find = $('re-search').value.trim().toLowerCase(), count = {}, top = box.scrollTop;
        now.items.forEach(function (i) { var n = i.sprite.toLowerCase(); count[n] = (count[n] || 0) + 1; });
        var names = Object.keys(kit.pieces).filter(function (n) { return n.indexOf(find) >= 0; }).sort();
        box.innerHTML = '';
        var group = function (title, list) {
            if (!list.length) return;
            box.insertAdjacentHTML('beforeend', '<div class="re-group">' + esc(title) + '</div>');
            var row = document.createElement('div');
            row.className = 're-pieces';
            list.forEach(function (e) {
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 're-piece' + (hand && hand.sprite.toLowerCase() === e.sprite.toLowerCase() ? ' on' : '');
                b.title = e.sprite + (count[e.sprite.toLowerCase()] ? ' · ' + count[e.sprite.toLowerCase()] + ' in the room' : '');
                if (e.behaviour) b.innerHTML = '<span class="re-block"></span>'; else b.appendChild(e.picture = pictureOf(e.sprite));
                b.insertAdjacentHTML('beforeend', '<small>' + esc(e.name || e.sprite) + '</small>' + (count[e.sprite.toLowerCase()] ? '<span class="re-count" title="Select them all">' + count[e.sprite.toLowerCase()] + '</span>' : ''));
                b.addEventListener('click', function (ev) {
                    if (ev.target.classList.contains('re-count')) {
                        if (e.behaviour && !unseen) { unseen = $('re-unseen').checked = true; }
                        drop();
                        picked = new Set(now.items.filter(function (i) { return i.sprite.toLowerCase() === e.sprite.toLowerCase() && !i.locked; }).map(function (i) { return i.uid; }));
                        if (!picked.size) toast('These are locked');
                        panel(); draw();
                        return;
                    }
                    if (hand && hand.sprite.toLowerCase() === e.sprite.toLowerCase()) return drop();
                    hand = newPiece(e.sprite, e.behaviour);
                    $('re-search').blur(); // so R turns the piece
                    if (e.behaviour) { hand.behaviour = e.behaviour; hand.length = hand.width = 1; hand.top = /sit/.test(e.behaviour) ? 1 : 0.001; }
                    picked.clear();
                    wrap.classList.add('draw');
                    palette(); hint(); panel(); draw();
                });
                row.appendChild(b);
            });
            box.appendChild(row);
        };
        var entry = function (n) { return { sprite: kit.pieces[n].sprite }; };
        group('In this room', names.filter(function (n) { return count[n]; }).map(entry));
        group('In the room\'s files, not used here', names.filter(function (n) { return !count[n]; }).map(entry));
        group('Nobody sees these', BLOCKS.filter(function (b) { return (b.sprite + b.name).indexOf(find) >= 0; }));
        if (!box.children.length) box.innerHTML = '<p class="be-hint">Nothing by that name in this room\'s files.</p>';
        box.scrollTop = top;
    }
    var thumbs = {};
    function pictureOf(sprite) {
        var c = thumbs[sprite] || (thumbs[sprite] = thumb(sprite)), copy = document.createElement('canvas');
        copy.width = c.width; copy.height = c.height; copy.style.width = c.style.width;
        copy.getContext('2d').drawImage(c, 0, 0);
        return copy;
    }
    function hint() {
        $('re-hint').textContent = hand ? 'Click where ' + hand.sprite + ' goes. R turns it, Shift-click places several, Esc puts it away.'
            : 'Pick a piece on the left to add it. Drag a piece to move it, Shift-click or drag a box to select several.';
    }
    var FACES = ['right and up', 'right', 'right and down', 'down', 'left and down', 'left', 'left and up', 'up'];
    function turnButton(list) {
        var can = list.some(function (i) { return turn(Object.assign({}, i)); });
        return '<button type="button" data-do="turn" title="R"' + (can ? '' : ' disabled') + '>↻ Turn</button>';
    }
    /** Why turning it does nothing, or nothing you see. */
    function turnNote(i) {
        var p = pieceIn(i);
        if (!p || isUnseen(i) || isExtra(i) || !p.directions.length) return '';
        var picture = function (w) { var from = w.m ? across(w.r) : w.r; return w.m && !even(p, from) ? -1 : p.look[from]; };
        if (facings(i).some(function (w, n, list) { return picture(w) !== picture(list[0]); })) return '';
        return '<p class="be-hint">It looks the same from every side' + (kindOf(i) === 'seat' ? ': turning it changes which way Habbos sit' : countsAnyway(i) ? ': turning it changes the tiles it covers' : ', so there\'s nothing to turn') + '.</p>';
    }
    /** The field with the ways it can face; a piece whose width is its rotation has its widths here. */
    function wayField(i) {
        var list = facings(i), p = pieceIn(i), extra = isExtra(i), seat = kindOf(i) === 'seat', one = !!p && !isUnseen(i) && !extra && p.directions.length === 1;
        if (!list.some(function (w) { return isWay(i, w); })) list = [{ r: i.rotation, m: has(i, 'mirrored') }].concat(list);
        // a seat with one picture: which way Habbos sit on it is the hotel's to say
        if (seat && one) [0, 2, 4, 6].forEach(function (r) { if (p.look[r] !== undefined && !list.some(function (w) { return w.r === r && !w.m; })) list.push({ r: r, m: false, plain: true }); });
        if (list.length < 2) return '';
        var words = seat || !one || p.directions[0] > 0; // one picture drawn for 0 says nothing about a side
        var text = function (w) { return extra ? String(w.r) : words ? FACES[((w.r % 8) + 8) % 8] + (w.plain ? ', the picture as it is' : '') : w.m ? 'mirrored' : 'as it is drawn'; };
        return '<span>' + (extra ? 'Width' : seat ? 'Habbos face' : words ? 'Faces' : 'Turned') + '</span><select data-set="way">' + list.map(function (w) { return '<option value="' + w.r + (w.m ? 'm' : '') + '"' + (isWay(i, w) ? ' selected' : '') + '>' + text(w) + '</option>'; }).join('') + '</select>';
    }
    function panel() {
        all('#re-modes button', function (b) { b.classList.toggle('on', b.getAttribute('data-mode') === mode); });
        if (mode === 'bots') return botPanel();
        var list = selection(), box = $('re-picked');
        if (hand) { box.innerHTML = '<h3>' + esc(hand.sprite) + '</h3><p class="be-hint">In your hand: ' + esc(KINDS[kindOf(hand)]) + '.</p><div class="re-row">' + turnButton([hand]) + '<button type="button" data-do="drop" title="Esc">Put it away</button></div>' + turnNote(hand); return; }
        if (!list.length) { box.innerHTML = '<p class="be-hint">Click a piece in the room to turn, copy or remove it, or to see what it is.</p>'; return; }
        var locked = list.filter(function (i) { return i.locked; }), one = list.length === 1 && list[0];
        var buttons = locked.length ? '' : '<div class="re-row">' + turnButton(list) + '<button type="button" data-do="copy" title="Ctrl or ⌘ + D">⧉ Copy</button><button type="button" data-do="remove" class="re-remove" title="Delete">✕ Remove</button></div>';
        if (!one) {
            var seen = {};
            list.forEach(function (i) { seen[i.sprite] = (seen[i.sprite] || 0) + 1; });
            box.innerHTML = '<h3>' + list.length + ' pieces</h3><p class="be-hint">' + esc(Object.keys(seen).map(function (n) { return seen[n] + ' × ' + n; }).join(', ')) + '</p>' +
                (locked.length ? '<div class="re-lock">🔒 ' + some(locked.length, 'piece') + ' of these can\'t be changed.</div>' : buttons);
            return;
        }
        var html = '<h3>' + esc(one.sprite) + '</h3>';
        if (one.locked) { box.innerHTML = html + '<div class="re-lock">🔒 ' + esc(one.locked) + '.</div><p class="be-hint">On ' + one.x + ',' + one.y + ', ' + esc(KINDS[kindOf(one)]) + '.</p>'; return; }
        var kind = kindOf(one);
        box.innerHTML = html + (isUnseen(one) ? '<p class="be-hint">Nobody sees this piece; it only ' + (kind === 'seat' ? 'lets Habbos sit here' : kind === 'walk' ? 'marks the tile' : 'blocks the way') + '.</p>' : lookOf(one) ? '' : '<p class="be-hint">The room\'s files have no picture of this piece, so the hotel shows nothing here.</p>') + buttons + turnNote(one) +
            '<div class="re-fields"><span>Tile</span><span>' + one.x + ',' + one.y + '</span>' +
            '<span>Height</span><span><input type="number" data-set="z" step="1" min="-10" max="100" value="' + one.z + '"></span>' +
            wayField(one) +
            '<span>It is</span><select data-set="kind">' + ['solid', 'seat', 'walk'].concat(kind === 'bed' ? 'bed' : []).map(function (k) { return '<option value="' + k + '"' + (k === kind ? ' selected' : '') + '>' + KINDS[k] + '</option>'; }).join('') + '</select>' +
            (kind === 'seat' || kind === 'bed' ? '<span>Seat height</span><span><input type="number" data-set="top" step="0.1" min="0" max="20" value="' + one.top + '"></span>' : '') +
            '<span>Covers</span><span><input type="number" data-set="length" min="1" max="30" value="' + one.length + '"> × <input type="number" data-set="width" min="1" max="30" value="' + one.width + '"></span></div>';
    }
    $('re-picked').addEventListener('change', function (e) {
        var set = e.target.getAttribute('data-set'), one = selection()[0], v = +e.target.value;
        if (!set || !one || one.locked) return;
        if (set === 'way') { change(function () { setWay(one, { r: parseInt(e.target.value, 10), m: /m$/.test(e.target.value) }); }); return; }
        if (set !== 'kind' && (e.target.value === '' || !isFinite(v) || !e.target.checkValidity())) { panel(); return toast('That number doesn\'t fit there', true); }
        change(function () { if (set === 'kind') setKind(one, e.target.value); else one[set] = v; });
    });
    $('re-picked').addEventListener('click', function (e) {
        var b = e.target.closest('[data-do]');
        if (b) act(b.getAttribute('data-do'));
    });
    function act(what) {
        if (hand && what === 'drop') return drop();
        if (hand && what === 'turn') { if (!turn(hand)) toast(hand.sprite + ' looks the same from every side'); panel(); return draw(); }
        var list = selection();
        if (!list.length) return;
        if (list.some(function (i) { return i.locked; })) return toast('Locked pieces can\'t be changed', true);
        if (what === 'remove') change(function () { now.items = now.items.filter(function (i) { return !picked.has(i.uid); }); });
        if (what === 'turn') { if (!change(function () { list.forEach(turn); })) toast(list.length > 1 ? 'These look the same from every side' : list[0].sprite + ' looks the same from every side'); }
        if (what === 'copy') {
            if (list.length === 1) { // one piece goes into the hand
                hand = Object.assign({}, list[0], { uid: 0, id: 0 });
                picked.clear(); wrap.classList.add('draw');
                palette(); hint(); panel(); draw();
                return;
            }
            var by = [[1, 0], [0, 1], [-1, 0], [0, -1]].filter(function (d) { return list.every(function (i) { return inPlan(i.x + d[0], i.y + d[1]); }); })[0];
            if (by) change(function () {
                var made = list.map(function (i) { var c = Object.assign({}, i, { uid: nextUid--, id: 0 }); put(c, i, { x: i.x + by[0], y: i.y + by[1] }); return c; });
                now.items = now.items.concat(made);
                picked = new Set(made.map(function (i) { return i.uid; }));
            });
        }
    }
    function nudge(dx, dy) {
        var list = selection();
        if (!list.length || list.some(function (i) { return i.locked || !inPlan(i.x + dx, i.y + dy); })) return;
        change(function () { list.forEach(function (i) { put(i, { x: i.x, y: i.y, z: i.z }, { x: i.x + dx, y: i.y + dy }); }); });
    }

    // ===== warnings: what a change does to who walks here =====
    var ways = {};             // tiles to and from other rooms: { "x,y": text }
    var lostTiles = new Set(); // free tiles that could be reached when the room was opened and can't now
    var reachMemo = {};
    function reach(b) { // { to: tiles it can walk to, back: tiles it can come back from }
        var k = b.x + ',' + b.y;
        return reachMemo[k] || (reachMemo[k] = { to: plan.reach(b.x, b.y), back: plan.from(b.x, b.y) });
    }
    function free(t) { return !!t && t.free && !t.water; }
    function entrances() { return room.arrivals.map(function (a) { return split(a.tile); }).concat(plan.door ? [plan.door] : []); }
    function reached() { var out = {}; entrances().forEach(function (e) { Object.keys(plan.reach(e.x, e.y)).forEach(function (k) { out[k] = true; }); }); return out; }
    function lost(b) { var to = reach(b).to; return b.walk.filter(function (k) { return !(k in to); }); }
    function stuck(b) { var r = reach(b); return b.walk.filter(function (k) { return k in r.to && !r.back[k]; }); }
    function warnings() {
        var html = '', say = function (text, fix) { html += '<li>' + esc(text) + (fix ? ' <button type="button" data-fix="' + fix[0] + '" data-bot="' + fix[1] + '">' + fix[2] + '</button>' : '') + '</li>'; };
        var can = reached();
        lostTiles = new Set();
        if (atOpen) {
            Object.keys(atOpen.reached).forEach(function (k) { var c = split(k); if (!can[k] && free(plan.tile(c.x, c.y))) lostTiles.add(k); });
            if (plan.door && !plan.door.free && atOpen.door) say('The door is blocked: Habbos coming in stand in the furniture');
            room.walkways.forEach(function (w) {
                if (w.tiles.some(function (k) { return atOpen.reached[k]; }) && !w.tiles.some(function (k) { return can[k]; })) say('The way to ' + w.to + ' is blocked');
            });
            if (lostTiles.size) say(some(lostTiles.size, 'tile') + ' can\'t be reached from the door any more (red)');
        }
        now.bots.forEach(function (b) {
            var t = plan.tile(b.x, b.y), was = atOpen && atOpen.bots[b.id];
            if (mode === 'furni' && was && was.free === free(t) && was.lost === lost(b).length) return; // nothing new about it
            if (!free(t)) return say(b.name + (t ? ' stands in ' + (t.item ? t.item.sprite : 'the pool') : ' stands where there is no floor'));
            var l = lost(b), s = stuck(b);
            if (l.length) say(b.name + ' can\'t get to ' + (l.length === b.walk.length ? 'any of its ' + some(l.length, 'walking tile') : l.length + ' of its ' + b.walk.length + ' walking tiles') + ', and stands still when it picks one.', cfg.canBots && ['lost', b.id, 'Remove them']);
            if (s.length) say(b.name + ' can\'t come back from ' + some(s.length, 'tile') + ' it walks to.', cfg.canBots && ['stuck', b.id, 'Remove them']);
        });
        $('re-warnings').innerHTML = html;
    }
    $('re-warnings').addEventListener('click', function (e) {
        var f = e.target.closest('[data-fix]'), b = f && now.bots.filter(function (b) { return b.id === +f.getAttribute('data-bot'); })[0];
        if (!b) return;
        var bad = (f.getAttribute('data-fix') === 'lost' ? lost : stuck)(b);
        change(function () { b.walk = b.walk.filter(function (k) { return bad.indexOf(k) < 0; }); if (!b.walk.length) b.walk = [key(b.x, b.y)]; });
    });

    // ===== bots =====
    function bot() { return now.bots.filter(function (b) { return b.id === chosen; })[0] || null; }
    function choose(id) { chosen = id; panel(); warnings(); draw(); }
    function botPanel() {
        var box = $('re-bots');
        box.innerHTML = now.bots.length ? '' : '<p class="be-hint">No bots in this room yet.</p>';
        now.bots.forEach(function (b) {
            var s = play && play.bots.filter(function (p) { return p.b.id === b.id; })[0], image = still(b), el = document.createElement('button');
            el.type = 'button';
            el.className = 're-bot' + (b.id === chosen ? ' on' : '');
            el.innerHTML = '<i></i><span><strong>' + esc(b.name) + '</strong><small>' + esc(s ? 'has been to ' + s.been.size + ' of ' + b.walk.length : 'on ' + b.x + ',' + b.y + ' · ' + (b.walk.length > 1 ? 'walks on ' + b.walk.length + ' tiles' : 'stays put')) + '</small></span>';
            if (image) { el.firstChild.style.backgroundImage = 'url("' + image.src + '")'; if (image.naturalWidth > 40) el.firstChild.style.backgroundSize = 'auto 58px'; }
            el.addEventListener('click', function () { choose(b.id); show(b.x, b.y); });
            box.appendChild(el);
        });
        all('#re-bot-tools [data-tool]', function (b) { b.classList.toggle('on', b.getAttribute('data-tool') === tool); });
        wrap.classList.toggle('draw', tool !== 'stand' && !play);
        var me = bot();
        $('re-picked').innerHTML = me ? '<h3>' + esc(me.name) + '</h3><p class="be-hint">' + esc(me.mission || '') + '</p>' +
            '<div class="re-row"><a href="' + esc(cfg.bot.replace(/0$/, me.id)) + '">Its look, lines and drinks →</a></div>' +
            '<p class="be-hint">' + (tool === 'stand' ? 'Drag it, or click a free tile, to move it.' : 'Drag to ' + (tool === 'paint' ? 'paint where it walks; the right button erases' : 'erase') + '. Shift-drag takes a whole area.') + ' It may cross other tiles on its way.</p>'
            : '<p class="be-hint">' + (now.bots.length ? 'Pick a bot on the left or in the room.' : '') + '</p>';
    }
    /** The tiles of a Shift-drag. */
    function area() {
        if (!drag || !drag.corner || !hover || !hover.tile) return [];
        var a = drag.corner, b = hover.tile;
        return plan.tiles.filter(function (t) { return t.x >= Math.min(a.x, b.x) && t.x <= Math.max(a.x, b.x) && t.y >= Math.min(a.y, b.y) && t.y <= Math.max(a.y, b.y) && (drag.erase || paintable(t)); });
    }
    function paintable(t) { return free(t) && key(t.x, t.y) in reach(bot()).to; }
    function brush(t) {
        var b = bot(), k = t && key(t.x, t.y);
        if (!t) return;
        if (drag.erase) b.walk = b.walk.filter(function (w) { return w !== k; });
        else if (!paintable(t)) { if (!drag.told) { drag.told = true; toast(free(t) ? b.name + ' can\'t get there from where it stands' : 'There\'s furniture there', true); } }
        else if (b.walk.indexOf(k) < 0) b.walk.push(k);
    }
    function moveBot(b, t) { // where it stood is no longer part of its walk, when it only stood there
        if (!free(t)) return false;
        if (b.walk.length === 1) b.walk = [];
        b.x = t.x; b.y = t.y;
        if (b.walk.indexOf(key(t.x, t.y)) < 0) b.walk.push(key(t.x, t.y));
        return true;
    }
    function botDown(ev, p) {
        if (play) { var s = things().reverse().filter(function (t) { return t.bot && solidAt(t, p); })[0]; if (s) choose(s.bot.id); return; }
        if (tool === 'stand') {
            if (ev.button !== 0) return;
            if (hover.bot) { choose(hover.bot.id); drag = { bot: bot(), before: snap() }; return; }
            if (!bot()) return toast('Pick a bot first');
            if (!hover.tile) return;
            if (!free(hover.tile)) return toast('It can\'t stand on furniture', true);
            if (now.bots.some(function (b) { return b.id !== chosen && b.x === hover.tile.x && b.y === hover.tile.y; })) return toast('Another bot stands there', true);
            change(function () { moveBot(bot(), hover.tile); });
            return;
        }
        if (!bot()) return toast('Pick a bot first');
        if (ev.shiftKey && !hover.tile) return;
        drag = { erase: tool === 'erase' || ev.button === 2, corner: ev.shiftKey ? hover.tile : null, before: snap(), last: hover.tile };
        if (!drag.corner) brush(hover.tile); // a stroke may start beside the floor
        warnings(); draw();
    }
    function botDrag() {
        var t = hover && hover.tile;
        if (!t || t === drag.last) return;
        drag.last = t;
        if (drag.bot) {
            if (!free(t) || now.bots.some(function (b) { return b !== drag.bot && b.x === t.x && b.y === t.y; })) return;
            var start = JSON.parse(drag.before).bots.filter(function (b) { return b.id === drag.bot.id; })[0];
            drag.bot.walk = start.walk.slice(); // only where it ends counts
            moveBot(drag.bot, t);
        } else if (!drag.corner) brush(t);
        warnings(); botPanel(); draw();
    }
    function botUp() {
        var b = bot();
        area().forEach(function (t) { var k = key(t.x, t.y), at = b.walk.indexOf(k); if (drag.erase) { if (at >= 0) b.walk.splice(at, 1); } else if (at < 0) b.walk.push(k); });
        var before = drag.before;
        drag = null;
        if (snap() !== before) remember(before);
        refresh();
    }
    $('re-bot-tools').addEventListener('click', function (e) {
        var b = e.target.closest('button'), me = bot();
        if (!b || !plan) return;
        if (b.id === 're-play') return play ? stop() : start();
        if (b.hasAttribute('data-tool')) { stop(); tool = b.getAttribute('data-tool'); botPanel(); return draw(); }
        if (!me) return toast('Pick a bot first');
        if (b.hasAttribute('data-turn')) {
            var by = +b.getAttribute('data-by');
            return change(function () {
                if (b.getAttribute('data-turn') === 'body') return me.body = me.head = (me.body + by + 8) % 8;
                var next = (me.head + by + 8) % 8, off = (next - me.body + 8) % 8; // a head turns at most one step from the body
                if (off === 0 || off === 1 || off === 7) me.head = next;
            });
        }
        if (b.id === 're-stay') return change(function () { me.walk = [key(me.x, me.y)]; });
    });
    $('re-radius').addEventListener('change', function () { // every free tile that far, that it can come back from; no seats, not the door
        var me = bot(), steps = +this.value;
        this.value = '';
        if (!me) return toast('Pick a bot first');
        if (steps) change(function () {
            var back = reach(me).back;
            me.walk = Object.keys(plan.reach(me.x, me.y, steps)).filter(function (k) {
                var c = split(k), t = plan.tile(c.x, c.y);
                return (t.x === me.x && t.y === me.y) || (!t.seat && !t.door && back[k]);
            });
        });
    });

    // ===== Play: the bots walk as in the hotel =====
    var TICK = 500; // EntityTask: a step every half second
    var DIRS = { '0,-1': 0, '1,-1': 1, '1,0': 2, '1,1': 3, '0,1': 4, '-1,1': 5, '-1,0': 6, '-1,-1': 7 };
    function rest() { return (3 + Math.random() * 7) * 1000; } // BotTask: a new place every 3 to 10 seconds
    function start() {
        if (!now.bots.length) return toast('There are no bots in this room');
        hover = null;
        play = { time: 0, last: performance.now(), next: TICK, bots: now.bots.filter(function (b) { return plan.tile(b.x, b.y); }).map(function (b) {
            return { b: b, x: b.x, y: b.y, to: null, way: [], dir: b.body, sits: null, moved: false, again: rest(), been: new Set(b.walk.indexOf(key(b.x, b.y)) >= 0 ? [key(b.x, b.y)] : []), goal: null };
        }) };
        $('re-play').textContent = '■ Stop'; $('re-play').classList.add('on');
        botPanel();
        requestAnimationFrame(run);
    }
    function stop() {
        if (!play) return;
        play = null;
        $('re-play').textContent = '▶ Play'; $('re-play').classList.remove('on');
        if (mode === 'bots') botPanel();
        draw();
    }
    function run(at) {
        if (!play) return;
        play.time += Math.min(250, Math.max(0, at - play.last)) * +$('re-speed').value;
        play.last = at;
        while (play.time >= play.next) { tick(); play.next += TICK; }
        paint();
        requestAnimationFrame(run);
    }
    function busyFor(s) { return function (t) { return play.bots.some(function (o) { return o !== s && ((o.to ? o.to.x === t.x && o.to.y === t.y : o.x === t.x && o.y === t.y)); }); }; }
    function tick() {
        var news = false;
        play.bots.forEach(function (s) {
            if (s.to) { s.x = s.to.x; s.y = s.to.y; s.to = null; }
            if (play.next >= s.again && s.b.walk.length) {
                s.again = play.next + rest();
                var goal = split(s.b.walk[Math.floor(Math.random() * s.b.walk.length)]), way = plan.path(s.x, s.y, goal.x, goal.y, busyFor(s));
                if (way.length) { s.way = way; s.goal = goal; }
            }
            var next = s.way[0];
            if (next && busyFor(s)(next)) { s.way = plan.path(s.x, s.y, s.goal.x, s.goal.y, busyFor(s)); next = s.way[0]; } // somebody stepped in the way
            if (next) {
                s.way.shift();
                s.dir = DIRS[(next.x - s.x) + ',' + (next.y - s.y)];
                s.to = next; s.sits = null; s.moved = s.walking = true;
                return;
            }
            if (!s.walking) return;
            s.walking = false;
            var t = plan.tile(s.x, s.y), k = key(s.x, s.y);
            if (t && t.seat && t.item) { s.sits = t; s.dir = t.item.rotation % 8; }
            if (s.b.walk.indexOf(k) >= 0 && !s.been.has(k)) { s.been.add(k); news = true; }
        });
        if (news) botPanel();
    }
    function walker(s) {
        var a = plan.tile(s.x, s.y), part = s.to ? 1 - (play.next - play.time) / TICK : 0; // from tile to tile in a straight line
        var x = s.x + (s.to ? (s.to.x - s.x) * part : 0), y = s.y + (s.to ? (s.to.y - s.y) * part : 0), h = a.h + (s.to ? (s.to.h - a.h) * part : 0);
        s.at = { x: x, y: y, h: h };
        if (!s.moved) return person(s.b, x, y, h, 1);
        return person(s.b, x, y, h, 1, { row: s.dir, col: s.to ? 1 + Math.floor(play.time * 12 / 1000) % 4 : s.sits ? 5 : 0, lift: s.sits ? s.sits.item.top - 1 : 0 });
    }
    function playMarks(thin) {
        play.bots.forEach(function (s) {
            if (s.b.id !== chosen) return;
            var middle = function (t) { var p = screen(t.x, t.y, t.h); return { x: p.x + kit.zoom / 2, y: p.y }; };
            var line = [s.to || plan.tile(s.x, s.y)].concat(s.way).map(middle);
            if (line.length > 1) {
                ctx.setLineDash([3 * thin, 3 * thin]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * thin;
                ctx.beginPath(); line.forEach(function (p, n) { if (n) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.stroke(); ctx.setLineDash([]);
            }
        });
        play.bots.forEach(function (s) { labelAt(s.b.name, s.at.x, s.at.y, s.at.h, s.b.id === chosen ? 'rgba(27, 116, 184, .95)' : 'rgba(20, 24, 30, .72)'); });
    }

    // ===== the page =====
    function setMode(m) {
        stop();
        mode = m; hand = null; picked.clear(); hover = null;
        wrap.classList.remove('draw', 'grab');
        all('[data-for]', function (e) { e.hidden = e.getAttribute('data-for') !== mode; });
        if (mode === 'bots' && !bot() && now.bots.length === 1) chosen = now.bots[0].id;
        if (mode === 'furni') { palette(); hint(); }
        warnings(); panel(); draw();
    }
    function show(x, y) { // that tile in the middle of what is seen
        var t = plan.tile(x, y), p = screen(x, y, t ? t.h : 0), s = scale();
        wrap.scrollLeft = (p.x + kit.zoom / 2) * s - wrap.clientWidth / 2;
        wrap.scrollTop = (p.y - kit.zoom / 2) * s - wrap.clientHeight / 2;
    }
    function zoomBy(by) {
        if (!geo) return;
        var s = scale(), cx = (wrap.scrollLeft + wrap.clientWidth / 2) / s, cy = (wrap.scrollTop + wrap.clientHeight / 2) / s;
        zoom = by ? Math.max(1, Math.min(4, Math.round((s + by) * 2) / 2)) : 0;
        paint();
        wrap.scrollLeft = cx * scale() - wrap.clientWidth / 2; wrap.scrollTop = cy * scale() - wrap.clientHeight / 2;
    }
    function versions() {
        if (!$('re-version-list')) return;
        $('re-version-list').innerHTML = room.versions.length ? room.versions.map(function (v, n) {
            return '<li><button type="button" data-version="' + v.id + '">Look at it</button> ' + (n === room.versions.length - 1 ? '<strong>The original</strong>' : 'Before ' + esc(v.at)) + '<small>' + esc((n === room.versions.length - 1 ? 'until ' + v.at + ', ' : '') + v.user + ': ' + v.summary) + '</small></li>';
        }).join('') : '<li class="be-hint">None yet. The room as it is now is kept when you save a change to its furniture.</li>';
    }
    if ($('re-version-list')) $('re-version-list').addEventListener('click', function (e) {
        var b = e.target.closest('[data-version]');
        if (!b) return;
        get(cfg.version + '?id=' + b.getAttribute('data-version')).then(function (items) {
            picked.clear();
            toast(change(function () { now.items = items.map(pieceOf); }) ? 'The furniture as it was then. Save to put it back in the hotel, or Undo.' : 'That is how the room is now');
            palette();
        }).catch(function (err) { toast('Couldn\'t open it: ' + err.message, true); });
    });
    function save() {
        if ($('re-save').disabled) return;
        stop(); drop();
        var body = { roomId: room.id, stamp: room.stamp, items: dirtyItems() ? sent(now.items) : null, bots: null };
        if (dirtyBots()) {
            var was = JSON.parse(saved.bots);
            body.bots = now.bots.filter(function (b, n) { return JSON.stringify(b) !== JSON.stringify(was[n]); }).map(function (b) { return { id: b.id, x: b.x, y: b.y, look: b.head + ',' + b.body, walk: b.walk.join(' ') }; });
        }
        $('re-save').disabled = true;
        status('Saving…');
        fetch(cfg.save, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            .then(function (r) { return r.ok ? r.json() : r.text().then(function (t) { throw new Error(t && t.length < 300 ? t : 'HTTP ' + r.status); }); })
            .then(function (json) { take(json); opened(); toast('Saved. The hotel has it now.'); })
            .catch(function (err) { $('re-save').disabled = false; status(err.message, true); });
    }
    function opened() { // what the room is like before anything is changed: warnings are about what a change does
        atOpen = null;
        ways = {};
        room.walkways.forEach(function (w) { w.tiles.forEach(function (k) { ways[k] = 'the way to ' + w.to; }); });
        room.arrivals.forEach(function (a) { ways[a.tile] = (ways[a.tile] ? ways[a.tile] + ', ' : '') + 'arriving from ' + a.from; });
        plan = BotWalk({ modelName: room.modelName, rows: room.rows, door: room.door, furni: now.items });
        reachMemo = {};
        atOpen = { door: !!plan.door && plan.door.free, reached: reached(), bots: {} };
        now.bots.forEach(function (b) { atOpen.bots[b.id] = { free: free(plan.tile(b.x, b.y)), lost: lost(b).length }; });
        if (!geo) frame();
        versions();
        if (mode === 'furni') palette();
        refresh();
    }
    all('#re-modes button', function (b) { b.addEventListener('click', function () { if (kit && plan) setMode(b.getAttribute('data-mode')); }); });
    $('re-undo').addEventListener('click', function () { step(past, future); });
    $('re-redo').addEventListener('click', function () { step(future, past); });
    $('re-save').addEventListener('click', save);
    $('re-search').addEventListener('input', function () { if (kit) palette(); });
    $('re-grid').addEventListener('change', function () { grid = this.checked; draw(); });
    $('re-unseen').addEventListener('change', function () { unseen = this.checked; draw(); });
    $('re-zoom-in').addEventListener('click', function () { zoomBy(.5); });
    $('re-zoom-out').addEventListener('click', function () { zoomBy(-.5); });
    $('re-zoom').addEventListener('click', function () { zoomBy(0); });
    $('re-room').addEventListener('change', function () { location.href = cfg.room.replace(/0$/, this.value); });
    window.addEventListener('pageshow', function () { $('re-room').value = cfg.roomId; }); // back, or a room change called off
    window.addEventListener('resize', draw);
    window.addEventListener('beforeunload', function (e) { if (room && (dirtyItems() || dirtyBots())) { e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('keydown', function (e) {
        if (!room || !kit || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
        var k = e.key.toLowerCase(), cmd = e.metaKey || e.ctrlKey, did = true;
        if (cmd && k === 'z') step(e.shiftKey ? future : past, e.shiftKey ? past : future);
        else if (cmd && k === 's') save();
        else if (mode !== 'furni') did = false;
        else if (cmd && k === 'd') act('copy');
        else if (cmd) did = false;
        else if (k === 'escape') { if (hand) drop(); picked.clear(); panel(); draw(); }
        else if (k === 'r') act('turn');
        else if (k === 'delete' || k === 'backspace') act('remove');
        else if (k === 'arrowright') nudge(1, 0);
        else if (k === 'arrowleft') nudge(-1, 0);
        else if (k === 'arrowdown') nudge(0, 1);
        else if (k === 'arrowup') nudge(0, -1);
        else did = false;
        if (did) e.preventDefault();
    });

    paint();
    Promise.all([get(cfg.data), loadKit()]).then(function (a) {
        kit = a[1];
        take(a[0]);
        opened();
        setMode(mode);
        if (bot()) show(bot().x, bot().y);
    }).catch(function (err) { status('Couldn\'t load the room: ' + err.message, true); });
})();
