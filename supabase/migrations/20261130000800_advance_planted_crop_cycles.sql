-- Crop cycles saved with a future planting date start as 'planning' and nothing moved them on when
-- that date arrived. The farm assistant, the Live Farm Context and the advice checks only count
-- cultivating cycles (land_preparation .. harvesting), so a farmer's crop vanished from the assistant
-- once its planting day came. This adds a daily task that moves due 'planning' cycles to 'planting'
-- (the same status the crop planner gives a crop whose planting date is today or earlier), and runs it
-- once now for the cycles already overdue.

create or replace function private.advance_planted_crop_cycles()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  -- Farms are in Nigeria: the planting day starts at midnight Lagos time.
  v_today date := (now() at time zone 'Africa/Lagos')::date;
begin
  update public.crop_cycles
     set status = 'planting',
         current_stage = case
           when current_stage is null or lower(trim(current_stage)) = 'planning' then 'Planting'
           else current_stage
         end,
         updated_at = now()
   where status = 'planning'
     and planting_date <= v_today;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

alter function private.advance_planted_crop_cycles() owner to postgres;
revoke all on function private.advance_planted_crop_cycles() from public, anon, authenticated, service_role;

create or replace function private.run_scheduled_task(
  p_task_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoking_role  text := session_user;
  v_jwt_sub        text := nullif(current_setting('request.jwt.claim.sub', true), '');
  v_task           private.scheduled_task_registry%rowtype;
  v_trace_id       uuid := gen_random_uuid();
  v_started_at     timestamptz := clock_timestamp();
  v_finished_at    timestamptz;
  v_duration_ms    integer;
  v_lock_key       bigint;
  v_locked         boolean := true;
  v_expired_count  integer;
  v_confirmed_cnt  integer;
  v_worker_woken   boolean;
  v_summary        jsonb := '{}'::jsonb;
  v_err_code       text;
  v_err_msg        text;
begin
  -- 1. Reject any PostgREST / JWT-authenticated session immediately.
  if v_jwt_sub is not null then
    raise exception 'Scheduled task runner cannot be invoked from a JWT-authenticated session.'
      using errcode = '42501';
  end if;

  -- 2. Validate invoking identity (only `cultivanode_scheduler`, `postgres`, or `supabase_admin`).
  if v_invoking_role not in ('cultivanode_scheduler', 'postgres', 'supabase_admin') then
    raise exception 'Unauthorized scheduler execution identity: %', v_invoking_role
      using errcode = '42501';
  end if;

  -- 3. Validate task name format and explicit registry allowlist (prevents arbitrary SQL).
  if p_task_name is null or p_task_name !~ '^[a-z][a-z0-9_]{2,63}$' then
    raise exception 'Invalid scheduled task identifier.' using errcode = '22023';
  end if;

  select * into v_task
    from private.scheduled_task_registry
   where task_name = p_task_name;

  if not found or not v_task.is_enabled then
    raise exception 'Scheduled task "%" is not registered or is disabled.', p_task_name
      using errcode = '42501';
  end if;

  -- 4. Prevent duplicate/concurrent execution via advisory transaction lock.
  if v_task.prevent_concurrent then
    v_lock_key := hashtextextended('cultivanode_scheduler:' || p_task_name, 0);
    v_locked := pg_try_advisory_xact_lock(v_lock_key);
    if not v_locked then
      v_finished_at := clock_timestamp();
      v_duration_ms := greatest(0, floor(extract(epoch from (v_finished_at - v_started_at)) * 1000)::integer);

      insert into private.scheduled_task_runs (
        trace_id, task_name, invoking_user, effective_user, status,
        started_at, finished_at, duration_ms, result_summary
      )
      values (
        v_trace_id, p_task_name, v_invoking_role, current_user, 'skipped_concurrent',
        v_started_at, v_finished_at, v_duration_ms,
        jsonb_build_object('reason', 'advisory_lock_held')
      );

      return jsonb_build_object(
        'ok', true,
        'status', 'skipped_concurrent',
        'task_name', p_task_name,
        'trace_id', v_trace_id,
        'invoking_user', v_invoking_role,
        'duration_ms', v_duration_ms
      );
    end if;
  end if;

  -- 5. Static allowlist dispatch inside subtransaction: partial failures roll back cleanly
  --    while the failure ledger entry still persists durably.
  begin
    case p_task_name
      when 'expire_bookings' then
        v_expired_count := private.expire_bookings();
        v_summary := jsonb_build_object('expired_count', coalesce(v_expired_count, 0));
      when 'wake_notify_worker' then
        v_worker_woken := private.wake_notify_worker();
        v_summary := jsonb_build_object('worker_woken', coalesce(v_worker_woken, false));
      when 'auto_confirm_bookings' then
        v_confirmed_cnt := private.auto_confirm_bookings();
        v_summary := jsonb_build_object('auto_confirmed_count', coalesce(v_confirmed_cnt, 0));
      when 'farm_monitors' then
        v_summary := private.run_farm_monitors(v_trace_id);
      when 'wake_weather_worker' then
        v_summary := jsonb_build_object('worker_woken', coalesce(private.wake_weather_worker(), false));
      when 'wake_email_worker' then
        v_summary := jsonb_build_object('worker_woken', coalesce(private.wake_email_worker(), false));
      when 'advance_planted_crop_cycles' then
        v_summary := jsonb_build_object('advanced_count', coalesce(private.advance_planted_crop_cycles(), 0));
      when 'fie_release_alerts' then
        v_summary := jsonb_build_object('released', coalesce(private.fie_release_held_alerts(), 0));
      else
        raise exception 'Task "%" has no static handler in scheduler allowlist.', p_task_name
          using errcode = '42501';
    end case;

    v_finished_at := clock_timestamp();
    v_duration_ms := greatest(0, floor(extract(epoch from (v_finished_at - v_started_at)) * 1000)::integer);

    insert into private.scheduled_task_runs (
      trace_id, task_name, invoking_user, effective_user, status,
      started_at, finished_at, duration_ms, result_summary
    )
    values (
      v_trace_id, p_task_name, v_invoking_role, current_user, 'completed',
      v_started_at, v_finished_at, v_duration_ms, v_summary
    );

    return jsonb_build_object(
      'ok', true,
      'status', 'completed',
      'task_name', p_task_name,
      'trace_id', v_trace_id,
      'invoking_user', v_invoking_role,
      'duration_ms', v_duration_ms,
      'result', v_summary
    );
  exception when others then
    v_err_code := sqlstate;
    v_err_msg := left(sqlerrm, 500);
    v_finished_at := clock_timestamp();
    v_duration_ms := greatest(0, floor(extract(epoch from (v_finished_at - v_started_at)) * 1000)::integer);

    insert into private.scheduled_task_runs (
      trace_id, task_name, invoking_user, effective_user, status,
      started_at, finished_at, duration_ms, result_summary, error_code, error_message
    )
    values (
      v_trace_id, p_task_name, v_invoking_role, current_user, 'failed',
      v_started_at, v_finished_at, v_duration_ms, '{}'::jsonb, v_err_code, v_err_msg
    );

    return jsonb_build_object(
      'ok', false,
      'status', 'failed',
      'task_name', p_task_name,
      'trace_id', v_trace_id,
      'invoking_user', v_invoking_role,
      'duration_ms', v_duration_ms,
      'error_code', v_err_code
    );
  end;
end;
$$;

alter function private.run_scheduled_task(text) owner to postgres;
revoke all on function private.run_scheduled_task(text) from public, anon, authenticated, service_role;
grant execute on function private.run_scheduled_task(text) to cultivanode_scheduler;

insert into private.scheduled_task_registry (
  task_name, cron_job_name, cron_schedule, description, is_enabled, prevent_concurrent
) values (
  'advance_planted_crop_cycles',
  'cultivanode-advance-planted-crops',
  '10 23 * * *',
  'Move planned crop cycles to planting once their planting date arrives (00:10 Lagos).',
  true,
  true
)
on conflict (task_name) do update
  set cron_job_name = excluded.cron_job_name,
      cron_schedule = excluded.cron_schedule,
      description = excluded.description,
      updated_at = clock_timestamp();

do $$
declare
  v_job record;
  v_job_id bigint;
  v_actual_user text;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    update private.scheduled_task_registry
       set effective_cron_username = null,
           username_assignment_note = 'pg_cron extension not installed in this environment',
           updated_at = clock_timestamp()
     where task_name = 'advance_planted_crop_cycles';
    return;
  end if;

  for v_job in execute format('select jobid from cron.job where jobname = %L', 'cultivanode-advance-planted-crops') loop
    execute format('select cron.unschedule(%s)', v_job.jobid);
  end loop;

  execute format(
    'select cron.schedule(%L, %L, %L)',
    'cultivanode-advance-planted-crops',
    '10 23 * * *',
    'select private.run_scheduled_task(''advance_planted_crop_cycles''); commit; select private.assert_scheduled_task_succeeded(''advance_planted_crop_cycles'');'
  ) into v_job_id;

  execute format('select username from cron.job where jobid = %s', v_job_id) into v_actual_user;

  update private.scheduled_task_registry
     set effective_cron_username = v_actual_user,
         username_assignment_note = 'Not reassigned: same arrangement as the Batch 03.3 jobs (pg_cron via libpq, '
                                    || 'cultivanode_scheduler is NOLOGIN). The job only calls the allowlisted wrapper.',
         updated_at = clock_timestamp()
   where task_name = 'advance_planted_crop_cycles';
end $$;

-- Cycles already past their planting date.
select private.advance_planted_crop_cycles();
