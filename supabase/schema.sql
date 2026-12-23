-- Starter schema for a single shared household. Apply in Supabase SQL Editor.
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  user_id uuid unique references auth.users(id) on delete set null,
  name text not null check (length(trim(name)) > 0),
  role text not null check (role in ('admin', 'member')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  created_by uuid not null references auth.users(id),
  paid_by_member_id uuid not null references public.members(id),
  title text not null check (length(trim(title)) > 0),
  category text not null check (category in (
    'rent', 'electricity', 'internet', 'groceries', 'cleaning',
    'repairs', 'household_supplies', 'other'
  )),
  amount numeric(12, 2) not null check (amount > 0),
  expense_date date not null default current_date,
  payment_method text not null check (payment_method in ('cash', 'upi')),
  receipt_path text,
  created_at timestamptz not null default now()
);

create table public.expense_shares (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  member_id uuid references public.members(id) on delete set null,
  member_name text not null,
  amount numeric(12, 2) not null check (amount >= 0)
);

create table public.cleaning_tasks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  series_id uuid not null default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  note text,
  scheduled_on date not null,
  assigned_member_id uuid references public.members(id) on delete set null,
  repeat_weekly boolean not null default false,
  completed_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (series_id, scheduled_on)
);

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  from_member_id uuid not null references public.members(id),
  to_member_id uuid not null references public.members(id),
  amount numeric(12, 2) not null check (amount > 0),
  payment_date date not null default current_date,
  payment_method text not null check (payment_method in ('cash', 'upi')),
  note text,
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check (from_member_id <> to_member_id)
);

create index members_household_active_idx on public.members (household_id, active);
create index expenses_household_date_idx on public.expenses (household_id, expense_date desc);
create index cleaning_tasks_household_date_idx on public.cleaning_tasks (household_id, scheduled_on);
create index settlements_household_date_idx on public.settlements (household_id, payment_date desc);

create or replace function public.is_household_member(target_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.members m
    where m.household_id = target_household_id
      and m.user_id = auth.uid()
      and m.active
  );
$$;

create or replace function public.is_household_admin(target_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.members m
    where m.household_id = target_household_id
      and m.user_id = auth.uid()
      and m.active
      and m.role = 'admin'
  );
$$;

revoke all on function public.is_household_member(uuid) from public, anon;
revoke all on function public.is_household_admin(uuid) from public, anon;
grant execute on function public.is_household_member(uuid) to authenticated;
grant execute on function public.is_household_admin(uuid) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'household-receipts',
  'household-receipts',
  false,
  1048576,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'application/pdf']
);

create policy "Household members can read receipts"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'household-receipts'
    and public.is_household_member((storage.foldername(name))[1]::uuid)
  );

create policy "Members can upload their household receipts"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'household-receipts'
    and public.is_household_member((storage.foldername(name))[1]::uuid)
    and (storage.foldername(name))[2] = auth.uid()::text
  );

create policy "Members can remove their own receipt uploads"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'household-receipts'
    and public.is_household_member((storage.foldername(name))[1]::uuid)
    and (storage.foldername(name))[2] = auth.uid()::text
  );

alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_shares enable row level security;
alter table public.cleaning_tasks enable row level security;
alter table public.settlements enable row level security;

create policy "Household members can read their household"
  on public.households for select to authenticated
  using (public.is_household_member(id));

create policy "Household members can read the roster"
  on public.members for select to authenticated
  using (public.is_household_member(household_id));

create policy "Admins can add household members"
  on public.members for insert to authenticated
  with check (public.is_household_admin(household_id));

create policy "Admins can update household members"
  on public.members for update to authenticated
  using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

create policy "Household members can read expenses"
  on public.expenses for select to authenticated
  using (public.is_household_member(household_id));

create policy "Household members can read expense shares"
  on public.expense_shares for select to authenticated
  using (
    exists (
      select 1 from public.expenses e
      where e.id = expense_id
        and public.is_household_member(e.household_id)
    )
  );

create policy "Household members can read cleaning tasks"
  on public.cleaning_tasks for select to authenticated
  using (public.is_household_member(household_id));

create policy "Admins can add cleaning tasks"
  on public.cleaning_tasks for insert to authenticated
  with check (
    public.is_household_admin(household_id)
    and created_by = auth.uid()
    and (
      assigned_member_id is null
      or exists (
        select 1 from public.members m
        where m.id = assigned_member_id
          and m.household_id = cleaning_tasks.household_id
          and m.active
      )
    )
  );

create policy "Admins can update cleaning tasks"
  on public.cleaning_tasks for update to authenticated
  using (public.is_household_admin(household_id))
  with check (
    public.is_household_admin(household_id)
    and (
      assigned_member_id is null
      or exists (
        select 1 from public.members m
        where m.id = assigned_member_id
          and m.household_id = cleaning_tasks.household_id
          and m.active
      )
    )
  );

create policy "Admins can remove cleaning tasks"
  on public.cleaning_tasks for delete to authenticated
  using (public.is_household_admin(household_id));

create policy "Household members can read repayments"
  on public.settlements for select to authenticated
  using (public.is_household_member(household_id));

create policy "Household members can record repayments"
  on public.settlements for insert to authenticated
  with check (
    recorded_by = auth.uid()
    and public.is_household_member(household_id)
    and exists (
      select 1 from public.members sender
      where sender.id = from_member_id
        and sender.household_id = settlements.household_id
        and sender.active
    )
    and exists (
      select 1 from public.members recipient
      where recipient.id = to_member_id
        and recipient.household_id = settlements.household_id
        and recipient.active
    )
  );

grant select on public.households, public.members, public.expenses,
  public.expense_shares, public.cleaning_tasks, public.settlements to authenticated;
grant insert, update on public.members to authenticated;
grant insert, update, delete on public.cleaning_tasks to authenticated;
grant select, insert on public.settlements to authenticated;
revoke insert, update, delete on public.expenses, public.expense_shares from anon, authenticated;
revoke delete on public.members from anon, authenticated;

create or replace function public.keep_one_active_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remaining_admins integer;
begin
  if tg_op = 'UPDATE' then
    if old.role <> 'admin' or not old.active or old.user_id is null
      or (
        new.role = 'admin'
        and new.active
        and new.user_id is not null
        and new.household_id = old.household_id
      ) then
      return new;
    end if;
  elsif old.role <> 'admin' or not old.active or old.user_id is null then
    return old;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(old.household_id::text, 0));
  select count(*) into v_remaining_admins
  from public.members m
  where m.household_id = old.household_id
    and m.role = 'admin'
    and m.active
    and m.user_id is not null
    and m.id <> old.id;

  if v_remaining_admins = 0 then
    raise exception 'A household must have at least one active admin.';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger members_keep_one_active_admin
  before update or delete on public.members
  for each row execute function public.keep_one_active_admin();

create or replace function public.create_shared_expense(
  p_household_id uuid,
  p_paid_by_member_id uuid,
  p_title text,
  p_category text,
  p_amount numeric,
  p_expense_date date,
  p_payment_method text,
  p_receipt_path text default null,
  p_expense_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_actor_role text;
  v_member_count integer;
  v_expense_id uuid;
begin
  select m.id, m.role into v_actor_id, v_actor_role
  from public.members m
  where m.household_id = p_household_id
    and m.user_id = auth.uid()
    and m.active;

  if v_actor_id is null then
    raise exception 'An active household login is required.';
  end if;
  if p_title is null or length(trim(p_title)) = 0 then
    raise exception 'An expense description is required.';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Enter a positive amount with no more than two decimal places.';
  end if;
  if p_category not in (
    'rent', 'electricity', 'internet', 'groceries', 'cleaning',
    'repairs', 'household_supplies', 'other'
  ) then
    raise exception 'Choose a valid expense category.';
  end if;
  if v_actor_role <> 'admin' and p_category in ('rent', 'electricity', 'internet') then
    raise exception 'Only admins can add rent, electricity, or internet expenses.';
  end if;
  if p_payment_method not in ('cash', 'upi') then
    raise exception 'Choose cash or UPI as the payment method.';
  end if;
  if p_receipt_path is not null
    and p_receipt_path not like p_household_id::text || '/' || auth.uid()::text || '/%' then
    raise exception 'Receipt path must belong to the current household and login.';
  end if;
  if not exists (
    select 1 from public.members m
    where m.id = p_paid_by_member_id
      and m.household_id = p_household_id
      and m.active
  ) then
    raise exception 'The payer must be an active household member.';
  end if;

  select count(*) into v_member_count
  from public.members m
  where m.household_id = p_household_id and m.active;
  if v_member_count = 0 then
    raise exception 'The household has no active members to split this expense.';
  end if;

  insert into public.expenses (
    id, household_id, created_by, paid_by_member_id, title, category,
    amount, expense_date, payment_method, receipt_path
  ) values (
    coalesce(p_expense_id, gen_random_uuid()), p_household_id, auth.uid(), p_paid_by_member_id, trim(p_title), p_category,
    p_amount, coalesce(p_expense_date, current_date), p_payment_method, p_receipt_path
  ) returning id into v_expense_id;

  with roster as (
    select m.id, m.name,
      row_number() over (order by m.created_at, m.id) as position,
      count(*) over () as member_count
    from public.members m
    where m.household_id = p_household_id and m.active
  ), split as (
    select roster.*,
      trunc(p_amount * 100 / roster.member_count) / 100 as base_share,
      (round(p_amount * 100) - trunc(p_amount * 100 / roster.member_count) * roster.member_count)::integer as extra_cents
    from roster
  )
  insert into public.expense_shares (expense_id, member_id, member_name, amount)
  select v_expense_id, split.id, split.name,
    split.base_share + case when split.position <= split.extra_cents then 0.01 else 0 end
  from split;

  return v_expense_id;
end;
$$;

revoke all on function public.create_shared_expense(uuid, uuid, text, text, numeric, date, text, text, uuid)
  from public, anon;
grant execute on function public.create_shared_expense(uuid, uuid, text, text, numeric, date, text, text, uuid)
  to authenticated;

create or replace function public.mark_cleaning_task_done(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.cleaning_tasks%rowtype;
  v_next_date date;
begin
  select t.* into v_task
  from public.cleaning_tasks t
  where t.id = p_task_id
    and public.is_household_member(t.household_id)
  for update;

  if not found then
    raise exception 'The task was not found in your household.';
  end if;
  if v_task.completed_at is not null then
    return;
  end if;

  update public.cleaning_tasks
  set completed_at = now()
  where id = p_task_id;

  if v_task.repeat_weekly and not exists (
    select 1 from public.cleaning_tasks next_task
    where next_task.series_id = v_task.series_id
      and next_task.scheduled_on > v_task.scheduled_on
  ) then
    v_next_date := v_task.scheduled_on + 7;
    while v_next_date <= current_date loop
      v_next_date := v_next_date + 7;
    end loop;
    insert into public.cleaning_tasks (
      household_id, series_id, title, note, scheduled_on,
      assigned_member_id, repeat_weekly, created_by
    ) values (
      v_task.household_id, v_task.series_id, v_task.title, v_task.note,
      v_next_date, v_task.assigned_member_id, true, v_task.created_by
    ) on conflict (series_id, scheduled_on) do nothing;
  end if;
end;
$$;

revoke all on function public.mark_cleaning_task_done(uuid) from public, anon;
grant execute on function public.mark_cleaning_task_done(uuid) to authenticated;
