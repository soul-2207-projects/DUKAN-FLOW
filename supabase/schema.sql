create extension if not exists "pgcrypto";

create type public.user_role as enum ('shopkeeper', 'super_admin');
create type public.subscription_status as enum ('trial', 'active', 'paused', 'expired');
create type public.order_status as enum ('pending', 'confirmed', 'completed', 'cancelled');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role public.user_role not null default 'shopkeeper',
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles(id),
  owner_email text,
  name text not null,
  slug text not null unique,
  shop_type text,
  whatsapp_number text,
  upi_id text,
  address text,
  logo_url text,
  accent_color text,
  is_open boolean not null default true,
  subscription_status public.subscription_status not null default 'trial',
  subscription_ends_at timestamptz,
  monthly_fee numeric(12,2) not null default 500 check (monthly_fee >= 0),
  delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.shops add column if not exists logo_url text;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  category text,
  subcategory text,
  search_tags text,
  image_url text,
  replacement_product_id uuid references public.products(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  label text not null default 'Standard',
  price numeric(12,2) not null check (price >= 0),
  stock_qty integer check (stock_qty is null or stock_qty >= 0),
  in_stock boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  order_code text not null unique,
  customer_name text not null,
  customer_phone text not null,
  delivery_note text,
  payment_method text not null check (payment_method in ('COD','UPI')),
  status public.order_status not null default 'pending',
  items jsonb not null,
  cancel_token uuid,
  cancelled_by text check (cancelled_by is null or cancelled_by in ('customer','shop')),
  cancelled_at timestamptz,
  subtotal_amount numeric(12,2) not null,
  discount_amount numeric(12,2) not null default 0,
  delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0),
  total_amount numeric(12,2) not null,
  voucher_code text,
  loyalty_progress integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index orders_cancel_token_unique_idx on public.orders (cancel_token) where cancel_token is not null;

create table public.blocked_phones (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  phone text not null,
  reason text,
  created_at timestamptz not null default now(),
  unique(shop_id, phone)
);

create table public.vouchers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  code text not null,
  discount_amount numeric(12,2) not null check (discount_amount >= 0),
  min_spend numeric(12,2) not null default 0,
  single_use boolean not null default true,
  active boolean not null default true,
  expires_at timestamptz,
  used_at timestamptz,
  used_by_phone text,
  created_at timestamptz not null default now(),
  unique(shop_id, code)
);

create index on public.products(shop_id);
create index on public.product_variants(shop_id, product_id);
create index on public.orders(shop_id, status, created_at desc);
create index on public.orders(customer_phone, shop_id);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, email, role)
  values (new.id, new.email, 'shopkeeper')
  on conflict (id) do update set email = excluded.email;

  update public.shops
  set owner_id = new.id
  where lower(coalesce(owner_email,'')) = lower(new.email);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'super_admin'
  );
$$;

create or replace function public.owns_shop(p_shop_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shops
    where id = p_shop_id and owner_id = auth.uid()
  );
$$;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare target text;
begin
  foreach target in array array['profiles','shops','products','product_variants','orders','blocked_phones','vouchers']
  loop
    execute format('drop trigger if exists set_updated_at on public.%I', target);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', target);
  end loop;
end;
$$;

alter table public.profiles enable row level security;
alter table public.shops enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.orders enable row level security;
alter table public.blocked_phones enable row level security;
alter table public.vouchers enable row level security;

create policy "profiles read self" on public.profiles for select using (id = auth.uid() or public.is_super_admin());
create policy "profiles update self role protected" on public.profiles for update using (id = auth.uid()) with check (
  id = auth.uid() and role = (select role from public.profiles where id = auth.uid())
);
create policy "super admin profiles" on public.profiles for all using (public.is_super_admin()) with check (public.is_super_admin());

create policy "public active trial shops" on public.shops for select
  using (subscription_status in ('trial','active'));
create policy "shopkeepers own shops" on public.shops for select using (owner_id = auth.uid());
create policy "shopkeepers update own shops" on public.shops for update using (owner_id = auth.uid()) with check (
  owner_id = auth.uid() and subscription_status = (select s.subscription_status from public.shops s where s.id = shops.id)
  and subscription_ends_at is not distinct from (select s.subscription_ends_at from public.shops s where s.id = shops.id)
);
create policy "super admin shops" on public.shops for all using (public.is_super_admin()) with check (public.is_super_admin());

create policy "public active products" on public.products for select using (
  exists (select 1 from public.shops s where s.id = shop_id and s.subscription_status in ('trial','active'))
);
create policy "shopkeepers own products" on public.products for all using (public.owns_shop(shop_id)) with check (public.owns_shop(shop_id));
create policy "super admin products" on public.products for all using (public.is_super_admin()) with check (public.is_super_admin());

create policy "public active variants" on public.product_variants for select using (
  exists (select 1 from public.shops s where s.id = shop_id and s.subscription_status in ('trial','active'))
);
create policy "shopkeepers own variants" on public.product_variants for all using (public.owns_shop(shop_id)) with check (public.owns_shop(shop_id));
create policy "super admin variants" on public.product_variants for all using (public.is_super_admin()) with check (public.is_super_admin());

create policy "shopkeepers own orders" on public.orders for select using (public.owns_shop(shop_id));
create policy "shopkeepers update own orders" on public.orders for update using (public.owns_shop(shop_id)) with check (public.owns_shop(shop_id));
create policy "super admin orders" on public.orders for all using (public.is_super_admin()) with check (public.is_super_admin());

create policy "shopkeepers own blocked phones" on public.blocked_phones for all using (public.owns_shop(shop_id)) with check (public.owns_shop(shop_id));
create policy "super admin blocked phones" on public.blocked_phones for all using (public.is_super_admin()) with check (public.is_super_admin());
create policy "shopkeepers own vouchers" on public.vouchers for all using (public.owns_shop(shop_id)) with check (public.owns_shop(shop_id));
create policy "super admin vouchers" on public.vouchers for all using (public.is_super_admin()) with check (public.is_super_admin());

insert into storage.buckets(id, name, public)
values ('product-images','product-images',true)
on conflict (id) do update set public = true;

create policy "public product images" on storage.objects for select using (bucket_id = 'product-images');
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

drop function if exists public.place_order(uuid,text,text,text,text,text,jsonb);

create or replace function public.place_order(
  p_shop_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_note text,
  p_payment_method text,
  p_voucher_code text,
  p_items jsonb,
  p_cancel_token uuid
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_shop public.shops%rowtype;
  v_item jsonb;
  v_variant public.product_variants%rowtype;
  v_quantity integer;
  v_subtotal numeric(12,2) := 0;
  v_discount numeric(12,2) := 0;
  v_delivery_fee numeric(12,2) := 0;
  v_total numeric(12,2);
  v_voucher public.vouchers%rowtype;
  v_order public.orders%rowtype;
  v_pending integer;
  v_order_code text;
  v_items jsonb := '[]'::jsonb;
  v_loyalty_spend numeric(12,2);
  v_loyalty_orders integer;
begin
  if p_customer_phone !~ '^[0-9]{10}$' then raise exception 'Invalid customer phone'; end if;
  if p_payment_method not in ('COD','UPI') then raise exception 'Invalid payment method'; end if;
  if p_cancel_token is null then raise exception 'A customer cancellation token is required'; end if;

  select * into v_shop from public.shops
  where id = p_shop_id and subscription_status in ('trial','active')
  for update;
  if not found then raise exception 'Shop is unavailable'; end if;
  if not v_shop.is_open then raise exception 'Shop is currently closed'; end if;
  v_delivery_fee := greatest(0, coalesce(v_shop.delivery_fee, 0));

  if exists (select 1 from public.blocked_phones where shop_id = p_shop_id and phone = p_customer_phone)
  then raise exception 'This phone number is blocked'; end if;

  select count(*) into v_pending from public.orders
  where shop_id = p_shop_id and customer_phone = p_customer_phone
    and status = 'pending' and created_at > now() - interval '1 hour';
  if v_pending >= 3 then raise exception 'Order limit reached. Please try again later'; end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
  then raise exception 'Cart is empty'; end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := nullif(v_item->>'quantity','')::integer;
    if v_quantity is null or v_quantity < 1 or v_quantity > 100 then raise exception 'Invalid quantity'; end if;
    select * into v_variant from public.product_variants
    where id = (v_item->>'variant_id')::uuid and shop_id = p_shop_id;
    if not found or not v_variant.in_stock then raise exception 'Product is unavailable'; end if;
    if v_variant.stock_qty is not null and v_variant.stock_qty < v_quantity then raise exception 'Insufficient stock'; end if;
    v_subtotal := v_subtotal + v_variant.price * v_quantity;
    v_items := v_items || jsonb_build_object(
      'variant_id', v_variant.id,
      'product_id', v_variant.product_id,
      'name', (select name from public.products where id = v_variant.product_id),
      'variant_label', v_variant.label,
      'quantity', v_quantity,
      'price', v_variant.price
    );
  end loop;

  if p_voucher_code is not null and btrim(p_voucher_code) <> '' then
    select * into v_voucher from public.vouchers
    where shop_id = p_shop_id and upper(code) = upper(btrim(p_voucher_code))
      and active and (expires_at is null or expires_at > now())
      and (not single_use or used_at is null)
      and min_spend <= v_subtotal
    for update;
    if found then
      v_discount := least(v_voucher.discount_amount, v_subtotal);
      update public.vouchers set used_at = now(), used_by_phone = p_customer_phone
      where id = v_voucher.id;
    else
      raise exception 'Invalid or unavailable voucher';
    end if;
  end if;

  v_total := greatest(0, v_subtotal - v_discount) + v_delivery_fee;
  v_order_code := 'DF-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));

  insert into public.orders(
    shop_id, order_code, customer_name, customer_phone, delivery_note, cancel_token,
    payment_method, status, items, subtotal_amount, discount_amount, delivery_fee, total_amount, voucher_code
  ) values (
    p_shop_id, v_order_code, p_customer_name, p_customer_phone, p_delivery_note, p_cancel_token,
    p_payment_method, 'pending', v_items, v_subtotal, v_discount, v_delivery_fee, v_total, p_voucher_code
  ) returning * into v_order;

  select coalesce(sum(total_amount),0), count(*) into v_loyalty_spend, v_loyalty_orders
  from public.orders
  where shop_id = p_shop_id and customer_phone = p_customer_phone and status = 'completed';
  update public.orders set loyalty_progress =
    least(100, round((v_loyalty_spend / nullif(greatest(v_loyalty_spend,500),0)) * 100)::int)
  where id = v_order.id;

  return jsonb_build_object(
    'id', v_order.id,
    'order_code', v_order.order_code,
    'created_at', v_order.created_at,
    'items', v_order.items,
    'total_amount', v_total,
    'discount_amount', v_discount,
    'delivery_fee', v_delivery_fee,
    'subtotal_amount', v_subtotal,
    'payment_method', p_payment_method,
    'loyalty_progress', least(100, round((v_loyalty_spend / nullif(greatest(v_loyalty_spend,500),0)) * 100)::int),
    'loyalty_orders', v_loyalty_orders
  );
end;
$$;

create or replace function public.place_order(
  p_shop_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_note text,
  p_payment_method text,
  p_voucher_code text,
  p_items jsonb
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$
  select public.place_order(
    p_shop_id, p_customer_name, p_customer_phone, p_delivery_note,
    p_payment_method, p_voucher_code, p_items, gen_random_uuid()
  );
$$;

create or replace function public.update_order_status(p_order_id uuid, p_new_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders%rowtype;
  v_item jsonb;
  v_variant public.product_variants%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not public.owns_shop(v_order.shop_id) and not public.is_super_admin()
  then raise exception 'Not authorized'; end if;
  if p_new_status not in ('confirmed','completed','cancelled') then raise exception 'Invalid status'; end if;

  if v_order.status = 'pending' and p_new_status = 'confirmed' then
    for v_item in select * from jsonb_array_elements(v_order.items)
    loop
      select * into v_variant from public.product_variants
      where id = (v_item->>'variant_id')::uuid and shop_id = v_order.shop_id
      for update;
      if not found then raise exception 'Variant not found'; end if;
      if v_variant.stock_qty is not null then
        if v_variant.stock_qty < (v_item->>'quantity')::integer then raise exception 'Insufficient stock'; end if;
        update public.product_variants
        set stock_qty = stock_qty - (v_item->>'quantity')::integer,
            in_stock = (stock_qty - (v_item->>'quantity')::integer) > 0
        where id = v_variant.id;
      end if;
    end loop;
  elsif v_order.status = 'confirmed' and p_new_status = 'cancelled' then
    for v_item in select * from jsonb_array_elements(v_order.items)
    loop
      select * into v_variant from public.product_variants
      where id = (v_item->>'variant_id')::uuid and shop_id = v_order.shop_id
      for update;
      if found and v_variant.stock_qty is not null then
        update public.product_variants
        set stock_qty = stock_qty + (v_item->>'quantity')::integer, in_stock = true
        where id = v_variant.id;
      end if;
    end loop;
  elsif v_order.status = 'pending' and p_new_status = 'cancelled' then
    null;
  elsif v_order.status = 'confirmed' and p_new_status = 'completed' then
    null;
  else
    raise exception 'Invalid status transition';
  end if;

  update public.orders
  set status = p_new_status::public.order_status,
      cancelled_by = case when p_new_status = 'cancelled' then 'shop' else cancelled_by end,
      cancelled_at = case when p_new_status = 'cancelled' then now() else cancelled_at end
  where id = p_order_id;
  return jsonb_build_object('order_id', p_order_id, 'status', p_new_status);
end;
$$;

create or replace function public.get_customer_orders_by_tokens(p_shop_id uuid, p_tokens uuid[])
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_orders jsonb;
begin
  if p_shop_id is null or p_tokens is null then return '[]'::jsonb; end if;
  if cardinality(p_tokens) > 20 then raise exception 'At most 20 saved orders can be requested.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'order_code', o.order_code,
    'created_at', o.created_at,
    'items', o.items,
    'subtotal_amount', o.subtotal_amount,
    'discount_amount', o.discount_amount,
    'delivery_fee', o.delivery_fee,
    'total_amount', o.total_amount,
    'status', o.status,
    'cancelled_by', o.cancelled_by,
    'cancelled_at', o.cancelled_at
  ) order by o.created_at desc), '[]'::jsonb)
  into v_orders
  from public.orders o
  where o.shop_id = p_shop_id and o.cancel_token = any(p_tokens);
  return v_orders;
end;
$$;

create or replace function public.cancel_customer_order(p_order_id uuid, p_cancel_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.orders%rowtype;
  v_cancelled_at timestamptz := now();
begin
  if p_order_id is null or p_cancel_token is null then
    raise exception 'Order ID and cancellation token are required.';
  end if;
  select * into v_order from public.orders
  where id = p_order_id and cancel_token = p_cancel_token
  for update;
  if not found then raise exception 'Order not found or cancellation token is invalid.'; end if;
  if v_order.status <> 'pending' then
    raise exception 'Only pending orders can be cancelled by the customer.';
  end if;

  update public.orders
  set status = 'cancelled', cancelled_by = 'customer', cancelled_at = v_cancelled_at
  where id = p_order_id;
  return jsonb_build_object('id', p_order_id, 'status', 'cancelled', 'cancelled_at', v_cancelled_at);
end;
$$;

revoke all on function public.place_order(uuid,text,text,text,text,text,jsonb,uuid) from public;
grant execute on function public.place_order(uuid,text,text,text,text,text,jsonb,uuid) to anon, authenticated;
revoke all on function public.place_order(uuid,text,text,text,text,text,jsonb) from public;
grant execute on function public.place_order(uuid,text,text,text,text,text,jsonb) to anon, authenticated;
grant execute on function public.update_order_status(uuid,text) to authenticated;
revoke all on function public.get_customer_orders_by_tokens(uuid,uuid[]) from public;
grant execute on function public.get_customer_orders_by_tokens(uuid,uuid[]) to anon, authenticated;
revoke all on function public.cancel_customer_order(uuid,uuid) from public;
grant execute on function public.cancel_customer_order(uuid,uuid) to anon, authenticated;
