-- Audit PR-7 (governance minimum).
-- 1. resolve_ai_prompt_version_id: lets the server link each AI audit row to the registered prompt
--    version whose text (sha256) exactly matches what the code ran. A version that is not registered,
--    or whose text differs, resolves to null, so the audit row keeps only the version label.
-- 2. admin_ai_governance_overview: a read-only staff summary of AI outcomes, farmer feedback and
--    registered prompt versions. It never returns actor ids or farm ids.

create or replace function public.resolve_ai_prompt_version_id(
  p_prompt_key text,
  p_version text,
  p_content_sha256 text
)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select v.id
    from private.ai_prompt_versions v
   where v.prompt_key = p_prompt_key
     and v.version = p_version
     and v.content_sha256 = lower(p_content_sha256)
$$;

alter function public.resolve_ai_prompt_version_id(text, text, text) owner to postgres;
revoke all on function public.resolve_ai_prompt_version_id(text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.resolve_ai_prompt_version_id(text, text, text) to service_role;

create or replace function public.admin_ai_governance_overview(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_since timestamptz;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid)
     or not (public.has_permission('ai.manage') or public.has_permission('audit.read')) then
    raise exception 'AI governance permission required.' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 365 then
    raise exception 'Choose a window between 1 and 365 days.' using errcode = '22023';
  end if;
  v_since := now() - make_interval(days => p_days);

  return jsonb_build_object(
    'window_days', p_days,
    'since', v_since,
    'outcomes', coalesce((
      select jsonb_agg(o order by o.events desc, o.provider, o.execution_outcome)
        from (
          select e.provider, e.execution_outcome, e.prompt_version,
                 (e.prompt_version_id is not null) as linked,
                 count(*)::integer as events
            from public.ai_audit_events e
           where e.created_at >= v_since
           group by 1, 2, 3, 4
        ) o
    ), '[]'::jsonb),
    'feedback', jsonb_build_object(
      'accepted', (select count(*)::integer from public.ai_audit_feedback f where f.created_at >= v_since and f.outcome = 'accepted'),
      'rejected', (select count(*)::integer from public.ai_audit_feedback f where f.created_at >= v_since and f.outcome = 'rejected'),
      'modified', (select count(*)::integer from public.ai_audit_feedback f where f.created_at >= v_since and f.outcome = 'modified')
    ),
    'recent_feedback', coalesce((
      select jsonb_agg(r order by r.created_at desc)
        from (
          select f.created_at, f.outcome, left(f.note, 500) as note,
                 e.provider, e.model_id, e.execution_outcome, e.prompt_version
            from public.ai_audit_feedback f
            join public.ai_audit_events e on e.trace_id = f.trace_id
           where f.created_at >= v_since
           order by f.created_at desc
           limit 25
        ) r
    ), '[]'::jsonb),
    'prompt_versions', coalesce((
      select jsonb_agg(p order by p.prompt_key, p.created_at desc)
        from (
          select v.prompt_key, v.version, v.content_sha256, v.created_at,
                 exists (select 1 from private.ai_prompt_version_validations x where x.version_id = v.id) as validated,
                 exists (select 1 from private.ai_prompt_active_pointers a where a.version_id = v.id) as active
            from private.ai_prompt_versions v
        ) p
    ), '[]'::jsonb)
  );
end;
$$;

alter function public.admin_ai_governance_overview(integer) owner to postgres;
revoke all on function public.admin_ai_governance_overview(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_ai_governance_overview(integer) to authenticated;
