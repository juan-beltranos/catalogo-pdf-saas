begin;
-- A single UPDATE locks the token and rechecks availability after competing
-- claims commit. Raw tokens and both functions remain server-only.
create function public.claim_registration_token(registration_token text)
returns table(id uuid, plan text)
language sql security definer set search_path = '' as $$
  update public.registration_tokens t set used_count = t.used_count + 1
  where t.token_value = registration_token and t.enabled
    and (t.expires_at is null or t.expires_at > now())
    and (t.max_uses is null or t.used_count < t.max_uses)
  returning t.id, t.plan;
$$;

create function public.release_registration_token(token_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.registration_tokens set used_count = greatest(used_count - 1, 0)
  where id = token_id;
$$;
revoke all on function public.claim_registration_token(text), public.release_registration_token(uuid) from public, anon, authenticated;
grant execute on function public.claim_registration_token(text), public.release_registration_token(uuid) to service_role;
notify pgrst, 'reload schema';
commit;
