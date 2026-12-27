ALTER TABLE room_type DROP CONSTRAINT room_type_capacity_check;
ALTER TABLE room_type ADD CHECK (capacity > 0);
ALTER TABLE room ADD COLUMN exclusive_rent_paise bigint CHECK (exclusive_rent_paise >= 0);
ALTER TABLE room ADD CHECK (capacity <= 3 OR rent_override_paise IS NOT NULL);

-- A shared stay claims its bed ID. An exclusive stay claims the entire room's ID range.
ALTER TABLE bed ADD UNIQUE (id, room_id);
ALTER TABLE occupancy ADD COLUMN reserved_room_id bigint;
ALTER TABLE occupancy ADD COLUMN exclusive boolean NOT NULL DEFAULT false;
UPDATE occupancy o SET reserved_room_id=b.room_id FROM bed b WHERE b.id=o.bed_id;
ALTER TABLE occupancy ALTER COLUMN reserved_room_id SET NOT NULL;
ALTER TABLE occupancy ADD FOREIGN KEY (bed_id,reserved_room_id) REFERENCES bed(id,room_id);

CREATE FUNCTION set_reserved_room() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    SELECT room_id INTO NEW.reserved_room_id FROM bed WHERE id=NEW.bed_id;
    RETURN NEW;
END;
$$;
CREATE TRIGGER assign_room BEFORE INSERT OR UPDATE OF bed_id ON occupancy
FOR EACH ROW EXECUTE FUNCTION set_reserved_room();

ALTER TABLE occupancy DROP CONSTRAINT distinct_beds;
ALTER TABLE occupancy ADD CONSTRAINT distinct_beds EXCLUDE USING gist (
    reserved_room_id WITH =,
    (CASE WHEN exclusive THEN int8range(NULL,NULL) ELSE int8range(bed_id,bed_id,'[]') END) WITH &&,
    daterange(starts_on,ends_on,'[)') WITH &&
) DEFERRABLE;
