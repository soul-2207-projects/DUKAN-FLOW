begin;

drop function if exists public.cancel_customer_order(uuid, uuid);
drop function if exists public.cancel_customer_order(uuid, text);

create function public.cancel_customer_order(p_order_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.orders%rowtype;
  v_cancelled_at timestamptz := now();
begin
  if p_order_id is null or p_token is null then
    raise exception 'Order ID and cancellation token are required.';
  end if;

  select * into v_order
  from public.orders o
  where o.id = p_order_id
    and o.cancel_token::text = p_token::text
  for update;

  if not found then
    raise exception 'Order not found or cancellation token is invalid.';
  end if;
  if v_order.status <> 'pending' then
    raise exception 'Only pending orders can be cancelled by the customer.';
  end if;

  update public.orders
  set status = 'cancelled',
      cancelled_by = 'customer',
      cancelled_at = v_cancelled_at
  where id = p_order_id
    and status = 'pending';

  return jsonb_build_object(
    'id', p_order_id,
    'status', 'cancelled',
    'cancelled_at', v_cancelled_at
  );
end;
$$;

revoke all on function public.cancel_customer_order(uuid, text) from public;
grant execute on function public.cancel_customer_order(uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
