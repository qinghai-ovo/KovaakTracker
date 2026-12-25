-- Version 3: runs the player restarted before the end, as the stats file says.
ALTER TABLE runs ADD COLUMN restarted INTEGER NOT NULL DEFAULT 0 CHECK (restarted IN (0, 1));
-- Files read before had their runs stored without it. Forgetting how they looked makes the next
-- import read each of them once more.
UPDATE import_files SET size = NULL, mtime = NULL;
