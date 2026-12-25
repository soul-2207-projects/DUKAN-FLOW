begin;

alter table public.shops
  add column if not exists logo_url text,
  add column if not exists activation_pin text,
  add column if not exists theme_key text,
  add column if not exists festive_banner text,
  add column if not exists monthly_fee numeric(12,2) not null default 500 check (monthly_fee >= 0);

drop policy if exists "owned shop product image upload" on storage.objects;
create policy "owned shop product image upload" on storage.objects for insert
  with check (
    bucket_id = 'product-images'
    and (
      public.is_super_admin()
      or exists (
        select 1 from public.shops s
        where s.owner_id = auth.uid()
        and (
          (storage.foldername(name))[1] = s.id::text
          or (
            (storage.foldername(name))[1] = 'logos'
            and split_part(split_part(name, '/', 2), '_', 1) = s.id::text
          )
        )
      )
    )
  );
drop policy if exists "owned shop product image update" on storage.objects;
create policy "owned shop product image update" on storage.objects for update using (
  bucket_id = 'product-images' and (public.is_super_admin() or exists (
    select 1 from public.shops s where s.owner_id = auth.uid()
    and (
      (storage.foldername(name))[1] = s.id::text
      or (
        (storage.foldername(name))[1] = 'logos'
        and split_part(split_part(name, '/', 2), '_', 1) = s.id::text
      )
    )
  ))
) with check (
  bucket_id = 'product-images' and (public.is_super_admin() or exists (
    select 1 from public.shops s where s.owner_id = auth.uid()
    and (
      (storage.foldername(name))[1] = s.id::text
      or (
        (storage.foldername(name))[1] = 'logos'
        and split_part(split_part(name, '/', 2), '_', 1) = s.id::text
      )
    )
  ))
);
drop policy if exists "owned shop product image delete" on storage.objects;
create policy "owned shop product image delete" on storage.objects for delete using (
  bucket_id = 'product-images' and (public.is_super_admin() or exists (
    select 1 from public.shops s where s.owner_id = auth.uid()
    and (
      (storage.foldername(name))[1] = s.id::text
      or (
        (storage.foldername(name))[1] = 'logos'
        and split_part(split_part(name, '/', 2), '_', 1) = s.id::text
      )
    )
  ))
);

alter table public.shops
  alter column activation_pin set default lpad(floor(random() * 1000000)::integer::text, 6, '0');

update public.shops
set activation_pin = lpad(floor(random() * 1000000)::integer::text, 6, '0')
where activation_pin is null or activation_pin !~ '^[0-9]{6}$';

update public.shops
set theme_key = 'zomato-coral'
where theme_key is null or theme_key not in (
  'zomato-coral', 'blinkit-green', 'diwali-gold', 'christmas-eve',
  'holi-fest', 'eid-emerald', 'midnight-canteen'
);

alter table public.shops
  alter column activation_pin set not null,
  alter column theme_key set default 'zomato-coral',
  alter column theme_key set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'shops_activation_pin_six_digits'
      and conrelid = 'public.shops'::regclass
  ) then
    alter table public.shops
      add constraint shops_activation_pin_six_digits check (activation_pin ~ '^[0-9]{6}$');
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'shops_theme_key_allowed'
      and conrelid = 'public.shops'::regclass
  ) then
    alter table public.shops
      add constraint shops_theme_key_allowed check (theme_key in (
        'zomato-coral', 'blinkit-green', 'diwali-gold', 'christmas-eve',
        'holi-fest', 'eid-emerald', 'midnight-canteen'
      ));
  end if;
end;
$$;

create table if not exists public.shop_activation_verifications (
  activation_token uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  owner_email text not null,
  expires_at timestamptz not null
);

create table if not exists public.shop_activation_pin_attempts (
  owner_email text primary key,
  window_started_at timestamptz not null,
  attempt_count integer not null
);

alter table public.shop_activation_verifications enable row level security;
alter table public.shop_activation_pin_attempts enable row level security;
revoke all on table public.shop_activation_verifications, public.shop_activation_pin_attempts from public, anon, authenticated;

create or replace function public.verify_shop_activation_pin(p_email text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shop record;
  v_token uuid;
  v_email text;
  v_attempts integer;
begin
  delete from public.shop_activation_verifications
  where expires_at <= now();
  delete from public.shop_activation_pin_attempts
  where window_started_at < now() - interval '30 days';

  if p_email is null or btrim(p_email) = '' then
    return jsonb_build_object('valid', false, 'reason', 'Enter a valid email and 6-digit activation PIN.');
  end if;
  v_email := lower(btrim(p_email));

  insert into public.shop_activation_pin_attempts(owner_email, window_started_at, attempt_count)
  values (v_email, now(), 1)
  on conflict (owner_email) do update
    set window_started_at = case
          when public.shop_activation_pin_attempts.window_started_at <= now() - interval '15 minutes' then now()
          else public.shop_activation_pin_attempts.window_started_at
        end,
        attempt_count = case
          when public.shop_activation_pin_attempts.window_started_at <= now() - interval '15 minutes' then 1
          else public.shop_activation_pin_attempts.attempt_count + 1
        end
  returning attempt_count into v_attempts;

  if v_attempts > 10 then
    return jsonb_build_object('valid', false, 'reason', 'Too many PIN attempts. Please try again in 15 minutes.');
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{6}$' then
    return jsonb_build_object('valid', false, 'reason', 'Enter a valid email and 6-digit activation PIN.');
  end if;

  select s.id, s.name, s.owner_email
  into v_shop
  from public.shops s
  where lower(btrim(s.owner_email)) = v_email
    and s.activation_pin = p_pin
    and s.owner_id is null
  order by s.created_at desc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('valid', false, 'reason', 'Email or activation PIN is invalid, or the shop is already activated.');
  end if;

  v_token := gen_random_uuid();
  insert into public.shop_activation_verifications(activation_token, shop_id, owner_email, expires_at)
  values (v_token, v_shop.id, lower(btrim(v_shop.owner_email)), now() + interval '15 minutes');

  return jsonb_build_object(
    'valid', true,
    'shop_id', v_shop.id,
    'shop_name', v_shop.name,
    'activation_token', v_token
  );
end;
$$;

revoke all on function public.verify_shop_activation_pin(text, text) from public;
grant execute on function public.verify_shop_activation_pin(text, text) to anon, authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token_text text;
  v_activation_token uuid;
  v_verified_shop_id uuid;
begin
  insert into public.profiles as existing_profile(id, email, role, full_name)
  values (
    new.id,
    new.email,
    'shopkeeper',
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), '')
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(excluded.full_name, existing_profile.full_name);

  v_token_text := new.raw_user_meta_data ->> 'activation_token';
  if v_token_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_activation_token := v_token_text::uuid;
    select verification.shop_id
    into v_verified_shop_id
    from public.shop_activation_verifications verification
    join public.shops s on s.id = verification.shop_id
    where verification.activation_token = v_activation_token
      and verification.expires_at > now()
      and lower(verification.owner_email) = lower(new.email)
      and lower(btrim(s.owner_email)) = lower(new.email)
      and s.owner_id is null
    for update of verification;

    if v_verified_shop_id is not null then
      update public.shops
      set owner_id = new.id
      where lower(btrim(owner_email)) = lower(new.email)
        and owner_id is null;
      delete from public.shop_activation_verifications
      where activation_token = v_activation_token;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

revoke select on table public.shops from public, anon;
grant select (
  id, name, slug, shop_type, whatsapp_number, upi_id, address, logo_url, accent_color,
  is_open, subscription_status, subscription_ends_at, created_at, updated_at,
  theme_key, festive_banner
) on table public.shops to anon;
grant select on table public.shops to authenticated;

commit;
