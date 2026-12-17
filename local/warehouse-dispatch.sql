-- Apply once before deploying the warehouse dispatch update.
-- The next server start opens eligible historical loads at their original
-- approval times. A load never implies that an operator has logged an exit.
ALTER TABLE public.warehouse_cargo
  ADD COLUMN IF NOT EXISTS dispatch_request_id integer REFERENCES public.bot_requests(id);
CREATE UNIQUE INDEX IF NOT EXISTS warehouse_cargo_dispatch_request_uq
  ON public.warehouse_cargo (dispatch_request_id);
