-- A paid order that staff later cancel, reject or expire could never be reversed: record_order_payment
-- (0018) only accepted changes from 'unpaid', so the order stayed 'paid' and revenue reports overstated sales.
-- Allow the staff-recorded legacy payment command to void a 'paid' order once the order is
-- rejected/cancelled/expired. Everything else is unchanged from 0018:
--   * finance permission (billing.manage) and outlet scope are still required;
--   * POS-linked orders still cannot use this command (they refund through the POS finance workflow);
--   * 'paid' still requires an 'unpaid' order that is ready/served/collected;
--   * the state change, audit row and outbox intent are one transaction, version-checked.
-- The audit row now records the real previous payment status instead of a hardcoded 'unpaid'.
-- Rollback: re-apply the 0018 definition of app_private.record_order_payment (no data is rewritten).
CREATE OR REPLACE FUNCTION app_private.record_order_payment(
 p_outlet text,p_order text,p_expected integer,p_status text,p_method text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v orders%ROWTYPE; v_org text;
BEGIN
 IF current_setting('app.outlet_id',true) IS DISTINCT FROM p_outlet
 OR NOT app_private.can_outlet(p_outlet,'billing.manage') THEN
   RAISE EXCEPTION 'Finance permission required' USING ERRCODE='42501';
 END IF;
 IF p_status NOT IN ('paid','voided') OR p_method NOT IN ('cash','card','other') THEN
   RAISE EXCEPTION 'Invalid payment transition' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v FROM orders WHERE id=p_order AND restaurant_id=p_outlet FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order unavailable' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM pos_sales WHERE outlet_id=p_outlet AND order_id=v.id) THEN
   RAISE EXCEPTION 'POS draft is not settleable until tender and tax activation' USING ERRCODE='22023';
 END IF;
 IF v.version<>p_expected
 OR NOT (v.payment_status='unpaid' OR (p_status='voided' AND v.payment_status='paid')) THEN
   RAISE EXCEPTION 'Stale payment state' USING ERRCODE='40001';
 END IF;
 IF p_status='paid' AND v.status NOT IN ('ready','served','collected') THEN
   RAISE EXCEPTION 'Order is not ready for settlement' USING ERRCODE='22023';
 END IF;
 IF p_status='voided' AND v.status NOT IN ('rejected','cancelled','expired') THEN
   RAISE EXCEPTION 'Only cancelled orders may void a payment' USING ERRCODE='22023';
 END IF;
 SELECT organization_id INTO v_org FROM restaurants WHERE id=p_outlet;
 UPDATE orders SET payment_status=p_status,version=v.version+1,updated_at=clock_timestamp()
 WHERE id=v.id AND version=p_expected AND restaurant_id=p_outlet AND payment_status=v.payment_status;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale payment state' USING ERRCODE='40001'; END IF;
 INSERT INTO domain_audit(id,organization_id,actor_id,action,details)
 VALUES(gen_random_uuid()::text,v_org,current_setting('app.actor_id',true),'order.payment',
 jsonb_build_object('orderId',v.id,'outletId',p_outlet,'from',v.payment_status,'to',p_status,
 'method',p_method,'totalMinor',v.total_minor,'currency',v.currency,'version',v.version+1));
 INSERT INTO outbox_events(id,organization_id,outlet_id,type,schema_version,aggregate_version,payload)
 VALUES(gen_random_uuid()::text,v_org,p_outlet,'order.payment_changed',1,v.version+1,
 jsonb_build_object('orderId',v.id,'paymentStatus',p_status));
 RETURN jsonb_build_object('success',true,'orderId',v.id,'paymentStatus',p_status,'version',v.version+1);
END $$;
