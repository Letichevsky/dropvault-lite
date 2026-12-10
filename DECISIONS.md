# DECISIONS

## 1. Inventory and concurrency

How stock is kept from going negative (and `sold + reserved` from exceeding `stock`)
under parallel requests.

- **Options considered:** _TBD_
- **Choice:** _TBD_
- **Trade-off accepted:** _TBD_

## 2. Reservation expiry

Where reservation state lives and how expiry fires.

- **Options considered:** _TBD_
- **Choice:** _TBD_
- **Trade-off accepted:** _TBD_

## 3. Webhooks

How webhooks are made idempotent, and what happens when a `succeeded` webhook arrives
after the reservation already expired and the units were resold.

- **Options considered:** _TBD_
- **Choice:** _TBD_
- **Trade-off accepted:** _TBD_

## AI workflow

### How Claude was set up

_TBD_

### Example where Claude was wrong and how it was caught

_TBD_
