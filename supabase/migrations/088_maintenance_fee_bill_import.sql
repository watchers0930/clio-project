create or replace function public.import_maintenance_fee_bill(p_month text, p_user uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  x jsonb; y jsonb; current_item public.maintenance_fee_items%rowtype;
  current_entry public.maintenance_fee_entries%rowtype;
  refs jsonb := '{}'::jsonb; new_id uuid; target_id uuid;
  next_order integer; renamed integer := 0; inserted integer := 0; updated integer := 0;
  candidate_name text; candidate_id uuid;
begin
  lock table public.maintenance_fee_items in share row exclusive mode;
  -- Prevent concurrent inserts of a previously absent (item, month) after the snapshot check.
  lock table public.maintenance_fee_entries in share row exclusive mode;
  for x in select value from jsonb_array_elements(p_payload->'expected_items') loop
    select * into current_item from public.maintenance_fee_items where id = (x->>'id')::uuid for update;
    if not found or not current_item.is_active or current_item.updated_at is distinct from (x->>'updated_at')::timestamptz or current_item.tax_type is distinct from x->>'tax_type' then
      raise exception 'item changed' using errcode = 'MF002';
    end if;
  end loop;
  for x in select value from jsonb_array_elements(p_payload->'expected_entries') loop
    select * into current_entry from public.maintenance_fee_entries where item_id = (x->>'item_id')::uuid and month = p_month for update;
    if (found and (x->>'updated_at' is null or current_entry.updated_at is distinct from (x->>'updated_at')::timestamptz)) or (not found and x->>'updated_at' is not null) then
      raise exception 'entry changed' using errcode = 'MF001';
    end if;
  end loop;
  -- 저장 후 그 달 합계 = 고지서 총액: 고지서 행에 연결되지 않은 이번 달 기록이 있으면 거부
  if exists (
    select 1 from public.maintenance_fee_entries e
    where e.month = p_month
      and e.item_id not in (select (z->>'item_id')::uuid from jsonb_array_elements(p_payload->'expected_entries') z)
  ) then
    raise exception 'untouched entry' using errcode = 'MF005';
  end if;
  if (select count(*) from public.maintenance_fee_items) + jsonb_array_length(p_payload->'new_items') > 200 then
    raise exception 'item limit' using errcode = 'MF003';
  end if;
  for x in select value from jsonb_array_elements((p_payload->'new_items') || (p_payload->'renames')) loop
    candidate_name := x->>'name'; candidate_id := (x->>'id')::uuid;
    if exists (select 1 from public.maintenance_fee_items i where i.id is distinct from candidate_id and regexp_replace(btrim(i.name), '\s', '', 'g') = regexp_replace(btrim(candidate_name), '\s', '', 'g')) then
      raise exception 'duplicate name' using errcode = 'MF004';
    end if;
    for y in select value from jsonb_array_elements((p_payload->'new_items') || (p_payload->'renames')) loop
      if x is distinct from y and regexp_replace(btrim(y->>'name'), '\s', '', 'g') = regexp_replace(btrim(candidate_name), '\s', '', 'g') then
        raise exception 'duplicate name' using errcode = 'MF004';
      end if;
    end loop;
  end loop;
  for x in select value from jsonb_array_elements(p_payload->'renames') loop
    update public.maintenance_fee_items set name = x->>'name' where id = (x->>'id')::uuid and name is distinct from x->>'name';
    if found then renamed := renamed + 1; end if;
  end loop;
  select coalesce(max(sort_order), -1) + 1 into next_order from public.maintenance_fee_items;
  for x in select value from jsonb_array_elements(p_payload->'new_items') loop
    insert into public.maintenance_fee_items(name, tax_type, sort_order, created_by) values (x->>'name', x->>'tax_type', next_order, p_user) returning id into new_id;
    refs := refs || jsonb_build_object(x->>'ref', new_id); next_order := next_order + 1;
  end loop;
  for x in select value from jsonb_array_elements(p_payload->'entries') loop
    target_id := coalesce((x->'item'->>'id')::uuid, (refs->>(x->'item'->>'ref'))::uuid);
    update public.maintenance_fee_entries set usage = (x->>'usage')::numeric, unit_price = null, amount = (x->>'amount')::numeric, amount_overridden = false, updated_by = p_user where item_id = target_id and month = p_month;
    if found then updated := updated + 1;
    else
      insert into public.maintenance_fee_entries(item_id, month, usage, unit_price, amount, amount_overridden, created_by, updated_by) values (target_id, p_month, (x->>'usage')::numeric, null, (x->>'amount')::numeric, false, p_user, p_user);
      inserted := inserted + 1;
    end if;
  end loop;
  return jsonb_build_object('created_item_ids', refs, 'renamed', renamed, 'inserted', inserted, 'updated', updated);
end;
$$;
revoke all on function public.import_maintenance_fee_bill(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.import_maintenance_fee_bill(text, uuid, jsonb) to service_role;
