-- 89 · Lager: Scannen und Bestellung getrennt (12.12.2026)
-- Wunsch: Beim Scannen weiß man oft nicht, zu welcher Bestellung die Ware gehört (Lieferschein kommt später,
-- Daueraufträge). Darum schließt ein freier Wareneingang KEINE Bestellung mehr automatisch.
-- Wenn der Lieferschein da ist, ordnet die Leitung/das Büro die gescannten Eingänge der Bestellung zu
-- (inv_link_moves) – ohne dass der Bestand ein zweites Mal steigt.

-- 1) Freier Wareneingang berührt keine Bestellung mehr
drop trigger if exists trg_inv_orders_close on inv_moves;

-- 2) Gescannte Eingänge einer Bestellung zuordnen
create or replace function inv_link_moves(p_order uuid, p_moves uuid[], p_delivery text default null, p_close boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o inv_orders; it inv_items; f numeric; n int; s numeric; got numeric; last_mv uuid; last_at timestamptz;
  d text := nullif(btrim(coalesce(p_delivery, '')), '');
begin
  select * into o from inv_orders where id = p_order for update;
  if o.id is null or not is_inv_manager(o.org_id) then raise exception 'Keine Berechtigung'; end if;
  if o.closed_at is not null then raise exception 'inv_order_closed'; end if;
  if d is not null and length(d) > 120 then raise exception 'inv_qty'; end if;
  if coalesce(array_length(p_moves, 1), 0) = 0 then raise exception 'inv_no_moves'; end if;
  select * into it from inv_items where id = o.item_id;
  f := case when it.unit_mode = 'both' and coalesce(it.pack_size, 0) > 0 then it.pack_size else 1 end;
  -- nur eigene, nicht stornierte, noch nicht zugeordnete Eingänge desselben Artikels
  select count(*), coalesce(sum(qty), 0) into n, s from inv_moves
    where id = any(p_moves) and org_id = o.org_id and kind = 'in' and item_id = o.item_id and voided_at is null and order_id is null;
  if n <> (select count(distinct x) from unnest(p_moves) x) then raise exception 'inv_moves_invalid'; end if;
  update inv_moves set order_id = o.id, delivery_note = coalesce(d, delivery_note) where id = any(p_moves);
  select id, at into last_mv, last_at from inv_moves where id = any(p_moves) order by at desc, id desc limit 1;
  got := coalesce(o.received_qty, 0) + round(s / f, 3);
  update inv_orders set received_qty = got, received_at = last_at, received_move = last_mv,
    delivery_note = coalesce(d, delivery_note),
    supplier_id = coalesce(supplier_id, (select supplier_id from inv_moves where id = last_mv)),
    closed_at = case when p_close or (qty is not null and got >= qty) then now() end,
    closed_reason = case when p_close or (qty is not null and got >= qty) then 'received' end
    where id = o.id;
  return jsonb_build_object('ok', true, 'received', got, 'closed', p_close or (o.qty is not null and got >= o.qty));
end $$;
revoke all on function inv_link_moves(uuid, uuid[], text, boolean) from public, anon;
grant execute on function inv_link_moves(uuid, uuid[], text, boolean) to authenticated;
