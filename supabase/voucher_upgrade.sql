begin;

alter table public.shops
  add column if not exists delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0);
alter table public.orders
  add column if not exists delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0);
alter table public.orders add column if not exists cancel_token uuid;
alter table public.orders add column if not exists cancelled_by text;
alter table public.orders add column if not exists cancelled_at timestamptz;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.orders'::regclass and conname = 'orders_cancelled_by_check'
  ) then
    alter table public.orders
      add constraint orders_cancelled_by_check check (cancelled_by is null or cancelled_by in ('customer','shop'));
  end if;
end;
$$;
create unique index if not exists orders_cancel_token_unique_idx
  on public.orders (cancel_token) where cancel_token is not null;

create table if not exists public.vouchers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  code text not null,
  discount_amount numeric(12,2) not null default 0,
  min_order_amount numeric(12,2) not null default 0,
  max_uses integer not null default 1,
  used_count integer not null default 0,
  is_active boolean not null default true,
  customer_phone text,
  created_at timestamptz not null default now(),
  unique(shop_id, code)
);

alter table public.vouchers add column if not exists code text;
alter table public.vouchers add column if not exists discount_amount numeric(12,2) default 0;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'vouchers' and column_name = 'min_order_amount'
  ) then
    alter table public.vouchers add column min_order_amount numeric(12,2) not null default 0;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'vouchers' and column_name = 'min_spend'
    ) then
      execute 'update public.vouchers set min_order_amount = coalesce(min_spend, 0)';
    end if;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'vouchers' and column_name = 'max_uses'
  ) then
    alter table public.vouchers add column max_uses integer not null default 1;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'vouchers' and column_name = 'single_use'
    ) then
      execute 'update public.vouchers set max_uses = case when single_use then 1 else 2147483647 end';
    end if;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'vouchers' and column_name = 'used_count'
  ) then
    alter table public.vouchers add column used_count integer not null default 0;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'vouchers' and column_name = 'used_at'
    ) then
      execute 'update public.vouchers set used_count = case when used_at is null then 0 else 1 end';
    end if;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'vouchers' and column_name = 'is_active'
  ) then
    alter table public.vouchers add column is_active boolean not null default true;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'vouchers' and column_name = 'active'
    ) and exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'vouchers' and column_name = 'expires_at'
    ) then
      execute 'update public.vouchers set is_active = coalesce(active, true) and (expires_at is null or expires_at > now())';
    elsif exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'vouchers' and column_name = 'active'
    ) then
      execute 'update public.vouchers set is_active = coalesce(active, true)';
    elsif exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'vouchers' and column_name = 'expires_at'
    ) then
      execute 'update public.vouchers set is_active = expires_at is null or expires_at > now()';
    end if;
  end if;
end;
$$;

alter table public.vouchers add column if not exists min_order_amount numeric(12,2) not null default 0;
alter table public.vouchers add column if not exists max_uses integer not null default 1;
alter table public.vouchers add column if not exists used_count integer not null default 0;
alter table public.vouchers add column if not exists is_active boolean not null default true;
alter table public.vouchers add column if not exists customer_phone text;
alter table public.vouchers add column if not exists created_at timestamptz not null default now();

update public.vouchers
set code = coalesce(nullif(upper(btrim(code)), ''), 'LEGACY-' || upper(substr(id::text, 1, 8))),
    discount_amount = greatest(coalesce(discount_amount, 0), 0),
    min_order_amount = greatest(coalesce(min_order_amount, 0), 0),
    max_uses = greatest(coalesce(max_uses, 1), 1),
    used_count = greatest(coalesce(used_count, 0), 0),
    is_active = coalesce(is_active, true);

update public.vouchers
set is_active = false
where used_count >= max_uses;

alter table public.vouchers alter column code set not null;
alter table public.vouchers alter column discount_amount set default 0;
alter table public.vouchers alter column discount_amount set not null;
alter table public.vouchers alter column min_order_amount set default 0;
alter table public.vouchers alter column min_order_amount set not null;
alter table public.vouchers alter column max_uses set default 1;
alter table public.vouchers alter column max_uses set not null;
alter table public.vouchers alter column used_count set default 0;
alter table public.vouchers alter column used_count set not null;
alter table public.vouchers alter column is_active set default true;
alter table public.vouchers alter column is_active set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vouchers'::regclass and conname = 'vouchers_discount_nonnegative_check'
  ) then
    alter table public.vouchers
      add constraint vouchers_discount_nonnegative_check check (discount_amount >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vouchers'::regclass and conname = 'vouchers_min_order_nonnegative_check'
  ) then
    alter table public.vouchers
      add constraint vouchers_min_order_nonnegative_check check (min_order_amount >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vouchers'::regclass and conname = 'vouchers_max_uses_positive_check'
  ) then
    alter table public.vouchers
      add constraint vouchers_max_uses_positive_check check (max_uses > 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vouchers'::regclass and conname = 'vouchers_used_count_nonnegative_check'
  ) then
    alter table public.vouchers
      add constraint vouchers_used_count_nonnegative_check check (used_count >= 0);
  end if;
end;
$$;

create or replace function public.normalize_voucher_code()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.code := upper(btrim(new.code));
  return new;
end;
$$;

drop trigger if exists vouchers_normalize_code on public.vouchers;
create trigger vouchers_normalize_code
before insert or update on public.vouchers
for each row execute function public.normalize_voucher_code();

create index if not exists vouchers_shop_code_lookup_idx
  on public.vouchers (shop_id, upper(code));

create or replace function public.validate_voucher(
  p_shop_id uuid,
  p_code text,
  p_subtotal numeric,
  p_customer_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_voucher public.vouchers%rowtype;
  v_subtotal numeric(12,2) := greatest(coalesce(p_subtotal, 0), 0);
  v_discount numeric(12,2);
begin
  select v.* into v_voucher
  from public.vouchers v
  where v.shop_id = p_shop_id
    and upper(v.code) = upper(btrim(coalesce(p_code, '')))
  order by v.created_at desc, v.id
  limit 1;

  if not found then
    return jsonb_build_object('valid', false, 'reason', 'Invalid voucher code.');
  end if;

  if not v_voucher.is_active and v_voucher.used_count < v_voucher.max_uses then
    return jsonb_build_object('valid', false, 'reason', 'This voucher is currently deactivated.');
  end if;

  -- Exhausted vouchers are auto-deactivated, so report the usage limit first for those rows.
  if v_voucher.used_count >= v_voucher.max_uses then
    return jsonb_build_object(
      'valid', false,
      'reason', format('Voucher usage limit reached (%s/%s used).', v_voucher.used_count, v_voucher.max_uses)
    );
  end if;

  if v_voucher.customer_phone is not null
     and v_voucher.customer_phone is distinct from p_customer_phone then
    return jsonb_build_object(
      'valid', false,
      'reason', 'This voucher is valid only for the assigned customer phone number.'
    );
  end if;

  if v_subtotal < v_voucher.min_order_amount then
    return jsonb_build_object(
      'valid', false,
      'reason', format(
        'Minimum order of ₹%s required (add ₹%s more).',
        v_voucher.min_order_amount,
        v_voucher.min_order_amount - v_subtotal
      )
    );
  end if;

  v_discount := least(v_voucher.discount_amount, v_subtotal);
  return jsonb_build_object(
    'valid', true,
    'discount_amount', v_discount,
    'final_total', greatest(0, v_subtotal - v_discount),
    'code', v_voucher.code,
    'min_order_amount', v_voucher.min_order_amount
  );
end;
$$;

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
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
  v_applied_voucher_code text;
begin
  if p_customer_phone is null or p_customer_phone !~ '^[0-9]{10}$' then
    raise exception 'Invalid customer phone';
  end if;
  if p_payment_method is null or p_payment_method not in ('COD','UPI') then
    raise exception 'Invalid payment method';
  end if;
  if p_cancel_token is null then raise exception 'A customer cancellation token is required'; end if;

  select * into v_shop from public.shops
  where id = p_shop_id and subscription_status in ('trial','active')
  for update;
  if not found then raise exception 'Shop is unavailable'; end if;
  if not v_shop.is_open then raise exception 'Shop is currently closed'; end if;
  v_delivery_fee := greatest(0, coalesce(v_shop.delivery_fee, 0));

  if exists (
    select 1 from public.blocked_phones
    where shop_id = p_shop_id and phone = p_customer_phone
  ) then
    raise exception 'This phone number is blocked';
  end if;

  select count(*) into v_pending from public.orders
  where shop_id = p_shop_id and customer_phone = p_customer_phone
    and status = 'pending' and created_at > now() - interval '1 hour';
  if v_pending >= 3 then raise exception 'Order limit reached. Please try again later'; end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Cart is empty';
  end if;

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
    select v.* into v_voucher
    from public.vouchers v
    where v.shop_id = p_shop_id
      and upper(v.code) = upper(btrim(p_voucher_code))
    order by v.created_at desc, v.id
    limit 1
    for update;

    if not found then raise exception 'Invalid voucher code.'; end if;
    if not v_voucher.is_active and v_voucher.used_count < v_voucher.max_uses then
      raise exception 'This voucher is currently deactivated.';
    end if;
    if v_voucher.used_count >= v_voucher.max_uses then
      raise exception 'Voucher usage limit reached (%/% used).', v_voucher.used_count, v_voucher.max_uses;
    end if;
    if v_voucher.customer_phone is not null
       and v_voucher.customer_phone is distinct from p_customer_phone then
      raise exception 'This voucher is valid only for the assigned customer phone number.';
    end if;
    if v_subtotal < v_voucher.min_order_amount then
      raise exception 'Minimum order of ₹% required (add ₹% more).',
        v_voucher.min_order_amount, v_voucher.min_order_amount - v_subtotal;
    end if;

    v_discount := least(v_voucher.discount_amount, v_subtotal);
    v_applied_voucher_code := v_voucher.code;
  end if;

  v_total := greatest(0, v_subtotal - v_discount) + v_delivery_fee;
  v_order_code := 'DF-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));

  insert into public.orders(
    shop_id, order_code, customer_name, customer_phone, delivery_note, cancel_token,
    payment_method, status, items, subtotal_amount, discount_amount, delivery_fee, total_amount, voucher_code
  ) values (
    p_shop_id, v_order_code, p_customer_name, p_customer_phone, p_delivery_note, p_cancel_token,
    p_payment_method, 'pending', v_items, v_subtotal, v_discount, v_delivery_fee, v_total, v_applied_voucher_code
  ) returning * into v_order;

  if v_voucher.id is not null and v_applied_voucher_code is not null then
    update public.vouchers
    set used_count = used_count + 1,
        is_active = case when used_count + 1 >= max_uses then false else is_active end
    where id = v_voucher.id;
  end if;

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
    'subtotal_amount', v_subtotal,
    'discount_amount', v_discount,
    'delivery_fee', v_delivery_fee,
    'total_amount', v_total,
    'voucher_code', v_applied_voucher_code,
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
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_orders jsonb;
begin
  if p_shop_id is null or p_tokens is null then return '[]'::jsonb; end if;
  if cardinality(p_tokens) > 20 then raise exception 'At most 20 saved orders can be requested.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'order_code', o.order_code, 'created_at', o.created_at, 'items', o.items,
    'subtotal_amount', o.subtotal_amount, 'discount_amount', o.discount_amount,
    'delivery_fee', o.delivery_fee, 'total_amount', o.total_amount, 'status', o.status,
    'cancelled_by', o.cancelled_by, 'cancelled_at', o.cancelled_at
  ) order by o.created_at desc), '[]'::jsonb)
  into v_orders
  from public.orders o
  where o.shop_id = p_shop_id and o.cancel_token = any(p_tokens);
  return v_orders;
end;
$$;

create or replace function public.cancel_customer_order(p_order_id uuid, p_cancel_token uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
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
  if v_order.status <> 'pending' then raise exception 'Only pending orders can be cancelled by the customer.'; end if;

  update public.orders
  set status = 'cancelled', cancelled_by = 'customer', cancelled_at = v_cancelled_at
  where id = p_order_id;
  return jsonb_build_object('id', p_order_id, 'status', 'cancelled', 'cancelled_at', v_cancelled_at);
end;
$$;

revoke all on function public.validate_voucher(uuid,text,numeric,text) from public;
grant execute on function public.validate_voucher(uuid,text,numeric,text) to anon, authenticated;
revoke all on function public.place_order(uuid,text,text,text,text,text,jsonb,uuid) from public;
grant execute on function public.place_order(uuid,text,text,text,text,text,jsonb,uuid) to anon, authenticated;
revoke all on function public.place_order(uuid,text,text,text,text,text,jsonb) from public;
grant execute on function public.place_order(uuid,text,text,text,text,text,jsonb) to anon, authenticated;
grant execute on function public.update_order_status(uuid,text) to authenticated;
revoke all on function public.get_customer_orders_by_tokens(uuid,uuid[]) from public;
grant execute on function public.get_customer_orders_by_tokens(uuid,uuid[]) to anon, authenticated;
revoke all on function public.cancel_customer_order(uuid,uuid) from public;
grant execute on function public.cancel_customer_order(uuid,uuid) to anon, authenticated;

commit;
