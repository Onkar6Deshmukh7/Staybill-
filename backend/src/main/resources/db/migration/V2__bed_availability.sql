ALTER TABLE bed ADD COLUMN enabled boolean NOT NULL DEFAULT true;
CREATE INDEX active_stay_by_bed ON occupancy (bed_id) WHERE ends_on IS NULL;
