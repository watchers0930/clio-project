begin;
-- Providers complete before these calls. DELETE + INSERT roll back together, and
-- parent row locks serialize concurrent replacements (including empty results).
create function public.replace_file_chunks(p_file uuid, p_chunks jsonb)
returns void language plpgsql security definer set search_path=public
as $$
begin
  set local lock_timeout='5s';
  if p_file is null or jsonb_typeof(p_chunks) is distinct from 'array' then
    raise invalid_parameter_value;
  end if;
  perform id from public.files where id=p_file for update;
  if not found then raise no_data_found; end if;
  delete from public.file_chunks where file_id=p_file;
  insert into public.file_chunks(file_id,content,chunk_index,embedding,token_count)
    select p_file,c.content,c.chunk_index,c.embedding::vector,c.token_count
    from jsonb_to_recordset(p_chunks) as c(content text,chunk_index integer,embedding text,token_count integer);
end $$;
revoke all on function public.replace_file_chunks(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.replace_file_chunks(uuid,jsonb) to service_role;

-- Invoker rights preserve local-file ownership RLS and the active-user policy.
create function public.replace_local_file_chunks(p_metadata jsonb, p_chunks jsonb)
returns uuid language plpgsql security invoker set search_path=public
as $$
declare index_id uuid;
begin
  set local lock_timeout='5s';
  if auth.uid() is null then raise insufficient_privilege; end if;
  if jsonb_typeof(p_metadata) is distinct from 'object'
    or jsonb_typeof(p_chunks) is distinct from 'array' then raise invalid_parameter_value; end if;
  insert into public.local_file_index(user_id,file_name,file_path,file_type,file_hash,file_size,last_modified,last_synced_at,chunk_count)
  values(auth.uid(),p_metadata->>'file_name',p_metadata->>'file_path',p_metadata->>'file_type',
    p_metadata->>'file_hash',(p_metadata->>'file_size')::bigint,(p_metadata->>'last_modified')::bigint,
    now(),jsonb_array_length(p_chunks))
  on conflict(user_id,file_path) do update set file_name=excluded.file_name,file_type=excluded.file_type,
    file_hash=excluded.file_hash,file_size=excluded.file_size,last_modified=excluded.last_modified,
    last_synced_at=excluded.last_synced_at,chunk_count=excluded.chunk_count returning id into index_id;
  delete from public.local_file_chunks where local_file_id=index_id;
  insert into public.local_file_chunks(local_file_id,chunk_index,content,embedding)
    select index_id,c.chunk_index,c.content,c.embedding::vector
    from jsonb_to_recordset(p_chunks) as c(chunk_index integer,content text,embedding text);
  return index_id;
end $$;
revoke all on function public.replace_local_file_chunks(jsonb,jsonb) from public,anon;
grant execute on function public.replace_local_file_chunks(jsonb,jsonb) to authenticated;
commit;
