// The bot editor (Areas/Housekeeping/Views/Bots/Edit.cshtml): four tabs next to a live preview of the bot as the hotel
// draws it in its room (BotsController.Picture -> the avatar renderer with the room's casts, at the room's zoom).
//   Look:   an avatar maker built from what the room can dress a bot in (BotsController.Parts): pictures of every
//           option, the room's own clothes first, the hotel's colour swatches; start from a random look, a Habbo's look
//           (LookOf) or another bot's.
//   Place:  the bot in its room, as the hotel draws it (Scene), with the floor's tiles on top: click where it stands,
//           paint where it walks. What it can reach is Odin's own rules (bot-walk.js over Map: rooms_models,
//           public_items and the other bots).
//   Talk:   its lines as chat bubbles (say / shout / whisper), answers optionally left to the AI (_AI_), its drinks.
//   Details: mission, and a summary.
// Everything ends in the form's hidden fields: figure (part=model/colour&...), StartLook ("head,body"), X, Y, Walkspace
// ("x,y x,y"), Speech / Response / UnrecognisedResponse ("|" between lines, "#SHOUT" / "#WHISPER" after one), HandItems.
(function () {
    'use strict';
    var cfg = window.botEditor;
    var $ = function (id) { return document.getElementById(id); };
    var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    var isNew = $('bot-form').getAttribute('data-new') === '1';

    // ===== the figure: [part, model, colour] in its own order (parts not shown here are kept as they are) =====
    var figure = [];
    function parseFigure(text) {
        return String(text || '').split('&').map(function (item) {
            var eq = item.indexOf('=');
            if (eq <= 0) return null;
            var rest = item.slice(eq + 1).split('/');
            return [item.slice(0, eq).trim().toLowerCase(), (rest[0] || '').trim(), (rest[1] || '').trim()];
        }).filter(Boolean);
    }
    function textOf(list) { return list.map(function (p) { return p[0] + '=' + p[1] + (p[2] ? '/' + p[2] : ''); }).join('&'); }
    function get(part, list) { return (list || figure).find(function (p) { return p[0] === part; }); }
    function set(part, model, colour, list) {
        list = list || figure;
        var p = get(part, list);
        if (!p) list.push(p = [part, '001', '']);
        if (model !== undefined) p[1] = model;
        if (colour !== undefined) p[2] = colour;
    }
    function copy(list) { return list.map(function (p) { return p.slice(); }); }
    function toHex(c) {
        var m = /^(\d+),(\d+),(\d+)$/.exec(c || '');
        return m ? '#' + [m[1], m[2], m[3]].map(function (v) { return ('0' + Math.min(255, +v).toString(16)).slice(-2); }).join('').toUpperCase() : '';
    }
    function fromHex(h) { var v = parseInt(h.replace('#', ''), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255].join(','); }

    // ===== room, direction, pose =====
    function room() { var o = $('bot-room').selectedOptions[0]; return { id: +$('bot-room').value, name: o ? o.textContent.trim() : '', casts: o ? o.getAttribute('data-casts') : '' }; }
    var look = ($('bot-startlook').value || '2,2').split(',');
    var head = +look[0] || 0, body = look.length > 1 ? +look[1] || 0 : head;
    var pose = '', drink = 0;
    var turn = function (d) { return (d + 8) % 8; };
    document.querySelectorAll('[data-turn]').forEach(function (b) {
        b.addEventListener('click', function () {
            var by = +b.getAttribute('data-by');
            if (b.getAttribute('data-turn') === 'body') { body = turn(body + by); head = body; }
            else {
                var next = turn(head + by), diff = (next - body + 8) % 8; // a head turns at most one step from the body
                if (diff === 0 || diff === 1 || diff === 7) head = next;
            }
            changed();
        });
    });
    $('bot-poses').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-pose]');
        if (!b) return;
        pose = b.getAttribute('data-pose');
        document.querySelectorAll('#bot-poses button').forEach(function (x) { x.classList.toggle('on', x === b); });
        preview();
    });

    // ===== tabs =====
    var TABS = ['look', 'place', 'talk', 'details'];
    var NAMES = { look: 'Look', place: 'Place', talk: 'Talk', details: 'Details' };
    var tab = 'look';
    function showTab(name) {
        tab = name;
        document.querySelectorAll('.be-panel').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== name; });
        document.querySelectorAll('#be-tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === name); });
        var i = TABS.indexOf(name);
        $('be-prev').hidden = i === 0;
        $('be-next').hidden = i === TABS.length - 1;
        if (i < TABS.length - 1) $('be-next').textContent = 'Next: ' + NAMES[TABS[i + 1]] + ' →';
        document.querySelector('.be-body').classList.toggle('wide', name === 'place'); // the room shows the bot itself
        if (name === 'place') { drawMap(); showBot(); }
        if (name === 'details') summary();
    }
    $('be-tabs').addEventListener('click', function (e) { var b = e.target.closest('button[data-tab]'); if (b) showTab(b.getAttribute('data-tab')); });
    $('be-next').addEventListener('click', function () { showTab(TABS[Math.min(TABS.length - 1, TABS.indexOf(tab) + 1)]); });
    $('be-prev').addEventListener('click', function () { showTab(TABS[Math.max(0, TABS.indexOf(tab) - 1)]); });

    // ===== Look =====
    var CATS = [
        { key: 'hr', label: 'Hair / hat', parts: [{ part: 'hr', title: '' }], colour: ['hr'], head: true },
        { key: 'ch', label: 'Top', parts: [{ part: 'ch', title: 'Top' }, { part: 'ls', also: ['rs'], title: 'Sleeves' }], colour: ['ch'], sleeves: true },
        { key: 'lg', label: 'Bottoms', parts: [{ part: 'lg', title: '' }], colour: ['lg'] },
        { key: 'sh', label: 'Shoes', parts: [{ part: 'sh', title: '' }], colour: ['sh'] },
        { key: 'skin', label: 'Skin & head', parts: [{ part: 'hd', title: 'Head' }], colour: ['hd', 'fc', 'bd', 'lh', 'rh'], head: true },
        { key: 'face', label: 'Face', parts: [{ part: 'ey', title: 'Eyes' }, { part: 'fc', title: 'Face' }], head: true },
    ];
    var cat = CATS[0];
    var choices = null; // { size, zoom, parts: { hr: [{ model, room, players }] }, colours: { hr: ['#RRGGBB'] } }
    var sleevesFollow = true;

    $('bot-cats').innerHTML = CATS.map(function (c) { return '<button type="button" data-cat="' + c.key + '">' + esc(c.label) + '</button>'; }).join('');
    $('bot-cats').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-cat]');
        if (!b) return;
        cat = CATS.find(function (c) { return c.key === b.getAttribute('data-cat'); });
        renderLook();
    });

    function thumb(list, isHead) {
        return cfg.picture + '?figure=' + encodeURIComponent(textOf(list)) + '&roomId=' + room().id + '&direction=2&headDirection=2' + (isHead ? '&head=true' : '');
    }

    function renderLook() {
        document.querySelectorAll('#bot-cats button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-cat') === cat.key); });
        var box = $('bot-options');
        if (!choices) { box.innerHTML = '<p class="be-hint">Loading the room\'s clothes…</p>'; $('bot-colours').innerHTML = ''; return; }
        var html = '';
        cat.parts.forEach(function (row) {
            var list = choices.parts[row.part] || [];
            var current = (get(row.part) || [row.part, '001'])[1];
            if (row.title) html += '<div class="be-opt-title">' + esc(row.title) + '</div>';
            if (!list.length) {
                html += '<p class="be-hint">' + (row.part === 'ey' ? 'People drawn at 32 px have no separate eyes: the head has them.' : 'This room has none of these at its size.') + '</p>';
                return;
            }
            html += '<div class="be-grid">';
            list.forEach(function (c) {
                var variant = copy(figure);
                set(row.part, c.model, undefined, variant);
                (row.also || []).forEach(function (p) { set(p, c.model, undefined, variant); });
                var tag = c.room ? '<span class="be-tag room">this room</span>' : !c.players ? '<span class="be-tag staff">staff</span>' : '';
                html += '<button type="button" class="be-opt' + (c.model === current ? ' on' : '') + (cat.head ? ' head' : '') + '" data-part="' + row.part + '" data-also="' + (row.also || []).join(',') + '" data-model="' + esc(c.model) + '" title="' + esc(row.part + ' ' + c.model + (c.room ? ': only in this room' : !c.players ? ': not for players' : '')) + '">' +
                    '<img loading="lazy" src="' + esc(thumb(variant, cat.head)) + '" alt="" onload="this.style.width=(this.naturalWidth*' + (choices.size === 's' ? 3 : 2) + ')+\'px\'">' + tag + '</button>';
            });
            if (!list.some(function (c) { return c.model === current; })) html += '<span class="be-missing" title="This room has no such clothes at its size: the hotel draws nothing there">' + esc(current) + ' (not in this room)</span>';
            html += '</div>';
        });
        box.innerHTML = html;
        renderColours();
    }
    $('bot-options').addEventListener('click', function (e) {
        var b = e.target.closest('.be-opt');
        if (!b) return;
        var model = b.getAttribute('data-model');
        set(b.getAttribute('data-part'), model);
        (b.getAttribute('data-also') || '').split(',').filter(Boolean).forEach(function (p) { set(p, model); });
        changed();
        renderLook();
    });

    function renderColours() {
        var box = $('bot-colours');
        if (!cat.colour || !choices) { box.innerHTML = ''; return; }
        var part = cat.colour[0];
        var current = toHex((get(part) || [])[2]);
        // the colours players get for this very piece (as the hotel's own editor shows them); a room's or staff piece
        // has none of its own: every colour the hotel uses for that part
        var model = (get(cat.parts[0].part) || [])[1];
        var mine = ((choices.parts[cat.parts[0].part] || []).find(function (c) { return c.model === model; }) || {}).colours || [];
        var swatches = mine.length > 1 ? mine : (choices.colours && choices.colours[part]) || [];
        var html = '<div class="be-opt-title">Colour' + (mine.length > 1 ? '' : ' <span class="be-hint">(every colour the hotel uses for it)</span>') + '</div><div class="be-swatches">' +
            swatches.map(function (h) { return '<button type="button" class="be-swatch' + (h === current ? ' on' : '') + '" data-colour="' + h + '" style="background:' + h + '" title="' + h + '"></button>'; }).join('') +
            '<label class="be-custom" title="Any colour"><input type="color" id="bot-colour-any" value="' + (current || '#EEEEEE').toLowerCase() + '"> any</label>' +
            '<button type="button" class="be-nocolour" data-colour="" title="No colour: the hotel draws it light grey">none</button></div>';
        if (cat.sleeves) html += '<label class="be-check"><input type="checkbox" id="bot-sleeves-follow"' + (sleevesFollow ? ' checked' : '') + '> sleeves in the same colour</label>';
        box.innerHTML = html;
        var follow = $('bot-sleeves-follow');
        if (follow) follow.addEventListener('change', function () { sleevesFollow = follow.checked; applyColour(toHex((get('ch') || [])[2])); });
        $('bot-colour-any').addEventListener('input', function () { applyColour(this.value); });
    }
    $('bot-colours').addEventListener('click', function (e) {
        var b = e.target.closest('[data-colour]');
        if (b) applyColour(b.getAttribute('data-colour'));
    });
    var thumbTimer = 0;
    function applyColour(hex) {
        var value = hex ? fromHex(hex) : '';
        var parts = cat.colour.slice();
        if (cat.sleeves && sleevesFollow) parts.push('ls', 'rs');
        parts.forEach(function (p) { set(p, undefined, value); });
        changed();
        document.querySelectorAll('.be-swatch').forEach(function (s) { s.classList.toggle('on', s.getAttribute('data-colour') === (hex || '').toUpperCase()); });
        clearTimeout(thumbTimer);
        thumbTimer = setTimeout(renderLook, 400); // the pictures in the new colour
    }

    function loadParts() {
        choices = null;
        renderLook();
        fetch(cfg.parts + '?roomId=' + room().id, { credentials: 'same-origin' })
            .then(function (r) { if (!r.ok) return r.text().then(function (t) { throw new Error(t || 'HTTP ' + r.status); }); return r.json(); })
            .then(function (json) { choices = json; renderLook(); changed(); if (map && geo && !scene) planGeometry(); drawMap(); })
            .catch(function (err) { $('bot-options').innerHTML = '<p class="bot-error">Couldn\'t load the room\'s clothes: ' + esc(err.message) + '</p>'; changed(); });
    }

    // start from: random, a Habbo, another bot
    function pick(list) { return list[Math.floor(Math.random() * list.length)]; }
    $('bot-random').addEventListener('click', function () {
        if (!choices) return;
        var models = function (part) {
            var all = choices.parts[part] || [];
            var good = all.filter(function (c) { return c.players || c.room; });
            return (good.length ? good : all).map(function (c) { return c.model; });
        };
        var colours = function (part) { return (choices.colours && choices.colours[part]) || ['#EEEEEE']; };
        ['hr', 'ch', 'lg', 'sh', 'hd'].forEach(function (part) { var m = models(part); if (m.length) set(part, pick(m)); });
        var skin = fromHex(pick(colours('hd')));
        ['hd', 'fc', 'bd', 'lh', 'rh'].forEach(function (p) { set(p, undefined, skin); });
        ['hr', 'ch', 'lg', 'sh'].forEach(function (p) { set(p, undefined, fromHex(pick(colours(p)))); });
        var sleeves = models('ls');
        if (sleeves.length) { var s = pick(sleeves); set('ls', s, get('ch')[2]); set('rs', s, get('ch')[2]); }
        sleevesFollow = true;
        changed();
        renderLook();
    });
    function useFigure(text) {
        var next = parseFigure(text);
        if (!next.length) return;
        figure = next;
        sleevesFollow = (get('ls') || [])[2] === (get('ch') || [])[2];
        changed();
        renderLook();
    }
    $('bot-habbo-use').addEventListener('click', function () {
        var name = $('bot-habbo').value.trim();
        if (!name) return $('bot-habbo').focus();
        fetch(cfg.lookOf + '?username=' + encodeURIComponent(name), { credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.json() : r.text().then(function (t) { throw new Error(t); }); })
            .then(function (json) { useFigure(json.figure); flash('Now wearing ' + name + '\'s look'); })
            .catch(function (err) { flash(err.message || 'No such Habbo', true); });
    });
    $('bot-habbo').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('bot-habbo-use').click(); } });
    $('bot-copy').addEventListener('change', function () { if (this.value) { useFigure(this.value); flash('Now wearing ' + this.selectedOptions[0].textContent + '\'s look'); } this.value = ''; });
    $('bot-figure-text').addEventListener('input', function () { figure = parseFigure(this.value); changed(); });

    function flash(text, bad) {
        var el = $('bot-zoom-note');
        el.textContent = text;
        el.classList.toggle('bad', !!bad);
        clearTimeout(flash.t);
        flash.t = setTimeout(function () { el.classList.remove('bad'); zoomNote(); }, 2500);
    }

    // ===== preview, bubble, warnings =====
    var previewTimer = 0, shownUrl = '', botImage = new Image();
    function pictureUrl() {
        return cfg.picture + '?figure=' + encodeURIComponent(textOf(figure)) + '&roomId=' + room().id + '&direction=' + body + '&headDirection=' + head +
            (pose ? '&action=' + pose : '') + (drink ? '&drink=' + drink : '');
    }
    function preview() {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(function () {
            var url = pictureUrl();
            if (url === shownUrl) return;
            shownUrl = url;
            var img = $('bot-preview');
            img.onload = function () { img.style.width = (img.naturalWidth * (img.naturalWidth <= 40 ? 5 : 3)) + 'px'; $('bot-stage').classList.remove('failed'); };
            img.onerror = function () { $('bot-stage').classList.add('failed'); };
            img.src = url;
            // the map draws the bot at its tile, standing
            var still = cfg.picture + '?figure=' + encodeURIComponent(textOf(figure)) + '&roomId=' + room().id + '&direction=' + body + '&headDirection=' + head;
            if (botImage.src.indexOf(still) < 0) { botImage = new Image(); botImage.onload = drawMap; botImage.src = still; }
        }, 150);
    }
    function bubble(text, mode) {
        var b = $('bot-bubble');
        if (!text) { b.hidden = true; return; }
        b.textContent = ($('bot-name').value.trim() || 'Bot') + ': ' + text;
        b.className = 'be-bubble' + (mode ? ' ' + mode.toLowerCase() : '');
        b.hidden = false;
        clearTimeout(bubble.t);
        bubble.t = setTimeout(function () { b.hidden = true; }, 3500);
    }
    var playing = 0;
    $('bot-play').addEventListener('click', function () {
        if (playing) { clearInterval(playing); playing = 0; this.textContent = '▶ Play its lines'; bubble(''); return; }
        var lines = chats.flatMap(function (c) { return c.lines(); });
        if (!lines.length) return flash('It has no lines yet: add some in Talk', true);
        var i = 0;
        var self = this;
        var next = function () { var l = lines[i++ % lines.length]; bubble(l.text, l.mode); pose = 'spk'; preview(); };
        next();
        playing = setInterval(next, 2600);
        self.textContent = '■ Stop';
    });

    function zoomNote() {
        $('bot-zoom-note').textContent = choices ? 'As the hotel draws it in ' + room().name + (choices.size === 's' ? ' (people there are 32 px)' : '') + ', enlarged' : '';
    }
    function warnings() {
        var out = [];
        if (choices) {
            CATS.forEach(function (c) {
                c.parts.forEach(function (row) {
                    var p = get(row.part), list = choices.parts[row.part] || [];
                    if (p && list.length && !list.some(function (x) { return x.model === p[1]; }))
                        out.push((row.title || c.label) + ' ' + p[1] + ': this room has no such clothes at its size, so the hotel draws nothing there');
                });
            });
        }
        var here = spot(), stands = map && map.tile(here.x, here.y);
        if (map && !tileFree(here.x, here.y)) out.push('It stands on a tile with no floor or on furniture: pick another in Place');
        else if (stands && stands.seat) out.push('It starts on a seat: the hotel has it stand there. It only sits on a seat it has walked to');
        var html = out.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('');
        if (map && tileFree(here.x, here.y)) {
            // walk tiles Odin's pathfinder can't take it to: it stands still when it picks one
            var some = function (n) { return n + ' tile' + (n === 1 ? '' : 's'); };
            var lost = unreachableWalk(), bare = lost.filter(function (k) { return !tileAtKey(k); }).length, stuck = oneWayWalk().length;
            if (lost.length) html += '<li>' + esc(
                (bare ? some(bare) + ' where it walks ha' + (bare === 1 ? 's' : 've') + ' no floor in this room' : '') +
                (bare && lost.length > bare ? ', and ' : '') +
                (lost.length > bare ? some(lost.length - bare) + ' can\'t be reached from where it stands (furniture in the way, or a step up of more than 1.5)' : '') +
                '. It stands still when it picks one.') + ' <button type="button" data-fix="lost">Remove them</button></li>';
            if (stuck) html += '<li>' + esc('It can\'t come back from ' + some(stuck) + ' where it walks: they are down a drop it can\'t climb.') + ' <button type="button" data-fix="stuck">Remove them</button></li>';
        }
        $('bot-warnings').innerHTML = html;
    }

    $('bot-warnings').addEventListener('click', function (e) {
        var fix = e.target.closest('[data-fix]');
        if (!fix) return;
        remember();
        (fix.getAttribute('data-fix') === 'lost' ? unreachableWalk() : oneWayWalk()).forEach(function (k) { walk.delete(k); });
        done();
    });

    function changed() {
        $('bot-figure').value = textOf(figure);
        if (document.activeElement !== $('bot-figure-text')) $('bot-figure-text').value = textOf(figure);
        $('bot-startlook').value = head + ',' + body;
        zoomNote();
        warnings();
        preview();
        placeNote();
    }

    // ===== Place: the bot in its room =====
    // The room as the hotel draws it (BotsController.Scene: the renderer builds it from the room's casts), the bot and
    // the room's other bots standing in it, and the floor's tiles on top. Where it can stand and walk is Odin's own
    // rules (bot-walk.js). A room the renderer can't draw gets its floor plan as blocks instead.
    var map = null;    // BotWalk's plan
    var others = [];   // the room's other bots: { name, x, y, walk: Set, image }
    var scene = null;  // the room's picture: { width, height, slices: [{ x, y, z, add, image }] }
    var geo = null;    // where tiles are: { zoom, lift, ox, oy, width, height }
    var mapFor = 0;    // answers for a room chosen before are dropped
    var walk = new Set(($('bot-walkspace').value || '').trim().split(/\s+/).filter(function (t) { return /^\d+,\d+$/.test(t); }));
    var tool = 'stand', grid = true, roomMoved = false;
    var canvas = $('bot-map'), ctx = canvas.getContext('2d'), wrap = canvas.parentElement;
    var key = BotWalk.key;
    var hover = null;  // the tile under the mouse
    var zoom = 0;      // 0 = as big as fits, else screen pixels per hotel pixel
    var spot = function () { return { x: +$('bot-x').value, y: +$('bot-y').value }; };
    var split = function (k) { var c = k.split(','); return { x: +c[0], y: +c[1] }; };

    function loadMap() {
        var token = ++mapFor, id = room().id;
        map = scene = geo = hover = null;
        history = [];
        drawMap();
        fetch(cfg.map + '?roomId=' + id + '&botId=' + cfg.botId, { credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.json() : r.text().then(function (t) { throw new Error(t || 'HTTP ' + r.status); }); })
            .then(function (json) {
                if (token !== mapFor) return;
                map = BotWalk(json);
                others = json.bots.map(function (b) {
                    var o = { name: b.name, x: b.x, y: b.y, walk: new Set((b.walk || '').trim().split(/\s+/)), image: new Image() };
                    o.image.onload = drawMap;
                    o.image.src = cfg.picture + '?id=' + b.id + '&roomId=' + id;
                    return o;
                });
                // a new bot, or one moved to another room, starts on the nearest free tile inside the door
                if ((isNew || roomMoved) && !tileFree(spot().x, spot().y)) nearDoor();
                loadScene(id, token);
                changed();
            })
            .catch(function (err) { if (token === mapFor) { map = null; $('bot-place-note').textContent = 'Couldn\'t load the room\'s floor plan: ' + err.message; } });
    }
    function loadScene(id, token) {
        fetch(cfg.scene + '?roomId=' + id, { credentials: 'same-origin' })
            .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(function (json) {
                return Promise.all(json.slices.map(function (s) {
                    return new Promise(function (done, fail) {
                        var img = new Image();
                        img.onload = function () { s.image = img; delete s.png; done(); };
                        img.onerror = fail;
                        img.src = 'data:image/png;base64,' + s.png;
                    });
                })).then(function () { return json; });
            })
            .then(function (json) {
                if (token !== mapFor) return;
                scene = json;
                geo = { zoom: json.zoom, lift: json.heightFactor, ox: json.offsetX, oy: json.offsetY, width: json.width, height: json.height };
                drawMap();
                showBot();
            })
            .catch(function () {
                if (token !== mapFor) return;
                planGeometry();
                drawMap();
                showBot();
            });
    }
    // without the room's picture: the plan at the room's zoom, with room for the highest floor and a Habbo on it
    function planGeometry() {
        var z = choices && choices.zoom ? choices.zoom : 32, lift = choices && choices.heightFactor ? choices.heightFactor : z / 2;
        var top = Math.max.apply(null, map.tiles.map(function (t) { return t.h; }).concat([0]));
        geo = { zoom: z, lift: lift, ox: 20 + map.rows * z / 2, oy: z * 2 + 20 + top * lift, width: (map.cols + map.rows) * z / 2 + 40, height: (map.cols + map.rows) * z / 4 + z * 2 + 40 + top * lift };
    }

    // ----- rules -----
    function tileAtKey(k) { var c = split(k); return map ? map.tile(c.x, c.y) : null; }
    function isFloor(x, y) { return !!map && !!map.tile(x, y); }
    function tileFree(x, y) { var t = map && map.tile(x, y); return !!t && t.free && !t.water; }
    var reachMemo = { map: null };
    function reachNow() { // { to: tiles it can walk to, back: tiles it can come back from }
        var p = spot();
        if (reachMemo.map !== map || reachMemo.x !== p.x || reachMemo.y !== p.y) reachMemo = { map: map, x: p.x, y: p.y, to: map.reach(p.x, p.y), back: map.from(p.x, p.y) };
        return reachMemo;
    }
    function unreachableWalk() { if (!map) return []; var r = reachNow().to; return Array.from(walk).filter(function (k) { return !(k in r); }); }
    // tiles it walks to but never comes back from (down a drop it can't climb)
    function oneWayWalk() { if (!map) return []; var r = reachNow(); return Array.from(walk).filter(function (k) { return k in r.to && !r.back[k]; }); }
    function taken(x, y) { return others.some(function (b) { return b.x === x && b.y === y; }); }
    function nearDoor() {
        if (!map.door) return;
        var r = map.reach(map.door.x, map.door.y);
        var best = Object.keys(r).filter(function (k) { var t = tileAtKey(k); return !t.door && !t.seat && !taken(t.x, t.y); }).sort(function (a, b) { return r[a] - r[b]; })[0];
        if (!best) return;
        $('bot-x').value = split(best).x; $('bot-y').value = split(best).y;
        walk = new Set([best]);
        saveWalk();
    }

    // ----- drawing -----
    // Room Geometry Class: a tile's left corner, at the middle of its height
    function screen(x, y, h) { return { x: geo.ox + (x - y) * geo.zoom / 2, y: Math.round(geo.oy + (x + y) * geo.zoom / 4 - h * geo.lift) }; }
    function outline(t, grow) {
        var p = screen(t.x, t.y, t.h), w = geo.zoom / 2, q = geo.zoom / 4, g = grow || 0;
        ctx.beginPath(); ctx.moveTo(p.x + g * 2, p.y); ctx.lineTo(p.x + w, p.y - q + g); ctx.lineTo(p.x + 2 * w - g * 2, p.y); ctx.lineTo(p.x + w, p.y + q - g); ctx.closePath();
    }
    function fill(t, colour) { outline(t); ctx.fillStyle = colour; ctx.fill(); }
    function stroke(t, colour, width, grow) { outline(t, grow); ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.stroke(); }
    // Human Class: a Habbo's picture hangs from its tile's point, 8 px below it
    function figureAt(image, x, y, alpha) {
        var t = map.tile(x, y), h = t ? t.h : 0;
        if (!image.complete || !image.naturalWidth) return null;
        var p = screen(x, y, h);
        return { image: image, x: p.x, y: p.y - image.naturalHeight + 8, z: 1000 * (x + y + 1) + 2 + (geo.zoom === 64 ? h * 1000 : 0), alpha: alpha };
    }
    function scaleNow() {
        if (zoom) return zoom;
        var fit = Math.min((wrap.offsetWidth - 2) / geo.width, (parseFloat(getComputedStyle(wrap).maxHeight) - 2) / geo.height);
        return Math.max(1, Math.min(3, Math.floor(fit * 2) / 2));
    }
    function drawMap() {
        if (tab !== 'place') return;
        var dpr = window.devicePixelRatio || 1;
        if (!map || !geo) {
            canvas.width = 300 * dpr; canvas.height = 60 * dpr; canvas.style.width = '300px';
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.fillStyle = '#888'; ctx.font = '12px Verdana, sans-serif'; ctx.fillText('Loading the room…', 10, 30);
            return;
        }
        var s = scaleNow(), cw = Math.round(geo.width * s * dpr), ch = Math.round(geo.height * s * dpr);
        if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; canvas.style.width = cw / dpr + 'px'; }
        $('bot-zoom').textContent = Math.round(s * 100) + '%';
        wrap.classList.toggle('room', !!scene);
        ctx.setTransform(s * dpr, 0, 0, s * dpr, 0, 0);
        ctx.imageSmoothingEnabled = s * dpr % 1 !== 0; // sharp where a hotel pixel is whole screen pixels
        ctx.clearRect(0, 0, geo.width, geo.height);
        var thin = 1 / s, me = spot(), slices = scene ? scene.slices.slice() : [];
        var blit = function (i) {
            ctx.globalCompositeOperation = i.add ? 'lighter' : 'source-over';
            ctx.globalAlpha = i.alpha === undefined ? 1 : i.alpha;
            ctx.drawImage(i.image, i.x, i.y);
            ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
        };
        // the floor and walls: what lies behind a Habbo on any tile
        while (slices.length && slices[0].z <= 1002) blit(slices.shift());
        if (!scene) drawBlocks();

        // the tiles, on the floor: furniture and people stand on them
        var reach = reachNow().to, back = reachNow().back;
        var lit = hover && others.filter(function (b) { return b.x === hover.x && b.y === hover.y; })[0];
        map.tiles.forEach(function (t) {
            var k = key(t.x, t.y);
            if (grid && t.free && !t.water) { // a dark and a light line, one of which shows on any floor
                stroke(t, t.seat ? 'rgba(20, 90, 230, .8)' : 'rgba(0, 0, 0, .3)', thin, thin / 2);
                stroke(t, t.seat ? 'rgba(150, 195, 255, .8)' : 'rgba(255, 255, 255, .35)', thin, thin * 1.5);
            }
            if (t.door) fill(t, 'rgba(40, 180, 90, .55)');
            if (lit && lit.walk.has(k)) fill(t, 'rgba(150, 120, 255, .5)');
            if (walk.has(k)) fill(t, !(k in reach) ? 'rgba(230, 40, 30, .6)' : back[k] ? 'rgba(255, 160, 20, .5)' : 'rgba(225, 70, 200, .5)');
        });
        // furniture and people, back to front
        var people = others.map(function (b) { return figureAt(b.image, b.x, b.y); });
        var ghost = tool === 'stand' && hover && tileFree(hover.x, hover.y) && !(hover.x === me.x && hover.y === me.y) && !taken(hover.x, hover.y);
        people.push(figureAt(botImage, me.x, me.y, ghost ? .45 : 1));
        if (ghost) people.push(figureAt(botImage, hover.x, hover.y, .85));
        people = people.filter(Boolean).sort(function (a, b) { return a.z - b.z; });
        while (slices.length || people.length) blit(people.length && (!slices.length || slices[0].z > people[0].z) ? people.shift() : slices.shift());

        // on top of it all, so nothing it walks on is lost behind a counter
        walk.forEach(function (k) {
            var t = tileAtKey(k);
            if (t) stroke(t, !(k in reach) ? '#e0301f' : back[k] ? 'rgba(255, 170, 40, .85)' : 'rgba(225, 70, 200, .9)', thin, thin);
        });
        if (map.tile(me.x, me.y)) stroke(map.tile(me.x, me.y), '#fff', 3 * thin), stroke(map.tile(me.x, me.y), '#111', 1.4 * thin);
        rectTiles().forEach(function (t) { fill(t, tool === 'erase' ? 'rgba(20, 24, 30, .45)' : 'rgba(255, 160, 20, .45)'); });
        if (hover) stroke(hover, tileFree(hover.x, hover.y) ? '#ffe95c' : '#e0301f', 2 * thin);
        others.forEach(function (b) { label(b.name, b, 'rgba(20, 24, 30, .72)'); });
        placeNote();
    }
    function label(text, at, colour) {
        var t = map.tile(at.x, at.y), p = screen(at.x, at.y, t ? t.h : 0), s = scaleNow(), size = 10 / s;
        ctx.font = size + 'px Verdana, sans-serif';
        var w = ctx.measureText(text).width + 6 / s, x = p.x + geo.zoom / 2 - w / 2, y = p.y + geo.zoom / 4 + 1 / s;
        ctx.fillStyle = colour; ctx.fillRect(x, y, w, size + 4 / s);
        ctx.fillStyle = '#fff'; ctx.fillText(text, x + 3 / s, y + size + .5 / s);
    }
    // the floor plan alone: every tile a block down to the lowest floor, its furniture marked
    function drawBlocks() {
        var low = Math.min.apply(null, map.tiles.map(function (t) { return t.h; })), w = geo.zoom / 2, q = geo.zoom / 4;
        map.tiles.forEach(function (t) {
            var p = screen(t.x, t.y, t.h), drop = (t.h - low) * geo.lift;
            [['#8d8468', 0, 0, w, q], ['#7a7259', w, q, 2 * w, 0]].forEach(function (f) {
                ctx.fillStyle = f[0];
                ctx.beginPath(); ctx.moveTo(p.x + f[1], p.y + f[2]); ctx.lineTo(p.x + f[3], p.y + f[4]); ctx.lineTo(p.x + f[3], p.y + f[4] + drop); ctx.lineTo(p.x + f[1], p.y + f[2] + drop); ctx.closePath(); ctx.fill();
            });
            fill(t, t.seat ? '#7f93b5' : t.free ? '#b3aa89' : '#6d5a44');
        });
    }

    // ----- the mouse -----
    function tileAt(ev) { // the front-most tile whose top holds the point
        if (!map || !geo) return null;
        var r = canvas.getBoundingClientRect(), px = (ev.clientX - r.left) * geo.width / r.width, py = (ev.clientY - r.top) * geo.height / r.height;
        for (var i = map.tiles.length - 1; i >= 0; i--) {
            var t = map.tiles[i], p = screen(t.x, t.y, t.h);
            if (Math.abs(px - p.x - geo.zoom / 2) / (geo.zoom / 2) + Math.abs(py - p.y) / (geo.zoom / 4) <= 1) return t;
        }
        return null;
    }
    var stroking = null; // { erase, from: a Shift-drag's first tile }
    function rectTiles() {
        if (!stroking || !stroking.from || !hover) return [];
        var a = stroking.from, b = hover;
        return map.tiles.filter(function (t) {
            return t.x >= Math.min(a.x, b.x) && t.x <= Math.max(a.x, b.x) && t.y >= Math.min(a.y, b.y) && t.y <= Math.max(a.y, b.y) && (stroking.erase || paintable(t));
        });
    }
    function paintable(t) { return tileFree(t.x, t.y) && (key(t.x, t.y) in reachNow().to); }
    function brush(t) {
        if (!t) return;
        if (stroking.erase) walk.delete(key(t.x, t.y));
        else if (paintable(t)) walk.add(key(t.x, t.y));
        else if (!stroking.told) { stroking.told = true; flash(tileFree(t.x, t.y) ? 'It can\'t get there from where it stands' : 'There\'s furniture there', true); }
    }
    function done() { saveWalk(); drawMap(); warnings(); }
    canvas.addEventListener('contextmenu', function (ev) { if (tool !== 'stand') ev.preventDefault(); });
    canvas.addEventListener('mousedown', function (ev) {
        var t = tileAt(ev);
        if (!t || !geo) return;
        ev.preventDefault();
        if (tool === 'stand') {
            if (ev.button !== 0) return;
            if (!tileFree(t.x, t.y)) return flash('It can\'t stand on furniture', true);
            remember();
            // where it stood is no longer part of its walk, unless it walked there anyway
            if (walk.size === 1) walk.clear();
            $('bot-x').value = t.x; $('bot-y').value = t.y;
            walk.add(key(t.x, t.y));
            return done();
        }
        remember();
        stroking = { erase: tool === 'erase' || ev.button === 2, from: ev.shiftKey ? t : null };
        hover = t;
        if (!stroking.from) brush(t);
        done();
    });
    window.addEventListener('mouseup', function () {
        if (!stroking) return;
        var tiles = rectTiles();
        tiles.forEach(function (t) { if (stroking.erase) walk.delete(key(t.x, t.y)); else walk.add(key(t.x, t.y)); });
        stroking = null;
        if (tiles.length) done(); else drawMap();
    });
    canvas.addEventListener('mousemove', function (ev) {
        if (!map || !geo) return;
        var t = tileAt(ev), tip = $('bot-map-tip'), was = hover;
        hover = t;
        if (t !== was) {
            if (stroking && !stroking.from) { brush(t); saveWalk(); warnings(); }
            drawMap();
        }
        if (!t) { tip.hidden = true; return; }
        if (t !== was || tip.hidden) {
            var bot = others.filter(function (b) { return b.x === t.x && b.y === t.y; })[0];
            tip.textContent = t.x + ',' + t.y + (t.h ? ' · height ' + Math.round(t.h * 100) / 100 : '') + (t.item ? ' · ' + t.item.sprite : '') +
                (t.door ? ' · the door' : '') + (bot ? ' · ' + bot.name + ' stands here (its walk is shown)' : '') +
                (!tileFree(t.x, t.y) ? ' · blocked' : t.seat ? ' · it sits here' : '') +
                (tileFree(t.x, t.y) && !(key(t.x, t.y) in reachNow().to) ? ' · it can\'t get here from where it stands' : '');
        }
        var wr = wrap.getBoundingClientRect(), x = ev.clientX - wr.left + wrap.scrollLeft + 14;
        tip.hidden = false;
        tip.style.left = Math.min(x, wrap.scrollLeft + wrap.clientWidth - tip.offsetWidth - 4) + 'px';
        tip.style.top = (ev.clientY - wr.top + wrap.scrollTop + 16) + 'px';
    });
    canvas.addEventListener('mouseleave', function () { $('bot-map-tip').hidden = true; hover = null; drawMap(); });

    // ----- zoom, undo and the buttons -----
    function showBot() { // the bot in the middle of what is seen
        var t = map && geo && map.tile(spot().x, spot().y);
        if (!t || tab !== 'place') return;
        var p = screen(t.x, t.y, t.h), s = scaleNow();
        wrap.scrollLeft = (p.x + geo.zoom / 2) * s - wrap.clientWidth / 2;
        wrap.scrollTop = (p.y - geo.zoom / 2) * s - wrap.clientHeight / 2;
    }
    function zoomBy(by) { if (!geo) return; zoom = by ? Math.max(1, Math.min(4, Math.round((scaleNow() + by) * 2) / 2)) : 0; drawMap(); showBot(); }
    $('bot-zoom-in').addEventListener('click', function () { zoomBy(.5); });
    $('bot-zoom-out').addEventListener('click', function () { zoomBy(-.5); });
    $('bot-zoom').addEventListener('click', function () { zoomBy(0); });
    window.addEventListener('resize', drawMap);
    var history = [];
    function remember() {
        history.push({ x: $('bot-x').value, y: $('bot-y').value, walk: Array.from(walk) });
        if (history.length > 50) history.shift();
        $('bot-undo').disabled = false;
    }
    function undo() {
        var same = function (h) { return h.x === $('bot-x').value && h.y === $('bot-y').value && h.walk.join(' ') === Array.from(walk).join(' '); };
        var h = history.pop();
        while (h && same(h)) h = history.pop(); // a stroke that changed nothing
        $('bot-undo').disabled = !history.length;
        if (!h) return;
        $('bot-x').value = h.x; $('bot-y').value = h.y;
        walk = new Set(h.walk);
        done();
    }
    $('bot-undo').addEventListener('click', undo);
    document.addEventListener('keydown', function (e) {
        if (tab !== 'place' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'z' || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
        e.preventDefault();
        undo();
    });
    $('bot-tools').addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (!b) return;
        if (b.hasAttribute('data-tool')) {
            tool = b.getAttribute('data-tool');
            document.querySelectorAll('#bot-tools [data-tool]').forEach(function (x) { x.classList.toggle('on', x === b); });
            placeNote();
        } else if (b.hasAttribute('data-radius') && map) {
            // every free tile within n steps of where it stands, that it can come back from; no seats, not the door
            remember();
            var p = spot(), back = reachNow().back;
            walk = new Set(Object.keys(map.reach(p.x, p.y, +b.getAttribute('data-radius'))).filter(function (k) {
                var t = tileAtKey(k);
                return (t.x === p.x && t.y === p.y) || (!t.seat && !t.door && back[k]);
            }));
            done();
        }
    });
    $('bot-walk-clear').addEventListener('click', function () { remember(); walk = new Set([key(spot().x, spot().y)]); done(); });
    $('bot-grid').addEventListener('change', function () { grid = this.checked; drawMap(); });
    function saveWalk() { $('bot-walkspace').value = Array.from(walk).join(' '); }
    function placeNote() {
        var t = map && map.tile(spot().x, spot().y);
        $('bot-place-note').textContent = 'Stands on ' + spot().x + ',' + spot().y + (t && t.h ? ' (height ' + Math.round(t.h * 100) / 100 + ')' : '') +
            ' · walks on ' + walk.size + ' tile' + (walk.size === 1 ? '' : 's') +
            (tool === 'stand' ? ' · click a tile to move it there' : ' · drag to ' + tool + ', Shift-drag for a whole area' + (tool === 'paint' ? ', right button erases' : ''));
    }

    // ===== Talk: chat bubbles =====
    var MODES = ['', 'SHOUT', 'WHISPER'];
    var MODE_LABEL = { '': 'says', SHOUT: 'shouts', WHISPER: 'whispers' };
    var chats = [];
    // %drink% in a serving line, as the hotel fills it in (the drink held in the preview, else its first drink)
    function filled(text) {
        var d = holding || drinks()[0] || 'Vand';
        return text.replace(/%lowercaseDrink%/g, d.toLowerCase()).replace(/%drink%/g, d);
    }
    document.querySelectorAll('.be-chat[data-for]').forEach(function (box) {
        var hidden = $(box.getAttribute('data-for'));
        var raw = hidden.value || '';
        var ai = raw.indexOf('_AI_') >= 0;
        var lines = raw.replace('_AI_', '').split('|').map(function (l) {
            // "text#SHOUT" / "#WHISPER" / "#CHAT" (Odin's BotSpeech); any other # is part of the text
            var hash = l.lastIndexOf('#'), tag = hash > 0 ? l.slice(hash + 1).trim().toUpperCase() : '';
            var known = tag === 'SHOUT' || tag === 'WHISPER' || tag === 'CHAT';
            return { text: (known ? l.slice(0, hash) : l).trim(), mode: tag === 'SHOUT' || tag === 'WHISPER' ? tag : '' };
        }).filter(function (l) { return l.text; });
        box.innerHTML = '<div class="be-chat-head"><span class="be-label">' + esc(box.getAttribute('data-title')) + '</span>' +
            (box.getAttribute('data-ai') ? '<label class="be-check" title="With this on the hotel says none of these lines itself (_AI_): the AI answers instead. The lines are kept."><input type="checkbox" class="be-ai"' + (ai ? ' checked' : '') + '> the AI answers instead</label>' : '') +
            '</div><p class="be-hint">' + esc(box.getAttribute('data-hint')) + '</p><div class="be-bubbles"></div>' +
            '<div class="be-say"><input type="text" maxlength="200" placeholder="Type a line and press Enter"><select>' + MODES.map(function (m) { return '<option value="' + m + '">' + MODE_LABEL[m] + '</option>'; }).join('') + '</select>' +
            (box.getAttribute('data-drink') ? '<button type="button" class="be-insert" title="Where the drink\'s name goes">+ %drink%</button>' : '') + '<button type="button" class="be-add">Add</button></div>';
        var list = box.querySelector('.be-bubbles'), input = box.querySelector('.be-say input'), modeSel = box.querySelector('.be-say select');
        var aiBox = box.querySelector('.be-ai');
        function save() {
            hidden.value = (aiBox && aiBox.checked ? '_AI_' : '') + lines.map(function (l) { return l.text.replace(/[|#]/g, '') + (l.mode ? '#' + l.mode : ''); }).join('|');
        }
        function render() {
            list.innerHTML = lines.map(function (l, i) {
                return '<div class="be-line ' + (l.mode || 'say').toLowerCase() + '" data-i="' + i + '"><span class="be-line-text" contenteditable="true" spellcheck="true">' + esc(l.text) + '</span>' +
                    '<span class="be-line-tools"><button type="button" data-act="mode" title="Say, shout or whisper">' + MODE_LABEL[l.mode] + '</button><button type="button" data-act="show" title="Show it above the bot">▶</button><button type="button" data-act="del" title="Remove">×</button></span></div>';
            }).join('') || '<p class="be-hint be-empty">No lines yet.</p>';
        }
        function add() {
            var text = input.value.replace(/[|#]/g, '').trim();
            if (!text) return;
            lines.push({ text: text, mode: modeSel.value });
            input.value = '';
            save(); render();
            sayIt(text, modeSel.value);
        }
        box.querySelector('.be-say .be-add').addEventListener('click', add);
        var insert = box.querySelector('.be-insert');
        if (insert) insert.addEventListener('click', function () {
            var at = input.selectionStart == null ? input.value.length : input.selectionStart;
            input.value = input.value.slice(0, at) + '%drink%' + input.value.slice(input.selectionEnd == null ? at : input.selectionEnd);
            input.focus();
            input.selectionStart = input.selectionEnd = at + 7;
        });
        function sayIt(text, mode) { bubble(box.getAttribute('data-drink') ? filled(text) : text, mode); }
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        list.addEventListener('click', function (e) {
            var b = e.target.closest('button[data-act]');
            if (!b) return;
            var i = +b.closest('.be-line').getAttribute('data-i'), act = b.getAttribute('data-act');
            if (act === 'del') lines.splice(i, 1);
            else if (act === 'mode') lines[i].mode = MODES[(MODES.indexOf(lines[i].mode) + 1) % MODES.length];
            if (act === 'show') return sayIt(lines[i].text, lines[i].mode);
            save(); render();
        });
        list.addEventListener('input', function (e) {
            var el = e.target.closest('.be-line');
            if (!el) return;
            lines[+el.getAttribute('data-i')].text = el.querySelector('.be-line-text').textContent.replace(/[|#]/g, '').trim();
            save();
        });
        list.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.classList.contains('be-line-text')) { e.preventDefault(); e.target.blur(); } });
        if (aiBox) aiBox.addEventListener('change', save);
        render();
        chats.push({ lines: function () { return box.getAttribute('data-drink') ? lines.map(function (l) { return { text: filled(l.text), mode: l.mode }; }) : lines; }, title: box.getAttribute('data-title'), ai: function () { return !!(aiBox && aiBox.checked); } });
    });

    // drinks: names. One the hotel has a hand item for (handitemN) is drawn as that item.
    var HAND = cfg.handItems || {};
    function handItemOf(name) {
        var n = String(name || '').trim().toLowerCase();
        for (var k in HAND) if (HAND[k].toLowerCase() === n) return +k;
        return 0;
    }
    function drinks() { return ($('bot-handitems').value || '').split(',').map(function (d) { return d.trim(); }).filter(Boolean); }
    var holding = '';
    function showDrinks() {
        var list = drinks();
        $('bot-drink-list').innerHTML = list.map(function (d, i) {
            var item = handItemOf(d);
            return '<span class="be-drink' + (d === holding ? ' on' : '') + '" title="' + (item ? 'Hand item ' + item : 'Not one of the hotel\'s hand items: Habbos get a drink called ' + esc(d) + ', which the hotel has no picture of') + '">' +
                esc(d) + (item ? '' : ' <small>(no picture)</small>') +
                '<button type="button" data-hold="' + i + '" title="Hold it in the preview">✋</button><button type="button" data-rm="' + i + '" title="Remove">×</button></span>';
        }).join('') || '<span class="be-hint">None: it serves nothing.</span>';
        $('bot-carry').innerHTML = '<option value="">no drink</option>' + list.map(function (d) { return '<option' + (d === holding ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('');
        $('bot-handitem-chips').innerHTML = Object.keys(HAND).length ? '<span class="be-hint">The hotel\'s hand items:</span> ' + Object.keys(HAND).map(function (k) {
            var has = list.some(function (d) { return d.toLowerCase() === HAND[k].toLowerCase(); });
            return '<button type="button" class="be-chip' + (has ? ' on' : '') + '" data-add="' + esc(HAND[k]) + '" title="Hand item ' + k + '">' + esc(HAND[k]) + '</button>';
        }).join('') : '';
    }
    function hold(name) { holding = name || ''; drink = handItemOf(holding); showDrinks(); preview(); }
    $('bot-carry').addEventListener('change', function () { hold(this.value); });
    $('bot-drink-list').addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (!b) return;
        var list = drinks();
        if (b.hasAttribute('data-hold')) return hold(list[+b.getAttribute('data-hold')]);
        var gone = list.splice(+b.getAttribute('data-rm'), 1)[0];
        $('bot-handitems').value = list.join(',');
        if (gone === holding) hold(''); else showDrinks();
    });
    function addDrink(name) {
        name = String(name || '').replace(/[,|#]/g, '').replace(/\s+/g, ' ').trim();
        if (!name) return $('bot-drink-new').focus();
        var list = drinks();
        if (list.some(function (d) { return d.toLowerCase() === name.toLowerCase(); })) return hold(name);
        if ((list.concat(name)).join(',').length > 50) return flash('The drinks are at most 50 characters together', true);
        list.push(name);
        $('bot-handitems').value = list.join(',');
        $('bot-drink-new').value = '';
        hold(name);
    }
    $('bot-drink-add').addEventListener('click', function () { addDrink($('bot-drink-new').value); });
    $('bot-drink-new').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addDrink(this.value); } });
    $('bot-handitem-chips').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-add]');
        if (!b) return;
        var name = b.getAttribute('data-add'), list = drinks();
        var at = list.findIndex(function (d) { return d.toLowerCase() === name.toLowerCase(); });
        if (at >= 0) { list.splice(at, 1); $('bot-handitems').value = list.join(','); if (holding.toLowerCase() === name.toLowerCase()) hold(''); else showDrinks(); }
        else addDrink(name);
    });

    // ===== Details: what it all adds up to =====
    function summary() {
        var parts = [
            ['Name', $('bot-name').value.trim() || '(no name yet)'],
            ['Room', room().name],
            ['Stands on', $('bot-x').value + ',' + $('bot-y').value + ', facing ' + body + ', walks on ' + walk.size + ' tiles'],
        ];
        chats.forEach(function (c) { parts.push([c.title, c.ai() ? 'the AI answers (' + c.lines().length + ' lines to start from)' : c.lines().length + ' line' + (c.lines().length === 1 ? '' : 's')]); });
        parts.push(['Drinks', drinks().join(', ') || 'none']);
        $('bot-summary').innerHTML = '<table>' + parts.map(function (p) { return '<tr><th>' + esc(p[0]) + '</th><td>' + esc(p[1]) + '</td></tr>'; }).join('') + '</table>';
    }

    // ===== save =====
    $('bot-form').addEventListener('submit', function (e) {
        saveWalk();
        if (!$('bot-name').value.trim()) { e.preventDefault(); showTab('details'); $('bot-name').focus(); return flash('Give it a name first', true); }
        if (map && !tileFree(+$('bot-x').value, +$('bot-y').value)) { e.preventDefault(); showTab('place'); return flash('Pick where it stands first', true); }
    });
    $('bot-room').addEventListener('change', function () { roomMoved = true; loadParts(); loadMap(); });

    // ===== start =====
    figure = parseFigure($('bot-figure').value);
    sleevesFollow = (get('ls') || [])[2] === (get('ch') || [])[2];
    showDrinks();
    showTab('look');
    changed();
    loadParts();
    loadMap();
    if (isNew) $('bot-name').focus();
})();
