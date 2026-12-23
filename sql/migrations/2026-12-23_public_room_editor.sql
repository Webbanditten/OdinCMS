-- =====================================================================
-- RELEASE MIGRATION - 2026-12-23
-- Housekeeping > Room editor: a public room's furniture before each save
-- =====================================================================
-- cms_public_room_versions: one row per save that changed furniture (RoomEditorController), the public_items rows of the
-- room as they were, as JSON. The oldest row of a room is its original furniture.
--
-- Fully idempotent. Rollback: DROP TABLE cms_public_room_versions; (the furniture itself is in public_items)
-- =====================================================================

CREATE TABLE IF NOT EXISTS `cms_public_room_versions` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `room_model` VARCHAR(255) NOT NULL,
    `user_id` INT NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `summary` VARCHAR(255) NOT NULL DEFAULT '',
    `items` LONGTEXT NOT NULL,
    PRIMARY KEY (`id`),
    KEY `cms_public_room_versions_room` (`room_model`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
