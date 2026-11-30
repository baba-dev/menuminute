import type { Pool } from "pg";

/**
 * Seeds one orders row through admin SQL inside its own transaction, with the order-bound marker that
 * migration 0119's orders_delivery_tiffin_booking_only trigger requires for a `delivery` order
 * (app.tiffin_booking = 'on:<order id>', transaction-local, exactly what app_private.tiffin_book sets).
 * The marker has no effect on other modes, so seeding helpers can route every insert through here.
 */
export async function insertOrderAsBooking(
  pool: Pool,
  orderId: string,
  sql: string,
  params: unknown[]
) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.tiffin_booking',$1,true)", [`on:${orderId}`]);
    const result = await client.query(sql, params);
    await client.query("commit");
    return result;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}
