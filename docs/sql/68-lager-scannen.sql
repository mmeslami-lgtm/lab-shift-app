-- 68 – Lager Stufe 2: Scannen, mehrere Hauptlagerplätze, Einheit je Barcode (28.11.2026)
-- Wünsche: „In den Einstellungen festlegen, wie viele Hauptlagerplätze ein Artikel hat“; beim Scannen soll ein
-- Karton-Barcode einen Karton und ein Vial-Barcode ein Vial vorschlagen; Ausgang-Einheit je Artikel einstellbar.
--  * inv_item_places.is_main: weiterer Hauptlagerplatz (mit eigener Mindest-/Zielmenge). Der erste bleibt inv_items.main_location_id.
--    Die Einlagerliste füllt die Hauptlagerplätze bis zur Zielmenge (in Laufweg-Reihenfolge), der Rest geht an den ersten.
--  * inv_codes.unit: 'pack' | 'content' | null (null = wie beim Artikel eingestellt)
--  * inv_items.out_unit: Vorschlag beim Ausgang für „Beides“ ('pack' | 'content')

alter table inv_item_places add column if not exists is_main boolean not null default false;
alter table inv_codes add column if not exists unit text check (unit is null or unit in ('pack', 'content'));
alter table inv_items add column if not exists out_unit text not null default 'content' check (out_unit in ('pack', 'content'));
