begin;

insert into escen.people (id, firstname, lastname)
values (
  'ec78ac21-1970-43bd-9501-8708d856db21',
  'ESCEN',
  'Synchronisation Teams'
);

insert into escen.accounts (id, person_id, active, reason)
values (
  '08e30f56-efb1-4da8-92cb-a1c17b899597',
  'ec78ac21-1970-43bd-9501-8708d856db21',
  false,
  'Identité technique pour le rattachement automatique des enregistrements Teams.'
);

commit;
