-- Retention deletes records by segment. SQLite also uses this child-key index
-- for ON DELETE CASCADE when a segment's artifact row is removed. Without it,
-- every expired segment scans all of the user's packet history on the shared
-- database thread, blocking monitor reads and terminal selection.
CREATE INDEX packets_by_segment ON packet_entries(user_id,segment_id);
