begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
insert into public.resumes(id,user_id,title)
values ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','synthetic');
set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$
begin
  begin
    insert into public.resume_versions(resume_id,user_id,version,content)
    values ('33333333-3333-4333-8333-333333333333',auth.uid(),1,'test');
    raise exception 'cross-owner version accepted';
  exception when insufficient_privilege or check_violation then null;
  end;
end $$;
rollback;
