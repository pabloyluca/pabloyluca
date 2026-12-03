-- Some earlier versions passed serialized JSON to the PostgreSQL JSON serializer.
-- Recover that object and guard the singleton used by checkout and the kitchen.
update store_settings
set value = (value #>> '{}')::jsonb
where jsonb_typeof(value) = 'string';
alter table store_settings add constraint store_settings_value_object
  check (jsonb_typeof(value) = 'object');
