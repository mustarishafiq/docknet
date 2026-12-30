# DockNet API

For accounting, ERP or other systems on the same network. All weights are in kilograms and all times are in UTC (ISO 8601).

## Get a key

Create one in **Settings > Connections**. It is shown only once.

- **Read only:** read tickets, invoices, orders and live weights.
- **Read and write:** also add orders and bookings.

Send the key with every request:

```sh
curl -H "Authorization: Bearer dn_..." http://192.168.1.10:8080/api/v1/tickets?status=completed
```

Other devices can connect only when DockNet is started with `HOST=0.0.0.0`. Traffic is not encrypted, so keep it on an internal network.

## Read

| Request | Returns |
|---|---|
| `GET /api/v1/tickets` | Tickets. Filters: `status` (`completed`, `on_site`, `voided`), `from` and `to` (weigh in date, `YYYY-MM-DD`) |
| `GET /api/v1/tickets/{id}` | One ticket |
| `GET /api/v1/invoices` | Invoices and supplier statements, with their lines. Filter: `document` (`credit_note`, `debit_note`, `refund_note` or `combined` for those instead) |
| `GET /api/v1/invoices/{id}` | One invoice |
| `GET /api/v1/orders` | Orders with the quantity delivered and the balance. Filter: `status` (`open`, `closed`) |
| `GET /api/v1/weighbridges` | Each weighbridge with its live weight and status |

Lists are returned as `{"data": [...]}`. Tickets and invoices come oldest first, 100 at a time. For the next page, send the last `id` as `after_id`. `limit` can be up to 500.

A ticket:

```json
{
  "id": 182,
  "ticket_no": "WB20261229-0006",
  "status": "completed",
  "vehicle": "lorry",
  "purpose": "delivery",
  "plate": "NEW777",
  "company": "Northgate Quarry",
  "product": "Fine sand",
  "driver": "",
  "do_no": "",
  "do_weight_kg": 30000,
  "order_no": "PO-2041",
  "notes": "",
  "in_at": "2026-12-29T11:56:29.580Z",
  "in_weight_kg": 41800,
  "out_at": "2026-12-29T11:56:53.808Z",
  "out_weight_kg": 12000,
  "gross_kg": 41800,
  "tare_kg": 12000,
  "deducted_kg": 0,
  "deduction_reason": "",
  "net_kg": 29800,
  "over_limit_kg": null,
  "weighbridge": "Gate A",
  "manual": false,
  "simulated": false,
  "weighed_once": false
}
```

A trailer ticket has `purpose: null` and a `units` list with the weight of each container and chassis. `deducted_kg` is what was taken off for moisture, dirt or packaging. `net_kg` is after the deduction. With `weighed_once: true`, the empty weight was one already recorded for that lorry. Ignore tickets with `simulated: true`: they come from the simulator.

Each has `document`: `invoice`, `credit_note`, `debit_note`, `refund_note` or `combined`. An invoice has `credited`, `refunded` and `debited`: the totals of its notes. `payments` lists each payment (`no`, `at`, `amount`, `method`, `reference`), `paid` is their sum and `balance` is what is still owed. `method` is `transfer`, `cash`, `cheque`, `card`, `qr` or `other`. A note has `for_invoice` and `reason`, and its amounts are positive. `for_invoice` is the document it changes, which can also be a debit note. A debit note is paid on its own, so it has its own `status` and `due_at`, and can have credit and refund notes. A combined invoice repeats sales that are already in `invoices`, so do not add the two together.

An invoice has `myinvois`: `null` when it was never sent, or `status` (`queued`, `sent`, `valid`, `invalid`, `cancelled`), `test`, `id` (the LHDN e-invoice ID) and `link`.

The API covers one DockNet only. A head office does not return the records of its sites here.

## Write

Both need a **Read and write** key and a JSON body.

`POST /api/v1/orders` adds an order. If the number already exists, that order is replaced with the new details.

```json
{ "no": "PO-2041", "purpose": "delivery", "company": "Northgate Quarry", "product": "Fine sand", "quantity_kg": 250000, "price_per_tonne": 32 }
```

`POST /api/v1/bookings` books a time slot.

```json
{ "plate": "WYK316", "day": "2026-12-30", "time": "10:30", "purpose": "delivery", "vehicle": "lorry", "order_no": "PO-2041" }
```

`purpose` is `delivery` or `collection`. `vehicle` is `lorry`, `trailer` or `tanker`. A full slot returns `409`.

Errors come back as `{"code": "...", "error": "..."}` with a 4xx status.

## Webhook

Enter an address in **Settings > Connections** and DockNet sends a `POST` to it when something happens:

| Event | When |
|---|---|
| `ticket.completed` | A lorry has weighed out |
| `ticket.corrected` | The details of a completed ticket were corrected |
| `ticket.voided` | A ticket was voided |
| `payment.recorded`, `payment.cancelled` | A payment was recorded on an invoice or debit note, or cancelled |
| `invoice.issued`, `invoice.paid`, `invoice.unpaid`, `invoice.void` | An invoice was issued, paid in full, no longer paid in full, or voided |
| `credit_note.issued`, `credit_note.void` | A credit note was issued or voided |
| `debit_note.issued`, `debit_note.paid`, `debit_note.unpaid`, `debit_note.void` | A debit note was issued, paid in full, no longer paid in full, or voided |
| `refund_note.issued`, `refund_note.void` | A refund note was issued or voided |
| `combined_invoice.issued`, `combined_invoice.void` | A combined invoice was issued or voided |

```json
{ "event": "ticket.completed", "at": "2026-12-29T11:56:54.012Z", "data": { "id": 182, "ticket_no": "WB20261229-0006" } }
```

`data` is the full ticket or invoice, as above. For a payment it is the payment, with `for_invoice` and `cancelled`. Answer with a 2xx status. Anything else is tried again up to eight times over about two hours, so the same event can arrive twice: use `event` with `data.id` (`data.no` for a payment) to spot repeats.

If a signing secret is set, check the `X-DockNet-Signature` header. It is `sha256=` followed by the HMAC-SHA256 of the raw request body in hex.

## Plate cameras

A camera that reads plates by itself can send them to the address shown in **Settings > Weighbridges**, under **Cameras**. DockNet looks for the plate in the address, JSON, XML or form fields.
