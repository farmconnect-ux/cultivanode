-- CultivaNode FIE audit 26 Nov, PR-4: PR #23 memory follow-ups.
--
-- Forward-only. farm_memory_items has 0 rows in Production, so the constraint swap is cheap.
--
-- 1. Deleting a memory now redacts title, structured_content and the embedding (and its model/version),
--    not only the lifecycle flag (NDPA 2023 erasure).
-- 2. idempotency_key is unique per author (created_by, idempotency_key) instead of globally, and
--    create_farm_memory_item looks the key up for the caller only. A global key let one user probe for, or
--    block, another user's keys.
-- 3. The source-reference validator only accepts a marketplace order on a farm-scoped memory when the order
--    is bound to that farm (the farm's organisation bought it, or the farm owner bought it personally).
--
-- Function bodies are copied from 20261122000000 / 20261122050000 with only the changes above.

------------------------------------------------------------------------------------------------
-- 1. Scoped idempotency
------------------------------------------------------------------------------------------------
-- Drop whatever unique constraint sits on idempotency_key alone (auto-named by the inline "unique").
do $$
declare
  v_name text;
begin
  for v_name in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.farm_memory_items'::regclass
       and c.contype = 'u'
       and c.conkey = array[(
         select a.attnum from pg_attribute a
          where a.attrelid = 'public.farm_memory_items'::regclass and a.attname = 'idempotency_key'
       )]::smallint[]
  loop
    execute format('alter table public.farm_memory_items drop constraint %I', v_name);
  end loop;
end;
$$;
create unique index if not exists farm_memory_items_creator_idempotency_key_uidx
  on public.farm_memory_items (created_by, idempotency_key)
  where idempotency_key is not null;

create or replace function public.create_farm_memory_item(
  p_memory_scope text,
  p_farm_id uuid,
  p_category text,
  p_memory_type text,
  p_title text,
  p_structured_content jsonb,
  p_source_kind text,
  p_source_refs jsonb default '[]'::jsonb,
  p_confidence numeric default 0.500,
  p_sync_state text default 'synced',
  p_idempotency_key text default null,
  p_expires_at timestamptz default null,
  p_embedding extensions.vector(1536) default null,
  p_embedding_model text default null,
  p_embedding_version text default null,
  p_request_confirm boolean default false,
  p_trace_id uuid default null
)
returns public.farm_memory_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.farm_memory_items%rowtype;
  v_row public.farm_memory_items%rowtype;
  v_lifecycle text;
  v_verification text;
  v_confirmed_by uuid := null;
  v_confirmed_at timestamptz := null;
  v_profile_id uuid := null;
  v_trace_id uuid := coalesce(p_trace_id, gen_random_uuid());
  v_audit_refs jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not private.account_active(v_uid) then
    raise exception 'Active account required.' using errcode = '42501';
  end if;

  if not private.has_ai_intelligence_consent(v_uid) then
    raise exception 'AI intelligence consent is required.' using errcode = '42501';
  end if;

  if p_idempotency_key is not null and trim(p_idempotency_key) <> '' then
    select * into v_existing
      from public.farm_memory_items
     where created_by = v_uid
       and idempotency_key = trim(p_idempotency_key);
    if found then
      if (v_existing.memory_scope = 'farm' and not private.can_edit_farm(v_existing.farm_id))
         or (v_existing.memory_scope = 'profile' and v_existing.profile_id <> v_uid) then
        raise exception 'Idempotency key belongs to an inaccessible scope.' using errcode = '42501';
      end if;
      return v_existing;
    end if;
  end if;

  if p_memory_scope = 'farm' then
    if p_farm_id is null then
      raise exception 'farm_id is required for farm-scoped memory.' using errcode = '22023';
    end if;
    if not private.can_edit_farm(p_farm_id) then
      raise exception 'Permission denied: cannot write memory for this farm.' using errcode = '42501';
    end if;
    v_profile_id := null;
  elsif p_memory_scope = 'profile' then
    if p_farm_id is not null then
      raise exception 'farm_id must be null for profile-scoped memory.' using errcode = '22023';
    end if;
    if p_category <> 'preference' then
      raise exception 'Profile-scoped memory only permits category=preference.' using errcode = '22023';
    end if;
    v_profile_id := v_uid;
  else
    raise exception 'Invalid memory_scope.' using errcode = '22023';
  end if;

  if p_sync_state = 'awaiting_sync' then
    v_lifecycle := 'awaiting_confirmation';
    v_verification := 'provisional';
  elsif p_source_kind = 'ai_inferred' then
    v_lifecycle := 'proposed';
    v_verification := 'provisional';
  elsif p_request_confirm and p_source_kind in ('farmer_explicit', 'farm_record') then
    v_lifecycle := 'confirmed';
    v_verification := 'confirmed';
    v_confirmed_by := v_uid;
    v_confirmed_at := clock_timestamp();
  else
    v_lifecycle := 'awaiting_confirmation';
    v_verification := 'provisional';
  end if;

  insert into public.farm_memory_items (
    memory_scope, farm_id, profile_id, category, memory_type, title,
    structured_content, source_kind, source_refs, lifecycle_status,
    verification_status, confidence, sync_state, idempotency_key,
    consent_verified_at, created_by, confirmed_by, confirmed_at, updated_by,
    expires_at, embedding, embedding_model, embedding_version
  )
  values (
    p_memory_scope, p_farm_id, v_profile_id, p_category, trim(p_memory_type), trim(p_title),
    coalesce(p_structured_content, '{}'::jsonb), p_source_kind, coalesce(p_source_refs, '[]'::jsonb),
    v_lifecycle, v_verification, p_confidence, coalesce(p_sync_state, 'synced'),
    nullif(trim(p_idempotency_key), ''), clock_timestamp(), v_uid, v_confirmed_by, v_confirmed_at, v_uid,
    p_expires_at, p_embedding, p_embedding_model, p_embedding_version
  )
  returning * into v_row;

  -- Atomic audit write in the SAME transaction: any audit error rolls back the memory INSERT.
  if p_memory_scope = 'farm' then
    v_audit_refs := jsonb_build_array(
      jsonb_build_object(
        'source', 'farm_memory_items',
        'record_id', v_row.id::text,
        'observed_at', to_char(v_row.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      )
    );
    perform private.write_ai_audit_event(
      v_uid,
      p_farm_id,
      v_trace_id,
      'rule-engine',
      'memory-write-service',
      'memory-governance-v1',
      'completed',
      '{"status":"not_applicable","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb,
      v_audit_refs,
      array[v_row.id],
      null
    );
  else
    perform private.write_profile_memory_audit_event(
      v_uid,
      v_trace_id,
      v_row.id,
      'create',
      v_row.lifecycle_status,
      jsonb_build_object('category', v_row.category, 'source_kind', v_row.source_kind)
    );
  end if;

  return v_row;
end;
$$;

alter function public.create_farm_memory_item(
  text, uuid, text, text, text, jsonb, text, jsonb, numeric, text, text, timestamptz, extensions.vector, text, text, boolean, uuid
) owner to postgres;
revoke all on function public.create_farm_memory_item(
  text, uuid, text, text, text, jsonb, text, jsonb, numeric, text, text, timestamptz, extensions.vector, text, text, boolean, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.create_farm_memory_item(
  text, uuid, text, text, text, jsonb, text, jsonb, numeric, text, text, timestamptz, extensions.vector, text, text, boolean, uuid
) to authenticated;

------------------------------------------------------------------------------------------------
-- 2. Delete redacts content
------------------------------------------------------------------------------------------------
create or replace function public.transition_farm_memory_item(
  p_memory_id uuid,
  p_action text,
  p_new_title text default null,
  p_new_structured_content jsonb default null,
  p_new_source_refs jsonb default null,
  p_new_embedding extensions.vector(1536) default null,
  p_new_embedding_model text default null,
  p_new_embedding_version text default null,
  p_trace_id uuid default null
)
returns public.farm_memory_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_current public.farm_memory_items%rowtype;
  v_result public.farm_memory_items%rowtype;
  v_trace_id uuid := coalesce(p_trace_id, gen_random_uuid());
  v_audit_refs jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not private.account_active(v_uid) then
    raise exception 'Active account required.' using errcode = '42501';
  end if;

  -- Batch 03.2I (review finding 1): consent is required only to confirm or write memory content.
  -- reject / withdraw / expire / delete stay available after AI consent is withdrawn (NDPA 2023 right to
  -- withdraw consent and to erasure); they still require an active account and the scope/farm edit checks.
  if p_action in ('confirm', 'supersede') and not private.has_ai_intelligence_consent(v_uid) then
    raise exception 'AI intelligence consent is required.' using errcode = '42501';
  end if;

  select * into v_current
    from public.farm_memory_items
   where id = p_memory_id
     for update;

  if not found then
    raise exception 'Memory item not found.' using errcode = 'P0002';
  end if;

  if (v_current.memory_scope = 'farm' and not private.can_edit_farm(v_current.farm_id))
     or (v_current.memory_scope = 'profile' and v_current.profile_id <> v_uid) then
    raise exception 'Permission denied for this memory item.' using errcode = '42501';
  end if;

  if v_current.lifecycle_status in ('deleted', 'superseded') then
    raise exception 'Terminal memory items cannot be transitioned.' using errcode = '22023';
  end if;

  if p_action = 'confirm' then
    if v_current.sync_state = 'awaiting_sync' then
      raise exception 'Offline awaiting_sync memory cannot be confirmed before server synchronisation.' using errcode = '22023';
    end if;
    if v_current.lifecycle_status not in ('proposed', 'awaiting_confirmation') then
      raise exception 'Only proposed or awaiting_confirmation memories can be confirmed.' using errcode = '22023';
    end if;

    update public.farm_memory_items
       set lifecycle_status = 'confirmed',
           verification_status = 'confirmed',
           confirmed_by = v_uid,
           confirmed_at = clock_timestamp(),
           updated_by = v_uid,
           updated_at = clock_timestamp()
     where id = p_memory_id
    returning * into v_result;

  elsif p_action = 'reject' then
    update public.farm_memory_items
       set lifecycle_status = 'rejected',
           verification_status = 'rejected',
           updated_by = v_uid,
           updated_at = clock_timestamp()
     where id = p_memory_id
    returning * into v_result;

  elsif p_action = 'withdraw' then
    update public.farm_memory_items
       set lifecycle_status = 'withdrawn',
           updated_by = v_uid,
           updated_at = clock_timestamp()
     where id = p_memory_id
    returning * into v_result;

  elsif p_action = 'expire' then
    update public.farm_memory_items
       set lifecycle_status = 'expired',
           expires_at = coalesce(expires_at, clock_timestamp()),
           updated_by = v_uid,
           updated_at = clock_timestamp()
     where id = p_memory_id
    returning * into v_result;

  elsif p_action = 'delete' then
    -- PR-4: deletion redacts the content as well as flagging the row. The row itself stays so the audit
    -- trail and supersede links keep pointing at something; nothing the farmer wrote survives on it.
    update public.farm_memory_items
       set lifecycle_status = 'deleted',
           deleted_at = clock_timestamp(),
           title = '[deleted]',
           structured_content = '{}'::jsonb,
           embedding = null,
           embedding_model = null,
           embedding_version = null,
           updated_by = v_uid,
           updated_at = clock_timestamp()
     where id = p_memory_id
    returning * into v_result;

  elsif p_action = 'supersede' then
    if p_new_structured_content is null then
      raise exception 'Replacement structured_content is required to supersede a memory.' using errcode = '22023';
    end if;

    insert into public.farm_memory_items (
      memory_scope, farm_id, profile_id, category, memory_type, title,
      structured_content, source_kind, source_refs, lifecycle_status,
      verification_status, confidence, sync_state, supersedes_id,
      consent_verified_at, created_by, confirmed_by, confirmed_at, updated_by,
      expires_at, embedding, embedding_model, embedding_version
    )
    values (
      v_current.memory_scope, v_current.farm_id, v_current.profile_id, v_current.category, v_current.memory_type,
      coalesce(nullif(trim(p_new_title), ''), v_current.title), p_new_structured_content, 'farmer_explicit',
      coalesce(p_new_source_refs, v_current.source_refs), 'confirmed', 'confirmed', 1.000, 'synced', v_current.id,
      clock_timestamp(), v_uid, v_uid, clock_timestamp(), v_uid,
      v_current.expires_at, p_new_embedding, p_new_embedding_model, p_new_embedding_version
    )
    returning * into v_result;

    update public.farm_memory_items
       set lifecycle_status = 'superseded',
           superseded_by_id = v_result.id,
           updated_by = v_uid,
           updated_at = clock_timestamp()
     where id = v_current.id;
  else
    raise exception 'Unsupported memory transition action: %', p_action using errcode = '22023';
  end if;

  -- Atomic audit write in the SAME transaction: any audit error rolls back the memory transition.
  if v_result.memory_scope = 'farm' then
    v_audit_refs := jsonb_build_array(
      jsonb_build_object(
        'source', 'farm_memory_items',
        'record_id', v_result.id::text,
        'observed_at', to_char(v_result.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      )
    );
    perform private.write_ai_audit_event(
      v_uid,
      v_result.farm_id,
      v_trace_id,
      'rule-engine',
      'memory-transition-' || p_action,
      'memory-governance-v1',
      'completed',
      '{"status":"not_applicable","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb,
      v_audit_refs,
      array[v_result.id],
      null
    );
  else
    perform private.write_profile_memory_audit_event(
      v_uid,
      v_trace_id,
      v_result.id,
      p_action,
      v_result.lifecycle_status,
      jsonb_build_object('previous_memory_id', v_current.id)
    );
  end if;

  return v_result;
end;
$$;

alter function public.transition_farm_memory_item(
  uuid, text, text, jsonb, jsonb, extensions.vector, text, text, uuid
) owner to postgres;
revoke all on function public.transition_farm_memory_item(
  uuid, text, text, jsonb, jsonb, extensions.vector, text, text, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.transition_farm_memory_item(
  uuid, text, text, jsonb, jsonb, extensions.vector, text, text, uuid
) to authenticated;

------------------------------------------------------------------------------------------------
-- 3. Marketplace order references need a farm binding
------------------------------------------------------------------------------------------------
create or replace function private.memory_source_ref_permitted(
  p_profile_id uuid,
  p_memory_scope text,
  p_farm_id uuid,
  p_source text,
  p_record_id text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ref_farm_id uuid := null;
begin
  if p_profile_id is null or p_source is null or p_record_id is null
     or p_record_id !~ '^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$' then
    return false;
  end if;

  -- Global references that are not owned by a farm.
  if p_source = 'farm_agronomic_standards' then
    return exists (
      select 1 from public.farm_agronomic_standards s
       where s.id::text = p_record_id and s.status = 'published' and s.is_active = true
    );
  elsif p_source = 'agronomic_standard_documents' then
    return exists (
      select 1
        from public.agronomic_standard_documents d
        join public.farm_agronomic_standards s on s.id = d.standard_id
       where d.id::text = p_record_id
         and d.ingestion_status = 'indexed'
         and s.status = 'published' and s.is_active = true
    );
  elsif p_source = 'agronomic_standard_chunks' then
    return exists (
      select 1
        from public.agronomic_standard_chunks c
        join public.agronomic_standard_documents d on d.id = c.document_id
        join public.farm_agronomic_standards s on s.id = c.standard_id
       where c.id::text = p_record_id
         and d.ingestion_status = 'indexed'
         and s.status = 'published' and s.is_active = true
    );
  elsif p_source = 'marketplace_orders' then
    -- PR-4: an order is the caller's own purchase. A profile memory may cite it as before. A farm memory may
    -- cite it only when the order is bound to that farm: bought by the farm's organisation, or bought
    -- personally by the farm's owner. A farm member can no longer pin their own orders onto someone else's farm.
    if p_memory_scope = 'profile' then
      return exists (
        select 1 from public.marketplace_orders o
         where o.id::text = p_record_id and o.buyer_id = p_profile_id
      );
    elsif p_memory_scope = 'farm' and p_farm_id is not null then
      return exists (
        select 1
          from public.marketplace_orders o
          join public.farms f on f.id = p_farm_id
         where o.id::text = p_record_id
           and o.buyer_id = p_profile_id
           and (
             (o.buyer_org_id is not null and o.buyer_org_id = f.organization_id)
             or (o.buyer_org_id is null and f.owner_id = p_profile_id)
           )
      );
    end if;
    return false;
  end if;

  -- Farm-owned references: resolve the owning farm.
  case p_source
    when 'farms' then
      select f.id into v_ref_farm_id from public.farms f where f.id::text = p_record_id;
    when 'plots' then
      select t.farm_id into v_ref_farm_id from public.plots t where t.id::text = p_record_id;
    when 'crop_cycles' then
      select t.farm_id into v_ref_farm_id from public.crop_cycles t where t.id::text = p_record_id;
    when 'crop_alerts' then
      select t.farm_id into v_ref_farm_id from public.crop_alerts t where t.id::text = p_record_id;
    when 'crop_cycle_operations' then
      select cc.farm_id into v_ref_farm_id
        from public.crop_cycle_operations t
        join public.crop_cycles cc on cc.id = t.crop_cycle_id
       where t.id::text = p_record_id;
    when 'crop_observations' then
      select cc.farm_id into v_ref_farm_id
        from public.crop_observations t
        join public.crop_cycles cc on cc.id = t.crop_cycle_id
       where t.id::text = p_record_id;
    when 'crop_harvests' then
      select cc.farm_id into v_ref_farm_id
        from public.crop_harvests t
        join public.crop_cycles cc on cc.id = t.crop_cycle_id
       where t.id::text = p_record_id;
    when 'soil_records' then
      select p.farm_id into v_ref_farm_id
        from public.soil_records t
        join public.plots p on p.id = t.plot_id
       where t.id::text = p_record_id;
    when 'farm_inventory' then
      select t.farm_id into v_ref_farm_id from public.farm_inventory t where t.id::text = p_record_id;
    when 'farm_inventory_transactions' then
      select t.farm_id into v_ref_farm_id from public.farm_inventory_transactions t where t.id::text = p_record_id;
    when 'farm_financial_transactions' then
      select t.farm_id into v_ref_farm_id from public.farm_financial_transactions t where t.id::text = p_record_id;
    when 'farm_machinery_assets' then
      select t.farm_id into v_ref_farm_id from public.farm_machinery_assets t where t.id::text = p_record_id;
    when 'farm_machinery_maintenance' then
      select t.farm_id into v_ref_farm_id from public.farm_machinery_maintenance t where t.id::text = p_record_id;
    when 'farm_machinery_usage_logs' then
      select t.farm_id into v_ref_farm_id from public.farm_machinery_usage_logs t where t.id::text = p_record_id;
    when 'machinery_telemetry' then
      select t.farm_id into v_ref_farm_id from public.machinery_telemetry t where t.id::text = p_record_id;
    when 'farm_operational_tasks' then
      select t.farm_id into v_ref_farm_id from public.farm_operational_tasks t where t.id::text = p_record_id;
    when 'farm_livestock' then
      select t.farm_id into v_ref_farm_id from public.farm_livestock t where t.id::text = p_record_id;
    when 'farm_livestock_health_events' then
      select t.farm_id into v_ref_farm_id from public.farm_livestock_health_events t where t.id::text = p_record_id;
    when 'farm_livestock_production_logs' then
      select t.farm_id into v_ref_farm_id from public.farm_livestock_production_logs t where t.id::text = p_record_id;
    when 'irrigation_zones' then
      select t.farm_id into v_ref_farm_id from public.irrigation_zones t where t.id::text = p_record_id;
    when 'irrigation_events' then
      select t.farm_id into v_ref_farm_id from public.irrigation_events t where t.id::text = p_record_id;
    when 'farm_memory_items' then
      select t.farm_id into v_ref_farm_id
        from public.farm_memory_items t
       where t.id::text = p_record_id
         and t.memory_scope = 'farm'
         and t.deleted_at is null
         and t.lifecycle_status <> 'deleted';
    else
      -- weather_cache, marketplace_journal_entries, telemetry_readings, telemetry_rollups and anything
      -- unknown cannot anchor a persistent memory.
      return false;
  end case;

  if v_ref_farm_id is null then
    return false;
  end if;

  if p_memory_scope = 'farm' then
    return p_farm_id is not null and v_ref_farm_id = p_farm_id;
  elsif p_memory_scope = 'profile' then
    return private.profile_can_view_farm(p_profile_id, v_ref_farm_id);
  end if;

  return false;
end;
$$;

alter function private.memory_source_ref_permitted(uuid, text, uuid, text, text) owner to postgres;
revoke all on function private.memory_source_ref_permitted(uuid, text, uuid, text, text)
  from public, anon, authenticated, service_role;
