begin;

alter table public.shops
  add column if not exists upi_id text,
  add column if not exists online_payment_enabled boolean not null default false,
  add column if not exists prepay_min_amount numeric(12,2) not null default 0;

alter table public.orders
  add column if not exists payment_mode text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.shops'::regclass
      and conname = 'shops_prepay_min_amount_nonnegative'
  ) then
    alter table public.shops
      add constraint shops_prepay_min_amount_nonnegative
      check (prepay_min_amount >= 0);
  end if;
end;
$$;

create or replace function public.set_order_payment_mode()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_prepay_min_amount numeric(12,2);
  v_upi_id text;
begin
  select coalesce(prepay_min_amount, 0), nullif(btrim(upi_id), '')
  into v_prepay_min_amount, v_upi_id
  from public.shops
  where id = new.shop_id;

  if coalesce(v_prepay_min_amount, 0) > 0
     and v_upi_id is not null
     and new.total_amount >= v_prepay_min_amount
     and new.payment_method <> 'UPI' then
    raise exception 'Orders of ₹% and above require UPI prepayment', v_prepay_min_amount;
  end if;

  if new.payment_method = 'UPI' then
    new.payment_mode := format(
      'UPI Prepayment — ₹%s',
      trim(to_char(new.total_amount, 'FM999999999990.00'))
    );
  else
    new.payment_mode := 'Cash on Delivery';
  end if;
  return new;
end;
$$;

drop trigger if exists set_order_payment_mode on public.orders;
create trigger set_order_payment_mode
  before insert or update of shop_id, payment_method, total_amount
  on public.orders
  for each row execute function public.set_order_payment_mode();

grant select (upi_id, online_payment_enabled, prepay_min_amount)
  on public.shops to anon, authenticated;
grant select (payment_mode) on public.orders to authenticated;

notify pgrst, 'reload schema';

commit;
