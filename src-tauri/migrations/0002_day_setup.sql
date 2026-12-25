-- Version 2: the gear of one training day where the player says it wasn't the default setup.
ALTER TABLE days ADD COLUMN setup TEXT NOT NULL DEFAULT '{}';  -- JSON: any of { mouse, mousepad, sensitivity, dpi, fov, notes }
