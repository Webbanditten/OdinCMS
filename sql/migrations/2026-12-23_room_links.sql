-- =====================================================================
-- RELEASE MIGRATION - 2026-12-23
-- Links to rooms: one form, /client?room=ID (Helpers/RoomLink.cs)
-- =====================================================================
-- Before: /client?forwardId=1&roomId=1001 for the public room 1 (some written without the 1000, which never worked) and
-- /client?forwardId=2&roomId=ID for a private room, with class="roomForward" data-roomid data-type on the link.
--
-- Run it with (or after) the CMS that knows the new form; that CMS still opens the old one, so nothing breaks in between.
-- Fully idempotent. Rollback: the old CMS opens the hotel without going to the room from a new link, so restore
-- cms_containers.text and cms_promos.link1_href/link2_href from the dump taken before.
-- =====================================================================

-- a public room's number, 1001 -> room=001 -> room=1; then every other old link
UPDATE cms_containers SET text = REGEXP_REPLACE(text, 'client\\?forwardId=1(&amp;|&)roomId=1([0-9]{3})(?![0-9])', 'client?room=\\2') WHERE text LIKE '%client?forwardId=%';
UPDATE cms_containers SET text = REGEXP_REPLACE(text, 'client\\?room=0+([1-9])', 'client?room=\\1') WHERE text LIKE '%client?room=0%';
UPDATE cms_containers SET text = REGEXP_REPLACE(text, 'client\\?forwardId=[12](&amp;|&)roomId=([0-9]+)', 'client?room=\\2') WHERE text LIKE '%client?forwardId=%';
-- the attributes the link no longer needs
UPDATE cms_containers SET text = REGEXP_REPLACE(text, ' (class="roomForward"|data-roomid="[0-9]+"|data-type="(public|private)")', '') WHERE text LIKE '%class="roomForward"%';

-- help/experts: the link reads "Gå til Lobbyen", but its number was Røverhulen's (and never worked)
UPDATE cms_containers SET text = REPLACE(text, 'href="/client?room=46" target="client"> G&aring; til Lobbyen', 'href="/client?room=1" target="client"> G&aring; til Lobbyen') WHERE id = 117;

UPDATE cms_promos SET link1_href = REGEXP_REPLACE(REGEXP_REPLACE(REGEXP_REPLACE(link1_href, 'client\\?forwardId=1&roomId=1([0-9]{3})(?![0-9])', 'client?room=\\1'), 'client\\?room=0+([1-9])', 'client?room=\\1'), 'client\\?forwardId=[12]&roomId=([0-9]+)', 'client?room=\\1') WHERE link1_href LIKE '%client?%';
UPDATE cms_promos SET link2_href = REGEXP_REPLACE(REGEXP_REPLACE(REGEXP_REPLACE(link2_href, 'client\\?forwardId=1&roomId=1([0-9]{3})(?![0-9])', 'client?room=\\1'), 'client\\?room=0+([1-9])', 'client?room=\\1'), 'client\\?forwardId=[12]&roomId=([0-9]+)', 'client?room=\\1') WHERE link2_href LIKE '%client?%';
