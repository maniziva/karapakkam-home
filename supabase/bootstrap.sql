-- One-time setup after creating the two admin email/password users in Supabase Auth.
-- Replace both example email addresses with the admins' Auth email addresses.
do $$
begin
  if (
    select count(*)
    from auth.users
    where lower(email) in ('manizivamsd@gmail.com', 'rr795079@gmail.com')
  ) <> 2 then
    raise exception 'Create both admin email Auth users and replace the example email addresses first.';
  end if;
end;
$$;

with admin_users as (
  select id, email
  from auth.users
  where lower(email) in ('manizivamsd@gmail.com', 'rr795079@gmail.com')
), home as (
  insert into public.households (name, created_by)
  select 'Chennai Home', id
  from admin_users
  where lower(email) = 'manizivamsd@gmail.com'
  returning id
)
insert into public.members (household_id, user_id, name, role, active)
select home.id, admin_users.id,
  case lower(admin_users.email)
    when 'manizivamsd@gmail.com' then 'Manikandan'
    when 'rr795079@gmail.com' then 'Ramkumar'
    else split_part(admin_users.email, '@', 1)
  end,
  'admin',
  true
from home
cross join admin_users
union all
select home.id, null, seed.name, 'member', true
from home
cross join (values
  ('Dhinesh'),
  ('Ramesh'),
  ('Shahul'),
  ('Sanjay'),
  ('Lokesh')
) as seed(name);
